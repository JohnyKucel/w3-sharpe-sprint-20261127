import type { Batch, BotState, OrderInput } from "./vendor/makefun-bot.ts";

export const SHARPE = {
  windowSlots: 50,
  minRiseBps: 300,
  maxRiseBps: 40000,
  minNetBuyLamports: 50000000n,
  secondNetBuyLamports: 80000000n,
  secondMinRiseBps: 500,
  minBuys: 2,
  minBuyers: 2,
  minRealSolLamports: 50000000000n,
  maxRealSolLamports: 85000000000n,
  stakeLamports: 50000000n,
  takeProfitBps: 3500,
  halfTakeBps: 2000,
  stopLossBps: 1200,
  trailBps: 1500,
  trailArmBps: 800,
  maxHoldSlots: 800,
  reentryCooldownSlots: 20,
  maxEntriesPerCoin: 2,
  buySlippageBps: 500,
  sellSlippageBps: 3000,
  nearHighBps: 8000,
  haltDrawdownBps: 2000,
  resumeDrawdownBps: 1000,
  maxOrdersPerBatch: 16,
} as const;

type Obs = {
  slot: number;
  vq: bigint;
  vt: bigint;
  sol: bigint;
  isBuy: boolean;
  user: string;
};

type Book = {
  entries: number;
  entrySlot: number;
  lastExitSlot: number;
  halfTaken: boolean;
  peakBps: number;
  complete: boolean;
};

function ratioBps(numerator: bigint, denominator: bigint, refNum: bigint, refDen: bigint): number {
  if (denominator === 0n || refNum === 0n || refDen === 0n) return 0;
  const scaled = (numerator * refDen * 10000n) / (denominator * refNum);
  return Number(scaled - 10000n);
}

function cmpRatio(aNum: bigint, aDen: bigint, bNum: bigint, bDen: bigint): number {
  const left = aNum * bDen;
  const right = bNum * aDen;
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

export function createEngine() {
  const tapes = new Map<string, Obs[]>();
  const books = new Map<string, Book>();
  const created = new Map<string, number>();
  let peakEquity = 0n;
  let halted = false;

  function bookFor(mint: string): Book {
    let book = books.get(mint);
    if (book === undefined) {
      book = { entries: 0, entrySlot: 0, lastExitSlot: -100000, halfTaken: false, peakBps: 0, complete: false };
      books.set(mint, book);
    }
    return book;
  }

  function decide(state: BotState, batch: Batch): OrderInput[] {
    const slot = batch.slot;
    for (const event of batch.events) {
      if (event.event === "CreateEvent") {
        created.set(event.mint, event.slot);
        if (!tapes.has(event.mint)) tapes.set(event.mint, []);
        bookFor(event.mint);
      } else if (event.event === "TradeEvent") {
        let tape = tapes.get(event.mint);
        if (tape === undefined) {
          tape = [];
          tapes.set(event.mint, tape);
        }
        tape.push({
          slot: event.slot,
          vq: BigInt(event.virtual_quote_reserves),
          vt: BigInt(event.virtual_token_reserves),
          sol: BigInt(event.sol_amount),
          isBuy: event.is_buy,
          user: event.user,
        });
      } else if (event.event === "CompleteEvent") {
        bookFor(event.mint).complete = true;
      }
    }
    for (const [mint, tape] of tapes) {
      let kept: Obs[] = [];
      for (const obs of tape) {
        if (obs.slot >= slot - SHARPE.windowSlots) kept.push(obs);
      }
      tapes.set(mint, kept);
    }

    let equity = state.cash;
    for (const [mint, holding] of state.positions) {
      const curve = state.curves.get(mint);
      if (curve !== undefined && curve.virtual_token_reserves > 0n) {
        equity += (holding.token_amount * curve.virtual_quote_reserves) / curve.virtual_token_reserves;
      }
    }
    if (equity > peakEquity) peakEquity = equity;
    if (peakEquity > 0n) {
      const drawdownBps = Number(((peakEquity - equity) * 10000n) / peakEquity);
      if (!halted && drawdownBps >= SHARPE.haltDrawdownBps) halted = true;
      if (halted && drawdownBps <= SHARPE.resumeDrawdownBps) halted = false;
    }

    const orders: OrderInput[] = [];
    const pendingSell = new Set<string>();
    for (const pending of state.pending.values()) {
      if (pending.order.side === "sell") pendingSell.add(pending.order.mint);
    }

    for (const [mint, holding] of state.positions) {
      const curve = state.curves.get(mint);
      if (curve === undefined || curve.virtual_token_reserves === 0n || holding.cost_lamports === 0n) continue;
      if (pendingSell.has(mint)) continue;
      const book = bookFor(mint);
      const retBps = ratioBps(
        curve.virtual_quote_reserves,
        curve.virtual_token_reserves,
        holding.cost_lamports,
        holding.token_amount,
      );
      if (retBps > book.peakBps) book.peakBps = retBps;
      const heldSlots = slot - book.entrySlot;
      let sellAll = false;
      let sellHalf = false;
      if (retBps <= -SHARPE.stopLossBps) sellAll = true;
      else if (retBps >= SHARPE.takeProfitBps) sellAll = true;
      else if (book.peakBps >= SHARPE.trailArmBps && retBps <= book.peakBps - SHARPE.trailBps) sellAll = true;
      else if (book.entrySlot > 0 && heldSlots >= SHARPE.maxHoldSlots) sellAll = true;
      else if (!book.halfTaken && retBps >= SHARPE.halfTakeBps) sellHalf = true;
      if (sellAll) {
        orders.push({ side: "sell", mint, token_amount: holding.token_amount, max_slippage_bps: SHARPE.sellSlippageBps });
        book.lastExitSlot = slot;
        book.halfTaken = false;
        book.peakBps = 0;
      } else if (sellHalf) {
        const half = holding.token_amount / 2n;
        if (half > 0n) {
          orders.push({ side: "sell", mint, token_amount: half, max_slippage_bps: SHARPE.sellSlippageBps });
          book.halfTaken = true;
        }
      }
    }

    if (!halted) {
      type Candidate = { mint: string; netBuy: bigint; riseBps: number; entries: number };
      const candidates: Candidate[] = [];
      for (const [mint, curve] of state.curves) {
        if (curve.complete) continue;
        if (state.positions.has(mint)) continue;
        const book = books.get(mint);
        if (book !== undefined && book.complete) continue;
        if (book !== undefined && book.entries >= SHARPE.maxEntriesPerCoin) continue;
        if (book !== undefined && slot - book.lastExitSlot < SHARPE.reentryCooldownSlots) continue;
        if (curve.real_quote_reserves < SHARPE.minRealSolLamports) continue;
        if (curve.real_quote_reserves > SHARPE.maxRealSolLamports) continue;
        const tape = tapes.get(mint);
        if (tape === undefined || tape.length === 0) continue;
        let lowNum = tape[0].vq;
        let lowDen = tape[0].vt;
        let highNum = tape[0].vq;
        let highDen = tape[0].vt;
        let netBuy = 0n;
        let buys = 0;
        const buyers = new Set<string>();
        for (const obs of tape) {
          if (cmpRatio(obs.vq, obs.vt, lowNum, lowDen) < 0) {
            lowNum = obs.vq;
            lowDen = obs.vt;
          }
          if (cmpRatio(obs.vq, obs.vt, highNum, highDen) > 0) {
            highNum = obs.vq;
            highDen = obs.vt;
          }
          if (obs.isBuy) {
            netBuy += obs.sol;
            buys += 1;
            buyers.add(obs.user);
          } else {
            netBuy -= obs.sol;
          }
        }
        const riseBps = ratioBps(curve.virtual_quote_reserves, curve.virtual_token_reserves, lowNum, lowDen);
        if (riseBps < SHARPE.minRiseBps || riseBps > SHARPE.maxRiseBps) continue;
        const nearHigh = curve.virtual_quote_reserves * highDen * 10000n >= highNum * curve.virtual_token_reserves * BigInt(SHARPE.nearHighBps);
        if (!nearHigh) continue;
        const entries = book === undefined ? 0 : book.entries;
        if (entries >= 1) {
          if (riseBps < SHARPE.secondMinRiseBps) continue;
          if (netBuy < SHARPE.secondNetBuyLamports) continue;
        } else {
          if (netBuy < SHARPE.minNetBuyLamports) continue;
        }
        if (buys < SHARPE.minBuys || buyers.size < SHARPE.minBuyers) continue;
        candidates.push({ mint, netBuy, riseBps, entries });
      }
      candidates.sort((a, b) => {
        if (a.entries !== b.entries) return a.entries - b.entries;
        if (a.netBuy !== b.netBuy) return a.netBuy > b.netBuy ? -1 : 1;
        if (a.riseBps !== b.riseBps) return b.riseBps - a.riseBps;
        return a.mint < b.mint ? -1 : a.mint > b.mint ? 1 : 0;
      });
      const txFee = state.txFeeLamports();
      for (const candidate of candidates) {
        if (orders.length >= SHARPE.maxOrdersPerBatch) break;
        if (state.committedPositionCount() + orders.filter((o) => o.side === "buy").length >= state.hello.caps.max_open_positions) break;
        if (state.freeCashLamports() - BigInt(orders.filter((o) => o.side === "buy").length) * (SHARPE.stakeLamports + txFee) < SHARPE.stakeLamports + txFee) break;
        if (state.maxBuyLamports(candidate.mint) < SHARPE.stakeLamports) continue;
        const createdSlot = created.get(candidate.mint);
        if (createdSlot !== undefined && slot - createdSlot < 0) continue;
        orders.push({ side: "buy", mint: candidate.mint, quote_lamports: SHARPE.stakeLamports, max_slippage_bps: SHARPE.buySlippageBps });
        const book = bookFor(candidate.mint);
        book.entries += 1;
        book.entrySlot = slot;
        book.halfTaken = false;
        book.peakBps = 0;
      }
    }

    return orders.slice(0, SHARPE.maxOrdersPerBatch);
  }

  return { decide };
}

export type Engine = ReturnType<typeof createEngine>;

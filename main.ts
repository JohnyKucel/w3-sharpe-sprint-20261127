import { runBot } from "./vendor/makefun-bot.ts";
import type { Batch, BotState } from "./vendor/makefun-bot.ts";
import { createEngine } from "./strategy.ts";

const engine = createEngine();

await runBot({
  onHello(state: BotState): void {
    process.stderr.write(`hello seed=${state.hello.seed} capital=${state.hello.capital.lamports}\n`);
  },
  onBatch(state: BotState, batch: Batch) {
    const orders = engine.decide(state, batch);
    if (orders.length > 0) {
      process.stderr.write(`seq=${batch.seq} slot=${batch.slot} orders=${orders.length}\n`);
    }
    return orders;
  },
  onDone(state: BotState): void {
    process.stderr.write(`done cash=${state.cash} positions=${state.positions.size}\n`);
  },
});

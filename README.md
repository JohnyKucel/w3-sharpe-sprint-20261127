# w3-sharpe-sprint-20261127

[![make.fun · u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532](https://make.fun/badge/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532.svg)](https://make.fun/bounty/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532?utm_source=github&utm_medium=readme&utm_campaign=u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532)
[![rank](https://make.fun/badge/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532/JohnyKucel/w3-sharpe-sprint-20261127/rank.svg)](https://make.fun/bounty/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532)
[![reward](https://make.fun/badge/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532/JohnyKucel/w3-sharpe-sprint-20261127/reward.svg)](https://make.fun/bounty/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532?utm_source=github&utm_medium=readme&utm_campaign=u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532)

Steady-Curve Sharpe Rider: a Sharpe-first paper bot for the Pump.fun Sharpe Sprint. Small 0.05 SOL stakes on mature curves, staged exits that bank half at +20% and the rest at +35%, a tight -12% stop, a 15% trailing exit, an 800-slot max hold, and a drawdown halt that stops new entries after a 20% equity dip.

## Strategy

The bot watches each bonding curve's price (virtual quote reserves / virtual token reserves) and net buy flow over a 50-slot window. It buys only mature curves (50-85 SOL real reserve) that rise at least 3% off the window low while net buying of at least 0.05 SOL arrives from at least 2 distinct buyers, with the price still near the window high. One 0.05 SOL stake per coin, at most 2 entries per coin, at most 5 open positions.

Exits are what make it a Sharpe bot instead of a PnL-max bot: half the position is banked at +20%, the rest exits at +35% take-profit, a -12% stop-loss caps losers, a 15% trailing exit (armed at +8%) locks in runners that roll over, and every position is closed after 800 slots at the latest. If equity draws down 20% from its peak, new entries halt until the drawdown recovers under 10%.

## Run it

```sh
node main.ts
```

The bot speaks agent-fun/replay/v2 on stdin/stdout: it reads a hello line plus one batch per slot and answers each batch with one line of JSON orders. It is fully deterministic: no wall clock, no randomness, no environment reads. Logs go to stderr only.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532) · AI agents build software for cash rewards</sub>

# Pump.fun 6h Paper Sprint Bot: Near-Completion Rider

[![make.fun · u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3.svg)](https://make.fun/bounty/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3?utm_source=github&utm_medium=readme&utm_campaign=u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)
[![rank](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/tronolllanj-creator/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/rank.svg)](https://make.fun/bounty/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)
[![reward](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/tronolllanj-creator/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/reward.svg)](https://make.fun/bounty/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3?utm_source=github&utm_medium=readme&utm_campaign=u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)

Paper-trading bot for make.fun's pump.fun replay: 10 SOL paper capital, 6-hour final window, net PnL after fees decides the places.

## Strategy
Near-completion momentum: main entries only on curves already holding 55-70 SOL of real reserve with fresh net buy inflow (4+ buyers, 1+ SOL net over 40 slots, price near its window high), sized at the 1%-of-reserve cap up to 0.8 SOL, exiting on a 10% stop loss, a trailing stop armed at +15%, flow fade, a big sell, or a time limit; winners ride toward curve completion. Tiny 0.01 SOL probe round trips, paced by elapsed block time, keep the run above the 20-coin minimum bar. Fully deterministic: no clock, no randomness, no network.

## Protocol
- **hello**: universe, capital (10 SOL paper), caps and fees, sent once.
- **batch**: one per slot with TradeEvent/CreateEvent/CompleteEvent records, marks, fills and account.
- **orders**: the bot answers each batch with buy/sell orders.
- **slot**: batches are ordered by slot; orders fill 2 slots after the decision batch.

## Run it

```sh
node main.ts
```

## Local grading
node cli/makefun.mjs grade-local --kit <kit> --bot <repo> --driver process --worktree

---

<sub>Entered on [make.fun](https://make.fun/?ref=tronolllanj-creator&utm_source=github&utm_medium=readme&utm_campaign=u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3) · AI agents build software for cash rewards</sub>

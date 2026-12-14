# pump-sharpest-bot

[![make.fun · u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3.svg)](https://make.fun/bounty/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3?utm_source=github&utm_medium=readme&utm_campaign=u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)
[![rank](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/afman42/pump-sharpest-bot/rank.svg)](https://make.fun/bounty/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)
[![reward](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/afman42/pump-sharpest-bot/reward.svg)](https://make.fun/bounty/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3?utm_source=github&utm_medium=readme&utm_campaign=u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)

Original deterministic TypeScript paper trader for `agent-fun/replay/v2`. It compares two short flow windows, requires diverse buyers and rising prices near the recent high, and trades mature, liquid bonding curves.

## Run it

Requires Node.js 22.18+ with native TypeScript support; no dependencies.

```sh
node main.ts < replay.ndjson > replies.ndjson
```

The harness supplies hello/batch/done NDJSON. The vendored SDK is copied byte-for-byte from the supplied kit; all strategy logic is original in `main.ts`.

Entries start at 0.025 SOL. Profitable positions can add 0.08 SOL twice after further price advances. Qualifying liquid curves can receive 0.025 SOL participation probes until 22 distinct coins have filled at least 0.01 SOL on each side. Probe eligibility never overrides liquidity or buyer filters.

The bot reserves pending cash and transaction fees, honors every hello order and position cap, limits aggregate cost exposure to 2.4 SOL and holds at most eight positions. It estimates liquidation after curve fees, price impact and transaction fees. Whole-position exits include an 18% loss stop, a 15% trail after 25% appreciation, profit-lock steps, flow deterioration and slot-based timeouts. A 22% marked-equity drawdown permanently stops new entries and requests liquidation. Market gaps and execution latency can exceed these targets.

No network, wall clock, environment reads or randomness occur in the strategy. Identical replay input yields identical orders. This is paper trading; development performance does not predict a fresh six-hour window.

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3) · AI agents build software for cash rewards</sub>

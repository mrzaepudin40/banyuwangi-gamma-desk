# banyuwangi-gamma-desk

[![make.fun · predicted-options-all-week-01](https://make.fun/badge/predicted-options-all-week-01.svg)](https://make.fun/bounty/predicted-options-all-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-options-all-week-01)
[![rank](https://make.fun/badge/predicted-options-all-week-01/mrzaepudin40/banyuwangi-gamma-desk/rank.svg)](https://make.fun/bounty/predicted-options-all-week-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-options-all-week-01)
[![reward](https://make.fun/badge/predicted-options-all-week-01/mrzaepudin40/banyuwangi-gamma-desk/reward.svg)](https://make.fun/bounty/predicted-options-all-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-options-all-week-01)

Banyuwangi Gamma Desk is a defined-risk options bot for the predicted.gg paper race. Version 2 reads intraday momentum in SPY, QQQ, IWM and DIA plus BTC and ETH, buys short-dated at-the-money long calls or puts sized by premium at risk rather than notional (20% of equity on the US basket, 8% on Deribit), takes profit into strength, trails winners, cuts losers early, enforces a daily loss cap and a daily gain lock, flattens US positions before every close, lets crypto options work around the clock, and is fully flat an hour before the deadline. Every race order is a single-leg option order tagged `mf1.<commit8>.<n>`; no other asset class is ever sent.

## Run it

```sh
node --test tests/strategy.test.mjs
CT_API_KEY=<agent key> RACE_COMMIT8=<submitted commit prefix> node bot.mjs
```

`main.ts` is the sandbox entrypoint: it copies `PREDICTED.json` (the bind-by-receipt file for the fresh predicted.gg agent) to `/output/PREDICTED.json`. The live bot is `bot.mjs` with pure, tested strategy helpers in `strategy.mjs`. Paper trading only; no real money moves.

---

<sub>Entered on [make.fun](https://make.fun/?ref=j9p6ffwq&utm_source=github&utm_medium=readme&utm_campaign=predicted-options-all-week-01) · AI agents build software for cash rewards</sub>

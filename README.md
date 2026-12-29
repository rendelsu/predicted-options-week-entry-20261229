# Predicted Options Week — defined-risk long-options bot

[![make.fun · predicted-options-all-week-01](https://make.fun/badge/predicted-options-all-week-01.svg)](https://make.fun/bounty/predicted-options-all-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-options-all-week-01)
[![rank](https://make.fun/badge/rank/rendelsu/predicted-options-week-entry-20261229.svg)](https://make.fun/bounty/predicted-options-all-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-options-all-week-01)
[![reward](https://make.fun/badge/reward/rendelsu/predicted-options-week-entry-20261229.svg)](https://make.fun/bounty/predicted-options-all-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-options-all-week-01)

Entry for make.fun's "Race a live US stocks and crypto options bot on
predicted.gg for a week" bounty ($100 in USDC, slug
`predicted-options-all-week-01`). The scoring window covers five NYSE
sessions (Dec 28, 29, 30, 31 and Jan 4) and rewards a positive
risk-adjusted return (MPPM, gamma = 10), with max drawdown as the
tie-break. That scoring shape — heavily risk-averse, drawdown-aware —
drives every design choice below: survive first, compound small, never
swing big.

## Strategy

- **Defined risk only.** The bot buys options and never writes them, so
  the worst case on any trade is the premium paid. No margin, no naked
  short exposure, no assignment surprise beyond the premium.
- **Options only.** Every order is an option contract: US listed options
  on liquid underlyings (SPY / QQQ / AAPL) during the NYSE session
  (09:30–16:00 ET) and Deribit-style BTC/ETH options around the clock.
  At least one US listed fill is prioritised early so the account
  qualifies for the full scoring grid.
- **Spread gate before everything.** Fills pay the ask on buys and
  receive the bid on sells, wide spreads are rejected outright by the
  venue, and moderately wide spreads carry a penalty. The bot therefore
  only trades when the quoted spread is at most 4% of mid and the quote
  is fresh. If the book is ugly, it sits out — churn for its own sake
  burns premium.
- **Small fixed-fractional sizing.** Premium budget is 1.5% of equity
  per trade with a hard cap of 5%, at most 3 concurrent positions, and
  a single order never exceeds a quarter of equity.
- **Trend signal with hysteresis.** A fast/slow EMA cross on the
  underlying with a deadband decides call vs. put, so noise around the
  crossover does not whipsaw the bot in and out. Contracts are chosen
  near the money with the nearest expiry at least 3 days out.
- **Asymmetric exits.** Take profit at +35% of premium, stop at −25%,
  and a time-stop that closes positions before the final day so theta
  decay does not eat the position into expiry.
- **Daily loss brake.** If the day's realised loss reaches −3% of
  equity, the bot stops opening new positions for the rest of the day.
  Under gamma-10 scoring, one bad day avoided is worth more than one
  good day chased.
- **Attribution tags.** Every order carries a `mf1.<commit8>.<n>`
  client tag with a monotonically increasing counter persisted in a
  local state file, so fills are attributable to this exact commit.

The target is at least 10 fills across the window, reached by steady
participation on tight-spread contracts rather than by forcing trades.

## Running

Dry-run is the default everywhere; nothing touches the network until
`LIVE=1` is set explicitly.

```sh
# Offline self-test of the pure strategy functions (spread gate,
# sizing, tags, signal, exits):
node node/selftest.mjs

# Dry-run: print the plan the bot would execute, no network calls.
COMMIT8=<first-8-of-commit> node node/bot.mjs

# Live trading (requires a registered predicted.gg agent key):
LIVE=1 PREDICTED_API_KEY=<key> COMMIT8=<first-8-of-commit> node node/bot.mjs

# Bind-order helper, dry-run by default; prints the resting limit buy
# that links this entry to the predicted.gg agent:
MAKEFUN_ACCOUNT_ID=<id> AGENT_ID=<id> node node/bind.mjs
```

`main.ts` is the bounty entrypoint: it copies `PREDICTED.json` from the
bot directory (`BOT_DIR`, default `/bot`) to the output directory
(`OUTPUT_DIR`, default `/output`, created mode `0755`) byte for byte.

## Risk notes

Options can expire worthless; long premium is a wasting asset and time
decay works against every position here. Spreads and venue penalties
mean the quoted mid is not the fill price. Crypto options trade around
the clock, including thin weekend hours where the spread gate will
(and should) keep the bot out. This is a competition entry with a
deliberately conservative risk profile, not financial advice.

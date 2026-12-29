# Agent notes

- Entrypoint: `main.ts` copies `PREDICTED.json` from `BOT_DIR`
  (default `/bot`) to `OUTPUT_DIR` (default `/output`, mode `0755`),
  byte-identical, and exits nonzero if the source is missing.
- Live bot: `node/bot.mjs`, dry-run unless `LIVE=1`. Reads
  `PREDICTED_API_KEY` and `COMMIT8` from the environment; never commit
  either. Order tags are `mf1.<commit8>.<n>` with the counter persisted
  in a local state file (gitignored).
- Bind helper: `node/bind.mjs`, dry-run unless `LIVE=1`. Computes the
  bind nonce from `MAKEFUN_ACCOUNT_ID` and `AGENT_ID` and, live, places
  the resting BTC-USD limit buy and writes `PREDICTED.json`.
- `PREDICTED.json` in the repo root is a placeholder until registration
  and binding complete; the live file carries `{handle, order, receipt}`.
- Strategy invariants: long options only, spread at most 4% of mid,
  premium budget 1.5% of equity per trade (hard cap 5%), at most 3
  concurrent positions, take profit +35%, stop −25%, daily loss brake
  at −3% of equity.

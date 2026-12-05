# token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/pbdang/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/pbdang/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A deterministic radar for tokenless DeFi protocols: it ranks implied token value, explains every multiplier behind the ranking, and turns each candidate into a concrete farm plan with sourced cost and time estimates.

Built for the make.fun token-radar-01 bounty. Referral: https://make.fun/r/ps61853e (code `ps61853e`).

## What makes it different

- **Smoothed growth factor** — the growth multiplier uses a tanh curve instead of a hard step, so small TVL changes near a tier boundary do not produce cliff-edge ranking jumps.
- **Sourced farm plans** — every farm step shows where its cost and time estimates come from (TVL tier, chain count, chain fee level), instead of generic template sentences.
- **Top 10 implied-value strip** — the dashboard opens with a horizontal bar strip of the ten highest implied values, so the head of the ranking is visible before any table reading.

## Determinism

The program is pure Node stdlib with no network access. Repeated runs on the sealed snapshot produce byte-identical output (verified across independent runs and timezones; board md5 `7a96a781df313f31fcb9350bbb1d1c13`).

## Run

Requires Node 22 or newer (standard library only, no dependencies to install). In the grader container the program reads `/input/snapshot.json` and writes to `/output` by default. To run it locally against a snapshot file, point `--input` at the snapshot and set the output directory:

```bash
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input /path/to/snapshot.json
```

`--input` accepts either a snapshot JSON file or a directory containing `snapshot.json`. The output directory can also be set with `--output <dir>` instead of the `MAKEFUN_OUTPUT_DIR` environment variable.

Outputs in the output directory: `board.json` (200 ranked rows, all 40 watchlist protocols), `data.js`, a static `dashboard/` (index.html, app.css, app.js), three `screenshots/`, and `dossier.json`.

## License

MIT. See `LICENSE`.

# Silver / SLV Play Finder

Local live dashboard for SLV weekly options trading. The current working app is the Node dashboard in `local_app/`.

## Start

Run:

```bash
./start-terminal.command
```

The launcher opens:

```text
http://127.0.0.1:8788
```

Use the local server URL for live data. Opening `local_app/public/index.html` directly can show the interface, but live API calls and dropdown updates are most reliable through `http://127.0.0.1:8788`.

## Live Data Architecture

```text
MetalPriceAPI -> market.silver
Tastytrade/DXLink -> market.slv + market.options + positions
Normalized market object -> Strategy Engine -> Play Finder
```

- MetalPriceAPI is used for silver spot only.
- Tastytrade/DXLink is used for SLV quotes, options, Greeks, and positions.
- `.env`, tokens, account data, logs, and local runtime state are intentionally excluded.

## Review Package

See `PROJECT_REVIEW_SUMMARY.md` for the ChatGPT review notes and file map.

This is a trading workflow tool, not financial advice.


## V2.1 — launching and validating

Launch using the existing `start-terminal.command` (or `npm start`). The engine version appears in the header and the best-candidate panel includes macro, event, volatility, and entry-stage details. The launcher runs regression checks before starting. For a manual check, run `npm test`. Use Node 22+.

- V2 is a signal and paper-tracking tool, not an automated order router. Position management is separate from fresh entry.
- Live SLV and option quote ages are measured from local receipt; delayed provider feeds and entitlements must be independently verified. A session started after 9:35 ET or interrupted by a substantial quote gap blocks new entries until reliable session history is available.
- Macro symbols are configurable in the local environment: `SLV_DXY_SYMBOL`, `SLV_10Y_SYMBOL`, `SLV_WTI_SYMBOL`, `SLV_BRENT_SYMBOL`. Defaults DXY, TNX and /CL are candidates only; confirm they are supported and represent the intended instruments in your DXLink subscription. Missing readings are shown as unknown; macro-opposed setups require stronger volume, and early starters require a tailwind.
- Economic filter uses BLS and BEA calendars, the listed 2027 FOMC dates, optional `config.economicEvents` entries (`{timestamp,title}`), and precautionary daily announcement windows. This is not comprehensive ADP/ISM/PMI/claims coverage or a news surprise feed.
- Starter is an advisory 25% of intended risk, not an order. Confirmation after a prior paper starter displays a remaining 75% fraction only if that starter was actually taken and remains valid. An existing position retains priority.
- Paper results use observed entry ask and future bid, with default USD 1 round-trip fee per contract (`config.paperRoundTripFee`). Near-close and expiry samples require a live observed quote and do not represent official settlement. Missing data stays missing. No historical profitability is claimed.

### Historical replay

Run `npm run replay -- /path/to/normalized-frames.json`. The input is chronological JSON with `frames` and optional `roundTripFee`. Each frame includes:

- `timestamp` (ISO UTC), `action` (contemporaneous strategy action), optional `positionActive`, `tradeScore`.
- `evidence`: marketStatus, connected, tradeAt, silver (price/valid/timestamp), silverSamples (time epoch ms/price), completed bars (minute epoch minute/open/high/low/close), price, vwap, vwapReady, atr, volumeScore, bull, bear, setupId.
- `recommended`: symbol, ask, meetsMinimumStandards, contractScore, rr, dte, expiration, delta, iv, vega.
- `quotes`: symbol-keyed contemporaneous bid/ask/quoteAt; subsequent frames must retain the same symbols for outcome measurement.
- Optional `macro`, `event`, `ivHistory`, `starter`, `starterContext`; optional `baseline` with a contemporaneously logged decision and symbol for comparison.

The replay evaluates the new entry gates against normalized evidence and recorded option quotes, not a reconstructed full legacy engine. Actual old trading logs and quote archives must be supplied to calculate performance. Review results out of sample before changing thresholds or relying on signals.

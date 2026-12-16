# SLV Command Center · Astra 2.3.0

Local SLV options analysis, position monitoring and trade journal for Node.js 22 or later. The app does not send, change or cancel orders.

## Start on a Mac

1. Press Control+C in the Terminal running V2 or Astra to free port 8798.
2. Expand the complete Mac ZIP and double-click `Install-Astra.command`. From a source checkout, the installer is in `mac/`. It installs in `~/Documents/Codex/SLV-Trader-Astra` and creates `~/Desktop/Astra.command`. A first installation copies V2's .env and local state. An update keeps Astra's credentials, settings, history and log, makes a dated backup, and restores the previous installation if the update fails. Keep these folders private.
3. The installer starts Astra. Check the header for V2.3.0 at http://127.0.0.1:8798 and keep Terminal open. On later launches double-click the Desktop shortcut. V2 and Astra share a port and must be run separately.
4. Click **Start Live** by 9:35 a.m. ET. Confirm the account, holdings, quote times, silver price range, macro symbols and feed subscriptions. Review the round-trip fee per contract in **Settings**. Use **Journal** for version-specific paper results.

For development, run `npm test` then `npm start` from the repository root. This uses the local .env port or 8787. The older `start-terminal.command` uses the environment port or 8788. Use the URL printed by the server. Load the dashboard over HTTP. Browser requests from other origins are blocked.

## Workspaces

The interface follows the five workspaces in the original local V2. Your selected workspace is remembered, and an open position stays visible in the header while you work elsewhere.

| Workspace | Purpose |
| --- | --- |
| Position | Broker holdings, position-specific levels, management signal, reconciled runner information and the intraday chart. Unverified holdings or quotes are identified explicitly. |
| Play Finder | New trade candidates, timing checks, plan size, option chain, projections, market context and reasons for waiting. Unsaved inputs survive live refreshes and tab changes. |
| Brief | Morning, opening range, intraday, power hour, end-of-day, position, post-trade and tomorrow-preparation briefs. Copy the data or a ChatGPT-ready package, or save a brief in the journal. |
| Journal | Manual fills, read-only Tastytrade fill import, scale-outs, completed trades, notes, user grades, legacy V2 history and separate simulated outcomes. |
| Settings | Symbol, silver validation range, paper trading fees and diagnostics. |

Briefs are generated from the current application data and its timestamps. They do not fetch a new AI opinion. Missing values stay unavailable, and old session levels are not presented as executable entry instructions. A setup score is a checklist, not a win probability.

Trade history keeps manual records, broker imports and paper observations distinct. Recorded fees are required to calculate net completed-trade P/L. The updater preserves V2's separate `local_app/data/trade-history.json` in a private migration copy. Its totals are labeled as reported values with fees unverified. Runner information requires a matching broker account, contract, quantity, cost basis and fresh bid. History alone never creates a live holding. Repeated saves with the same request ID are recorded once.

The original V2's live order submission, replacement and cancellation controls are not included in Astra 2.3. Execute and manage orders in your broker. Runner information uses verified fills and the existing position levels. The original automatic runner sell quantities and trailing-stop rules are not used. The V2 project remains available separately.

## Entry rules

- SLV trades and option bid/ask times come from DXLink. The older side of a valid two-sided quote and the SLV trade must be within 45 seconds. Greek timestamps and MetalPriceAPI XAG/USD samples have a 120-second limit. A feed labeled delayed or demo is refused. Verify entitlements separately.
- Session VWAP is estimated from regular-session snapshots and changes in cumulative volume and turnover. A start after 9:35 a.m. ET or a gap greater than three minutes disables new entries for that session. The [NYSE calendar](https://www.nyse.com/trade/hours-calendars) covers 2026–28 holidays and early closes. Outside these years only weekends are excluded.
- Volume compares two completed minutes with the preceding five to ten. This needs seven full bars by default. A manual daily average, if supplied, adds a time-adjusted pace check. The old example of 22 million shares is ignored. An explicitly set inputs.averageVolumeOverride or inputs.atrOverride can supply a user estimate. The dashboard identifies the range source. True range and percentage fallbacks are estimates.
- Breakouts need two closes past the trigger and on the right side of VWAP. A VWAP reclaim needs a higher low. A recent reversal in spot silver blocks momentum confirmation. A washout starter requires rising silver and favorable macro signals. The 25% fraction refers to planned risk. A paper starter cannot authorize an add. VERIFY means check actual holdings, quotes and stops at the broker immediately.
- Each entry models one long call or one long put. The legacy setup ID bearishPutSpread is retained for compatibility. It now denotes put momentum, with no short leg. Eligibility requires 2–14 DTE, signed delta, complete Greeks, usable IV, a spread no wider than 12%, daily theta no higher than 15% of premium, a positive modeled first trim after fees and modeled second-target reward/risk of at least 1.5. The ratio uses entry at ask and a half-spread allowance at exit, a quarter day of decay, a two-point IV decline and a 35% risk floor. Larger losses remain possible. A signal score out of 100 is a checklist score. Touch estimates and expiry ITM estimates use simplified models and do not measure profitability.
- Default macro candidates are DXY, TNX and /CL. Configure SLV_DXY_SYMBOL, SLV_10Y_SYMBOL, SLV_WTI_SYMBOL and optionally SLV_BRENT_SYMBOL to match your provider. Verify instrument units. Missing series show as unavailable. The dollar and yield determine bias when oil data also exists. An opposing macro bias requires stronger volume. The BLS/BEA calendars, [Fed calendar](https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm), [revised 2027 schedule](https://www.federalreserve.gov/newsevents/pressreleases/monetary20261112a.htm), optional config.economicEvents entries with timestamp and title, and precautionary daily windows provide partial coverage. Unexpected events can occur.

## Measure performance

Keep the dashboard and feed running. Journal samples one eligible opportunity per 30 minutes per version across strikes. The primary check is net P/L at 30 minutes. The other checks are 60 minutes, near the entry-day close and near the expiry-day close. Each uses the observed ask and first qualifying future bid less the saved round-trip fee (default $1). A flat result is a non-win. The display separates missing, no-bid, pending and unavailable readings. Compare the number observed with the number due. Neither fills for large orders nor official settlement are modeled. The journal retains the latest 1,000 paper entries locally.

Review coverage, average result after costs, average win and loss and behavior across sessions before drawing conclusions. No historical or live-money win rate has been established. The offline tests use synthetic inputs.

## Historical replay

Run `npm run replay -- /path/to/normalized-frames.json`. Supply chronological JSON with frames and optional roundTripFee. Timestamps require explicit time zones.

- Each frame includes timestamp, contemporaneous action (ENTER CALLS or ENTER PUTS), optional positionActive and tradeScore, and quotes keyed by symbol with bid, ask and quoteAt. Outcome-only frames can omit the candidate.
- Supply evidence with marketStatus, connected, tradeAt, silver (price, valid, timestamp), silverSamples (time in epoch milliseconds and price), closed bars (epoch minute, open, high, low, close), price, vwap, vwapReady, atr, volumeScore, bull, bear and setupId.
- Supply recommended with symbol, type, greeksAt, ask, meetsMinimumStandards, contractScore, rr, firstTrimNet, dte, expiration, delta, iv and vega. Supply macro, event, ivHistory, starter and a contemporaneous baseline decision and symbol when available. Preserve all screened contracts' subsequent quotes.
- Replay checks supplied entry evidence and archived quotes. It cannot reconstruct raw market data or full legacy decisions. Do not treat a journal of accepted trades as an unbiased comparison of alternative entry policies.

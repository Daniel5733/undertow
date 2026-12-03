# Undertow

**Backtest Solana DEX strategies on every pool, including the ones that died.**

Most token backtests start from the tokens you can see today. On Solana that is a small, lucky minority: most pools that ever traded have since gone to zero volume. A strategy tested only on survivors looks far better than it would have been in real time. Undertow keeps the dead pools in the data, runs the same strategy with and without them, and puts every cost and assumption next to the result.

**Live app: [undertow-1im.pages.dev](https://undertow-1im.pages.dev)** (runs entirely in your browser; the first load downloads about 6.5 MB of pool history).

Built for the [Long Tail hackathon](https://superteam.fun/earn/hackathon/long-tail) (Coingecko API × Superteam), Trading & Financial Markets track. Everything in this repository was built from 1 Dec 2026.

![Survivorship gap: a survivors-only backtest says -39.5%; with the dead tokens back in, the same rules made -81.3%](docs/screenshots/1-survivorship-gap.png)

## What we found

On 1,818 long-tail Solana pools created between January 2025 and May 2026, 1,713 (94%) are dead today. Same data, same costs, default settings, $10,000 starting capital, 1% risk per trade:

| Rule | Survivors only | Full universe (dead pools included) | Gap |
|---|---|---|---|
| Channel breakout 20/10 | −39.5% (153 trades) | −81.3% (304 trades) | 41.8 pts |
| Moving-average trend 10/30 | **+47.8%** (114 trades) | **−39.6%** (200 trades) | 87.4 pts |
| Buy the dip, RSI 14 / exit MA 10 | −8.5% (43 trades) | −19.2% (122 trades) | 10.8 pts |

The trend rule looks profitable on survivors and loses 40% once the tokens that died are back in the data. The dip-buying rule shows the mechanism most plainly: with the dead tokens included it takes almost three times as many trades, and 79 of its 122 trades were in tokens that later died. Many of the dips it bought were the start of the end.

The gap is not an artefact of one setting. The app's robustness sweep reruns the comparison over a grid of entry/exit settings with everything else unchanged: survivors-only looks better in **9 of 9** breakout settings (median gap 31.7 pts, smallest 26.0), **9 of 9** trend settings (median gap 29.6 pts, smallest 17.2) and **9 of 9** dip settings (median gap 12.5 pts, smallest 5.1). On survivors, the trend rule is profitable in 5 of 9 settings, up to +132.6%; on the full universe, in none.

![Robustness sweep for the trend rule: survivors-only (amber) beats the full universe (purple) in all nine settings](docs/screenshots/3-robustness-sweep.png)

Buying each of the 809 tokens on the first day it became tradable under the default rules (pool at least 7 days old, 7-day average volume of $50,000 or more) and holding to the end gives a median outcome of −100%.

These are historical results on one sample of pools; they say nothing about future returns, and Undertow is a research tool, not financial advice. Every number above can be reproduced in the app, and changed: all settings are editable.

![Equity curves: survivors only (amber) vs full universe (purple)](docs/screenshots/2-equity.png)

## What it does

- **Survivorship gap.** Runs your rules twice, on the full universe and on survivors only, and shows the difference in one number.
- **Honest execution.** Signal at the daily close, fill at the next open. Pool fee plus square-root price impact on every fill, orders capped at a share of the 7-day volume, stops checked within the day with gaps filled at the open.
- **Dead pools stay dead.** A pool whose 30-day volume falls below a threshold can't be traded: positions in it are valued at 0 and written off if still held at the end ("stuck").
- **If you had bought everything.** The fate of every token bought on its first eligible day: how many died, the median and the average outcome.
- **Robustness sweep.** One click reruns the comparison for every entry/exit setting in a grid (18 backtests, in the worker) and plots survivors-only against the full universe for each, so you can see whether the gap holds beyond the settings you picked.
- **Your own wallet.** Connect Phantom or paste any Solana address: Undertow shows which of your tokens are still trading and which are dead, and can backtest only those. Read-only.
- **Everything adjustable in the browser.** Strategy (channel breakout, moving-average trend, or buying RSI dips), sizing, costs, universe filters and the test window. Backtests run in a Web Worker, so the page stays responsive, and the settings live in the URL, so a link reopens the same backtest (for example `#strategy=trend&risk=2`).

![Strategy stats and the fate of every token](docs/screenshots/4-stats-and-fate.png)

## How the Coingecko API is used

All market data comes from the Coingecko on-chain API for the `solana` network:

| Endpoint | Used for |
|---|---|
| `GET /onchain/pools/megafilter` (`networks=solana`, `pool_created_hour_min/max`, `sort=pool_created_at_desc`, `include=base_token,dex`) | The universe. For each day of the chosen period, the last pools created that day, chosen by creation time only, whether they later lived or died. Nothing is filtered on today's liquidity, volume or listing status, which would bring survivorship bias back in. |
| `GET /onchain/networks/solana/pools/{address}/ohlcv/day` (`include_empty_intervals=true`, paged with `before_timestamp`) | Daily OHLCV in USD for every pool. Empty days have zero volume, which is how the engine knows a pool can't be traded. |
| `GET /onchain/networks/solana/tokens/multi/{addresses}` | Token names, to recognise tokenized stocks and other non-long-tail assets that a symbol alone doesn't give away. |
| `GET /onchain/networks/solana/dexes/{dex}/pools` (`sort=h24_volume_usd_desc`) | The deliberately biased comparison set: today's biggest pools only. |

Two filters keep the universe about the long tail, and both look only at the past, never at how a token ended: a pool must have reached $10,000 of 7-day average volume at some point in its own history (otherwise no strategy could have traded it), and stablecoins, staked SOL, wrapped majors, tokenized stocks and tokens pegged near $1 or with unusually calm early prices are left out (`src/engine/universe.ts`). The app lists what it left out under Assumptions.

## How Solana is used

The product is built on Solana on-chain data: Raydium, Orca, Meteora and pump.fun pools, their creation times and their daily trading history. The cost model uses each pool's own traded volume to size price impact.

The wallet check reads a Solana address's SPL Token and Token-2022 accounts with `getTokenAccountsByOwner` (connect Phantom or paste any address; no signature, no transaction) and matches the mints against the data set. Public Solana RPC endpoints refuse requests from web pages, so the app sends this one call through a small read-only relay (`server/rpc-proxy.ts`, served at `/api/rpc` by the dev server) that forwards that single method and nothing else. Set `VITE_SOLANA_RPC` to use your own RPC endpoint instead.

## Run it

Requirements: Node 24 (or 22.18+, which runs the TypeScript helpers the fetch script imports) and a Coingecko API key: the hackathon's Analyst access or any Pro plan, for megafilter and full history.

```bash
npm install
cp .env.example .env            # put your key in .env; it is gitignored
npm run fetch-data -- --universe megafilter --created-from 2025-01-01 --created-to 2026-06-01 \
  --window-days 1 --per-window 6 --min-peak-adv 10000 --since 2025-01-01 \
  --out solana-2025 --title "Solana pools created Jan 2025 to May 2026 (incl. dead)"
npm run dev                     # http://localhost:5173
```

The full fetch makes about 14,000 API calls (a few percent of the Analyst plan's monthly credit) and takes about 40 minutes. The data is not in the repository: Coingecko data is fetched with your own key, and the files stay in `public/data/` (gitignored). Without a key, `fetch-data` falls back to the GeckoTerminal public API (last 180 days, `top` universe only), enough to try the app:

```bash
npm run fetch-data -- --universe top --dexes raydium,orca,meteora --pools 60 --out dev-top --title "Dev: today's top pools (survivor-biased)"
```

```bash
npm test        # engine, data format, universe filter, worker engine, pager and RPC relay tests
npm run check   # type check
npm run build   # static site in dist/, data included; see Deploy for the wallet relay
```

## Deploy (Cloudflare Pages)

The site is static (`dist/`, with the data files copied from `public/data/`) plus one Pages Function, `functions/api/rpc.ts`, the read-only wallet relay.

```bash
npx wrangler login
npx wrangler pages secret put SOLANA_RPC_URL --project-name undertow   # an RPC URL that accepts server requests
npm run preview:pages   # the built site with the function, locally (put SOLANA_RPC_URL in .dev.vars)
npm run deploy          # build and upload to <project>.pages.dev
```

`SOLANA_RPC_URL` is needed because the public Solana endpoint refuses every request that comes from a Cloudflare Worker. Any provider works (a free tier is enough: one call per wallet check); the URL may contain a key, which stays on the server. The largest data file (about 23 MiB) is under the 25 MiB per-file limit of Pages and is served compressed (about 6.5 MB).

## Project layout

- `src/engine/` — the backtester, framework-free TypeScript: `backtest.ts` (portfolio engine, per-pool indicator cache), `strategies.ts`, `indicators.ts`, `metrics.ts` (metrics, survivor-only comparison, buy-and-hold fate), `sweep.ts` (robustness grid), `universe.ts` (what counts as long tail), `data.ts` (compact file format).
- `src/app/` — the web app, no framework: `main.ts` (page), `worker.ts` + `compute.ts` (data and backtests in a Web Worker), `chart.ts` (SVG charts), `pager.ts` (table pagination), `wallet.ts` (read-only wallet check).
- `server/rpc-proxy.ts` — the read-only Solana RPC relay; `vite.config.ts` mounts it for `dev` and `preview`, and `functions/api/rpc.ts` serves it on Cloudflare Pages.
- `scripts/fetch-data.mjs` — builds `public/data/*.json` from the API (`--repack` and `--enrich` maintain existing files); `scripts/screenshots.mjs` — takes the screenshots in `docs/screenshots/` from a running dev server.
- `tests/` — Vitest.

## Limits

- Daily candles only. Intraday stops are assumed to fill at the stop price unless the day opens below it.
- The impact model is a standard square-root approximation driven by traded volume, not a simulation of each pool's curve or order book.
- The pool fee defaults to a single value (0.25%) unless a pool carries its own.
- Days a pool didn't trade are filled with flat, zero-volume candles (the API leaves some of them out at page boundaries), so volume averages always cover calendar days.
- The long-tail filter never looks at whether a token died, but two of its checks use later data: early volatility over a token's first 60 traded days, and whether its price sat near $1 over its whole history. A calm or dollar-pegged token can therefore be left out before those days have happened.
- The universe is a sample: of the last six pools created each day, the ones that ever reached $10,000 of 7-day average volume. A different sample gives different numbers; the app shows exactly which pools were used.
- Past results, even honest ones, are not a forecast. This is a research tool, not financial advice.

On-chain data powered by [CoinGecko API](https://www.coingecko.com/en/api). Undertow is an independent project, not affiliated with or endorsed by CoinGecko.

Code licensed under the [MIT License](LICENSE).

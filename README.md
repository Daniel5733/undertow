# Undertow

**Backtest Solana DEX strategies on every pool, including the ones that died.**

Most token backtests start from the tokens you can see today. On Solana that is a small, lucky minority: most pools that ever traded have since gone to zero volume. A strategy tested only on survivors looks far better than it would have been in real time. Undertow keeps the dead pools in the data, shows the same strategy with and without them, and puts every cost and assumption next to the result.

Built for the [Long Tail hackathon](https://superteam.fun/earn/hackathon/long-tail) (Coingecko API × Superteam), Trading & Financial Markets track. Everything in this repository was built from 1 Dec 2026.

## What it does

- **Survivorship gap.** Runs your rules twice, on the full universe and on survivors only, and shows the difference in one number.
- **Honest execution.** Signal at the daily close, fill at the next open. Pool fee plus square-root price impact on every fill, orders capped at a share of the 7-day volume, stops checked within the day with gaps filled at the open.
- **Dead pools stay dead.** A pool whose 30-day volume falls below a threshold can't be traded: positions in it are valued at 0 and written off if still held at the end ("stuck").
- **If you had bought everything.** The fate of every token bought on its first eligible day: how many died, the median and the average outcome.
- **Everything adjustable in the browser.** Strategy (channel breakout or moving-average trend), sizing, costs, universe filters and the test window. Results update as you type.

## How the Coingecko API is used

All market data comes from the Coingecko onchain API for the `solana` network:

| Endpoint | Used for |
|---|---|
| `GET /onchain/pools/megafilter` (`networks=solana`, `pool_created_hour_min/max`, `sort=pool_created_at_desc`) | The universe: every pool created in each week of the chosen period, in creation order, whether it later lived or died. No filter on today's liquidity, volume or listing status, which would bring survivorship bias back in. |
| `GET /onchain/networks/solana/pools/{address}/ohlcv/day` (`include_empty_intervals=true`, paged with `before_timestamp`) | Daily OHLCV in USD for every pool, from 2021. Empty days have zero volume, which is how the engine knows a pool can't be traded. |
| `GET /onchain/networks/solana/pools` (`sort=h24_volume_usd_desc`) | The deliberately biased comparison set: today's biggest pools only. |

## How Solana is used

The whole product is built on Solana onchain data: Raydium, Orca, Meteora and pump.fun pools, their creation times and their daily trading history. The cost model uses each pool's own traded volume to size price impact.

The wallet check reads a Solana address's SPL Token and Token-2022 accounts with `getTokenAccountsByOwner` (connect Phantom or paste any address; read-only, no signature, no transaction) and matches the mints against the data set, so you can see which of your tokens are dead and backtest only those. Public Solana RPC endpoints refuse requests from web pages, so the app sends this one call through a tiny read-only relay (`server/rpc-proxy.ts`, served at `/api/rpc` by the dev server) that forwards that single method and nothing else. Set `VITE_SOLANA_RPC` to use your own RPC endpoint instead.

## Run it

Requirements: Node 20+ and a Coingecko API key (the hackathon's Analyst access, or any Pro plan, for megafilter and history back to 2021).

```bash
npm install
cp .env.example .env            # put your key in .env; it is gitignored
npm run fetch-data -- --universe megafilter --created-from 2024-01-01 --created-to 2025-07-01 --per-window 40 --out all-pools
npm run fetch-data -- --universe top --pools 60 --out top-pools
npm run dev                     # http://localhost:5173
```

Without a key, `fetch-data` falls back to the GeckoTerminal public API (last 180 days only, `top` universe only), which is enough to try the app.

```bash
npm test        # engine tests: no look-ahead, next-open fills, gaps, liquidity cap, costs, dead pools, survivorship
npm run check   # type check
npm run build   # static site in dist/ (copy public/data along with it)
```

## Project layout

- `src/engine/` — the backtester, framework-free TypeScript: `backtest.ts` (portfolio engine), `strategies.ts`, `indicators.ts`, `metrics.ts` (metrics, survivor-only comparison, buy-and-hold fate).
- `src/engine/universe.ts` — what counts as long tail (stablecoins, wrapped majors, tokenized stocks, pegged or too-calm tokens are left out, judged on identity and early prices only); `data.ts` — compact file format.
- `src/app/` — the web app (no framework): `main.ts` (page), `worker.ts` + `compute.ts` (data and backtests in a Web Worker, so the page never freezes), `chart.ts` (SVG charts), `wallet.ts` (read-only Solana wallet check).
- `scripts/fetch-data.mjs` — builds `public/data/*.json` from the API (`--repack` and `--enrich` maintain existing files).
- `docs/demo-video.md` — script for the demo video.
- `tests/` — Vitest.

## Limits

- Daily candles only. Intraday stops are assumed to fill at the stop price unless the day opens below it.
- The impact model is a standard square-root approximation driven by traded volume, not a simulation of each pool's curve or order book.
- The pool fee defaults to a single value (0.25%) unless a pool carries its own.
- Past results, even honest ones, are not a forecast. This is a research tool, not financial advice.

On-chain data powered by [CoinGecko API](https://www.coingecko.com/en/api). Undertow is an independent project, not affiliated with or endorsed by CoinGecko.

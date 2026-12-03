// Builds public/data/dataset.json from Coingecko onchain data (Solana pools + daily OHLCV).
//
//   npm run fetch-data -- --universe megafilter --created-from 2025-01-01 --created-to 2026-03-01 --window-days 1 --per-window 6 --min-peak-adv 10000
//   npm run fetch-data -- --universe top --pools 60          (biased on purpose: today's biggest pools only)
//
// Provider comes from the environment (.env, never committed):
//   COINGECKO_API_KEY=...   COINGECKO_PLAN=pro|demo     -> Coingecko API (pro needed for megafilter + full history)
//   no key                                              -> GeckoTerminal public API, for local development only
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { pack, peakAdv7, unpack } from "../src/engine/data.ts";
import { exclusionReason, identityReason } from "../src/engine/universe.ts";

const DAY = 86_400;
const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith("--") ? [...acc, [a.slice(2), all[i + 1]?.startsWith("--") ? "true" : all[i + 1] ?? "true"]] : acc), []),
);
const key = process.env.COINGECKO_API_KEY;
const plan = process.env.COINGECKO_PLAN ?? "pro";
const provider = key
  ? plan === "demo"
    ? { name: "Coingecko API (Demo)", base: "https://api.coingecko.com/api/v3/onchain", headers: { "x-cg-demo-api-key": key }, gapMs: 2_100 }
    : { name: "Coingecko API (Pro)", base: "https://pro-api.coingecko.com/api/v3/onchain", headers: { "x-cg-pro-api-key": key }, gapMs: 130 }
  : { name: "GeckoTerminal public API (development only)", base: "https://api.geckoterminal.com/api/v2", headers: {}, gapMs: 2_100 };

let last = 0;
async function get(path, params = {}) {
  const url = new URL(provider.base + path);
  for (const [k, v] of Object.entries(params)) if (v !== undefined) url.searchParams.set(k, String(v));
  for (let attempt = 0; attempt < 5; attempt++) {
    const wait = last + provider.gapMs - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    last = Date.now();
    const res = await fetch(url, { headers: { accept: "application/json", ...provider.headers } });
    if (res.status === 429 || res.status >= 500) { await new Promise((r) => setTimeout(r, 5_000 * (attempt + 1))); continue; }
    if (!res.ok) {
      const err = new Error(`${res.status} ${url.pathname}: ${(await res.text()).slice(0, 200)}`);
      err.status = res.status;
      throw err;
    }
    return res.json();
  }
  throw new Error(`gave up on ${url.pathname}`);
}

const tokenSymbols = (json) => {
  const m = new Map();
  for (const x of json.included ?? []) if (x.type === "token") m.set(x.id, x.attributes);
  return m;
};

function toPool(d, tokens) {
  const a = d.attributes;
  const baseId = d.relationships?.base_token?.data?.id;
  const base = tokens.get(baseId);
  return {
    address: a.address,
    name: a.name,
    dex: d.relationships?.dex?.data?.id ?? "",
    baseSymbol: base?.symbol ?? a.name.split(" / ")[0],
    baseName: base?.name ?? "",
    baseAddress: base?.address ?? baseId?.replace(/^solana_/, "") ?? "",
    createdAt: Math.floor(Date.parse(a.pool_created_at) / 1000),
    bars: [],
  };
}

/** One pool per token (the first one seen); stablecoins, majors and tokenized stocks skipped (src/engine/universe.ts). */
function addUnique(list, seen, pool) {
  if (identityReason(pool.baseSymbol, pool.baseName) || seen.has(pool.baseAddress)) return false;
  seen.add(pool.baseAddress);
  list.push(pool);
  return true;
}

// Today's most traded pools, optionally per DEX (round-robin so no single DEX dominates).
async function universeTop(n, dexes) {
  const pools = [];
  const seen = new Set();
  const sources = dexes ? dexes.split(",").map((d) => `/networks/solana/dexes/${d}/pools`) : ["/networks/solana/pools"];
  for (let page = 1; pools.length < n && page <= 10; page++) {
    let any = false;
    for (const path of sources) {
      const json = await get(path, { page, include: "base_token,dex", sort: "h24_volume_usd_desc" });
      const tokens = tokenSymbols(json);
      for (const d of json.data ?? []) { any = true; if (pools.length < n) addUnique(pools, seen, toPool(d, tokens)); }
    }
    if (!any) break;
  }
  return pools;
}

// The last `perWindow` pools created in each window (picked by creation time only), whatever happened to them afterwards.
async function universeMegafilter(from, to, perWindow, windowDays) {
  if (!key || plan === "demo") throw new Error("megafilter needs a Coingecko Pro/Analyst key (COINGECKO_API_KEY, COINGECKO_PLAN=pro)");
  const now = Date.now() / 1000;
  const pools = new Map();
  const seen = new Set();
  for (let w = from; w < to; w += windowDays * DAY) {
    const ageMax = Math.floor((now - w) / 3600);
    const ageMin = Math.floor((now - Math.min(w + windowDays * DAY, to)) / 3600);
    let got = 0;
    for (let page = 1; got < perWindow && page <= 10; page++) {
      const json = await get("/pools/megafilter", {
        networks: "solana", page, sort: "pool_created_at_desc", include: "base_token,dex",
        pool_created_hour_min: ageMin, pool_created_hour_max: ageMax,
      });
      if (!json.data?.length) break;
      const tokens = tokenSymbols(json);
      for (const d of json.data) {
        if (got >= perWindow) break;
        const list = [];
        if (addUnique(list, seen, toPool(d, tokens))) { pools.set(list[0].address, list[0]); got++; }
      }
    }
    process.stdout.write(`window ${new Date(w * 1000).toISOString().slice(0, 10)}: ${got} pools\n`);
  }
  return [...pools.values()];
}

async function ohlcv(pool, since) {
  const rows = new Map();
  let before;
  for (let i = 0; i < 12; i++) {
    let json;
    try {
      json = await get(`/networks/solana/pools/${pool.address}/ohlcv/day`, {
        aggregate: 1, limit: 1000, currency: "usd", token: "base", include_empty_intervals: true, before_timestamp: before,
      });
    } catch (e) {
      if (e.status === 401 && rows.size) break; // plan's history limit reached: keep what we have
      throw e;
    }
    const list = json.data?.attributes?.ohlcv_list ?? [];
    if (!list.length) break;
    for (const [t, o, h, l, c, v] of list) rows.set(t, { t, o, h, l, c, v });
    const oldest = Math.min(...list.map((x) => x[0]));
    if (oldest <= Math.max(pool.createdAt, since) || list.length < 2) break;
    before = oldest - 1;
  }
  return [...rows.values()].filter((b) => b.t >= since && b.o > 0 && b.c > 0).sort((a, b) => a.t - b.t);
}

// --repack <out>: rewrite an existing data file in the current compact format (no API calls).
if (args.repack) {
  const file = `public/data/${args.repack}.json`;
  const before = (await readFile(file)).length;
  await writeFile(file, JSON.stringify(pack(unpack(JSON.parse(await readFile(file, "utf8"))))));
  const after = (await readFile(file)).length;
  process.stdout.write(`${file}: ${(before / 1e6).toFixed(1)} MB -> ${(after / 1e6).toFixed(1)} MB\n`);
  process.exit(0);
}

// --enrich <out>: add token names to an existing data file (older files lack them) and drop pools that
// turn out not to be long tail, e.g. tokenized stocks that only their name gives away.
if (args.enrich) {
  const file = `public/data/${args.enrich}.json`;
  const ds = unpack(JSON.parse(await readFile(file, "utf8")));
  for (let i = 0; i < ds.pools.length; i += 30) {
    const batch = ds.pools.slice(i, i + 30);
    const json = await get(`/networks/solana/tokens/multi/${batch.map((p) => p.baseAddress).join(",")}`);
    const names = new Map((json.data ?? []).map((t) => [t.attributes.address, t.attributes.name]));
    for (const p of batch) p.baseName = names.get(p.baseAddress) ?? p.baseName ?? "";
    process.stdout.write(`\rnames ${Math.min(i + 30, ds.pools.length)}/${ds.pools.length}`);
  }
  const before = ds.pools.length;
  ds.pools = ds.pools.filter((p) => !exclusionReason(p));
  await writeFile(file, JSON.stringify(pack(ds)));
  const indexFile = "public/data/index.json";
  const index = JSON.parse(await readFile(indexFile, "utf8"));
  for (const e of index) if (e.file === `${args.enrich}.json`) e.pools = ds.pools.length;
  await writeFile(indexFile, JSON.stringify(index, null, 2));
  process.stdout.write(`\n${file}: ${before - ds.pools.length} pools were not long tail, ${ds.pools.length} kept\n`);
  process.exit(0);
}

const mode = args.universe ?? "top";
const since = Math.floor(Date.parse(args.since ?? "2021-09-01") / 1000);
let pools;
let universe;
if (mode === "megafilter") {
  const from = Math.floor(Date.parse(args["created-from"]) / 1000);
  const to = Math.floor(Date.parse(args["created-to"]) / 1000);
  const per = Number(args["per-window"] ?? 40);
  const wd = Number(args["window-days"] ?? 7);
  pools = await universeMegafilter(from, to, per, wd);
  const every = wd === 1 ? "day" : `${wd} days`;
  universe = `Solana pools created ${args["created-from"]} to ${args["created-to"]}: the last ${per} created every ${every} (picked by creation time only), kept whether they lived or died (Coingecko megafilter).`;
} else {
  pools = await universeTop(Number(args.pools ?? 60), args.dexes);
  universe = `Today's {N} largest long-tail Solana pools. SURVIVOR-BIASED on purpose: use it to see how much a survivor-only universe flatters a strategy.`;
}

// Pools that never reached --min-peak-adv (judged on their own past volume, not on today's state) are
// dropped: no strategy could have traded them, and they would only bloat the file.
const minPeak = Number(args["min-peak-adv"] ?? 0);
if (minPeak > 0) universe += ` Pools whose 7-day average volume never reached $${minPeak.toLocaleString("en-US")} are left out (judged on their own history).`;
let n = 0;
let thin = 0;
for (const p of pools) {
  try {
    p.bars = await ohlcv(p, since);
  } catch (e) {
    process.stdout.write(`  skip ${p.name}: ${e.message}\n`);
  }
  if (minPeak > 0 && p.bars.length && peakAdv7(p.bars) < minPeak) { p.bars = []; thin++; }
  process.stdout.write(`\r${++n}/${pools.length} ${p.name.padEnd(30).slice(0, 30)} ${p.bars.length} days   `);
}
if (thin) process.stdout.write(`\n${thin} pools never reached the volume floor\n`);
const notLongTail = pools.filter((p) => p.bars.length && exclusionReason(p)).length;
if (notLongTail) process.stdout.write(`${notLongTail} pools were not long tail (pegged or too calm)\n`);
const kept = pools.filter((p) => p.bars.length >= 10 && !exclusionReason(p));
universe = universe.replace("{N}", String(kept.length));
const ts = kept.flatMap((p) => [p.bars[0].t, p.bars[p.bars.length - 1].t]);
const dataset = {
  network: "solana",
  generatedAt: new Date().toISOString(),
  source: provider.name,
  universe,
  start: Math.min(...ts),
  end: Math.max(...ts),
  pools: kept,
};
await mkdir("public/data", { recursive: true });
const file = `public/data/${args.out ?? "dataset"}.json`;
await writeFile(file, JSON.stringify(pack(dataset)));
// index.json lists the datasets the app can load.
const indexFile = "public/data/index.json";
let index = [];
try { index = JSON.parse(await readFile(indexFile, "utf8")); } catch {}
const entry = { file: `${args.out ?? "dataset"}.json`, title: args.title ?? (mode === "megafilter" ? "All pools created (incl. dead)" : "Today's top pools (survivor-biased)"), universe, source: provider.name, pools: kept.length };
index = [entry, ...index.filter((x) => x.file !== entry.file)];
await writeFile(indexFile, JSON.stringify(index, null, 2));
process.stdout.write(`\nwrote ${file}: ${kept.length} pools, ${kept.reduce((s, p) => s + p.bars.length, 0)} daily candles\n`);

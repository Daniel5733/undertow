import { dumbbellChart, lineChart } from "./chart";
import { summarize, type SweepRow } from "../engine/sweep";
import { connectPhantom, holdings, isAddress } from "./wallet";
import { drawdown, type Comparison, type Metrics } from "../engine/metrics";
import { STRATEGIES } from "../engine/strategies";
import type { Result, RunConfig, StrategyId, Trade } from "../engine/types";
import { clampPage, pageItems } from "./pager";
import type { DatasetMeta, Request, Response, WalletRow } from "./compute";

// The data set and every backtest live in a Web Worker so the page never freezes.
const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
let seq = 0;
const waiting = new Map<number, (r: Response) => void>();
let latestRun = 0;
let latestRunCfg: RunConfig | null = null;

type Ask = Request extends infer R ? (R extends { id: number } ? Omit<R, "id"> : never) : never;
function ask(req: Ask): Promise<Response> {
  const id = ++seq;
  return new Promise((resolve) => {
    waiting.set(id, resolve);
    worker.postMessage({ ...req, id } as Request);
  });
}

worker.onmessage = (ev: MessageEvent<Response>) => {
  const r = ev.data;
  const w = waiting.get(r.id);
  if (w) { waiting.delete(r.id); w(r); return; }
  if (r.id === latestSweep) return onSweep(r);
  if (r.id !== latestRun) return; // an older run finished after a newer one was asked for
  document.body.classList.remove("busy");
  if (r.type === "result") {
    const t = performance.now();
    show(r.comparison, latestRunCfg!);
    document.body.dataset.timing = `engine ${r.ms} ms, draw ${Math.round(performance.now() - t)} ms`;
  }
  else if (r.type === "error") $("gap").replaceChildren(el("p", { class: "verdict", text: r.message }));
};

interface IndexEntry { file: string; title: string; universe: string; source: string; pools: number }

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const pct = (v: number, d = 1) => (Number.isFinite(v) ? `${v > 0 ? "+" : ""}${(v * 100).toFixed(d)}%` : "—");
const usd = (v: number) => `$${Math.round(v).toLocaleString("en-US")}`;
const num = (v: number, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : "∞");
const date = (t: number | null) => (t == null ? "—" : new Date(t * 1000).toISOString().slice(0, 10));
const el = (tag: string, props: Record<string, string> = {}, ...kids: (Node | string | null)[]) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) k === "text" ? (e.textContent = v) : e.setAttribute(k, v);
  for (const k of kids) if (k != null) e.append(k);
  return e;
};

// Settings: one definition drives the form, the run config and the assumptions panel.
type Field = { key: string; label: string; group: string; value: number | string; step?: number; min?: number; kind?: "select" | "date"; options?: [string, string][]; hint?: string; scale?: number };
const FIELDS: Field[] = [
  { key: "strategy", label: "Rule", group: "Strategy", value: "breakout", kind: "select", options: Object.entries(STRATEGIES).map(([k, s]) => [k, s.name]) },
  { key: "entry", label: "Entry channel (days)", group: "Strategy", value: 20, step: 1, min: 2 },
  { key: "exit", label: "Exit channel (days)", group: "Strategy", value: 10, step: 1, min: 2 },
  { key: "atrStop", label: "Initial stop (ATRs)", group: "Strategy", value: 2, step: 0.5, min: 0.5 },
  { key: "risk", label: "Risk per trade (%)", group: "Sizing", value: 1, step: 0.25, min: 0.1, scale: 0.01 },
  { key: "maxPositions", label: "Max positions", group: "Sizing", value: 8, step: 1, min: 1 },
  { key: "capital", label: "Starting capital ($)", group: "Sizing", value: 10_000, step: 1000, min: 100 },
  { key: "fee", label: "Pool fee per side (%)", group: "Costs", value: 0.25, step: 0.05, min: 0, scale: 0.01, hint: "Used when the pool's own fee is unknown." },
  { key: "impact", label: "Impact coefficient", group: "Costs", value: 0.1, step: 0.01, min: 0, hint: "Price impact = coefficient × √(order ÷ 7-day avg volume)." },
  { key: "maxParticipation", label: "Max order (% of daily volume)", group: "Costs", value: 2, step: 0.5, min: 0.1, scale: 0.01 },
  { key: "minAgeDays", label: "Min pool age (days)", group: "Universe", value: 7, step: 1, min: 0 },
  { key: "minAdvUsd", label: "Min 7-day avg volume ($)", group: "Universe", value: 50_000, step: 10_000, min: 0 },
  { key: "deadAdvUsd", label: "Dead below ($/day, 30d avg)", group: "Universe", value: 1_000, step: 500, min: 0, hint: "A pool trading less than this is dead: positions in it can't be sold and are valued at 0." },
  { key: "from", label: "Start", group: "Window", value: "", kind: "date" },
  { key: "to", label: "End", group: "Window", value: "", kind: "date" },
];

const state: Record<string, number | string> = Object.fromEntries(FIELDS.map((f) => [f.key, f.value]));
let meta: DatasetMeta | null = null;

function summarizeExcluded(): string {
  const by = new Map<string, string[]>();
  for (const e of meta!.excluded) by.set(e.reason, [...(by.get(e.reason) ?? []), e.symbol]);
  return [...by].map(([reason, syms]) => `${reason} (${syms.slice(0, 6).join(", ")}${syms.length > 6 ? ` +${syms.length - 6}` : ""})`).join("; ");
}
let index: IndexEntry[] = [];

function config(): RunConfig {
  const n = (k: string) => Number(state[k]) * (FIELDS.find((f) => f.key === k)!.scale ?? 1);
  const t = (k: string) => (state[k] ? Date.parse(String(state[k])) / 1000 : undefined);
  return {
    capital: n("capital"), risk: n("risk"), maxPositions: n("maxPositions"),
    strategy: { id: state.strategy as StrategyId, entry: n("entry"), exit: n("exit"), atrStop: n("atrStop") },
    costs: { fee: n("fee"), impact: n("impact"), maxParticipation: n("maxParticipation") },
    universe: { minAgeDays: n("minAgeDays"), minAdvUsd: n("minAdvUsd") },
    deadAdvUsd: n("deadAdvUsd"), from: t("from"), to: t("to"),
  };
}

function buildControls() {
  const root = $("controls");
  // On narrow screens the settings start collapsed so the result is the first thing on screen.
  const toggle = el("button", { type: "button", class: "controls-toggle", "aria-expanded": "false", "aria-controls": "controls", text: "Backtest settings" });
  toggle.addEventListener("click", () => {
    const open = root.classList.toggle("open");
    toggle.setAttribute("aria-expanded", String(open));
  });
  root.append(toggle);
  const groups = new Map<string, HTMLElement>();
  for (const f of FIELDS) {
    if (!groups.has(f.group)) {
      const fs = el("fieldset", {}, el("legend", { text: f.group }));
      groups.set(f.group, fs);
      root.append(fs);
    }
    const id = `f-${f.key}`;
    let input: HTMLInputElement | HTMLSelectElement;
    if (f.kind === "select") {
      input = el("select", { id }) as HTMLSelectElement;
      for (const [v, label] of f.options!) input.append(el("option", { value: v, text: label }));
    } else {
      input = el("input", { id, type: f.kind === "date" ? "date" : "number", inputmode: "decimal" }) as HTMLInputElement;
      if (f.step != null) input.step = String(f.step);
      if (f.min != null) input.min = String(f.min);
    }
    input.value = String(state[f.key]);
    input.addEventListener("input", () => {
      state[f.key] = input.value;
      if (f.key === "strategy") applyStrategyDefaults();
      schedule();
    });
    const label = el("label", { for: id, id: `l-${f.key}`, text: f.label });
    groups.get(f.group)!.append(el("div", { class: f.kind === "select" || f.kind === "date" ? "field wide" : "field" }, label, input));
    if (f.hint) groups.get(f.group)!.append(el("p", { class: "hint", text: f.hint }));
  }
}

function applyStrategyDefaults() {
  const s = STRATEGIES[state.strategy as StrategyId];
  for (const k of ["entry", "exit", "atrStop"] as const) {
    state[k] = s.defaults[k];
    ($(`f-${k}`) as HTMLInputElement).value = String(s.defaults[k]);
  }
  $("l-entry").textContent = s.entryLabel;
  $("l-exit").textContent = s.exitLabel;
}

// Settings live in the URL hash (only what differs from the defaults), so a link reopens the same backtest:
// #strategy=trend&risk=2&data=solana-2025.json. `theme=dark|light` is read but never written.
const defaultValue = (key: string) => {
  if (key === "entry" || key === "exit" || key === "atrStop") return STRATEGIES[state.strategy as StrategyId].defaults[key];
  return FIELDS.find((f) => f.key === key)!.value;
};

function readHash(): { dataset: string | null; theme: string | null } {
  const q = new URLSearchParams(location.hash.slice(1));
  const s = q.get("strategy");
  if (s && s in STRATEGIES) { state.strategy = s; ($("f-strategy") as HTMLSelectElement).value = s; applyStrategyDefaults(); }
  for (const f of FIELDS) {
    const v = q.get(f.key);
    if (v == null || f.key === "strategy") continue;
    if (f.kind === "date" ? !/^\d{4}-\d{2}-\d{2}$/.test(v) : !Number.isFinite(Number(v))) continue;
    state[f.key] = v;
    ($(`f-${f.key}`) as HTMLInputElement).value = v;
  }
  return { dataset: q.get("data"), theme: q.get("theme") };
}

function writeHash() {
  const q = new URLSearchParams();
  for (const f of FIELDS) {
    const v = state[f.key];
    if (String(v) !== String(defaultValue(f.key)) && v !== "") q.set(f.key, String(v));
  }
  const ds = ($("dataset") as HTMLSelectElement).value;
  if (ds && index.length && ds !== index[0].file) q.set("data", ds);
  const hash = q.toString();
  history.replaceState(null, "", hash ? `#${hash}` : location.pathname + location.search);
}

let timer: number | undefined;
function schedule() {
  clearTimeout(timer);
  document.body.classList.add("busy");
  writeHash();
  markSweepStale();
  timer = window.setTimeout(render, 60);
}

/** Align a result's equity to a shared calendar, carrying the last value forward. */
function align(days: number[], r: Result): (number | null)[] {
  const m = new Map(r.days.map((d, i) => [d, r.equity[i]]));
  let last: number | null = null;
  return days.map((d) => (m.has(d) ? (last = m.get(d)!) : last));
}

/** Mints from the checked wallet; when set and "only my tokens" is on, the backtest runs on those pools only. */
let walletMints: Set<string> | null = null;
let onlyWallet = false;

async function checkWallet(address: string) {
  const out = $("wallet-result");
  if (!isAddress(address)) { out.replaceChildren(el("p", { class: "sub", text: "That doesn't look like a Solana address." })); return; }
  if (!meta) { out.replaceChildren(el("p", { class: "sub", text: "The data set is still loading. Try again in a moment." })); return; }
  out.replaceChildren(el("p", { class: "sub", text: "Reading token accounts…" }));
  try {
    const hs = await holdings(address.trim());
    walletMints = new Set(hs.map((h) => h.mint));
    const r = await ask({ type: "wallet", cfg: config(), holdings: hs });
    if (r.type === "error") throw new Error(r.message);
    if (r.type === "wallet") renderWallet(r.rows);
  } catch (e) {
    out.replaceChildren(el("p", { class: "sub", text: `Couldn't read the wallet: ${(e as Error).message}` }));
  }
}

let walletRows: WalletRow[] = [];
const walletPaging = { page: 1, perPage: 25 };

function renderWallet(rows: WalletRow[]) {
  walletRows = rows;
  walletPaging.page = 1;
  drawWallet();
}

function drawWallet() {
  const rows = walletRows;
  const out = $("wallet-result");
  const matched = rows.filter((r) => r.symbol).length;
  const dead = rows.filter((r) => r.status === "dead").length;
  const summary = el("p", { class: "sub", text: `${rows.length} tokens in the wallet, ${matched} of them in this data set, ${dead} of those dead.` });
  if (!rows.length) { out.replaceChildren(el("p", { class: "sub", text: "This wallet holds no SPL tokens." })); return; }
  const toggle = el("label", { class: "toggle" });
  const box = el("input", { type: "checkbox" }) as HTMLInputElement;
  box.checked = onlyWallet;
  box.disabled = matched === 0;
  box.addEventListener("change", () => { onlyWallet = box.checked; schedule(); });
  toggle.append(box, `Backtest only the ${matched} tokens from this wallet`);
  const table = el("table", {},
    el("thead", {}, el("tr", {}, ...["Token", "Balance", "Status", "Value at last close"].map((h, i) => el("th", { class: i === 1 || i === 3 ? "num" : "", text: h })))),
    el("tbody", {}, ...pageSlice(rows, walletPaging).map((r) => el("tr", {},
      el("td", {}, r.symbol ?? el("span", { class: "mono", text: `${r.mint.slice(0, 4)}…${r.mint.slice(-4)}` })),
      el("td", { class: "num", text: r.amount.toLocaleString("en-US", { maximumSignificantDigits: 6 }) }),
      el("td", {}, r.status === "dead" ? el("span", { class: "tag dead", text: "dead" }) : r.status),
      el("td", { class: "num", text: Number.isFinite(r.value) ? usd(r.value) : "—" })))));
  out.replaceChildren(summary, el("div", { class: "table-wrap" }, table), pager(walletPaging, rows.length, "tokens", drawWallet, $("wallet-card")), toggle);
}

/** Ask the worker for a backtest with the current settings; the newest answer is drawn by show(). */
function render() {
  if (!meta) return;
  document.body.classList.add("busy");
  latestRunCfg = config();
  latestRun = ++seq;
  const onlyMints = onlyWallet && walletMints ? [...walletMints] : null;
  worker.postMessage({ id: latestRun, type: "run", cfg: latestRunCfg, onlyMints } satisfies Request);
}

function show(c: Comparison, cfg: RunConfig) {
  renderGap(c, cfg);
  const days = c.all.result.days;
  const legend = $("legend-equity");
  legend.replaceChildren(
    el("span", {}, el("i", { class: "swatch", style: "background:var(--s1)" }), "Full universe (incl. dead pools)"),
    el("span", {}, el("i", { class: "swatch", style: "background:var(--s2)" }), "Survivors only"),
  );
  lineChart($("chart-equity"), {
    x: days, label: "Equity curve, full universe vs survivors only", fy: (v) => usd(v),
    series: [
      { name: "full universe", values: align(days, c.all.result), color: "var(--s1)" },
      { name: "survivors only", values: align(days, c.survivors.result), color: "var(--s2)" },
    ],
  });
  lineChart($("chart-dd"), {
    x: days, label: "Drawdown of the full-universe backtest", height: 180, includeZero: true, fy: (v) => pct(v, 0),
    series: [{ name: "drawdown", values: drawdown(c.all.result.equity), color: "var(--s1)", area: true }],
  });
  renderStats(c);
  renderFate(c);
  renderTrades(c);
  renderAssumptions(cfg);
}

function renderGap(c: Comparison, cfg: RunConfig) {
  const a = c.all.metrics, s = c.survivors.metrics;
  const gap = s.totalReturn - a.totalReturn;
  const sign = (v: number) => (v > 0 ? "pos" : v < 0 ? "neg" : "");
  const level = (cls: string, swatch: string, what: string, m: Metrics) =>
    el("div", { class: `level ${cls}` },
      el("div", { class: "what" }, el("i", { class: "swatch", style: `background:${swatch}` }), what),
      el("div", { class: `value ${sign(m.totalReturn)}`, text: pct(m.totalReturn) }),
      el("div", { class: "note", text: `${m.trades} trades, max drawdown ${pct(m.maxDrawdown)}` }));
  const wave = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  wave.setAttribute("viewBox", "0 0 400 22");
  wave.setAttribute("preserveAspectRatio", "none");
  wave.setAttribute("aria-hidden", "true");
  wave.innerHTML = `<path d="M0 11 ${Array.from({ length: 20 }, (_, i) => `Q${i * 20 + 10} ${i % 2 ? 17 : 5} ${i * 20 + 20} 11`).join(" ")}"/>`;
  const verdict = c.deadPools === 0
    ? "No pool in this data set died, so there is nothing under the surface yet. Pick a data set that includes dead pools."
    : `Leave out the ${c.deadPools} of ${c.pools} pools that died and the backtest says ${pct(s.totalReturn)}. Put them back and the same rules made ${pct(a.totalReturn)}. ${a.tradesInTokensThatDied} trades were in tokens that later died; ${a.stuck} were still held when their pool died.`;
  $("gap").replaceChildren(
    el("div", { class: "hero-head" }, el("h2", { text: "Survivorship gap" })),
    level("above", "var(--s2)", "What a survivors-only backtest shows", s),
    el("div", { class: "waterline" }, wave,
      el("span", { class: "gap-badge", text: `Gap ${gap >= 0 ? "" : "−"}${Math.abs(gap * 100).toFixed(1)} pts` })),
    level("below", "var(--s1)", "What the same rules made with the dead tokens back in", a),
    el("p", { class: "verdict" }, el("span", { text: verdict })),
  );
  void cfg;
}

function renderStats(c: Comparison) {
  const rows: [string, (m: Metrics) => string][] = [
    ["Total return", (m) => pct(m.totalReturn)],
    ["Per year (CAGR)", (m) => pct(m.cagr)],
    ["Max drawdown", (m) => pct(m.maxDrawdown)],
    ["Trades (closed)", (m) => `${m.trades} (${m.closed})`],
    ["Win rate", (m) => pct(m.winRate, 0).replace("+", "")],
    ["Average R", (m) => num(m.avgR)],
    ["Median R", (m) => num(m.medianR)],
    ["Profit factor", (m) => num(m.profitFactor)],
    ["Worst losing streak", (m) => String(m.worstLosingStreak)],
    ["Time invested", (m) => pct(m.exposure, 0).replace("+", "")],
    ["Fees + impact paid", (m) => usd(m.costsPaid)],
    ["Stuck in dead pools", (m) => String(m.stuck)],
  ];
  const t = el("table", {},
    el("thead", {}, el("tr", {}, el("th", { text: "" }), el("th", { class: "num", text: "Full universe" }), el("th", { class: "num", text: "Survivors only" }))),
    el("tbody", {}, ...rows.map(([k, f]) => el("tr", {}, el("td", { text: k }), el("td", { class: "num", text: f(c.all.metrics) }), el("td", { class: "num", text: f(c.survivors.metrics) })))));
  const note = c.all.metrics.closed < 30 ? el("p", { class: "sub", text: `Only ${c.all.metrics.closed} closed trades: too few to conclude anything.` }) : null;
  $("stats").replaceChildren(t, ...(note ? [note] : []));
}

function renderFate(c: Comparison) {
  const h = c.holdAll;
  const sorted = h.map((x) => x.ret).sort((a, b) => a - b);
  const med = sorted.length ? sorted[Math.floor(sorted.length / 2)] : NaN;
  const mean = sorted.length ? sorted.reduce((s, x) => s + x, 0) / sorted.length : NaN;
  $("fate-sub").textContent = `${h.length} tokens bought on their first eligible day, with costs, and held to the end. Dead tokens count as −100%. Median ${pct(med)} · average ${pct(mean)}.`;
  const buckets: [string, (r: number) => boolean, boolean][] = [
    ["Died (−100%)", (r) => r <= -0.999, true],
    ["−99% to −50%", (r) => r > -0.999 && r <= -0.5, true],
    ["−50% to 0%", (r) => r > -0.5 && r <= 0, true],
    ["0% to +100%", (r) => r > 0 && r <= 1, false],
    ["More than +100%", (r) => r > 1, false],
  ];
  const n = h.length || 1;
  $("fate").replaceChildren(el("div", { class: "bars" }, ...buckets.map(([label, f, bad]) => {
    const k = h.filter((x) => f(x.ret)).length;
    const fill = el("div", { class: `bar-fill${bad ? " bad" : ""}`, style: `width:${(k / n) * 100}%` });
    return el("div", { class: "bar-row", role: "img", "aria-label": `${label}: ${k} tokens` },
      el("span", { text: label }), el("div", { class: "bar-track" }, fill), el("span", { class: "num", text: String(k) }));
  })));
}

// Tables are paginated like CoinGecko's: count on the left, pages in the middle, page size on the right.
// A table's page survives reruns while it still exists.
interface Paging { page: number; perPage: number }

function pager(p: Paging, total: number, noun: string, redraw: () => void, card: HTMLElement): HTMLElement {
  const pages = Math.max(1, Math.ceil(total / p.perPage));
  const first = (p.page - 1) * p.perPage;
  const shown = Math.min(p.perPage, total - first);
  const go = (page: number) => {
    p.page = clampPage(page, pages);
    redraw();
    card.scrollIntoView({ block: "start", behavior: "smooth" });
  };
  const btn = (label: string, page: number, opts: { current?: boolean; disabled?: boolean; aria?: string } = {}) => {
    const b = el("button", { type: "button", class: `page${opts.current ? " current" : ""}`, text: label }) as HTMLButtonElement;
    if (opts.aria) b.setAttribute("aria-label", opts.aria);
    if (opts.current) b.setAttribute("aria-current", "page");
    b.disabled = !!opts.disabled;
    if (!opts.disabled && !opts.current) b.addEventListener("click", () => go(page));
    return b;
  };
  const nav = el("nav", { class: "pages", "aria-label": `${noun[0].toUpperCase()}${noun.slice(1)} pages` },
    btn("‹", p.page - 1, { disabled: p.page === 1, aria: "Previous page" }),
    ...pageItems(p.page, pages).map((n) => (n === "gap" ? el("span", { class: "page-gap", text: "…" }) : btn(String(n), n, { current: n === p.page, aria: `Page ${n}` }))),
    btn("›", p.page + 1, { disabled: p.page === pages, aria: "Next page" }));
  const size = el("select", { "aria-label": "Rows per page" }) as HTMLSelectElement;
  for (const n of [25, 50, 100]) size.append(el("option", { value: String(n), text: String(n) }));
  size.value = String(p.perPage);
  size.addEventListener("change", () => {
    const firstShown = (p.page - 1) * p.perPage; // keep the same row in view
    p.perPage = Number(size.value);
    p.page = Math.floor(firstShown / p.perPage) + 1;
    redraw();
  });
  return el("div", { class: "pager" },
    el("p", { class: "pager-info", text: `Showing ${first + 1} to ${first + shown} of ${total} ${noun}` }),
    pages > 1 ? nav : el("span"),
    total > 25 ? el("label", { class: "pager-size" }, "Rows ", size) : el("span"));
}

const pageSlice = <T>(rows: T[], p: Paging): T[] => {
  p.page = clampPage(p.page, Math.ceil(rows.length / p.perPage));
  return rows.slice((p.page - 1) * p.perPage, p.page * p.perPage);
};

let allTrades: Trade[] = [];
const tradesPaging: Paging = { page: 1, perPage: 50 };

function renderTrades(c: Comparison) {
  allTrades = [...c.all.result.trades].sort((a, b) => b.entryT - a.entryT);
  drawTrades();
}

function drawTrades() {
  const box = $("trades");
  if (!allTrades.length) { box.replaceChildren(el("p", { class: "empty", text: "No trades with these settings." })); return; }
  const trades = pageSlice(allTrades, tradesPaging);
  // [header, numeric?, hidden on narrower screens: "opt" below 1240px, "opt2" also below 720px]
  const head: [string, boolean, false | "opt" | "opt2"][] = [
    ["Token", false, false], ["Entry", false, false], ["Exit", false, false], ["Entry price", true, "opt"], ["Exit price", true, "opt"],
    ["Size", true, "opt2"], ["P&L", true, false], ["R", true, false], ["Exit reason", false, false], ["Fees + impact", true, "opt2"],
  ];
  const cls = (i: number, extra = "") => [head[i][1] ? "num" : "", head[i][2] || "", extra].filter(Boolean).join(" ");
  const table = el("table", { class: "trades" },
    el("thead", {}, el("tr", {}, ...head.map(([h], i) => el("th", { class: cls(i), text: h })))),
    el("tbody", {}, ...trades.map((t) => el("tr", {},
      el("td", { class: "token" }, t.symbol, t.diedLater ? el("span", { class: "tag dead", text: "died" }) : null),
      el("td", { text: date(t.entryT) }),
      el("td", { text: date(t.exitT) }),
      el("td", { class: cls(3), text: t.entryPrice.toPrecision(4) }),
      el("td", { class: cls(4), text: t.exitPrice == null ? "—" : t.exitPrice.toPrecision(4) }),
      el("td", { class: cls(5), text: usd(t.cost) }),
      el("td", { class: cls(6, t.pnl > 0 ? "pos" : t.pnl < 0 ? "neg" : ""), text: (t.pnl >= 0 ? "+" : "−") + usd(Math.abs(t.pnl)) }),
      el("td", { class: cls(7), text: num(t.r) }),
      el("td", { text: t.reason }),
      el("td", { class: cls(9), text: usd(t.impactPaid) }),
    ))));
  box.replaceChildren(el("div", { class: "table-wrap" }, table), pager(tradesPaging, allTrades.length, "trades", drawTrades, box.closest(".card") as HTMLElement));
}

// Robustness sweep: same comparison over a grid of entry/exit settings, computed in the worker one point
// at a time. Results stay on screen until the settings change, then they are marked as out of date.
let latestSweep = 0;
let sweepRows: SweepRow[] = [];
let sweepCfg: RunConfig | null = null;
let sweepStale = false;

function runSweep() {
  if (!meta) return;
  sweepCfg = config();
  sweepRows = [];
  sweepStale = false;
  $("sweep-card").classList.remove("stale");
  latestSweep = ++seq;
  const onlyMints = onlyWallet && walletMints ? [...walletMints] : null;
  worker.postMessage({ id: latestSweep, type: "sweep", cfg: sweepCfg, onlyMints } satisfies Request);
  ($("sweep-run") as HTMLButtonElement).disabled = true;
  $("sweep-status").textContent = "Running…";
  $("sweep-summary").textContent = "";
  drawSweep();
}

function onSweep(r: Response) {
  if (r.type === "sweep-row") {
    sweepRows.push(r.row);
    $("sweep-status").textContent = `Running… ${r.done} of ${r.total} settings`;
    drawSweep();
  } else if (r.type === "sweep-done") {
    ($("sweep-run") as HTMLButtonElement).disabled = false;
    $("sweep-run").textContent = "Run again";
    $("sweep-status").textContent = `${sweepRows.length} settings, ${sweepRows.length * 2} backtests in ${(r.ms / 1000).toFixed(1)} s.`;
    drawSweep();
  } else if (r.type === "error") {
    ($("sweep-run") as HTMLButtonElement).disabled = false;
    $("sweep-status").textContent = `The sweep stopped: ${r.message}`;
  }
}

function drawSweep() {
  const cfg = sweepCfg;
  if (!cfg) return;
  const s = STRATEGIES[cfg.strategy.id];
  const unit = s.pairLabel;
  const rows = [...sweepRows].sort((a, b) => (b.survivors.ret - b.full.ret) - (a.survivors.ret - a.full.ret));
  $("sweep-legend").hidden = rows.length === 0;
  dumbbellChart($("sweep-chart"), {
    label: `${s.name}: survivors-only vs full-universe return for each ${unit} setting`,
    nameA: "survivors only", nameB: "full universe", colorA: "var(--s2)", colorB: "var(--s1)",
    fx: (v) => pct(v, 0),
    rows: rows.map((r) => ({
      label: `${r.entry} / ${r.exit}`,
      a: r.survivors.ret,
      b: r.full.ret,
      highlight: r.entry === cfg.strategy.entry && r.exit === cfg.strategy.exit,
      tip: [`Gap ${((r.survivors.ret - r.full.ret) * 100).toFixed(1)} pts`, `Trades: ${r.survivors.trades} survivors, ${r.full.trades} full`],
    })),
  });
  if (!rows.length) return;
  const m = summarize(rows);
  const pts = (v: number) => `${(v * 100).toFixed(1)} pts`;
  $("sweep-summary").textContent = sweepStale
    ? "Settings changed since this sweep. Run it again to update it."
    : `${s.name}, ${unit} (days). Survivors-only looked better in ${m.survivorsBetter} of ${m.n} settings (median gap ${pts(m.medianGap)}, smallest ${pts(m.minGap)}). Survivors-only was profitable in ${m.survivorsPositive} of ${m.n}; the full universe in ${m.fullPositive} of ${m.n}.`;
}

function markSweepStale() {
  if (!sweepCfg || sweepStale) return;
  sweepStale = true;
  latestSweep = 0; // ignore whatever is still running
  ($("sweep-run") as HTMLButtonElement).disabled = false;
  $("sweep-run").textContent = "Run again";
  $("sweep-status").textContent = "";
  $("sweep-card").classList.add("stale");
  drawSweep();
}

function resetSweep() {
  latestSweep = 0;
  sweepRows = [];
  sweepCfg = null;
  sweepStale = false;
  ($("sweep-run") as HTMLButtonElement).disabled = false;
  $("sweep-run").textContent = "Run the sweep";
  $("sweep-status").textContent = "";
  $("sweep-summary").textContent = "";
  $("sweep-legend").hidden = true;
  $("sweep-chart").replaceChildren();
  $("sweep-card").classList.remove("stale");
}

function renderAssumptions(cfg: RunConfig) {
  const ds = meta!;
  const kv: [string, string][] = [
    ["Data", `${ds.source}, generated ${ds.generatedAt.slice(0, 10)}`],
    ["Universe", ds.universe],
    ["Not long tail", ds.excluded.length
      ? `${ds.excluded.length} pools left out: ${summarizeExcluded()}. Judged on identity and early price action only, never on how the token ended.`
      : "None left out."],
    ["Period", `${date(cfg.from ?? ds.start)} to ${date(cfg.to ?? ds.end)} (daily candles, UTC)`],
    ["Execution", "Signal at the daily close, order at the next day's open. Nothing uses data from the future."],
    ["Costs", `Pool fee ${(cfg.costs.fee * 100).toFixed(2)}% per side + price impact ${cfg.costs.impact} × √(order ÷ 7-day average volume), on every fill.`],
    ["Liquidity", `Orders capped at ${(cfg.costs.maxParticipation * 100).toFixed(1)}% of the 7-day average daily volume. Days with no volume can't be traded.`],
    ["Stops", "Checked within the day. A day that opens below the stop exits at the open, so the loss can exceed the planned risk."],
    ["Dead pools", `30-day average volume below ${usd(cfg.deadAdvUsd)}/day. Positions in a dead pool are valued at 0; still held at the end, they are written off.`],
    ["Sizing", `${(cfg.risk * 100).toFixed(2)}% of equity at risk to the initial stop, max ${cfg.maxPositions} positions, no leverage.`],
  ];
  $("assumptions").replaceChildren(el("dl", { class: "kv" }, ...kv.flatMap(([k, v]) => [el("dt", { text: k }), el("dd", { text: v })])));
}

async function loadDataset(file: string) {
  document.body.classList.add("busy");
  meta = null;
  $("gap").replaceChildren(el("p", { class: "verdict", text: "Loading the data set… The first load downloads every pool's daily candles, so it can take a few seconds." }));
  const r = await ask({ type: "load", url: new URL(`data/${file}`, location.href).href });
  if (r.type !== "loaded") {
    document.body.classList.remove("busy");
    $("gap").replaceChildren(el("p", { class: "verdict", text: r.type === "error" ? r.message : "Couldn't load the data set." }));
    return;
  }
  meta = r.meta;
  resetSweep();
  const e = index.find((x) => x.file === file);
  // Wording from CoinGecko's attribution guide (brand.coingecko.com/resources/attribution-guide).
  $("attribution").replaceChildren(...(e && /GeckoTerminal/.test(e.source)
    ? ["On-chain data provided by ", el("a", { href: "https://www.geckoterminal.com", target: "_blank", rel: "noopener", text: "GeckoTerminal" }), "."]
    : ["On-chain data powered by ", el("a", { href: "https://www.coingecko.com/en/api", target: "_blank", rel: "noopener", text: "CoinGecko API" }), "."]));
  render();
}

function setupTheme(fromLink: string | null) {
  const buttons = [...document.querySelectorAll<HTMLButtonElement>("[data-theme-choice]")];
  const apply = (choice: string, remember = true) => {
    if (choice === "auto") delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = choice;
    for (const b of buttons) b.setAttribute("aria-pressed", String(b.dataset.themeChoice === choice));
    if (!remember) return;
    try { if (choice === "auto") localStorage.removeItem("undertow-theme"); else localStorage.setItem("undertow-theme", choice); } catch { /* storage blocked: theme just won't persist */ }
  };
  // A theme in the link applies to this visit only; it doesn't overwrite the visitor's own choice.
  if (fromLink === "light" || fromLink === "dark") apply(fromLink, false);
  else apply(document.documentElement.dataset.theme ?? "auto");
  for (const b of buttons) b.addEventListener("click", () => apply(b.dataset.themeChoice!));
}

/**
 * Keeps the settings panel in view while the results scroll. The panel is taller than most screens, so a
 * plain `sticky; top` would hide its bottom. Instead its sticky offset follows the scroll, as in social
 * feeds' sidebars: scrolling down it rides along until its bottom shows, scrolling up until its top shows.
 * Any setting is a short scroll away from anywhere on the page, and the panel never needs its own scrollbar.
 */
function pinControls() {
  const panel = $("controls");
  const GAP = 16;
  let top = GAP;
  let lastY = window.scrollY;
  let queued = false;
  const update = () => {
    queued = false;
    const y = window.scrollY;
    if (getComputedStyle(panel).position !== "sticky") { lastY = y; return; } // single-column layout
    const minTop = Math.min(GAP, window.innerHeight - panel.offsetHeight - GAP); // bottom edge in view
    top = Math.min(GAP, Math.max(minTop, top - (y - lastY)));
    lastY = y;
    panel.style.top = `${Math.round(top)}px`;
  };
  const queue = () => { if (!queued) { queued = true; requestAnimationFrame(update); } };
  window.addEventListener("scroll", queue, { passive: true });
  window.addEventListener("resize", queue);
  new ResizeObserver(queue).observe(panel);
  update();
}

async function main() {
  buildControls();
  applyStrategyDefaults();
  const linked = readHash();
  setupTheme(linked.theme);
  pinControls();
  $("sweep-run").addEventListener("click", runSweep);
  // In-page link that must not replace the settings kept in the URL hash.
  $("to-assumptions").addEventListener("click", (e) => { e.preventDefault(); $("assumptions-card").scrollIntoView({ behavior: "smooth", block: "start" }); });
  $("wallet-form").addEventListener("submit", (e) => { e.preventDefault(); checkWallet($<HTMLInputElement>("wallet-address").value); });
  $("wallet-connect").addEventListener("click", async () => {
    try {
      const addr = await connectPhantom();
      $<HTMLInputElement>("wallet-address").value = addr;
      await checkWallet(addr);
    } catch (e) {
      $("wallet-result").replaceChildren(el("p", { class: "sub", text: (e as Error).message }));
    }
  });
  try {
    index = await (await fetch("data/index.json")).json();
  } catch {
    $("results").replaceChildren(el("div", { class: "card" }, el("p", { class: "empty", text: "No data yet. Run npm run fetch-data (see README)." })));
    return;
  }
  const sel = $<HTMLSelectElement>("dataset");
  for (const e of index) sel.append(el("option", { value: e.file, text: `${e.title} · ${e.pools} pools` }));
  sel.addEventListener("change", () => { writeHash(); loadDataset(sel.value); });
  const start = index.find((e) => e.file === linked.dataset) ?? index[0];
  sel.value = start.file;
  await loadDataset(start.file);
}

main();

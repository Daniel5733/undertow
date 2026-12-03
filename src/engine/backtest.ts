import { adv } from "./indicators";
import { signals, type Signals } from "./strategies";
import type { Bar, Pool, Result, RunConfig, Trade } from "./types";

const DAY = 86_400;

interface Prepared {
  pool: Pool;
  index: Map<number, number>; // day -> bar index
  sig: Signals;
  adv7: number[];
  adv30: number[];
  diedLater: boolean;
}

interface Position {
  p: Prepared;
  qty: number;
  stop: number;
  trade: Trade;
  lastClose: number;
}

/** Price impact of an order (fraction of price), square-root law on the 7-day average daily volume. */
export function impactOf(orderUsd: number, advUsd: number, coef: number): number {
  if (!(advUsd > 0)) return 0.5;
  return Math.min(coef * Math.sqrt(orderUsd / advUsd), 0.5);
}

/** A pool is dead on bar i when its trailing 30-day average volume is below `deadAdvUsd`. */
export function isDeadAt(p: { adv30: number[] }, i: number, deadAdvUsd: number): boolean {
  const a = p.adv30[i];
  return Number.isFinite(a) && a < deadAdvUsd;
}

// Per-pool caches. Index and volume averages depend only on the candles; signals on the candles and the
// strategy. The app reruns on every settings change with the same Pool objects, so this turns most reruns
// into a pure portfolio simulation. Results are read-only, never mutated by run().
const baseCache = new WeakMap<Pool, { index: Map<number, number>; adv7: number[]; adv30: number[] }>();
const sigCache = new WeakMap<Pool, { key: string; sig: Signals }>(); // last strategy only, to bound memory

function base(pool: Pool) {
  let b = baseCache.get(pool);
  if (!b) {
    const index = new Map<number, number>();
    pool.bars.forEach((x, i) => index.set(x.t, i));
    b = { index, adv7: adv(pool.bars, 7), adv30: adv(pool.bars, 30) };
    baseCache.set(pool, b);
  }
  return b;
}

function cachedSignals(pool: Pool, s: RunConfig["strategy"]): Signals {
  const key = `${s.id}|${s.entry}|${s.exit}|${s.atrStop}`;
  const c = sigCache.get(pool);
  if (c && c.key === key) return c.sig;
  const sig = signals(pool.bars, s);
  sigCache.set(pool, { key, sig });
  return sig;
}

export function prepare(pool: Pool, cfg: RunConfig, end: number): Prepared {
  const { index, adv7, adv30 } = base(pool);
  const last = pool.bars.length - 1;
  // Dead by the end of the data: no candle in the last 30 days, or 30-day volume below the threshold.
  const diedLater = last < 0 || pool.bars[last].t < end - 30 * DAY || (Number.isFinite(adv30[last]) && adv30[last] < cfg.deadAdvUsd);
  return { pool, index, sig: cachedSignals(pool, cfg.strategy), adv7, adv30, diedLater };
}

export function calendar(pools: Pool[], from = -Infinity, to = Infinity): number[] {
  const s = new Set<number>();
  for (const p of pools) for (const b of p.bars) if (b.t >= from && b.t < to) s.add(b.t);
  return [...s].sort((a, b) => a - b);
}

export function dataEnd(pools: Pool[]): number {
  let e = -Infinity;
  for (const p of pools) if (p.bars.length) e = Math.max(e, p.bars[p.bars.length - 1].t);
  return e;
}

/**
 * Portfolio backtest with one shared capital.
 * - Signal at a day's close, execution at the next day's open (nothing uses future data).
 * - Costs on every fill: pool fee + square-root price impact; orders capped at a share of the 7-day volume.
 * - Stops are checked within the day; an open below the stop exits at the open (gap).
 * - A position in a pool with no volume can't be sold; while the pool is dead it is valued at 0.
 */
export function run(pools: Pool[], cfg: RunConfig): Result {
  const end = dataEnd(pools);
  const prepared = pools.map((p) => prepare(p, cfg, end));
  const days = calendar(pools, cfg.from, cfg.to);
  const fee = (p: Prepared) => p.pool.fee ?? cfg.costs.fee;

  let cash = cfg.capital;
  const open = new Map<string, Position>();
  const trades: Trade[] = [];
  const equity: number[] = [];
  const exposure: number[] = [];
  const skipped = { liquidity: 0, maxPositions: 0, cash: 0 };
  let pendingEntries: { p: Prepared; stop: number; adv: number }[] = [];
  const pendingExits = new Set<string>();

  const close = (pos: Position, t: number, px: number, reason: Trade["reason"], advUsd: number) => {
    const f = fee(pos.p);
    const gross = pos.qty * px;
    const imp = impactOf(gross, advUsd, cfg.costs.impact);
    const proceeds = gross * (1 - f - imp);
    cash += proceeds;
    const tr = pos.trade;
    tr.exitT = t;
    tr.exitPrice = proceeds / pos.qty;
    tr.proceeds = proceeds;
    tr.pnl = proceeds - tr.cost;
    tr.r = tr.riskUsd > 0 ? tr.pnl / tr.riskUsd : 0;
    tr.reason = reason;
    tr.impactPaid += gross - proceeds;
    open.delete(pos.p.pool.address);
    pendingExits.delete(pos.p.pool.address);
  };

  const markValue = (t: number) => {
    let v = 0;
    for (const pos of open.values()) {
      const i = pos.p.index.get(t);
      if (i !== undefined) pos.lastClose = pos.p.pool.bars[i].c;
      const iLast = i ?? lastIndexBefore(pos.p.pool.bars, t);
      const dead = iLast < 0 || isDeadAt(pos.p, iLast, cfg.deadAdvUsd);
      if (!dead) v += pos.qty * pos.lastClose;
    }
    return v;
  };

  for (let d = 0; d < days.length; d++) {
    const t = days[d];

    // 1) Exits decided at yesterday's close.
    for (const addr of [...pendingExits]) {
      const pos = open.get(addr)!;
      const i = pos.p.index.get(t);
      if (i === undefined || pos.p.pool.bars[i].v <= 0) continue; // nobody trading: try again tomorrow
      close(pos, t, pos.p.pool.bars[i].o, "signal", pos.p.adv7[i - 1] ?? pos.p.adv7[i]);
    }

    // 2) Entries decided at yesterday's close (most liquid first).
    const equityNow = cash + markValue(days[d - 1] ?? t);
    for (const e of pendingEntries.sort((a, b) => b.adv - a.adv)) {
      if (open.has(e.p.pool.address)) continue;
      if (open.size >= cfg.maxPositions) { skipped.maxPositions++; continue; }
      const i = e.p.index.get(t);
      const bar = i === undefined ? undefined : e.p.pool.bars[i];
      if (!bar || bar.v <= 0) { skipped.liquidity++; continue; }
      const f = fee(e.p);
      const riskPerUnit0 = bar.o - e.stop;
      if (!(riskPerUnit0 > 0)) continue;
      let qty = Math.min((equityNow * cfg.risk) / riskPerUnit0, (cfg.costs.maxParticipation * e.adv) / bar.o);
      let imp = impactOf(qty * bar.o, e.adv, cfg.costs.impact);
      let fill = bar.o * (1 + f + imp);
      qty = Math.min(qty, cash / fill);
      if (!(qty * fill > 1)) { skipped.cash++; continue; }
      imp = impactOf(qty * bar.o, e.adv, cfg.costs.impact);
      fill = bar.o * (1 + f + imp);
      const riskPerUnit = fill - e.stop;
      if (!(riskPerUnit > 0)) continue;
      const cost = qty * fill;
      cash -= cost;
      const trade: Trade = {
        pool: e.p.pool.address, symbol: e.p.pool.baseSymbol, entryT: t, entryPrice: fill, qty, cost,
        initialStop: e.stop, riskUsd: qty * riskPerUnit, exitT: null, exitPrice: null, proceeds: null,
        pnl: 0, r: 0, reason: "open", diedLater: e.p.diedLater, impactPaid: qty * bar.o * (f + imp),
      };
      trades.push(trade);
      open.set(e.p.pool.address, { p: e.p, qty, stop: e.stop, trade, lastClose: bar.c });
    }
    pendingEntries = [];

    // 3) Stops within the day.
    for (const pos of [...open.values()]) {
      const i = pos.p.index.get(t);
      if (i === undefined) continue;
      const b = pos.p.pool.bars[i];
      if (b.v <= 0) continue;
      const advUsd = pos.p.adv7[i - 1] ?? pos.p.adv7[i];
      if (b.o <= pos.stop) close(pos, t, b.o, "stop (gap)", advUsd);
      else if (b.l <= pos.stop) close(pos, t, pos.stop, "stop", advUsd);
    }

    // 4) Mark to market.
    const posValue = markValue(t);
    equity.push(cash + posValue);
    exposure.push(posValue / (cash + posValue || 1));

    // 5) Signals at today's close, executed tomorrow.
    if (d === days.length - 1) break;
    for (const p of prepared) {
      const i = p.index.get(t);
      if (i === undefined) continue;
      const addr = p.pool.address;
      if (open.has(addr)) {
        if (p.sig.exit[i]) pendingExits.add(addr);
        continue;
      }
      if (!p.sig.enter[i] || !Number.isFinite(p.sig.stop[i])) continue;
      const ageDays = (t - p.pool.createdAt) / DAY;
      if (ageDays < cfg.universe.minAgeDays || !(p.adv7[i] >= cfg.universe.minAdvUsd)) continue;
      pendingEntries.push({ p, stop: p.sig.stop[i], adv: p.adv7[i] });
    }
  }

  // Positions still open at the end: those in dead pools can't be sold and are written off.
  const lastT = days[days.length - 1];
  for (const pos of open.values()) {
    const iLast = lastIndexBefore(pos.p.pool.bars, lastT + 1);
    if (iLast < 0 || isDeadAt(pos.p, iLast, cfg.deadAdvUsd)) {
      Object.assign(pos.trade, { exitT: lastT, exitPrice: 0, proceeds: 0, pnl: -pos.trade.cost, reason: "stuck" as const });
      pos.trade.r = pos.trade.riskUsd > 0 ? pos.trade.pnl / pos.trade.riskUsd : 0;
    } else {
      const v = pos.qty * pos.lastClose;
      pos.trade.pnl = v - pos.trade.cost;
      pos.trade.r = pos.trade.riskUsd > 0 ? pos.trade.pnl / pos.trade.riskUsd : 0;
    }
  }
  return { days, equity, exposure, trades, skipped };
}

export function lastIndexBefore(bars: Bar[], t: number): number {
  let lo = 0, hi = bars.length - 1, ans = -1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (bars[m].t <= t) { ans = m; lo = m + 1; } else hi = m - 1;
  }
  return ans;
}

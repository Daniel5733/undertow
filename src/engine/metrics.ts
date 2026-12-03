import { adv } from "./indicators";
import { dataEnd, impactOf, isDeadAt, prepare, run } from "./backtest";
import type { Dataset, Result, RunConfig, Trade } from "./types";

const DAY = 86_400;

export interface Metrics {
  totalReturn: number;
  cagr: number;
  maxDrawdown: number;
  trades: number;
  closed: number;
  winRate: number;
  avgR: number;
  medianR: number;
  profitFactor: number;
  worstLosingStreak: number;
  exposure: number;
  costsPaid: number;
  stuck: number;
  tradesInTokensThatDied: number;
}

export function metrics(r: Result, capital: number): Metrics {
  const eq = r.equity;
  const last = eq.length ? eq[eq.length - 1] : capital;
  const years = eq.length > 1 ? (r.days[r.days.length - 1] - r.days[0]) / DAY / 365 : 0;
  let peak = -Infinity, mdd = 0;
  for (const v of eq) { peak = Math.max(peak, v); mdd = Math.min(mdd, v / peak - 1); }
  const done = r.trades.filter((t) => t.reason !== "open");
  const rs = done.map((t) => t.r).sort((a, b) => a - b);
  const wins = done.filter((t) => t.pnl > 0);
  const gains = wins.reduce((s, t) => s + t.pnl, 0);
  const losses = -done.filter((t) => t.pnl <= 0).reduce((s, t) => s + t.pnl, 0);
  return {
    totalReturn: last / capital - 1,
    cagr: years > 0 && last > 0 ? Math.pow(last / capital, 1 / years) - 1 : last > 0 ? 0 : -1,
    maxDrawdown: mdd,
    trades: r.trades.length,
    closed: done.length,
    winRate: done.length ? wins.length / done.length : 0,
    avgR: rs.length ? rs.reduce((s, x) => s + x, 0) / rs.length : 0,
    medianR: rs.length ? rs[Math.floor(rs.length / 2)] : 0,
    profitFactor: losses > 0 ? gains / losses : gains > 0 ? Infinity : 0,
    worstLosingStreak: losingStreak(done),
    exposure: r.exposure.length ? r.exposure.reduce((s, x) => s + x, 0) / r.exposure.length : 0,
    costsPaid: r.trades.reduce((s, t) => s + t.impactPaid, 0),
    stuck: r.trades.filter((t) => t.reason === "stuck").length,
    tradesInTokensThatDied: r.trades.filter((t) => t.diedLater).length,
  };
}

export function losingStreak(trades: Trade[]): number {
  let best = 0, cur = 0;
  for (const t of [...trades].sort((a, b) => (a.exitT ?? 0) - (b.exitT ?? 0))) {
    cur = t.pnl <= 0 ? cur + 1 : 0;
    best = Math.max(best, cur);
  }
  return best;
}

export function drawdown(equity: number[]): number[] {
  let peak = -Infinity;
  return equity.map((v) => { peak = Math.max(peak, v); return v / peak - 1; });
}

/** Survivors = pools still trading at the end of the data. A survivor-only backtest is what most tools show. */
export function survivorsOnly(ds: Dataset, cfg: RunConfig): Dataset {
  const end = dataEnd(ds.pools);
  return { ...ds, pools: ds.pools.filter((p) => !prepare(p, cfg, end).diedLater) };
}

export interface TokenOutcome {
  address: string;
  symbol: string;
  firstEligible: number;
  ret: number; // buy at the first eligible open (with costs), value at the end (0 if dead)
  died: boolean;
}

/** Buy-and-hold benchmark: every pool bought the first day it passes the universe rules, held to the end. */
export function buyAndHold(ds: Dataset, cfg: RunConfig, orderUsd = 1_000): TokenOutcome[] {
  const end = dataEnd(ds.pools);
  const out: TokenOutcome[] = [];
  for (const pool of ds.pools) {
    const p = prepare(pool, cfg, end);
    const a7 = adv(pool.bars, 7);
    const bars = pool.bars;
    for (let i = 0; i < bars.length - 1; i++) {
      const t = bars[i].t;
      if ((cfg.from !== undefined && t < cfg.from) || (cfg.to !== undefined && t >= cfg.to)) continue;
      if ((t - pool.createdAt) / DAY < cfg.universe.minAgeDays || !(a7[i] >= cfg.universe.minAdvUsd)) continue;
      const nb = bars[i + 1];
      if (nb.v <= 0) continue;
      const f = pool.fee ?? cfg.costs.fee;
      const fill = nb.o * (1 + f + impactOf(orderUsd, a7[i], cfg.costs.impact));
      let j = bars.length - 1;
      if (cfg.to !== undefined) while (j > 0 && bars[j].t >= cfg.to) j--;
      const dead = isDeadAt(p, j, cfg.deadAdvUsd) || p.diedLater && cfg.to === undefined;
      const exit = dead ? 0 : bars[j].c * (1 - f - impactOf(orderUsd, a7[j], cfg.costs.impact));
      out.push({ address: pool.address, symbol: pool.baseSymbol, firstEligible: t, ret: exit / fill - 1, died: dead });
      break;
    }
  }
  return out;
}

export interface Comparison {
  all: { result: Result; metrics: Metrics };
  survivors: { result: Result; metrics: Metrics };
  pools: number;
  deadPools: number;
  holdAll: TokenOutcome[];
}

export function compare(ds: Dataset, cfg: RunConfig): Comparison {
  const all = run(ds.pools, cfg);
  const surv = survivorsOnly(ds, cfg);
  const sr = run(surv.pools, cfg);
  return {
    all: { result: all, metrics: metrics(all, cfg.capital) },
    survivors: { result: sr, metrics: metrics(sr, cfg.capital) },
    pools: ds.pools.length,
    deadPools: ds.pools.length - surv.pools.length,
    holdAll: buyAndHold(ds, cfg),
  };
}

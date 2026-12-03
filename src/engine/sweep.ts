// Robustness sweep: the same survivors-vs-full comparison over a grid of entry/exit settings, everything
// else (costs, sizing, universe, window) unchanged. Answers "is the gap an artefact of one lucky setting?".
import { run } from "./backtest";
import { metrics, survivorsOnly } from "./metrics";
import type { Dataset, RunConfig, StrategyId, StrategyParams } from "./types";

/** Entry/exit values tried for each rule. Breakout: entry channel > exit channel; trend: fast MA < slow MA; dip: RSI period x exit MA. */
export const SWEEP_GRID: Record<StrategyId, { entry: number[]; exit: number[]; valid: (entry: number, exit: number) => boolean }> = {
  breakout: { entry: [10, 20, 30, 55], exit: [5, 10, 20], valid: (en, ex) => ex < en },
  trend: { entry: [5, 10, 20], exit: [30, 50, 100], valid: (en, ex) => en < ex },
  dip: { entry: [7, 14, 21], exit: [5, 10, 20], valid: () => true },
};

export function sweepCombos(s: StrategyParams): StrategyParams[] {
  const g = SWEEP_GRID[s.id];
  return g.entry.flatMap((entry) => g.exit.filter((exit) => g.valid(entry, exit)).map((exit) => ({ ...s, entry, exit })));
}

export interface SweepSide { ret: number; trades: number; maxDrawdown: number }
export interface SweepRow { entry: number; exit: number; survivors: SweepSide; full: SweepSide }

const side = (pools: Dataset["pools"], cfg: RunConfig): SweepSide => {
  const m = metrics(run(pools, cfg), cfg.capital);
  return { ret: m.totalReturn, trades: m.trades, maxDrawdown: m.maxDrawdown };
};

/** One grid point. Pass `survivors` (from survivorsOnly) to avoid recomputing it for every point. */
export function sweepOne(ds: Dataset, cfg: RunConfig, strategy: StrategyParams, survivors = survivorsOnly(ds, cfg)): SweepRow {
  const c = { ...cfg, strategy };
  return { entry: strategy.entry, exit: strategy.exit, survivors: side(survivors.pools, c), full: side(ds.pools, c) };
}

export interface SweepSummary {
  n: number;
  survivorsBetter: number; // grid points where the survivors-only backtest looks better
  survivorsPositive: number;
  fullPositive: number;
  medianGap: number; // survivors minus full, in return fraction
  minGap: number;
}

export function summarize(rows: SweepRow[]): SweepSummary {
  const gaps = rows.map((r) => r.survivors.ret - r.full.ret).sort((a, b) => a - b);
  const mid = gaps.length / 2;
  return {
    n: rows.length,
    survivorsBetter: gaps.filter((g) => g > 0).length,
    survivorsPositive: rows.filter((r) => r.survivors.ret > 0).length,
    fullPositive: rows.filter((r) => r.full.ret > 0).length,
    medianGap: gaps.length ? (gaps.length % 2 ? gaps[Math.floor(mid)] : (gaps[mid - 1] + gaps[mid]) / 2) : NaN,
    minGap: gaps.length ? gaps[0] : NaN,
  };
}

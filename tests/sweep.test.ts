import { describe, expect, it } from "vitest";
import { compare } from "../src/engine/metrics";
import { STRATEGIES } from "../src/engine/strategies";
import { summarize, sweepCombos, sweepOne, type SweepRow } from "../src/engine/sweep";
import type { Bar, Dataset, Pool, RunConfig } from "../src/engine/types";

const DAY = 86_400;
const T0 = Date.UTC(2025, 0, 1) / 1000;

// A trending pool that keeps trading, and one that pumps, then dies.
const trend = (n: number, dieAt = Infinity): Bar[] => Array.from({ length: n }, (_, i) => {
  const c = i < dieAt ? 1 + i * 0.02 + (i % 3) * 0.01 : 0.01;
  return { t: T0 + i * DAY, o: c, h: c * 1.02, l: c * 0.98, c, v: i < dieAt ? 1e6 : 0 };
});
const pool = (id: string, b: Bar[]): Pool => ({ address: id, name: id, dex: "t", baseSymbol: id, baseAddress: id, createdAt: T0 - 100 * DAY, bars: b });
const ds: Dataset = { network: "solana", generatedAt: "", source: "", universe: "", start: T0, end: T0 + 199 * DAY, pools: [pool("live", trend(200)), pool("dead", trend(200, 120))] };
const cfg: RunConfig = {
  capital: 10_000, risk: 0.01, maxPositions: 5, strategy: { ...STRATEGIES.breakout.defaults },
  costs: { fee: 0.0025, impact: 0.1, maxParticipation: 0.02 }, universe: { minAgeDays: 0, minAdvUsd: 0 }, deadAdvUsd: 1_000,
};

describe("robustness sweep", () => {
  it("builds valid grids for both rules", () => {
    const b = sweepCombos(STRATEGIES.breakout.defaults);
    expect(b.length).toBe(9);
    expect(b.every((s) => s.exit < s.entry && s.atrStop === 2)).toBe(true);
    const t = sweepCombos(STRATEGIES.trend.defaults);
    expect(t.length).toBe(9);
    expect(t.every((s) => s.entry < s.exit)).toBe(true);
  });

  it("matches the main comparison at the same settings", () => {
    const row = sweepOne(ds, cfg, cfg.strategy);
    const c = compare(ds, cfg);
    expect(row.full.ret).toBeCloseTo(c.all.metrics.totalReturn, 10);
    expect(row.survivors.ret).toBeCloseTo(c.survivors.metrics.totalReturn, 10);
    expect(row.full.trades).toBe(c.all.metrics.trades);
  });

  it("summarizes gaps across the grid", () => {
    const r = (s: number, f: number): SweepRow => ({ entry: 0, exit: 0, survivors: { ret: s, trades: 1, maxDrawdown: 0 }, full: { ret: f, trades: 1, maxDrawdown: 0 } });
    const s = summarize([r(0.5, -0.4), r(-0.1, -0.3), r(0.2, 0.3), r(0.1, -0.2)]);
    expect(s).toMatchObject({ n: 4, survivorsBetter: 3, survivorsPositive: 3, fullPositive: 1 });
    expect(s.medianGap).toBeCloseTo((0.2 + 0.3) / 2, 10);
    expect(s.minGap).toBeCloseTo(-0.1, 10);
  });
});

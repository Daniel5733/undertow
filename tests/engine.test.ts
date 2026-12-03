import { describe, expect, it } from "vitest";
import { impactOf, run } from "../src/engine/backtest";
import { buyAndHold, compare, metrics } from "../src/engine/metrics";
import { STRATEGIES, signals } from "../src/engine/strategies";
import type { Bar, Dataset, Pool, RunConfig } from "../src/engine/types";

const DAY = 86_400;
const T0 = Date.UTC(2024, 0, 1) / 1000;

function bars(rows: [number, number, number, number, number?][]): Bar[] {
  return rows.map(([o, h, l, c, v], i) => ({ t: T0 + i * DAY, o, h, l, c, v: v ?? 1e9 }));
}

function pool(address: string, b: Bar[], extra: Partial<Pool> = {}): Pool {
  return { address, name: address, dex: "test", baseSymbol: address.toUpperCase(), baseAddress: address, createdAt: T0 - 400 * DAY, bars: b, ...extra };
}

/** A pool that is flat for 20 days, then breaks out. */
function flatThenUp(len = 40): [number, number, number, number, number?][] {
  const rows: [number, number, number, number][] = [];
  for (let i = 0; i < len; i++) {
    const p = i < 20 ? 100 : 100 + (i - 19) * 5;
    rows.push([i < 20 ? 100 : p - 5, p + 1, p - 1, p]);
  }
  return rows;
}

const NO_COSTS: RunConfig = {
  capital: 10_000,
  risk: 0.01,
  maxPositions: 5,
  strategy: { id: "breakout", entry: 10, exit: 5, atrStop: 2 },
  costs: { fee: 0, impact: 0, maxParticipation: 1 },
  universe: { minAgeDays: 0, minAdvUsd: 0 },
  deadAdvUsd: 0,
};

describe("engine", () => {
  it("enters at the next open and risks the configured fraction", () => {
    const p = pool("a", bars(flatThenUp()));
    const r = run([p], NO_COSTS);
    const tr = r.trades[0];
    const sig = signals(p.bars, NO_COSTS.strategy);
    const i = sig.enter.indexOf(true);
    expect(tr.entryT).toBe(p.bars[i + 1].t);
    expect(tr.entryPrice).toBe(p.bars[i + 1].o);
    expect(tr.riskUsd).toBeCloseTo(100, 6); // 1% of 10 000, no costs
  });

  it("signals never look ahead, for every rule", () => {
    // Up, down and up again, so every rule has entries and exits in the window.
    const rows = [...flatThenUp(60), ...flatThenUp(60).map(([o, h, l, c]) => [400 - o, 400 - l, 400 - h, 400 - c] as [number, number, number, number]), ...flatThenUp(40)];
    const b = bars(rows);
    for (const id of ["breakout", "trend", "dip"] as const) {
      const p = { ...STRATEGIES[id].defaults };
      const full = signals(b, p);
      for (const cutAt of [35, 90, 130]) {
        const cut = signals(b.slice(0, cutAt), p);
        expect(full.enter.slice(0, cutAt), `${id} enter @${cutAt}`).toEqual(cut.enter);
        expect(full.exit.slice(0, cutAt), `${id} exit @${cutAt}`).toEqual(cut.exit);
        expect(full.stop.slice(0, cutAt), `${id} stop @${cutAt}`).toEqual(cut.stop);
      }
    }
  });

  it("a gap below the stop exits at the open and loses more than planned", () => {
    const rows = flatThenUp(22);
    rows.push([60, 61, 50, 55]); // crash through the stop
    const r = run([pool("a", bars(rows))], NO_COSTS);
    const tr = r.trades[0];
    expect(tr.reason).toBe("stop (gap)");
    expect(tr.exitPrice).toBe(60);
    expect(tr.r).toBeLessThan(-1);
  });

  it("caps orders at a share of the 7-day volume", () => {
    const rows = flatThenUp().map(([o, h, l, c]) => [o, h, l, c, 50_000] as [number, number, number, number, number]);
    const cfg = { ...NO_COSTS, costs: { ...NO_COSTS.costs, maxParticipation: 0.02 } };
    const tr = run([pool("a", bars(rows))], cfg).trades[0];
    expect(tr.qty * (tr.entryPrice)).toBeLessThanOrEqual(0.02 * 50_000 + 1e-6);
  });

  it("costs reduce the result and are reported", () => {
    const p = pool("a", bars(flatThenUp()));
    const free = metrics(run([p], NO_COSTS), 10_000);
    const cfg = { ...NO_COSTS, costs: { fee: 0.0025, impact: 0.1, maxParticipation: 1 } };
    const paid = metrics(run([p], cfg), 10_000);
    expect(paid.totalReturn).toBeLessThan(free.totalReturn);
    expect(paid.costsPaid).toBeGreaterThan(0);
  });

  it("a position in a pool that dies is stuck and written off", () => {
    const rows = flatThenUp(25);
    for (let i = 0; i < 40; i++) rows.push([10, 10, 10, 10, 0]); // rug: no more trading
    const cfg = { ...NO_COSTS, deadAdvUsd: 100, strategy: { ...NO_COSTS.strategy, atrStop: 50 } };
    const r = run([pool("rug", bars(rows))], cfg);
    const tr = r.trades[0];
    expect(tr.reason).toBe("stuck");
    expect(tr.proceeds).toBe(0);
    expect(tr.diedLater).toBe(true);
    expect(r.equity[r.equity.length - 1]).toBeCloseTo(10_000 - tr.cost, 6);
  });

  it("survivor-only backtests look better than the full universe", () => {
    const winner = pool("win", bars(flatThenUp(80)));
    const rugRows = flatThenUp(25);
    for (let i = 0; i < 55; i++) rugRows.push([1, 1, 1, 1, 0]);
    const rug = pool("rug", bars(rugRows));
    const ds: Dataset = { network: "solana", generatedAt: "", source: "test", universe: "test", start: T0, end: T0 + 80 * DAY, pools: [winner, rug] };
    const cfg = { ...NO_COSTS, deadAdvUsd: 100, strategy: { ...NO_COSTS.strategy, atrStop: 50 } };
    const c = compare(ds, cfg);
    expect(c.deadPools).toBe(1);
    expect(c.survivors.metrics.totalReturn).toBeGreaterThan(c.all.metrics.totalReturn);
    const bh = buyAndHold(ds, cfg);
    expect(bh.find((x) => x.address === "rug")!.ret).toBe(-1);
  });

  it("respects the pool age rule", () => {
    const young = pool("young", bars(flatThenUp()), { createdAt: T0 + 30 * DAY });
    const cfg = { ...NO_COSTS, universe: { minAgeDays: 30, minAdvUsd: 0 } };
    expect(run([young], cfg).trades.length).toBe(0);
  });

  it("impact grows with order size", () => {
    expect(impactOf(1_000, 1e6, 0.1)).toBeLessThan(impactOf(10_000, 1e6, 0.1));
    expect(impactOf(1, 0, 0.1)).toBe(0.5);
  });
});

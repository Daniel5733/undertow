import { describe, expect, it } from "vitest";
import { Engine } from "../src/app/compute";
import type { Bar, Dataset, Pool, RunConfig } from "../src/engine/types";

const DAY = 86_400;
const T0 = Date.UTC(2025, 0, 1) / 1000;

// Volatile enough to count as long tail (early daily moves of ±20%).
const wild = (n: number, v: number, start = 1): Bar[] =>
  Array.from({ length: n }, (_, i) => { const c = start * (i % 2 ? 1.2 : 1); return { t: T0 + i * DAY, o: c, h: c, l: c, c, v }; });

const pool = (id: string, b: Bar[], extra: Partial<Pool> = {}): Pool =>
  ({ address: id, name: `${id} / SOL`, dex: "test", baseSymbol: id.toUpperCase(), baseAddress: `mint-${id}`, createdAt: T0 - 100 * DAY, bars: b, ...extra });

const cfg: RunConfig = {
  capital: 10_000, risk: 0.01, maxPositions: 5,
  strategy: { id: "breakout", entry: 10, exit: 5, atrStop: 2 },
  costs: { fee: 0, impact: 0, maxParticipation: 1 },
  universe: { minAgeDays: 0, minAdvUsd: 0 }, deadAdvUsd: 1_000,
};

const ds: Dataset = {
  network: "solana", generatedAt: "2026-12-03T00:00:00Z", source: "test", universe: "u", start: T0, end: T0 + 99 * DAY,
  pools: [
    pool("alive", wild(100, 1e6)),
    pool("gone", [...wild(60, 1e6), ...wild(40, 0).map((b, i) => ({ ...b, t: T0 + (60 + i) * DAY }))]),
    pool("usdx", wild(100, 1e6).map((b) => ({ ...b, o: 1, h: 1, l: 1, c: 1 })), { baseSymbol: "USDC" }),
  ],
};

describe("worker engine", () => {
  it("refuses to run before a data set is loaded", () => {
    expect(() => new Engine().run(cfg, null)).toThrow(/No data set/);
  });

  it("loads a data set, drops non-long-tail pools and reports them", () => {
    const meta = new Engine().setDataset(ds);
    expect(meta.pools).toBe(2);
    expect(meta.excluded).toEqual([{ symbol: "USDC", reason: "stablecoin, staked SOL or wrapped major" }]);
  });

  it("restricts a run to the wallet's tokens", () => {
    const e = new Engine();
    e.setDataset(ds);
    expect(e.run(cfg, null).pools).toBe(2);
    expect(e.run(cfg, ["mint-alive"]).pools).toBe(1);
    expect(e.run(cfg, ["nothing"]).pools).toBe(0);
  });

  it("marks wallet tokens as trading, dead or unknown and values them", () => {
    const e = new Engine();
    e.setDataset(ds);
    const rows = e.wallet(cfg, [{ mint: "mint-gone", amount: 5 }, { mint: "x", amount: 1 }, { mint: "mint-alive", amount: 10 }]);
    expect(rows.map((r) => [r.symbol, r.status])).toEqual([["ALIVE", "trading"], ["GONE", "dead"], [null, "not in this data set"]]);
    expect(rows[0].value).toBeCloseTo(10 * ds.pools[0].bars[99].c);
    expect(rows[1].value).toBe(0);
  });
});

import { describe, expect, it } from "vitest";
import { rsi } from "../src/engine/indicators";
import { DIP_OVERSOLD, STRATEGIES, signals } from "../src/engine/strategies";
import type { Bar } from "../src/engine/types";

const mk = (cs: number[]): Bar[] => cs.map((c, i) => ({ t: i * 86_400, o: c, h: c * 1.01, l: c * 0.99, c, v: 1e6 }));

// Calm, then a sharp sell-off, then a rebound.
const closes = [
  ...Array.from({ length: 20 }, (_, i) => 100 + (i % 2)),
  ...Array.from({ length: 8 }, (_, i) => 98 - i * 6),
  ...Array.from({ length: 15 }, (_, i) => 56 + i * 4),
];

describe("buy the dip (RSI)", () => {
  const bars = mk(closes);
  const p = { ...STRATEGIES.dip.defaults };
  const s = signals(bars, p);
  const r = rsi(bars, p.entry);

  it("enters only when RSI climbs back above the oversold line", () => {
    const entries = s.enter.flatMap((e, i) => (e ? [i] : []));
    expect(entries.length).toBeGreaterThan(0);
    for (const i of entries) {
      expect(r[i - 1]).toBeLessThan(DIP_OVERSOLD);
      expect(r[i]).toBeGreaterThanOrEqual(DIP_OVERSOLD);
    }
    expect(entries[0]).toBeGreaterThan(27); // not during the fall itself
  });

  it("exits on a close above the exit moving average, and has a stop below the close", () => {
    const first = s.enter.indexOf(true);
    const exitAfter = s.exit.findIndex((x, i) => i > first && x);
    expect(exitAfter).toBeGreaterThan(first);
    expect(s.stop[first]).toBeLessThan(bars[first].c);
  });

  it("has defaults and labels for the UI", () => {
    expect(STRATEGIES.dip).toMatchObject({ name: "Buy the dip (RSI)", defaults: { id: "dip", entry: 14, exit: 10 } });
  });
});

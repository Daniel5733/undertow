import { describe, expect, it } from "vitest";
import { priorHigh, priorLow, rsi } from "../src/engine/indicators";
import type { Bar } from "../src/engine/types";

// Deterministic pseudo-random walk.
function walk(n: number, seed = 7): Bar[] {
  let x = seed, c = 100;
  return Array.from({ length: n }, (_, i) => {
    x = (x * 1103515245 + 12345) % 2147483648;
    const o = c;
    c = Math.max(1, c * (1 + ((x / 2147483648) - 0.5) * 0.2));
    return { t: i * 86_400, o, h: Math.max(o, c) * 1.01, l: Math.min(o, c) * 0.99, c, v: 1 };
  });
}

const naiveHigh = (b: Bar[], n: number) => b.map((_, i) => (i < n ? NaN : Math.max(...b.slice(i - n, i).map((x) => x.h))));
const naiveLow = (b: Bar[], n: number) => b.map((_, i) => (i < n ? NaN : Math.min(...b.slice(i - n, i).map((x) => x.l))));

describe("indicators", () => {
  it("prior high/low match the naive window over many lengths", () => {
    const bars = walk(400);
    for (const n of [1, 2, 5, 20, 55, 399, 400, 500]) {
      expect(priorHigh(bars, n)).toEqual(naiveHigh(bars, n));
      expect(priorLow(bars, n)).toEqual(naiveLow(bars, n));
    }
  });

  it("prior high excludes the current bar", () => {
    const bars = [1, 5, 2, 9, 3].map((h, i) => ({ t: i, o: h, h, l: h, c: h, v: 1 }));
    expect(priorHigh(bars, 2)).toEqual([NaN, NaN, 5, 5, 9]);
  });

  it("rsi: 100 when only rising, 50 when flat, low after a fall, NaN while warming up", () => {
    const mk = (cs: number[]) => cs.map((c, i) => ({ t: i, o: c, h: c, l: c, c, v: 1 }));
    const up = rsi(mk(Array.from({ length: 30 }, (_, i) => 10 + i)), 14);
    expect(up.slice(0, 14).every(Number.isNaN)).toBe(true);
    expect(up[14]).toBe(100);
    expect(rsi(mk(Array(30).fill(5)), 14)[20]).toBe(50);
    const fall = rsi(mk([...Array.from({ length: 20 }, (_, i) => 10 + (i % 2)), ...Array.from({ length: 10 }, (_, i) => 10 - i)]), 14);
    expect(fall[29]).toBeLessThan(30);
    for (const v of rsi(walk(200), 14).slice(14)) expect(v).toBeGreaterThanOrEqual(0), expect(v).toBeLessThanOrEqual(100);
  });
});

import { describe, expect, it } from "vitest";
import { fillGaps, pack, peakAdv7, unpack } from "../src/engine/data";
import type { Dataset } from "../src/engine/types";

const DAY = 86_400;
const ds: Dataset = {
  network: "solana", generatedAt: "x", source: "test", universe: "u", start: 0, end: 0,
  pools: [{
    address: "A", name: "A / SOL", dex: "raydium", baseSymbol: "A", baseAddress: "a", createdAt: 1_700_000_000,
    bars: [
      { t: 1_700_006_400, o: 0.000123456789, h: 0.0002, l: 0.0001, c: 0.00015, v: 1234.6 },
      { t: 1_700_006_400 + 2 * DAY, o: 1, h: 2, l: 0.5, c: 1.5, v: 0 },
    ],
  }],
};

describe("packed dataset format", () => {
  it("round-trips with 6 significant digits and keeps day gaps", () => {
    const back = unpack(JSON.parse(JSON.stringify(pack(ds))));
    const [a, b] = back.pools[0].bars;
    expect(a.t).toBe(1_700_006_400);
    expect(b.t).toBe(1_700_006_400 + 2 * DAY);
    expect(a.o).toBeCloseTo(0.000123457, 12);
    expect(a.v).toBe(1235);
    expect(back.pools[0].name).toBe("A / SOL");
  });

  it("stores runs of empty flat days as a count and restores them exactly", () => {
    const t = (d: number) => 1_700_006_400 + d * DAY;
    const bars = [
      { t: t(0), o: 2, h: 3, l: 1, c: 2.5, v: 100 },
      { t: t(1), o: 2.5, h: 2.5, l: 2.5, c: 2.5, v: 0 }, // empty
      { t: t(2), o: 2.5, h: 2.5, l: 2.5, c: 2.5, v: 0 }, // empty
      { t: t(3), o: 2.5, h: 2.6, l: 2.5, c: 2.6, v: 0 }, // no volume but the price moved: kept as a row
      { t: t(5), o: 2.6, h: 2.6, l: 2.6, c: 2.6, v: 0 }, // gap before it: kept as a row
      { t: t(6), o: 2.6, h: 2.6, l: 2.6, c: 2.6, v: 0 }, // empty
    ];
    const one: Dataset = { ...ds, pools: [{ ...ds.pools[0], bars }] };
    const packed = pack(one);
    expect(packed.pools[0].b.filter((c) => typeof c === "number")).toEqual([2, 1]);
    expect(unpack(JSON.parse(JSON.stringify(packed))).pools[0].bars).toEqual(bars);
  });

  it("still reads format 2 files", () => {
    const v2 = { ...ds, format: 2, pools: [{ ...ds.pools[0], bars: undefined, t0: 100, b: [[0, 1, 1, 1, 1, 5], [3, 2, 2, 2, 2, 0]] }] };
    expect(unpack(v2 as never).pools[0].bars.map((b) => b.t)).toEqual([100, 100 + 3 * DAY]);
  });

  it("fills missing days with flat zero-volume candles at the previous close", () => {
    const t = (d: number) => 1_700_006_400 + d * DAY;
    const bars = [
      { t: t(0), o: 1, h: 2, l: 1, c: 1.5, v: 10 },
      { t: t(3), o: 1.5, h: 1.6, l: 1.4, c: 1.6, v: 5 },
      { t: t(4), o: 1.6, h: 1.6, l: 1.6, c: 1.6, v: 0 },
    ];
    const filled = fillGaps(bars);
    expect(filled.map((b) => b.t)).toEqual([t(0), t(1), t(2), t(3), t(4)]);
    expect(filled[1]).toEqual({ t: t(1), o: 1.5, h: 1.5, l: 1.5, c: 1.5, v: 0 });
    expect(filled[3]).toBe(bars[1]);
    const whole = [bars[1], bars[2]];
    expect(fillGaps(whole)).toBe(whole); // nothing missing: same array back
  });

  it("passes plain datasets through", () => {
    expect(unpack(ds)).toBe(ds);
  });

  it("peakAdv7 is the best trailing 7-day mean", () => {
    const bars = Array.from({ length: 20 }, (_, i) => ({ t: i * DAY, o: 1, h: 1, l: 1, c: 1, v: i === 10 ? 700 : 0 }));
    expect(peakAdv7(bars)).toBe(100);
    expect(peakAdv7(bars.slice(0, 5))).toBe(0);
  });
});

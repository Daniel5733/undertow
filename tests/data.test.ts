import { describe, expect, it } from "vitest";
import { pack, peakAdv7, unpack } from "../src/engine/data";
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

  it("passes plain datasets through", () => {
    expect(unpack(ds)).toBe(ds);
  });

  it("peakAdv7 is the best trailing 7-day mean", () => {
    const bars = Array.from({ length: 20 }, (_, i) => ({ t: i * DAY, o: 1, h: 1, l: 1, c: 1, v: i === 10 ? 700 : 0 }));
    expect(peakAdv7(bars)).toBe(100);
    expect(peakAdv7(bars.slice(0, 5))).toBe(0);
  });
});

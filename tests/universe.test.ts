import { describe, expect, it } from "vitest";
import { exclusionReason, identityReason, longTailOnly } from "../src/engine/universe";
import type { Bar, Dataset, Pool } from "../src/engine/types";

const DAY = 86_400;
// Deterministic zig-zag price with a given daily log move.
const series = (start: number, move: number, n = 80): Bar[] =>
  Array.from({ length: n }, (_, i) => {
    const c = start * Math.exp(i % 2 ? move : 0);
    return { t: i * DAY, o: c, h: c, l: c, c, v: 1000 };
  });
const pool = (baseSymbol: string, bars: Bar[], baseName?: string): Pool =>
  ({ address: baseSymbol, name: `${baseSymbol} / SOL`, dex: "raydium", baseSymbol, baseName, baseAddress: baseSymbol, createdAt: 0, bars });

describe("long-tail universe", () => {
  it("drops stablecoins, wrapped majors and tokenized stocks by identity", () => {
    expect(identityReason("usdc")).toMatch(/stablecoin/);
    expect(identityReason("cbBTC")).toMatch(/major/);
    expect(identityReason("NVDAx")).toBe("tokenized stock");
    expect(identityReason("MU", "Micron Technology - Backpack Securities")).toBe("tokenized stock");
    expect(identityReason("BONK", "Bonk")).toBeNull();
    expect(identityReason("Fox")).toBeNull(); // lowercase x ending alone is not a stock
  });

  it("drops dollar-pegged and calm tokens by their own early prices", () => {
    expect(exclusionReason(pool("NEWUSD", series(1, 0.001)))).toBe("price pinned near $1");
    expect(exclusionReason(pool("CALM", series(50, 0.01)))).toMatch(/too calm/);
    expect(exclusionReason(pool("MEME", series(0.001, 0.15)))).toBeNull();
    expect(exclusionReason(pool("YOUNG", series(0.001, 0.001, 5)))).toBeNull(); // too short to judge
  });

  it("reports what it left out", () => {
    const ds: Dataset = { network: "solana", generatedAt: "", source: "", universe: "", start: 0, end: 0,
      pools: [pool("MEME", series(0.001, 0.15)), pool("SPYx", series(700, 0.005))] };
    const { dataset, excluded } = longTailOnly(ds);
    expect(dataset.pools.map((p) => p.baseSymbol)).toEqual(["MEME"]);
    expect(excluded).toEqual([{ symbol: "SPYx", reason: "tokenized stock" }]);
  });
});

// What counts as a "long tail" token. Stablecoins, wrapped majors, staked SOL and tokenized stocks trade
// on Solana DEXes too, but they are not what this tool is about and they would dilute the results.
// Every rule looks only at the token's identity or its own early price action, never at its later fate,
// so filtering can't sneak survivorship bias back in.
import type { Bar, Dataset, Pool } from "./types";

const MAJORS = new Set([
  // stablecoins and yield-bearing dollars
  "USDC", "USDT", "USDG", "USDS", "USDE", "USDH", "USDV", "USDY", "USD1", "USD*", "PYUSD", "FDUSD", "DAI", "EURC", "CASH", "UXD", "ONYC",
  // SOL and liquid-staked SOL
  "SOL", "WSOL", "JITOSOL", "MSOL", "BSOL", "JUPSOL", "INF", "HSOL", "BNSOL", "DSOL", "VSOL", "JSOL", "LST",
  // bridged / wrapped large caps, gold, index tokens
  "BTC", "WBTC", "CBBTC", "ZBTC", "TBTC", "XBTC", "ETH", "WETH", "WNEAR", "ZEC", "HYPE", "XAUT0", "PAXG", "JLP",
]);
const STOCK_NAME = /xStock|Securities|Tokeni[sz]ed|Ondo|PreStocks?\b|Backed/i;
const STOCK_SYMBOL = /^[A-Z][A-Z0-9.]{0,6}x$/; // NVDAx, SPYx, BRK.Bx

/** Daily stdev of log returns below this, over the first 60 traded days, is too calm for long tail. */
export const MIN_EARLY_VOL = 0.02;

export function earlyVolatility(bars: Bar[], days = 60): number {
  const b = bars.filter((x) => x.v > 0).slice(0, days);
  const r: number[] = [];
  for (let i = 1; i < b.length; i++) r.push(Math.log(b[i].c / b[i - 1].c));
  if (r.length < 10) return Infinity; // too little history to judge: keep it
  const m = r.reduce((s, x) => s + x, 0) / r.length;
  return Math.sqrt(r.reduce((s, x) => s + (x - m) ** 2, 0) / r.length);
}

/** Identity-only check (no candles needed): used while picking pools, before downloading prices. */
export function identityReason(symbol: string, name = ""): string | null {
  if (MAJORS.has(symbol.toUpperCase())) return "stablecoin, staked SOL or wrapped major";
  if (STOCK_SYMBOL.test(symbol) || STOCK_NAME.test(name)) return "tokenized stock";
  return null;
}

/** Why a pool is not long tail, or null if it is. */
export function exclusionReason(p: Pool): string | null {
  const id = identityReason(p.baseSymbol, p.baseName);
  if (id) return id;
  if (p.bars.length && p.bars.filter((x) => x.c > 0.9 && x.c < 1.1).length / p.bars.length >= 0.8) return "price pinned near $1";
  if (earlyVolatility(p.bars) < MIN_EARLY_VOL) return "too calm (early daily volatility under 2%)";
  return null;
}

export interface Excluded { symbol: string; reason: string }

export function longTailOnly(ds: Dataset): { dataset: Dataset; excluded: Excluded[] } {
  const excluded: Excluded[] = [];
  const pools = ds.pools.filter((p) => {
    const reason = exclusionReason(p);
    if (reason) excluded.push({ symbol: p.baseSymbol, reason });
    return !reason;
  });
  return { dataset: { ...ds, pools }, excluded };
}

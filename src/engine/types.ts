/** Daily candle. `t` = Unix seconds at 00:00 UTC; prices in USD; `v` = traded volume in USD. */
export interface Bar {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

export interface Pool {
  address: string;
  name: string;
  dex: string;
  baseSymbol: string;
  /** Token name ("Circle xStock"); used to spot tokenized stocks. Missing in older files. */
  baseName?: string;
  baseAddress: string;
  createdAt: number; // Unix seconds
  /** Pool fee per side as a fraction (0.0025 = 0.25%). Falls back to the run's default when missing. */
  fee?: number;
  bars: Bar[]; // ascending by t, one per day (empty days carry v = 0)
}

export interface Dataset {
  network: string;
  generatedAt: string;
  source: string;
  /** How the universe was chosen, shown next to every result. */
  universe: string;
  start: number;
  end: number;
  pools: Pool[];
}

export type StrategyId = "breakout" | "trend" | "dip";

export interface StrategyParams {
  id: StrategyId;
  entry: number; // breakout: channel days; trend: fast MA; dip: RSI period
  exit: number; // breakout: exit channel days; trend: slow MA; dip: exit MA
  atrStop: number; // initial stop distance in ATRs
}

export interface Costs {
  fee: number; // per side, used when a pool has no fee of its own
  impact: number; // price impact coefficient: impact = impact * sqrt(order / ADV)
  maxParticipation: number; // order capped at this fraction of the 7-day average daily volume
}

export interface UniverseRules {
  minAgeDays: number; // pool must be at least this old (known at the time)
  minAdvUsd: number; // 7-day average daily volume at the signal close
}

export interface RunConfig {
  capital: number;
  risk: number; // fraction of equity risked to the initial stop
  maxPositions: number;
  strategy: StrategyParams;
  costs: Costs;
  universe: UniverseRules;
  from?: number; // inclusive Unix seconds
  to?: number; // exclusive
  /** A pool is "dead" from the first day its trailing 30-day volume stays below this (USD/day average). */
  deadAdvUsd: number;
}

export type ExitReason = "signal" | "stop" | "stop (gap)" | "stuck" | "open";

export interface Trade {
  pool: string;
  symbol: string;
  entryT: number;
  entryPrice: number; // fill, costs included
  qty: number;
  cost: number; // USD paid
  initialStop: number;
  riskUsd: number;
  exitT: number | null;
  exitPrice: number | null;
  proceeds: number | null;
  pnl: number;
  r: number;
  reason: ExitReason;
  /** The token later died (by dataset end). */
  diedLater: boolean;
  impactPaid: number; // USD lost to fees + price impact, both sides
}

export interface Result {
  days: number[];
  equity: number[];
  exposure: number[];
  trades: Trade[];
  skipped: { liquidity: number; maxPositions: number; cash: number };
}

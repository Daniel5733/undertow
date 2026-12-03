// Everything the page asks of the data, with no DOM: runs inside the Web Worker (worker.ts) so the
// 50 MB data set and the backtests never block the page. Kept separate from the worker so tests can call it.
import { dataEnd, prepare } from "../engine/backtest";
import { compare, survivorsOnly, type Comparison } from "../engine/metrics";
import { sweepCombos, sweepOne, type SweepRow } from "../engine/sweep";
import type { Dataset, RunConfig } from "../engine/types";
import { longTailOnly, type Excluded } from "../engine/universe";
import { fillDatasetGaps } from "../engine/data";

export interface DatasetMeta {
  source: string;
  generatedAt: string;
  universe: string;
  start: number;
  end: number;
  pools: number;
  excluded: Excluded[];
}

export interface WalletRow {
  mint: string;
  amount: number;
  symbol: string | null; // null: token not in this data set
  status: "trading" | "dead" | "not in this data set";
  value: number; // USD at the last close; 0 if dead; NaN if unknown
}

export type Request =
  | { id: number; type: "load"; url: string }
  | { id: number; type: "run"; cfg: RunConfig; onlyMints: string[] | null }
  | { id: number; type: "wallet"; cfg: RunConfig; holdings: { mint: string; amount: number }[] }
  | { id: number; type: "sweep"; cfg: RunConfig; onlyMints: string[] | null };

export type Response =
  | { id: number; type: "loaded"; meta: DatasetMeta }
  | { id: number; type: "result"; comparison: Comparison; ms: number }
  | { id: number; type: "wallet"; rows: WalletRow[] }
  | { id: number; type: "sweep-row"; row: SweepRow; done: number; total: number }
  | { id: number; type: "sweep-done"; ms: number }
  | { id: number; type: "error"; message: string };

export class Engine {
  private ds: Dataset | null = null;

  setDataset(raw: Dataset): DatasetMeta {
    // Long-tail filter on the data as fetched, then one candle per day (see fillGaps) for the engine.
    const { dataset: lt, excluded } = longTailOnly(raw);
    const dataset = fillDatasetGaps(lt);
    this.ds = dataset;
    const { source, generatedAt, universe, start, end } = dataset;
    return { source, generatedAt, universe, start, end, pools: dataset.pools.length, excluded };
  }

  run(cfg: RunConfig, onlyMints: string[] | null): Comparison {
    return compare(this.active(onlyMints), cfg);
  }

  /** Robustness sweep, one grid point per step, so the worker can answer other requests in between. */
  *sweep(cfg: RunConfig, onlyMints: string[] | null): Generator<{ row: SweepRow; done: number; total: number }> {
    const ds = this.active(onlyMints);
    const survivors = survivorsOnly(ds, cfg);
    const combos = sweepCombos(cfg.strategy);
    for (let i = 0; i < combos.length; i++) yield { row: sweepOne(ds, cfg, combos[i], survivors), done: i + 1, total: combos.length };
  }

  private active(onlyMints: string[] | null): Dataset {
    const ds = this.need();
    if (!onlyMints) return ds;
    const keep = new Set(onlyMints);
    return { ...ds, pools: ds.pools.filter((p) => keep.has(p.baseAddress)) };
  }

  wallet(cfg: RunConfig, holdings: { mint: string; amount: number }[]): WalletRow[] {
    const ds = this.need();
    const end = dataEnd(ds.pools);
    const byMint = new Map(ds.pools.map((p) => [p.baseAddress, p]));
    return holdings
      .map((h): WalletRow => {
        const p = byMint.get(h.mint);
        if (!p) return { ...h, symbol: null, status: "not in this data set", value: NaN };
        const dead = prepare(p, cfg, end).diedLater;
        return { ...h, symbol: p.baseSymbol, status: dead ? "dead" : "trading", value: dead ? 0 : h.amount * p.bars[p.bars.length - 1].c };
      })
      .sort((a, b) => (b.symbol ? 1 : 0) - (a.symbol ? 1 : 0) || (b.value || 0) - (a.value || 0));
  }

  private need(): Dataset {
    if (!this.ds) throw new Error("No data set loaded yet.");
    return this.ds;
  }
}

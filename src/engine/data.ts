// Compact on-disk format for datasets. Each candle is a row [day offset, o, h, l, c, v] with prices rounded
// to 6 significant digits and volume to whole USD. Runs of empty days (no volume, price flat at the
// previous close, which is how the API fills gaps) are stored as one number: how many such days follow.
// Most dead pools are long runs of empty days, so this roughly halves the file.
// Also used by scripts/fetch-data.mjs (Node runs this file directly with type stripping).
import type { Bar, Dataset, Pool } from "./types";

const DAY = 86_400;

export type Row = [number, number, number, number, number, number];
/** A row, or a count of empty flat days right after the previous one. */
export type Cell = Row | number;
export type PackedPool = Omit<Pool, "bars"> & { t0: number; b: Cell[] };
export type PackedDataset = Omit<Dataset, "pools"> & { format: 2 | 3; pools: PackedPool[] };

const sig = (x: number) => Number(x.toPrecision(6));

function packBars(bars: Bar[], t0: number): Cell[] {
  const out: Cell[] = [];
  let prev: Row | null = null;
  let prevDay = -Infinity;
  for (const x of bars) {
    const d = Math.round((x.t - t0) / DAY);
    const row: Row = [d, sig(x.o), sig(x.h), sig(x.l), sig(x.c), Math.round(x.v)];
    const c = prev?.[4];
    const empty = prev && row[5] === 0 && d === prevDay + 1 && row[1] === c && row[2] === c && row[3] === c && row[4] === c;
    if (empty) {
      const last = out[out.length - 1];
      if (typeof last === "number") out[out.length - 1] = last + 1; else out.push(1);
    } else {
      out.push(row);
      prev = row;
    }
    prevDay = d;
  }
  return out;
}

export function pack(ds: Dataset): PackedDataset {
  return {
    ...ds,
    format: 3,
    pools: ds.pools.map(({ bars, ...meta }) => {
      const t0 = bars[0]?.t ?? 0;
      return { ...meta, t0, b: packBars(bars, t0) };
    }),
  };
}

function unpackBars(cells: Cell[], t0: number): Bar[] {
  const bars: Bar[] = [];
  for (const cell of cells) {
    if (typeof cell === "number") {
      const p = bars[bars.length - 1];
      for (let k = 1; k <= cell; k++) bars.push({ t: p.t + k * DAY, o: p.c, h: p.c, l: p.c, c: p.c, v: 0 });
    } else {
      const [d, o, h, l, c, v] = cell;
      bars.push({ t: t0 + d * DAY, o, h, l, c, v });
    }
  }
  return bars;
}

/** Accepts the packed formats (2: rows only, 3: rows + empty-day runs) and the plain one (older files). */
export function unpack(raw: PackedDataset | Dataset): Dataset {
  const f = (raw as PackedDataset).format;
  if (f !== 2 && f !== 3) return raw as Dataset;
  const { format: _f, ...rest } = raw as PackedDataset;
  return { ...rest, pools: rest.pools.map(({ t0, b, ...meta }) => ({ ...meta, bars: unpackBars(b, t0) })) };
}

/** Highest 7-day average volume a pool ever had, from its own history (no look at today's state). */
export function peakAdv7(bars: Bar[]): number {
  let best = 0;
  let sum = 0;
  for (let i = 0; i < bars.length; i++) {
    sum += bars[i].v;
    if (i >= 7) sum -= bars[i - 7].v;
    if (i >= 6) best = Math.max(best, sum / 7);
  }
  return best;
}

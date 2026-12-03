// Compact on-disk format for datasets: each candle is a row [day offset, o, h, l, c, v] with prices
// rounded to 6 significant digits and volume to whole USD. Cuts file size by about two thirds.
// Also used by scripts/fetch-data.mjs (Node runs this file directly with type stripping).
import type { Bar, Dataset, Pool } from "./types";

const DAY = 86_400;

export type Row = [number, number, number, number, number, number];
export type PackedPool = Omit<Pool, "bars"> & { t0: number; b: Row[] };
export type PackedDataset = Omit<Dataset, "pools"> & { format: 2; pools: PackedPool[] };

const sig = (x: number) => Number(x.toPrecision(6));

export function pack(ds: Dataset): PackedDataset {
  return {
    ...ds,
    format: 2,
    pools: ds.pools.map(({ bars, ...meta }) => {
      const t0 = bars[0]?.t ?? 0;
      return { ...meta, t0, b: bars.map((x) => [Math.round((x.t - t0) / DAY), sig(x.o), sig(x.h), sig(x.l), sig(x.c), Math.round(x.v)] as Row) };
    }),
  };
}

/** Accepts both the packed format and the plain one (older files). */
export function unpack(raw: PackedDataset | Dataset): Dataset {
  if ((raw as PackedDataset).format !== 2) return raw as Dataset;
  const { format: _f, ...rest } = raw as PackedDataset;
  return {
    ...rest,
    pools: rest.pools.map(({ t0, b, ...meta }) => ({
      ...meta,
      bars: b.map(([d, o, h, l, c, v]): Bar => ({ t: t0 + d * DAY, o, h, l, c, v })),
    })),
  };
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

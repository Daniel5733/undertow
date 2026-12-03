import type { Bar } from "./types";

/** Average true range (Wilder smoothing). Value at i uses bars 0..i only. */
export function atr(bars: Bar[], n = 14): number[] {
  const out: number[] = new Array(bars.length).fill(NaN);
  let prev = NaN;
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    const pc = i > 0 ? bars[i - 1].c : b.c;
    const tr = Math.max(b.h - b.l, Math.abs(b.h - pc), Math.abs(b.l - pc));
    prev = i === 0 ? tr : (prev * (n - 1) + tr) / n;
    out[i] = i >= n - 1 ? prev : NaN;
  }
  return out;
}

/** Highest high of the `n` bars BEFORE i (excludes bar i). */
export function priorHigh(bars: Bar[], n: number): number[] {
  return bars.map((_, i) => (i < n ? NaN : Math.max(...bars.slice(i - n, i).map((b) => b.h))));
}

/** Lowest low of the `n` bars BEFORE i. */
export function priorLow(bars: Bar[], n: number): number[] {
  return bars.map((_, i) => (i < n ? NaN : Math.min(...bars.slice(i - n, i).map((b) => b.l))));
}

/** Simple moving average of closes, including bar i. */
export function sma(bars: Bar[], n: number): number[] {
  const out: number[] = new Array(bars.length).fill(NaN);
  let s = 0;
  for (let i = 0; i < bars.length; i++) {
    s += bars[i].c;
    if (i >= n) s -= bars[i - n].c;
    if (i >= n - 1) out[i] = s / n;
  }
  return out;
}

/** Average daily USD volume over the `n` bars ending at i (inclusive). */
export function adv(bars: Bar[], n = 7): number[] {
  const out: number[] = new Array(bars.length).fill(NaN);
  let s = 0;
  for (let i = 0; i < bars.length; i++) {
    s += bars[i].v;
    if (i >= n) s -= bars[i - n].v;
    if (i >= n - 1) out[i] = s / n;
  }
  return out;
}

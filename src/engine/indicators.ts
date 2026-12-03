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

/** Highest high of the `n` bars BEFORE i (excludes bar i). Linear time (monotonic deque). */
export function priorHigh(bars: Bar[], n: number): number[] {
  return priorExtreme(bars.map((b) => b.h), n, (x, y) => x >= y);
}

/** Lowest low of the `n` bars BEFORE i. */
export function priorLow(bars: Bar[], n: number): number[] {
  return priorExtreme(bars.map((b) => b.l), n, (x, y) => x <= y);
}

/** out[i] = best of v[i-n..i-1] by `keeps` (x keeps over y), NaN while fewer than n values precede i. */
function priorExtreme(v: number[], n: number, keeps: (x: number, y: number) => boolean): number[] {
  const out: number[] = new Array(v.length).fill(NaN);
  const dq: number[] = []; // indices, values ordered best-first
  let head = 0;
  for (let i = 0; i < v.length; i++) {
    if (i >= n) {
      while (dq[head] < i - n) head++;
      out[i] = v[dq[head]];
    }
    while (dq.length > head && keeps(v[i], v[dq[dq.length - 1]])) dq.pop();
    dq.push(i);
  }
  return out;
}

/** Relative strength index (Wilder), 0..100; NaN until n changes are known. Flat days count as no change. */
export function rsi(bars: Bar[], n = 14): number[] {
  const out: number[] = new Array(bars.length).fill(NaN);
  let gain = 0, loss = 0;
  for (let i = 1; i < bars.length; i++) {
    const d = bars[i].c - bars[i - 1].c;
    const g = d > 0 ? d : 0, l = d < 0 ? -d : 0;
    if (i <= n) { gain += g / n; loss += l / n; } else { gain = (gain * (n - 1) + g) / n; loss = (loss * (n - 1) + l) / n; }
    if (i >= n) out[i] = loss === 0 ? (gain === 0 ? 50 : 100) : 100 - 100 / (1 + gain / loss);
  }
  return out;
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

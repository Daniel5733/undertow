// Page links in the style of CoinGecko's tables: first, last, the current page and its neighbours,
// with an ellipsis for each gap. e.g. page 7 of 20 -> 1 … 6 7 8 … 20
export type PageItem = number | "gap";

export function pageItems(current: number, total: number, around = 1): PageItem[] {
  if (total <= 1) return total === 1 ? [1] : [];
  const keep = new Set<number>([1, total]);
  for (let p = current - around; p <= current + around; p++) if (p >= 1 && p <= total) keep.add(p);
  // Near either end show a few more pages instead of an ellipsis hiding a single page.
  if (current <= 3) for (let p = 1; p <= Math.min(total, 4); p++) keep.add(p);
  if (current >= total - 2) for (let p = Math.max(1, total - 3); p <= total; p++) keep.add(p);
  const pages = [...keep].sort((a, b) => a - b);
  const out: PageItem[] = [];
  pages.forEach((p, i) => {
    if (i > 0) {
      const gap = p - pages[i - 1];
      if (gap === 2) out.push(p - 1); // a single hidden page: show it rather than "…"
      else if (gap > 2) out.push("gap");
    }
    out.push(p);
  });
  return out;
}

export const clampPage = (page: number, total: number) => Math.min(Math.max(1, page), Math.max(1, total));

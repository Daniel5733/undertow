// Minimal SVG line chart: drawn at the container's real width, crosshair + tooltip, redraws on resize.
export interface Series {
  name: string;
  values: (number | null)[];
  color: string; // CSS color (var() allowed)
  area?: boolean;
  width?: number;
}

export interface ChartOptions {
  x: number[]; // Unix seconds
  series: Series[];
  height?: number;
  label: string;
  fy: (v: number) => string;
  refs?: { y: number; label: string; color: string }[];
  includeZero?: boolean;
  areaBase?: number;
}

const NS = "http://www.w3.org/2000/svg";
const charts = new Map<HTMLElement, () => void>(); // element -> its redraw
// Widths come from a ResizeObserver, so drawing never forces a layout of the whole page.
const widths = new Map<HTMLElement, number>(); // latest observed width
const drawnAt = new Map<HTMLElement, number>(); // width each chart was last drawn at
const timers = new Map<HTMLElement, number>();
const resizer = typeof ResizeObserver !== "undefined"
  ? new ResizeObserver((entries) => {
    for (const e of entries) {
      const el = e.target as HTMLElement;
      const w = Math.round(e.contentRect.width);
      widths.set(el, w);
      if (Math.max(280, w) === drawnAt.get(el)) continue;
      clearTimeout(timers.get(el));
      timers.set(el, window.setTimeout(() => charts.get(el)?.(), 120));
    }
  })
  : null;

function svg(tag: string, attrs: Record<string, string | number>): SVGElement {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "fill" || k === "stroke") e.style.setProperty(k, String(v)); // presentation attributes ignore var()
    else e.setAttribute(k, String(v));
  }
  return e;
}

function niceStep(range: number, n: number): number {
  const raw = range / n;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((m) => m >= raw)!;
}

const fmtDate = (t: number) => new Date(t * 1000).toISOString().slice(0, 10);
const monthFmt = new Intl.DateTimeFormat("en-GB", { month: "short", year: "2-digit", timeZone: "UTC" });
const monthKey = (t: number) => { const d = new Date(t * 1000); return d.getUTCFullYear() * 12 + d.getUTCMonth(); };
const month = (t: number) => monthFmt.format(t * 1000);

export function lineChart(el: HTMLElement, o: ChartOptions) {
  if (!charts.has(el)) resizer?.observe(el);
  charts.set(el, () => draw(el, o));
  draw(el, o);
}

function draw(el: HTMLElement, o: ChartOptions) {
  // Read the width before touching the DOM; after the first draw it comes from the ResizeObserver.
  const W = Math.max(280, widths.get(el) || el.clientWidth || 800);
  drawnAt.set(el, W);
  el.replaceChildren();
  const n = o.x.length;
  if (n < 2) { el.append(Object.assign(document.createElement("p"), { className: "empty", textContent: "Not enough data for a chart." })); return; }
  const narrow = W < 560;
  const H = Math.round((o.height ?? 260) * (narrow ? 0.8 : 1));
  const M = { l: narrow ? 48 : 64, r: 12, t: 12, b: 28 };
  let lo = Infinity, hi = -Infinity;
  for (const s of o.series) for (const v of s.values) if (v != null && Number.isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  for (const r of o.refs ?? []) { lo = Math.min(lo, r.y); hi = Math.max(hi, r.y); }
  if (o.includeZero) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
  if (!Number.isFinite(lo)) { lo = 0; hi = 1; }
  if (lo === hi) { lo -= 1; hi += 1; }
  const step = niceStep(hi - lo, narrow ? 4 : 5);
  lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
  const xs = (k: number) => M.l + (k / (n - 1)) * (W - M.l - M.r);
  const ys = (v: number) => M.t + (1 - (v - lo) / (hi - lo)) * (H - M.t - M.b);
  const root = svg("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: "img", "aria-label": o.label });

  for (let v = lo; v <= hi + step / 2; v += step) {
    root.append(svg("line", { x1: M.l, x2: W - M.r, y1: ys(v), y2: ys(v), stroke: "var(--grid)", "stroke-width": 1 }));
    const t = svg("text", { x: M.l - 8, y: ys(v) + 4, "text-anchor": "end" });
    t.textContent = o.fy(Math.abs(v) < step / 1e6 ? 0 : v);
    root.append(t);
  }
  // Month ticks, thinned to fit.
  const ticks: number[] = [];
  let prev = -1;
  o.x.forEach((t, k) => { const m = monthKey(t); if (m !== prev) { ticks.push(k); prev = m; } });
  const every = Math.max(1, Math.ceil(ticks.length / Math.floor((W - M.l) / 70)));
  ticks.filter((_, j) => j % every === 0).forEach((k) => {
    const t = svg("text", { x: xs(k), y: H - 8, "text-anchor": k === 0 ? "start" : "middle" });
    t.textContent = month(o.x[k]);
    root.append(t);
  });
  for (const r of o.refs ?? []) {
    root.append(svg("line", { x1: M.l, x2: W - M.r, y1: ys(r.y), y2: ys(r.y), stroke: r.color, "stroke-width": 1.5 }));
    const t = svg("text", { x: M.l + 6, y: ys(r.y) - 6 });
    t.textContent = r.label;
    root.append(t);
  }
  for (const s of o.series) {
    let d = "", on = false;
    s.values.forEach((v, k) => {
      if (v == null || !Number.isFinite(v)) { on = false; return; }
      d += (on ? "L" : "M") + xs(k).toFixed(1) + "," + ys(v).toFixed(1);
      on = true;
    });
    if (s.area) {
      const base = ys(Math.max(lo, Math.min(hi, o.areaBase ?? 0)));
      root.append(svg("path", { d: `${d}L${xs(n - 1)},${base}L${xs(0)},${base}Z`, fill: s.color, opacity: 0.1 }));
    }
    root.append(svg("path", { d, fill: "none", stroke: s.color, "stroke-width": s.width ?? 2, "stroke-linejoin": "round", "stroke-linecap": "round" }));
    const lastK = s.values.length - 1;
    const lv = s.values[lastK];
    if (lv != null) root.append(svg("circle", { cx: xs(lastK), cy: ys(lv), r: 4, fill: s.color, stroke: "var(--surface)", "stroke-width": 2 }));
  }
  const cross = svg("line", { y1: M.t, y2: H - M.b, stroke: "var(--muted)", "stroke-width": 1, visibility: "hidden" });
  root.append(cross);
  el.append(root);

  const tip = document.createElement("div");
  tip.className = "tip";
  el.append(tip);
  const show = (cx: number, cy: number) => {
    const r = root.getBoundingClientRect();
    const k = Math.max(0, Math.min(n - 1, Math.round(((cx - r.left) - M.l) / (W - M.l - M.r) * (n - 1))));
    cross.setAttribute("x1", String(xs(k))); cross.setAttribute("x2", String(xs(k))); cross.setAttribute("visibility", "visible");
    tip.replaceChildren(Object.assign(document.createElement("div"), { className: "tip-title", textContent: fmtDate(o.x[k]) }));
    for (const s of o.series) {
      const v = s.values[k];
      const row = document.createElement("div");
      row.className = "tip-row";
      const key = document.createElement("span");
      key.className = "key";
      key.style.background = s.color;
      const b = document.createElement("b");
      b.textContent = v == null ? "—" : o.fy(v);
      const name = document.createElement("span");
      name.textContent = s.name;
      row.append(key, b, name);
      tip.append(row);
    }
    tip.style.display = "block";
    const px = xs(k);
    tip.style.left = `${px + 12 + tip.offsetWidth > W ? px - 12 - tip.offsetWidth : px + 12}px`;
    tip.style.top = `${Math.max(0, Math.min(cy - r.top - 20, H - tip.offsetHeight))}px`;
  };
  root.addEventListener("pointermove", (e) => show((e as PointerEvent).clientX, (e as PointerEvent).clientY));
  root.addEventListener("pointerleave", () => { tip.style.display = "none"; cross.setAttribute("visibility", "hidden"); });
}

// Dumbbell chart: one row per item, two values per row on a shared horizontal axis, joined by a line.
// Used for the robustness sweep: survivors-only vs full universe for each grid setting.
export interface DumbbellRow {
  label: string;
  a: number; // first value (drawn with colorA)
  b: number;
  highlight?: boolean; // e.g. the current setting
  tip: string[]; // tooltip lines after the title
}

export interface DumbbellOptions {
  rows: DumbbellRow[];
  nameA: string;
  nameB: string;
  colorA: string;
  colorB: string;
  fx: (v: number) => string;
  label: string;
}

export function dumbbellChart(el: HTMLElement, o: DumbbellOptions) {
  if (!charts.has(el)) resizer?.observe(el);
  charts.set(el, () => drawDumbbell(el, o));
  drawDumbbell(el, o);
}

function drawDumbbell(el: HTMLElement, o: DumbbellOptions) {
  const W = Math.max(280, widths.get(el) || el.clientWidth || 800);
  drawnAt.set(el, W);
  el.replaceChildren();
  if (!o.rows.length) return;
  const narrow = W < 560;
  const ROW = 34;
  const M = { l: narrow ? 64 : 84, r: 16, t: 8, b: 30 };
  const H = M.t + o.rows.length * ROW + M.b;
  let lo = 0, hi = 0;
  for (const r of o.rows) { lo = Math.min(lo, r.a, r.b); hi = Math.max(hi, r.a, r.b); }
  if (lo === hi) { lo -= 0.1; hi += 0.1; }
  const step = niceStep(hi - lo, narrow ? 4 : 6);
  lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
  const xs = (v: number) => M.l + ((v - lo) / (hi - lo)) * (W - M.l - M.r);
  const yc = (i: number) => M.t + i * ROW + ROW / 2;
  const root = svg("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: "img", "aria-label": o.label });

  for (let v = lo; v <= hi + step / 2; v += step) {
    const zero = Math.abs(v) < step / 1e6;
    root.append(svg("line", { x1: xs(v), x2: xs(v), y1: M.t, y2: H - M.b, stroke: zero ? "var(--muted)" : "var(--grid)", "stroke-width": zero ? 1.5 : 1 }));
    const t = svg("text", { x: xs(v), y: H - 10, "text-anchor": "middle" });
    t.textContent = o.fx(zero ? 0 : v);
    root.append(t);
  }
  const hits: SVGElement[] = [];
  o.rows.forEach((r, i) => {
    const y = yc(i);
    if (r.highlight) root.append(svg("rect", { x: 0, y: y - ROW / 2 + 2, width: W, height: ROW - 4, rx: 6, fill: "var(--soft)" }));
    const lab = svg("text", { x: M.l - 12, y: y + 4, "text-anchor": "end", class: r.highlight ? "strong" : "" });
    lab.textContent = r.label;
    root.append(lab);
    root.append(svg("line", { x1: xs(r.a), x2: xs(r.b), y1: y, y2: y, stroke: "var(--muted)", "stroke-width": 2, "stroke-linecap": "round" }));
    root.append(svg("circle", { cx: xs(r.a), cy: y, r: 6, fill: o.colorA, stroke: "var(--surface)", "stroke-width": 2 }));
    root.append(svg("circle", { cx: xs(r.b), cy: y, r: 6, fill: o.colorB, stroke: "var(--surface)", "stroke-width": 2 }));
    const hit = svg("rect", { x: 0, y: y - ROW / 2, width: W, height: ROW, fill: "transparent" });
    hit.setAttribute("aria-label", `${r.label}: ${o.nameA} ${o.fx(r.a)}, ${o.nameB} ${o.fx(r.b)}`);
    hits.push(hit);
    root.append(hit);
  });
  el.append(root);

  const tip = document.createElement("div");
  tip.className = "tip";
  el.append(tip);
  hits.forEach((hit, i) => {
    const r = o.rows[i];
    hit.addEventListener("pointerenter", () => {
      tip.replaceChildren(Object.assign(document.createElement("div"), { className: "tip-title", textContent: r.label }));
      for (const [name, v, color] of [[o.nameA, r.a, o.colorA], [o.nameB, r.b, o.colorB]] as const) {
        const row = document.createElement("div");
        row.className = "tip-row";
        const key = document.createElement("span");
        key.className = "key";
        key.style.background = color;
        const b = document.createElement("b");
        b.textContent = o.fx(v);
        const n = document.createElement("span");
        n.textContent = name;
        row.append(key, b, n);
        tip.append(row);
      }
      for (const line of r.tip) tip.append(Object.assign(document.createElement("div"), { className: "tip-title", textContent: line }));
      tip.style.display = "block";
      const x = Math.max(r.a, r.b);
      const px = xs(x) + 14;
      tip.style.left = `${px + tip.offsetWidth > W ? Math.max(0, xs(Math.min(r.a, r.b)) - 14 - tip.offsetWidth) : px}px`;
      tip.style.top = `${Math.max(0, Math.min(yc(i) - 20, H - tip.offsetHeight))}px`;
    });
    hit.addEventListener("pointerleave", () => { tip.style.display = "none"; });
  });
}

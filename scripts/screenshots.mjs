// Takes the README screenshots from a running dev server (npm run dev), with headless Chrome over the
// DevTools protocol: waits until the Web Worker has drawn the results, then captures page sections.
//
//   node scripts/screenshots.mjs [--base http://localhost:5180] [--chrome "C:/Program Files/Google/Chrome/Application/chrome.exe"]
//
// Writes docs/screenshots/*.png. Uses Node's built-in WebSocket; no dependencies.
import { spawn } from "node:child_process";
import { mkdir, writeFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, all) => (x.startsWith("--") ? [...a, [x.slice(2), all[i + 1]]] : a), []));
const BASE = args.base ?? "http://localhost:5180";
const CHROME = args.chrome ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";
const PORT = 9333;
const OUT = "docs/screenshots";

// Each shot: page settings in the link, the element to capture, and the viewport width. `click` presses a
// button first and `until` (a JS expression) waits for its result, e.g. the robustness sweep.
const SHOTS = [
  { file: "1-survivorship-gap.png", hash: "theme=light", selector: "#gap", width: 1440, pad: 0 },
  { file: "2-equity.png", hash: "theme=light", selector: "#chart-equity", card: true, width: 1440 },
  {
    file: "3-robustness-sweep.png", hash: "strategy=trend&theme=light", selector: "#sweep-card", width: 1440,
    click: "#sweep-run", until: "/settings, \\d+ backtests/.test(document.getElementById('sweep-status').textContent)",
  },
  { file: "4-stats-and-fate.png", hash: "theme=light", selector: ".grid2", width: 1440 },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const profile = await mkdtemp(join(tmpdir(), "undertow-shots-"));
const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", "--hide-scrollbars", `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, "--window-size=1440,1000", "about:blank"], { stdio: "ignore" });

try {
  let version;
  for (let i = 0; i < 50 && !version; i++) {
    try { version = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); } catch { await sleep(200); }
  }
  if (!version) throw new Error("Chrome didn't start");
  const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = targets.find((t) => t.type === "page");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let seq = 0;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) { const { resolve, reject } = pending.get(msg.id); pending.delete(msg.id); msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result); }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => { const id = ++seq; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
  const evaluate = async (expression) => (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result.value;

  await send("Page.enable");
  await send("Runtime.enable");
  await mkdir(OUT, { recursive: true });

  for (const shot of SHOTS) {
    await send("Emulation.setDeviceMetricsOverride", { width: shot.width, height: 1000, deviceScaleFactor: 2, mobile: false });
    await send("Page.navigate", { url: "about:blank" });
    await send("Page.navigate", { url: `${BASE}/#${shot.hash}` });
    // Wait for the worker's answer to be drawn.
    const ready = await evaluate(`new Promise((res) => { const t0 = Date.now(); (function poll() {
      if (document.body && document.body.dataset.timing && !document.body.classList.contains("busy")) return res(true);
      if (Date.now() - t0 > 120000) return res(false); setTimeout(poll, 250); })(); })`);
    if (!ready) throw new Error(`timed out waiting for results (${shot.file})`);
    if (shot.click) {
      await evaluate(`document.querySelector(${JSON.stringify(shot.click)}).click()`);
      const done = await evaluate(`new Promise((res) => { const t0 = Date.now(); (function poll() {
        if (${shot.until}) return res(true);
        if (Date.now() - t0 > 180000) return res(false); setTimeout(poll, 250); })(); })`);
      if (!done) throw new Error(`timed out after clicking ${shot.click} (${shot.file})`);
    }
    await sleep(600); // fonts and the last paint
    const box = await evaluate(`(() => { let el = document.querySelector(${JSON.stringify(shot.selector)});
      ${shot.card ? "el = el.closest('.card') || el;" : ""}
      const r = el.getBoundingClientRect(); return { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height }; })()`);
    const pad = shot.pad ?? 12;
    const clip = { x: Math.max(0, box.x - pad), y: Math.max(0, box.y - pad), width: box.w + 2 * pad, height: Math.min(box.h + 2 * pad, shot.maxHeight ?? Infinity), scale: 1 };
    const { data } = await send("Page.captureScreenshot", { format: "png", clip, captureBeyondViewport: true });
    await writeFile(join(OUT, shot.file), Buffer.from(data, "base64"));
    process.stdout.write(`${OUT}/${shot.file}  ${Math.round(clip.width)}x${Math.round(clip.height)}\n`);
  }
  ws.close();
} finally {
  chrome.kill();
  await sleep(500);
  await rm(profile, { recursive: true, force: true }).catch(() => {});
}

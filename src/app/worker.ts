/// <reference lib="webworker" />
// Holds the data set and runs backtests off the main thread. A burst of "run" requests (someone typing
// in a field) collapses to the newest one: older runs are skipped, never computed and thrown away.
import { unpack } from "../engine/data";
import { Engine, type Request, type Response } from "./compute";

const engine = new Engine();
let pendingRun: Extract<Request, { type: "run" }> | null = null;

const reply = (r: Response) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(r);

// Only the newest sweep runs; a new sweep or a new data set stops the current one between grid points.
let currentSweep = 0;
const nextTask = () => new Promise((r) => setTimeout(r, 0));

async function sweep(req: Extract<Request, { type: "sweep" }>) {
  currentSweep = req.id;
  const t = performance.now();
  try {
    for (const step of engine.sweep(req.cfg, req.onlyMints)) {
      if (currentSweep !== req.id) return;
      reply({ id: req.id, type: "sweep-row", ...step });
      await nextTask(); // let pending runs and newer requests in
      if (currentSweep !== req.id) return;
    }
    reply({ id: req.id, type: "sweep-done", ms: Math.round(performance.now() - t) });
  } catch (e) {
    reply({ id: req.id, type: "error", message: (e as Error).message });
  }
}

async function handle(req: Request) {
  try {
    if (req.type === "sweep") return void sweep(req);
    if (req.type === "load") {
      currentSweep = 0;
      const res = await fetch(req.url);
      if (!res.ok) throw new Error(`Couldn't load the data set (${res.status}).`);
      reply({ id: req.id, type: "loaded", meta: engine.setDataset(unpack(await res.json())) });
    } else if (req.type === "wallet") {
      reply({ id: req.id, type: "wallet", rows: engine.wallet(req.cfg, req.holdings) });
    }
  } catch (e) {
    reply({ id: req.id, type: "error", message: (e as Error).message });
  }
}

function runPending() {
  const req = pendingRun;
  pendingRun = null;
  if (!req) return;
  try {
    const t = performance.now();
    const comparison = engine.run(req.cfg, req.onlyMints);
    reply({ id: req.id, type: "result", comparison, ms: Math.round(performance.now() - t) });
  } catch (e) {
    reply({ id: req.id, type: "error", message: (e as Error).message });
  }
}

self.onmessage = (ev: MessageEvent<Request>) => {
  const req = ev.data;
  if (req.type === "run") {
    const first = pendingRun === null;
    pendingRun = req;
    if (first) setTimeout(runPending, 0); // let queued messages land first, then run only the newest
  } else {
    void handle(req);
  }
};

// Read-only Solana RPC relay for the wallet check. Public RPC endpoints answer server requests but refuse
// browser ones (403 "Access forbidden" on any request carrying an Origin), so the page asks this relay
// instead. It forwards a single read method and nothing else, so it can't be used as an open RPC.
// Used by the Vite dev server (vite.config.ts) and meant to run unchanged as a hosting function later.

export const UPSTREAM_RPC = "https://api.mainnet-beta.solana.com";
const ALLOWED = new Set(["getTokenAccountsByOwner"]);
const TOKEN_PROGRAMS = new Set(["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"]);
const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export interface RelayResult { status: number; body: string }

/** Validates one JSON-RPC request; returns an error message, or null if it may be forwarded. */
export function rejectReason(req: unknown): string | null {
  if (!req || typeof req !== "object" || Array.isArray(req)) return "send one JSON-RPC request (no batches)";
  const r = req as { jsonrpc?: unknown; method?: unknown; params?: unknown };
  if (r.jsonrpc !== "2.0") return "jsonrpc must be 2.0";
  if (typeof r.method !== "string" || !ALLOWED.has(r.method)) return "only getTokenAccountsByOwner is relayed";
  const p = r.params;
  if (!Array.isArray(p) || p.length < 2 || typeof p[0] !== "string" || !ADDRESS.test(p[0])) return "params[0] must be a Solana address";
  const filter = p[1] as { programId?: unknown } | null;
  if (!filter || typeof filter !== "object" || typeof filter.programId !== "string" || !TOKEN_PROGRAMS.has(filter.programId)) return "params[1] must be { programId: <SPL Token program> }";
  return null;
}

export async function relay(rawBody: string, upstream = UPSTREAM_RPC, fetchFn: typeof fetch = fetch): Promise<RelayResult> {
  let req: unknown;
  try { req = JSON.parse(rawBody); } catch { return error(400, null, "invalid JSON"); }
  const reason = rejectReason(req);
  const id = (req as { id?: unknown } | null)?.id ?? null;
  if (reason) return error(400, id, reason);
  try {
    // A server-side request carries no Origin header, which is what the public endpoint accepts.
    const res = await fetchFn(upstream, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(req) });
    return { status: res.status, body: await res.text() };
  } catch (e) {
    return error(502, id, `upstream RPC unreachable: ${(e as Error).message}`);
  }
}

function error(status: number, id: unknown, message: string): RelayResult {
  return { status, body: JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32600, message } }) };
}

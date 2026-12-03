// Cloudflare Pages Function: POST /api/rpc on the deployed site. Same read-only relay as the dev server
// (server/rpc-proxy.ts): it forwards getTokenAccountsByOwner for the wallet check and refuses anything else.
//
// The public Solana endpoint rejects every request that comes from a Cloudflare Worker (it blocks the
// CF-Worker header Cloudflare adds to all outgoing requests), so the deployed site needs its own RPC URL:
// set SOLANA_RPC_URL as an encrypted environment variable in the Pages project (for local testing with
// `wrangler pages dev`, put it in .dev.vars, which is gitignored). The URL may contain an API key; it stays
// on the server and is never sent to the browser.
import { relay, UPSTREAM_RPC } from "../../server/rpc-proxy";

interface Env { SOLANA_RPC_URL?: string }

const MAX_BODY = 10_000; // a valid request is a few hundred bytes

export async function onRequestPost({ request, env }: { request: Request; env: Env }): Promise<Response> {
  const body = await request.text();
  if (body.length > MAX_BODY) return json(413, { jsonrpc: "2.0", id: null, error: { code: -32600, message: "request too large" } });
  const out = await relay(body, env.SOLANA_RPC_URL || UPSTREAM_RPC);
  return new Response(out.body, { status: out.status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
}

export function onRequestGet(): Response {
  return json(405, { jsonrpc: "2.0", id: null, error: { code: -32600, message: "POST a JSON-RPC request" } });
}

function json(status: number, value: unknown): Response {
  return new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
}

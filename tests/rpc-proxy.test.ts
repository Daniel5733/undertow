import { describe, expect, it } from "vitest";
import { rejectReason, relay } from "../server/rpc-proxy";

const OWNER = "vines1vzrYbzLMRdu58ou5XTby4qAqVRLmqo36NKPTg";
const TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const ok = { jsonrpc: "2.0", id: 7, method: "getTokenAccountsByOwner", params: [OWNER, { programId: TOKEN }, { encoding: "jsonParsed" }] };

describe("read-only RPC relay", () => {
  it("accepts only the token-accounts read for a valid address and token program", () => {
    expect(rejectReason(ok)).toBeNull();
    expect(rejectReason({ ...ok, method: "sendTransaction" })).toMatch(/only getTokenAccountsByOwner/);
    expect(rejectReason({ ...ok, method: "getBalance" })).toMatch(/only/);
    expect(rejectReason([ok])).toMatch(/no batches/);
    expect(rejectReason({ ...ok, params: ["not-an-address", { programId: TOKEN }] })).toMatch(/address/);
    expect(rejectReason({ ...ok, params: [OWNER, { mint: TOKEN }] })).toMatch(/programId/);
    expect(rejectReason({ ...ok, params: [OWNER, { programId: "11111111111111111111111111111111" }] })).toMatch(/SPL Token/);
  });

  it("forwards an allowed request without an Origin header and passes the answer through", async () => {
    let seen: { url: string; init: RequestInit } | null = null;
    const fake = (async (url: string, init: RequestInit) => { seen = { url, init }; return new Response('{"jsonrpc":"2.0","id":7,"result":{"value":[]}}', { status: 200 }); }) as unknown as typeof fetch;
    const out = await relay(JSON.stringify(ok), "https://rpc.example", fake);
    expect(out.status).toBe(200);
    expect(JSON.parse(out.body).result.value).toEqual([]);
    expect(seen!.url).toBe("https://rpc.example");
    expect(Object.keys(seen!.init.headers as Record<string, string>)).toEqual(["content-type"]);
  });

  it("answers bad requests itself, with a JSON-RPC error and no upstream call", async () => {
    let called = false;
    const fake = (async () => { called = true; return new Response("{}"); }) as unknown as typeof fetch;
    const bad = await relay(JSON.stringify({ ...ok, method: "sendTransaction" }), "https://rpc.example", fake);
    expect(bad.status).toBe(400);
    expect(JSON.parse(bad.body)).toMatchObject({ id: 7, error: { code: -32600 } });
    expect((await relay("{nope", "https://rpc.example", fake)).status).toBe(400);
    expect(called).toBe(false);
  });

  it("reports an unreachable upstream as 502", async () => {
    const fake = (async () => { throw new Error("offline"); }) as unknown as typeof fetch;
    const out = await relay(JSON.stringify(ok), "https://rpc.example", fake);
    expect(out.status).toBe(502);
    expect(JSON.parse(out.body).error.message).toMatch(/offline/);
  });
});

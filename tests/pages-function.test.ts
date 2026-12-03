import { afterEach, describe, expect, it, vi } from "vitest";
import { onRequestGet, onRequestPost } from "../functions/api/rpc";

const ok = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getTokenAccountsByOwner", params: ["vines1vzrYbzLMRdu58ou5XTby4qAqVRLmqo36NKPTg", { programId: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" }, { encoding: "jsonParsed" }] });
const post = (body: string) => new Request("https://undertow.test/api/rpc", { method: "POST", body, headers: { "content-type": "application/json" } });

describe("Pages Function /api/rpc", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("forwards to SOLANA_RPC_URL when it is set, and never caches", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => { calls.push(url); return new Response('{"jsonrpc":"2.0","id":1,"result":{"value":[]}}'); });
    const res = await onRequestPost({ request: post(ok), env: { SOLANA_RPC_URL: "https://rpc.example/?api-key=secret" } });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(calls).toEqual(["https://rpc.example/?api-key=secret"]);
    expect(await res.text()).not.toContain("secret");
  });

  it("falls back to the public endpoint without SOLANA_RPC_URL", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => { calls.push(url); return new Response("{}"); });
    await onRequestPost({ request: post(ok), env: {} });
    expect(calls).toEqual(["https://api.mainnet-beta.solana.com"]);
  });

  it("refuses requests from other websites, accepts same-origin and origin-less ones", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => { calls.push(url); return new Response("{}"); });
    const from = (origin: string) => new Request("https://undertow.test/api/rpc", { method: "POST", body: ok, headers: { "content-type": "application/json", origin } });
    expect((await onRequestPost({ request: from("https://evil.example"), env: {} })).status).toBe(403);
    expect((await onRequestPost({ request: from("https://undertow.test"), env: {} })).status).toBe(200);
    expect((await onRequestPost({ request: post(ok), env: {} })).status).toBe(200);
    expect(calls.length).toBe(2);
  });

  it("refuses oversized bodies and GET", async () => {
    expect((await onRequestPost({ request: post("x".repeat(20_000)), env: {} })).status).toBe(413);
    expect(onRequestGet().status).toBe(405);
  });
});

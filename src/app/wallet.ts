// Read-only wallet check: lists the SPL tokens a Solana address holds (no signature, no funds touched).
// Public RPC endpoints refuse requests from web pages, so by default the page goes through the app's own
// read-only relay (/api/rpc, server/rpc-proxy.ts). VITE_SOLANA_RPC can point at your own RPC instead.
const RPC = (import.meta.env.VITE_SOLANA_RPC as string | undefined) || "/api/rpc";
const TOKEN_PROGRAMS = ["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"];

export interface Holding { mint: string; amount: number }

interface PhantomProvider { isPhantom?: boolean; connect: () => Promise<{ publicKey: { toString(): string } }> }

export function phantom(): PhantomProvider | null {
  const w = window as unknown as { phantom?: { solana?: PhantomProvider }; solana?: PhantomProvider };
  return w.phantom?.solana ?? (w.solana?.isPhantom ? w.solana : null);
}

export async function connectPhantom(): Promise<string> {
  const p = phantom();
  if (!p) throw new Error("Phantom is not installed in this browser. Paste an address instead.");
  const { publicKey } = await p.connect(); // asks the user to approve the connection; no transaction
  return publicKey.toString();
}

export function isAddress(s: string): boolean {
  return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s.trim());
}

export async function holdings(owner: string): Promise<Holding[]> {
  const out = new Map<string, number>();
  for (const programId of TOKEN_PROGRAMS) {
    const res = await fetch(RPC, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getTokenAccountsByOwner", params: [owner, { programId }, { encoding: "jsonParsed" }] }),
    });
    let json: { error?: { message?: string }; result?: { value: unknown[] } };
    try { json = await res.json(); } catch { throw new Error(`the Solana RPC relay didn't answer (HTTP ${res.status}).`); }
    if (json.error) throw new Error(json.error.message ?? "RPC error");
    if (!json.result) throw new Error("empty answer from the Solana RPC.");
    for (const acc of json.result.value as { account: { data: { parsed: { info: { mint: string; tokenAmount: { uiAmount: number | null } } } } } }[]) {
      const info = acc.account.data.parsed.info;
      const amt = info.tokenAmount.uiAmount ?? 0;
      if (amt > 0) out.set(info.mint, (out.get(info.mint) ?? 0) + amt);
    }
  }
  return [...out].map(([mint, amount]) => ({ mint, amount }));
}

import { defineConfig, type Connect, type Plugin } from "vite";
import { relay } from "./server/rpc-proxy";

// POST /api/rpc -> read-only Solana RPC relay (see server/rpc-proxy.ts), for `npm run dev` and `npm run preview`.
function rpcRelay(): Plugin {
  const handler: Connect.NextHandleFunction = (req, res, next) => {
    if (req.url !== "/api/rpc") return next();
    if (req.method !== "POST") { res.statusCode = 405; res.end(); return; }
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (chunk: string) => {
      body += chunk;
      if (body.length > 10_000) req.destroy(); // a valid request is a few hundred bytes
    });
    req.on("end", async () => {
      const out = await relay(body);
      res.statusCode = out.status;
      res.setHeader("content-type", "application/json");
      res.end(out.body);
    });
  };
  return {
    name: "undertow-rpc-relay",
    configureServer: (server) => { server.middlewares.use(handler); },
    configurePreviewServer: (server) => { server.middlewares.use(handler); },
  };
}

export default defineConfig({ plugins: [rpcRelay()] });

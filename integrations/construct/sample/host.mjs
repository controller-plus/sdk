// A local Controller+ host for a Construct 3 game.
//
//   node integrations/construct/sample/host.mjs
//
// Phones join through the QR code on http://127.0.0.1:49070/ (or the plugin's QR overlay). The Construct
// game reads its host credentials from /host-credentials at run time, so the host token is never saved in
// the Construct project or shown to a phone. That route answers only requests that come from this computer
// and only browsers from an origin you list in CONSTRUCT_ORIGINS (the preview page's origin).
import http from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ControllerHost, serveControllerAssets } from "../../../adapters/node-host.mjs";

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

export async function startHost({ port = Number(process.env.PORT || 49070), origin = process.env.PUBLIC_ORIGIN,
  constructOrigins = (process.env.CONSTRUCT_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean),
  title = "Construct phone dots", maxPlayers = 4 } = {}) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("PORT must be a number from 1024 to 65535.");
  for (const o of constructOrigins) { const u = new URL(o); if (u.origin !== o) throw new Error("CONSTRUCT_ORIGINS entries are origins such as http://localhost:50000, with no path."); }
  const publicOrigin = new URL(origin || `http://127.0.0.1:${port}`);
  const localAuthorities = new Set([`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]);
  if (publicOrigin.pathname !== "/" || publicOrigin.search || publicOrigin.hash || publicOrigin.username) throw new Error("PUBLIC_ORIGIN is an origin with no path or login.");
  let host;
  const server = http.createServer(async (req, res) => {
    try {
      if (await serveControllerAssets(req, res)) return;
      const url = new URL(req.url, publicOrigin);
      if (url.pathname === "/host-credentials") return credentials(req, res);
      if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405); return res.end(); }
      if (url.pathname === "/qr.svg") {
        res.writeHead(200, { "Content-Type": "image/svg+xml", "Cache-Control": "no-store" });
        return res.end(await host.qrSVG());
      }
      if (url.pathname === "/") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
        return res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>` +
          `<body style="font:16px sans-serif;text-align:center"><h1>${title}</h1><p>Scan with your phone camera to join.</p>` +
          `<img src="/qr.svg" width="320" height="320" alt="Join QR code" style="image-rendering:pixelated"><p>Players: <span id="n">0</span></p>` +
          `<script>setInterval(async()=>{try{const s=await(await fetch('/players.json',{cache:'no-store'})).json();document.getElementById('n').textContent=s.length}catch{}},1000)</script>`);
      }
      if (url.pathname === "/players.json") {
        res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        return res.end(JSON.stringify([...host.players.values()].map((p) => ({ id: p.id, name: p.name }))));
      }
      res.writeHead(404); res.end("Not found.");
    } catch (error) {
      if (!res.headersSent) res.writeHead(500);
      res.end("Could not answer. Try again.");
      console.error(error.message);
    }
  });
  function credentials(req, res) {
    const headers = { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Vary": "Origin" };
    const from = req.headers.origin;
    const allowed = req.method === "GET" && LOOPBACK.has(req.socket.remoteAddress) &&
      localAuthorities.has(req.headers.host) && (!from || constructOrigins.includes(from));
    if (!allowed) { res.writeHead(403, headers); return res.end('{"error":"forbidden"}'); }
    if (from) headers["Access-Control-Allow-Origin"] = from;
    const { room, hostToken, joinURL, endpoint } = host.credentials();
    res.writeHead(200, headers);
    res.end(JSON.stringify({ room, hostToken, joinURL, endpoint }));
  }
  host = new ControllerHost({ server, origin: publicOrigin.origin, allowedOrigins: constructOrigins,
    game: { id: "construct-dots", name: title, controls: {} }, maxPlayers });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, process.env.BIND || "127.0.0.1", () => { server.off("error", reject); resolve(); });
  });
  return { host, server, origin: publicOrigin.origin, port,
    async close() { await host.close(); server.closeAllConnections(); await new Promise((r) => server.close(r)); } };
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const app = await startHost();
  console.log(`Host ready. Open ${app.origin}/ for the QR code.`);
  console.log("Set CONSTRUCT_ORIGINS to your Construct preview origin before starting, then use 'Open local room from credentials address' with " + app.origin + "/host-credentials");
  console.log("For phones on your Wi-Fi, set PUBLIC_ORIGIN (and BIND=0.0.0.0). Ctrl+C stops the host.");
  const stop = async () => { await app.close(); };
  process.once("SIGINT", stop); process.once("SIGTERM", stop);
}

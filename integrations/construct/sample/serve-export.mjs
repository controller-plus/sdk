// Serves a Construct "Web (HTML5)" export of the Phone Dots project on loopback, together with the local Controller+ host.
//
//   node integrations/construct/sample/serve-export.mjs <folder with index.html> [--page-port 50111] [--host-port 49070]
//
// Unzip the export from Construct (Menu, Project, Export, Web (HTML5)) into a new empty folder first. The game page is
// served from http://127.0.0.1:<page-port>/ and is the only origin the host's credentials route answers. Both servers listen on
// 127.0.0.1 only. Open the page URL this prints in any browser on this computer, scan the QR code with phones (on the same
// computer's loopback only if you use the test driver, or start the host yourself with BIND and PUBLIC_ORIGIN for real phones).
import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { startHost } from "./host.mjs";

const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".json": "application/json", ".css": "text/css",
  ".png": "image/png", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json", ".wasm": "application/wasm", ".md": "text/markdown" };

export async function serveExport({ dir, pagePort = 50111, hostPort = 49070 }) {
  const root = path.resolve(dir);
  const pageOrigin = `http://127.0.0.1:${pagePort}`;
  const app = await startHost({ port: hostPort, constructOrigins: [pageOrigin] });
  const server = http.createServer(async (req, res) => {
    try {
      if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405); return res.end(); }
      let name = decodeURIComponent(new URL(req.url, pageOrigin).pathname);
      if (name.endsWith("/")) name += "index.html";
      const file = path.join(root, name);
      if (file !== root && !file.startsWith(root + path.sep)) { res.writeHead(403); return res.end(); }
      const body = await readFile(file);
      res.writeHead(200, { "Content-Type": types[path.extname(file)] || "application/octet-stream", "Cache-Control": "no-store" });
      res.end(req.method === "HEAD" ? undefined : body);
    } catch { res.writeHead(404); res.end("Not found."); }
  });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(pagePort, "127.0.0.1", resolve); });
  return { app, pageOrigin, async close() { await app.close(); server.closeAllConnections(); await new Promise((r) => server.close(r)); } };
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? Number(process.argv[i + 1]) : d; };
  const dir = process.argv[2];
  if (!dir || dir.startsWith("--")) { console.error("Usage: node serve-export.mjs <export folder> [--page-port N] [--host-port N]"); process.exit(2); }
  const site = await serveExport({ dir, pagePort: arg("--page-port", 50111), hostPort: arg("--host-port", 49070) });
  console.log(`Game: ${site.pageOrigin}/   Host: ${site.app.origin}/   Ctrl+C stops both.`);
  const stop = async () => { await site.close(); };
  process.once("SIGINT", stop); process.once("SIGTERM", stop);
}

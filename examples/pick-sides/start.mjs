import {createServer} from "node:http";
import {readFile} from "node:fs/promises";
const root = new URL("../../", import.meta.url);
const files = new Map([
  ["/", ["examples/pick-sides/index.html", "text/html; charset=utf-8"]],
  ["/assets/bricolage-800.ttf", ["assets/bricolage-800.ttf", "font/ttf"]],
  ["/assets/dm-sans-600.ttf", ["assets/dm-sans-600.ttf", "font/ttf"]]
]);
const port = Number(process.env.PORT || 49714);
const server = createServer(async (req, res) => {
  const path = req.url.split("?")[0];
  const entry = files.get(path) ?? (/^\/src\/[a-z0-9-]+\.mjs$/.test(path) ? [path.slice(1), "text/javascript"] : null);
  try {
    if(entry && req.method === "GET"){
      const data = await readFile(new URL(entry[0],root));
      res.writeHead(200,{"Content-Type":entry[1],"Cache-Control":"no-store"}).end(data);
      return;
    }
  } catch { /* Respond with the same public missing-file message. */ }
  res.writeHead(404).end("File unavailable");
});
server.listen(port,"127.0.0.1",()=>console.log("Choose sides at http://127.0.0.1:"+server.address().port+"/"));

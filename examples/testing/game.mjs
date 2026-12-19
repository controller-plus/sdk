import http from "node:http";
import { ControllerHost, serveControllerAssets } from "../../adapters/node-host.mjs";
import { surface, column, lcd, keys } from "../../src/surface.mjs";

/** A local private-choice game. Only the answer count is public. */
export async function startGame({ firstPort = Number(process.env.CONTROLLER_PLUS_TEST_FIRST_PORT || 49300),
  lastPort = Number(process.env.CONTROLLER_PLUS_TEST_LAST_PORT || 49399) } = {}) {
  const answers = new Map(), inputs = new Map(), receipts = [];
  const server = http.createServer(async (req, res) => {
    try {
      if (await serveControllerAssets(req, res)) return;
      res.writeHead(404); res.end();
    } catch { res.writeHead(500); res.end(); }
  });
  try {
    let port;
    for (port = firstPort; port <= lastPort; port++) {
      try {
        await new Promise((resolve, reject) => {
          server.once("error", reject);
          server.listen(port, "127.0.0.1", () => { server.off("error", reject); resolve(); });
        });
        break;
      } catch (error) { if (error.code !== "EADDRINUSE") throw error; }
    }
    if (!server.listening) throw new Error("No free test port in the requested range");
    const host = new ControllerHost({ server, origin: `http://127.0.0.1:${server.address().port}`,
      game: { id: "testing-example", name: "Choose a route", controls: {} }, maxPlayers: 8 });
    function view(playerId) {
      const answer = answers.get(playerId);
      return surface({ id: `route/${answer ? "receipt" : "choice"}`, root: column([
        lcd({ size: 100, title: answer ? "Choice received" : "Choose your route",
          text: answer ? `You chose ${answer}` : "Forest or river?" }),
        keys(["forest", "river"].map(id => ({ id, label: id === "forest" ? "Forest" : "River",
          event: "choice", payload: { target: id }, disabled: !!answer })), { shape: "tile", columns: 2 }),
      ]) });
    }
    host.setDefaultView(view(null));
    host.on("event", ({ playerId, event, payload }) => {
      if (event === "feedback-result") { receipts.push({ playerId, ...payload }); return; }
      if (event !== "choice" || answers.has(playerId) || !host.players.get(playerId)?.socket) return;
      if (!["forest", "river"].includes(payload.target)) return;
      answers.set(playerId, payload.target);
      host.setView(playerId, view(playerId));
      host.publish({ answered: answers.size });
      host.playFeedback(playerId, "ui.confirm", { id: `choice-${playerId}` });
    });
    host.on("input", ({ playerId, input }) => inputs.set(playerId, input));
    host.publish({ answered: 0 });
    let closing;
    return { host, server, answers, inputs, receipts, joinURL: host.credentials().joinURL,
      close() {
        return closing ||= (async () => {
          await host.close();
          server.closeAllConnections();
          await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
        })();
      } };
  } catch (error) { server.closeAllConnections(); server.close(); throw error; }
}

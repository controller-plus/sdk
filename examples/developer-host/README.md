# Run a controller host on your own server

From the unpacked SDK archive (or a source checkout, after `npm ci`), run `node examples/developer-host/server.mjs`. Open the printed host-screen URL on that computer. Scan its QR with your phone. The example chooses a local network address; set `PUBLIC_ORIGIN` if it chooses the wrong interface.

Temporary engine credentials are in `.local/developer-session.json`, readable only by the local owner. Give the host token to your game at runtime. Do not put it in scenes, source or shared logs. The QR carries player authority only.

The root host page is restricted to the machine's own addresses. The phone controller is served at `/join` and `/sdk/`. This is a local development example; internet hosting needs your own authentication and TLS. The vendor website and relay are not required.

`ControllerHost.qrSVG()` and `qrPNG()` generate scannable images directly for a game UI. Inputs arrive through `host.on('input', ...)`; `setView`, `playFeedback`, `rumble` and `stopFeedback` send targeted output to phones.

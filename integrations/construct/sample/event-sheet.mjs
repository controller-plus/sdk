// The Phone Dots event sheet, written as code. Every line is one event of the Construct sheet in EVENT-SHEET.md
// and uses only the plugin's own conditions, actions and expressions: `on` is a condition, `act` an action and
// `exp` an expression. The tests run this file against the built add-on, in main and worker mode.
export default function sheet(c) {
  const v = c.vars;
  Object.assign(v, { dots: {}, order: 0, events: [], choices: [], presses: 0, releases: 0, east: 0, errors: [] });
  const log = (...a) => v.events.push(a.join(" "));

  c.on("OnRoomReady", [], () => log("ready", c.exp("RoomCode") ? "code" : "nocode"));
  c.on("OnError", [], () => v.errors.push(c.exp("LastError")));
  c.on("OnPlayerJoined", [], () => {
    const id = c.exp("CurrentPlayer");
    v.dots[id] = { x: 80 + 70 * v.order++, y: 200, score: 0, away: false, name: c.exp("CurrentPlayerName") };
    c.act("SetGamepad", id, "Phone dots", "Move, A scores");
    log("joined", id);
  });
  c.on("OnPlayerResumed", [], () => { v.dots[c.exp("CurrentPlayer")].away = false; log("resumed", c.exp("CurrentPlayer")); });
  c.on("OnPlayerLeft", [], () => { const d = v.dots[c.exp("CurrentPlayer")]; if (d) d.away = true; log("left", c.exp("CurrentPlayer")); });
  c.on("OnPlayerRemoved", [], () => { delete v.dots[c.exp("CurrentPlayer")]; log("removed", c.exp("CurrentPlayer")); });
  c.on("OnActionPressed", ["", 0], () => {                       // action 0 is "primary"
    const id = c.exp("CurrentPlayer");
    v.dots[id].score++; v.presses++;
    c.act("PlayCue", id, "game.pickup", 1);
    c.act("Rumble", id, 0.4, 0.2, 100);
  });
  c.on("OnActionReleased", ["", 0], () => { v.releases++; });
  c.on("OnButtonPressed", ["", 1], () => { v.east++; });          // button 1 is face.east
  c.on("OnPlayerEvent", ["", "choice"], () => v.choices.push([c.exp("CurrentPlayer"), c.exp("CurrentTarget")]));
  c.on("OnConnectionLost", [], () => log("connection-lost"));
  c.on("OnConnectionRestored", [], () => log("connection-restored"));
  c.on("OnInvitationChanged", [], () => log("invitation"));

  c.tick((dt) => {                                                // Every tick
    for (let i = 0; i < c.exp("PlayerCount"); i++) {
      const id = c.exp("PlayerIDAt", i), d = v.dots[id];
      if (!d || d.away) continue;
      d.x += c.exp("MoveX", id) * 200 * dt;
      d.y += c.exp("MoveY", id) * 200 * dt;
    }
  });
}

// Two events a game can have: an action that fails inside another event, and a code on the screen.
export default function sheet(c) {
  const v = c.vars;
  Object.assign(v, { errors: 0, after: [] });
  c.on("OnError", [], () => v.errors++);
  c.on("OnPlayerJoined", [], () => {
    c.act("ShowChoices", c.exp("CurrentPlayer"), "Vote", "Pick one", "");   // no choices: On error runs here, at once
    v.after.push(c.exp("CurrentPlayer"));
  });
}

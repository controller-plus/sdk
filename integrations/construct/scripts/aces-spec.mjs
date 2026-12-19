// The single description of every action, condition and expression. gen-aces.mjs turns it into aces.json and
// lang/en-US.json, so the two never disagree. Edit here, then run: node integrations/construct/scripts/gen-aces.mjs
export const PLUGIN_ID = "ControllerPlus_Phones";

export const CATEGORIES = { room: "Controller+ room", players: "Controller+ players", input: "Controller+ input", output: "Controller+ phone screens and feedback" };

const BUTTON_LABELS = {
  "face-south": "Face button, bottom (A on standard)", "face-east": "Face button, right", "face-west": "Face button, left", "face-north": "Face button, top",
  "shoulder-left": "Left shoulder", "shoulder-right": "Right shoulder", "trigger-left": "Left trigger", "trigger-right": "Right trigger",
  "menu-select": "Select / Back", "menu-start": "Start / Pause", "stick-left-press": "Left stick press", "stick-right-press": "Right stick press",
  "dpad-up": "D-pad up", "dpad-down": "D-pad down", "dpad-left": "D-pad left", "dpad-right": "D-pad right",
};
const ACTION_LABELS = { primary: "Primary (bottom face button)", secondary: "Secondary (right face button)", extra: "Extra (left face button)",
  special: "Special (top face button)", pause: "Pause (Start)", back: "Back (Select)", leftTrigger: "Left trigger", rightTrigger: "Right trigger" };

const player = (desc = "Player ID such as p1. Leave empty to match any player.") => ({ id: "player", type: "string", initialValue: '""', name: "Player", desc });
const playerReq = (desc = "Player ID such as p1.") => ({ id: "player", type: "string", initialValue: '"p1"', name: "Player", desc });
const button = { id: "button", type: "combo", items: Object.keys(BUTTON_LABELS), initialValue: "face-south", name: "Button", desc: "Which button.", labels: BUTTON_LABELS };
const action = { id: "action", type: "combo", items: Object.keys(ACTION_LABELS), initialValue: "primary", name: "Action", desc: "Which game action.", labels: ACTION_LABELS };
const num = (id, name, desc, initialValue) => ({ id, type: "number", initialValue: String(initialValue), name, desc });
const str = (id, name, desc, initialValue = '""') => ({ id, type: "string", initialValue, name, desc });

export const CONDITIONS = [
  ["room", "on-room-ready", "OnRoomReady", "On room ready", "On room ready", "Triggers when a room is open and phones can join.", { trigger: true, highlight: true }],
  ["room", "on-error", "OnError", "On error", "On error", "Triggers when opening the room or sending to a phone fails. Read LastError.", { trigger: true }],
  ["room", "on-connection-lost", "OnConnectionLost", "On connection lost", "On connection lost", "Triggers when the game loses its host connection. Every player is released and neutral until it returns.", { trigger: true }],
  ["room", "on-connection-restored", "OnConnectionRestored", "On connection restored", "On connection restored", "Triggers when the host connection comes back. Phones that return trigger On player resumed.", { trigger: true }],
  ["room", "on-invitation-changed", "OnInvitationChanged", "On invitation changed", "On invitation changed", "Triggers when the join link changes. Show the new QR code.", { trigger: true }],
  ["room", "on-room-closed", "OnRoomClosed", "On room closed", "On room closed", "Triggers after Close room.", { trigger: true }],
  ["room", "is-room-open", "IsRoomOpen", "Room is open", "Room is open", "True while the room is open and connected.", {}],
  ["players", "on-player-joined", "OnPlayerJoined", "On player joined", "On player joined", "Triggers when a phone takes a new seat. Read CurrentPlayer and CurrentPlayerName.", { trigger: true, highlight: true }],
  ["players", "on-player-resumed", "OnPlayerResumed", "On player resumed", "On player resumed", "Triggers when a phone returns to its kept seat. Keep the player's score and objects.", { trigger: true }],
  ["players", "on-player-left", "OnPlayerLeft", "On player left", "On player left", "Triggers when a phone drops out. Its seat is kept for a few minutes and its controls are released. Pause that player.", { trigger: true }],
  ["players", "on-player-removed", "OnPlayerRemoved", "On player removed", "On player removed", "Triggers when a seat is removed or has expired. Delete that player's objects.", { trigger: true }],
  ["players", "is-player-connected", "IsPlayerConnected", "Player is connected", "Player {0} is connected", "True if this player's phone is connected now.", { params: [playerReq()] }],
  ["input", "on-button-pressed", "OnButtonPressed", "On button pressed", "On {1} pressed by player {0}", "Triggers once when a phone presses a button. Holding a button while the phone reconnects does not trigger it again.", { trigger: true, highlight: true, params: [player(), button] }],
  ["input", "on-button-released", "OnButtonReleased", "On button released", "On {1} released by player {0}", "Triggers when a button is released, including when the player's phone drops out.", { trigger: true, params: [player(), button] }],
  ["input", "on-action-pressed", "OnActionPressed", "On action pressed", "On action {1} pressed by player {0}", "Triggers once when a game action (primary, secondary, pause and so on) is pressed.", { trigger: true, highlight: true, params: [player(), action] }],
  ["input", "on-action-released", "OnActionReleased", "On action released", "On action {1} released by player {0}", "Triggers when a game action is released, including when the player's phone drops out.", { trigger: true, params: [player(), action] }],
  ["input", "is-button-held", "IsButtonHeld", "Button is held", "Player {0} is holding {1}", "True while the player holds this button. A phone that is away holds nothing.", { params: [playerReq(), button] }],
  ["input", "on-player-event", "OnPlayerEvent", "On player event", "On event {1} from player {0}", "Triggers for a custom phone event, such as a choice (event name choice). Read CurrentTarget.", { trigger: true, params: [player(), str("event", "Event", "Event name.", '"choice"')] }],
];

export const ACTIONS = [
  ["room", "open-hosted-room", "OpenHostedRoom", "Open hosted room", "Open hosted room (game [i]{0}[/i], up to {1} players)", "Creates a room on the hosted Controller+ relay and shows its join link. Needs internet access. The host token stays inside the game.", { async: true, highlight: true, params: [str("name", "Game name", "Shown to players.", '"My game"'), num("max-players", "Max players", "1 to 16.", 4)] }],
  ["room", "open-local-room", "OpenLocalRoom", "Open local room", "Open local room at {0}, room {1}, token {2}, join link {3}", "Connects to your own Controller+ Node host with the credentials your server gave this game. Keep the host token out of the project; read it at run time.", { async: true, params: [str("endpoint", "Endpoint", "ws://127.0.0.1:PORT/ws or a wss:// address."), str("room", "Room", "Room code from the host."), str("token", "Host token", "Private token from the host. Never show it to players."), str("join-url", "Join link", "The invitation link phones open.")] }],
  ["room", "open-local-room-from-url", "OpenLocalRoomFromURL", "Open local room from credentials address", "Open local room from {0}", "Fetches the host credentials from your own server on this computer (for example http://127.0.0.1:49070/host-credentials), then connects.", { async: true, highlight: true, params: [str("url", "Credentials address", "http://127.0.0.1 address or an https:// address of your host.", '"http://127.0.0.1:49070/host-credentials"')] }],
  ["room", "close-room", "CloseRoom", "Close room", "Close room", "Ends the room, frees its seats and releases every control.", {}],
  ["room", "show-qr-overlay", "ShowQROverlay", "Show QR overlay", "Show QR overlay ({0} pixels)", "Shows the join QR code and link over the game, using the page itself. Works in worker mode.", { params: [num("size", "Size", "Width in pixels.", 280)] }],
  ["room", "hide-qr-overlay", "HideQROverlay", "Hide QR overlay", "Hide QR overlay", "Removes the QR overlay.", {}],
  ["players", "remove-player", "RemovePlayer", "Remove player", "Remove player {0}", "Frees this player's seat. Show the new invitation if it changes.", { params: [playerReq()] }],
  ["output", "set-gamepad", "SetGamepad", "Show gamepad", "Show gamepad to {0} (title {1}, hint {2})", "Shows the full gamepad. Leave the player empty for everyone. Joining and returning phones get the last gamepad set for everyone.", { highlight: true, params: [player("Player ID, or empty for every player."), str("title", "Title", "Controller title.", '"Play"'), str("hint", "Hint", "Short instruction on the controller screen.", '"Move and press A"')] }],
  ["output", "show-message", "ShowMessage", "Show private message", "Show message to {0}: {1} / {2}", "Shows a private message on one phone, such as a role or a clue.", { params: [playerReq(), str("title", "Title", "Heading."), str("text", "Text", "Message, up to 200 characters.")] }],
  ["output", "show-choices", "ShowChoices", "Show private choices", "Show choices to {0}: {1}, {2} ({3})", "Shows buttons only this phone sees. Each tap triggers On player event (event name choice), and CurrentTarget is c1, c2 and so on in order.", { params: [playerReq(), str("title", "Title", "Heading."), str("text", "Text", "Question, up to 200 characters."), str("choices", "Choices", "Labels separated by |, at most 12.", '"Yes|No"')] }],
  ["output", "play-cue", "PlayCue", "Play sound cue", "Play cue {1} on {0} at volume {2}", "Plays a built-in cue such as game.hit or game.win on a phone. Leave the player empty for everyone.", { params: [player("Player ID, or empty for every player."), str("cue", "Cue", "Cue ID, for example game.hit.", '"game.hit"'), num("volume", "Volume", "0 to 1.", 1)] }],
  ["output", "rumble", "Rumble", "Rumble", "Rumble {0} ({1} low, {2} high, {3} ms)", "Vibrates a phone. Hardware without a motor ignores it.", { params: [player("Player ID, or empty for every player."), num("low", "Low", "0 to 1.", 0.6), num("high", "High", "0 to 1.", 0.3), num("ms", "Duration", "Milliseconds, up to 5000.", 150)] }],
  ["output", "stop-feedback", "StopFeedback", "Stop sound and rumble", "Stop feedback on {0}", "Stops sound and vibration on a phone.", { params: [player("Player ID, or empty for every player.")] }],
];

export const EXPRESSIONS = [
  ["room", "status", "Status", "string", "idle, opening, open, closed or error.", []],
  ["room", "last-error", "LastError", "string", "The last error message. It never contains the host token.", []],
  ["room", "room-code", "RoomCode", "string", "The room code.", []],
  ["room", "join-url", "JoinURL", "string", "The link a phone opens to join.", []],
  ["room", "join-code", "JoinCode", "string", "Six characters a player can type instead of scanning (hosted rooms only).", []],
  ["room", "qr-data-url", "QRDataURL", "string", "The join QR code as a PNG data URL. Use it with the Sprite action Load image from URL.", [num("scale", "Scale", "Pixels per module, 1 to 32.", 8)]],
  ["room", "qr-svg", "QRSVG", "string", "The join QR code as SVG text.", []],
  ["room", "qr-size", "QRSize", "number", "Modules per side of the QR code (0 before a room is open).", []],
  ["room", "qr-module", "QRModule", "number", "1 if this QR module is dark, else 0. Draw it yourself.", [num("x", "X", "Column.", 0), num("y", "Y", "Row.", 0)]],
  ["players", "player-count", "PlayerCount", "number", "Number of seats, including phones that are away.", []],
  ["players", "player-id-at", "PlayerIDAt", "string", "Player ID of the seat at this index, starting at 0.", [num("index", "Index", "Seat index.", 0)]],
  ["players", "player-name", "PlayerName", "string", "A player's display name.", [str("player", "Player", "Player ID.", '"p1"')]],
  ["players", "player-connected", "PlayerConnected", "number", "1 if this player's phone is connected, else 0.", [str("player", "Player", "Player ID.", '"p1"')]],
  ["players", "current-player", "CurrentPlayer", "string", "The player ID that caused the current trigger.", []],
  ["players", "current-player-name", "CurrentPlayerName", "string", "The display name of the player that caused the current trigger.", []],
  ["input", "button", "Button", "number", "A button's pressure, 0 to 1.", [str("player", "Player", "Player ID.", '"p1"'), num("index", "Button", "0 to 15. Use ButtonIndex(\"face.south\").", 0)]],
  ["input", "axis", "Axis", "number", "An axis, -1 to 1.", [str("player", "Player", "Player ID.", '"p1"'), num("index", "Axis", "0 left X, 1 left Y, 2 right X, 3 right Y.", 0)]],
  ["input", "move-x", "MoveX", "number", "Movement from the left stick and D-pad, -1 to 1.", [str("player", "Player", "Player ID.", '"p1"')]],
  ["input", "move-y", "MoveY", "number", "Movement from the left stick and D-pad, -1 (up) to 1 (down).", [str("player", "Player", "Player ID.", '"p1"')]],
  ["input", "aim-x", "AimX", "number", "Aim from the right stick, -1 to 1.", [str("player", "Player", "Player ID.", '"p1"')]],
  ["input", "aim-y", "AimY", "number", "Aim from the right stick, -1 to 1.", [str("player", "Player", "Player ID.", '"p1"')]],
  ["input", "button-index", "ButtonIndex", "number", "The index of a button name such as face.south, or -1.", [str("name", "Name", "Button name.", '"face.south"')]],
  ["input", "current-button", "CurrentButton", "string", "The button name of the current button trigger, such as face.south.", []],
  ["input", "current-action", "CurrentAction", "string", "The action name of the current action trigger, such as primary.", []],
  ["input", "current-event", "CurrentEvent", "string", "The event name of the current player event.", []],
  ["input", "current-target", "CurrentTarget", "string", "The target of the current player event: the choice ID such as c1.", []],
];

export const PROPERTIES = [
  { id: "game-id", type: "text", initial: "construct-game", name: "Game ID", desc: "1 to 48 lowercase letters, digits or dashes. Names the game to the relay." },
  { id: "game-name", type: "text", initial: "Construct game", name: "Game name", desc: "Shown to players." },
  { id: "max-players", type: "integer", initial: 4, name: "Max players", desc: "Seats, 1 to 16." },
  { id: "relay", type: "text", initial: "", name: "Relay address", desc: "Leave empty for the default hosted relay. Set an https:// address to use another." },
];

export const BUTTON_IDS = Object.keys(BUTTON_LABELS);
export const ACTION_IDS = Object.keys(ACTION_LABELS);

import { BUTTONS, ACTIONS } from "./bridge.js";

const C3 = globalThis.C3;

const seat = (self, id) => self._bridge.player(id);
const move = (self, id, axis) =>
{
	const p = seat(self, id);
	if (!p?.connected) return 0;
	const b = p.input.buttons, a = p.input.axes;
	const digital = axis === 0 ? (b[15] >= 0.5 ? 1 : 0) - (b[14] >= 0.5 ? 1 : 0) : (b[13] >= 0.5 ? 1 : 0) - (b[12] >= 0.5 ? 1 : 0);
	return Math.max(-1, Math.min(1, a[axis] + digital));
};

C3.Plugins.ControllerPlus_Phones.Exps =
{
	Status() { return this._bridge.status; },
	LastError() { return this._bridge.lastError; },
	RoomCode() { return this._bridge.roomCode; },
	JoinURL() { return this._bridge.joinURL; },
	JoinCode() { return this._bridge.joinCode; },
	QRDataURL(scale) { return this._bridge.qrPNG(scale); },
	QRSVG() { return this._bridge.qrSVG; },
	QRSize() { return this._bridge.qrSize; },
	QRModule(x, y) { return this._bridge.qrModule(Math.trunc(x), Math.trunc(y)); },

	PlayerCount() { return this._bridge.playerIds.length; },
	PlayerIDAt(index) { return this._bridge.playerIds[Math.trunc(index)] ?? ""; },
	PlayerName(player) { return seat(this, player)?.name ?? ""; },
	PlayerConnected(player) { return seat(this, player)?.connected ? 1 : 0; },
	CurrentPlayer() { return this._ev.playerId ?? ""; },
	CurrentPlayerName() { return this._ev.name ?? ""; },

	Button(player, index) { const p = seat(this, player); return p?.connected ? (p.input.buttons[Math.trunc(index)] ?? 0) : 0; },
	Axis(player, index) { const p = seat(this, player); return p?.connected ? (p.input.axes[Math.trunc(index)] ?? 0) : 0; },
	MoveX(player) { return move(this, player, 0); },
	MoveY(player) { return move(this, player, 1); },
	AimX(player) { const p = seat(this, player); return p?.connected ? p.input.axes[2] : 0; },
	AimY(player) { const p = seat(this, player); return p?.connected ? p.input.axes[3] : 0; },
	ButtonIndex(name) { return BUTTONS.indexOf(String(name)); },
	CurrentButton() { return this._ev.kind === "button" ? (BUTTONS[this._ev.index] ?? "") : ""; },
	CurrentAction() { return this._ev.kind === "action" ? (ACTIONS[this._ev.index] ?? "") : ""; },
	CurrentEvent() { return this._ev.event ?? ""; },
	CurrentTarget() { return this._ev.target ?? ""; }
};

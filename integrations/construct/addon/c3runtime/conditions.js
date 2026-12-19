const C3 = globalThis.C3;

const anyPlayer = (wanted, ev) => wanted === "" || wanted === ev.playerId;

C3.Plugins.ControllerPlus_Phones.Cnds =
{
	OnRoomReady() { return true; },
	OnError() { return true; },
	OnConnectionLost() { return true; },
	OnConnectionRestored() { return true; },
	OnInvitationChanged() { return true; },
	OnRoomClosed() { return true; },
	IsRoomOpen() { return this._bridge.online; },

	OnPlayerJoined() { return true; },
	OnPlayerResumed() { return true; },
	OnPlayerLeft() { return true; },
	OnPlayerRemoved() { return true; },
	IsPlayerConnected(player) { return !!this._bridge.player(player)?.connected; },

	OnButtonPressed(player, button) { return this._ev.kind === "button" && this._ev.index === button && anyPlayer(player, this._ev); },
	OnButtonReleased(player, button) { return this._ev.kind === "button" && this._ev.index === button && anyPlayer(player, this._ev); },
	OnActionPressed(player, action) { return this._ev.kind === "action" && this._ev.index === action && anyPlayer(player, this._ev); },
	OnActionReleased(player, action) { return this._ev.kind === "action" && this._ev.index === action && anyPlayer(player, this._ev); },
	IsButtonHeld(player, button)
	{
		const p = this._bridge.player(player);
		return !!p?.connected && p.input.buttons[button] >= 0.5;
	},
	OnPlayerEvent(player, event) { return this._ev.event === event && anyPlayer(player, this._ev); }
};

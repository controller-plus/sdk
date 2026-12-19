const C3 = globalThis.C3;

C3.Plugins.ControllerPlus_Phones.Acts =
{
	OpenHostedRoom(name, maxPlayers) { return this._openHosted(String(name), Number(maxPlayers)); },
	OpenLocalRoom(endpoint, room, token, joinURL)
	{
		return this._open(() => this._bridge.openLocal({ endpoint, room, hostToken: token, joinURL }));
	},
	OpenLocalRoomFromURL(url) { return this._open(() => this._bridge.openLocalFromURL(String(url))); },
	CloseRoom() { this._bridge.close(); },
	ShowQROverlay(size) { this._showQR(size); },
	HideQROverlay() { this._postToDOM("hide-qr", {}); },

	RemovePlayer(player) { this._bridge.remove(player); },

	SetGamepad(player, title, hint) { this._bridge.gamepad(player, title, hint); },
	ShowMessage(player, title, text) { this._bridge.message(player, title, text); },
	ShowChoices(player, title, text, choices) { this._bridge.choices(player, title, text, choices); },
	PlayCue(player, cue, volume) { this._bridge.cue(player, cue, volume); },
	Rumble(player, low, high, ms) { this._bridge.rumble(player, low, high, ms); },
	StopFeedback(player) { this._bridge.stopFeedback(player); }
};

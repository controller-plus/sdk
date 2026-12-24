import { ControllerPlusBridge } from "./bridge.js";
import * as sdk from "./sdk/relay-host.js";

const C3 = globalThis.C3;
const DOM_COMPONENT_ID = "ControllerPlus_Phones";

C3.Plugins.ControllerPlus_Phones.Instance = class ControllerPlusPhonesInstance extends globalThis.ISDKInstanceBase
{
	constructor()
	{
		super({ domComponentId: DOM_COMPONENT_ID });

		this._gameId = "construct-game";
		this._gameName = "Construct game";
		this._maxPlayers = 4;
		this._relay = "";
		const properties = this._getInitProperties();
		if (properties)		// may be null in some cases
		{
			[this._gameId, this._gameName, this._maxPlayers, this._relay] = properties;
		}

		// The data of the trigger being run. Conditions compare their parameters with it.
		this._ev = {};
		this._bridge = new ControllerPlusBridge({ sdk, emit: (type, data) => this._onBridge(type, data) });

		// The page tells us when it is closing: a worker gets no pagehide of its own.
		if (typeof this._addDOMMessageHandler === "function")
			this._addDOMMessageHandler("page-hide", () => this._bridge.close());
	}

	_release()
	{
		this._bridge.close();
		super._release();
	}

	_fire(condition, ev)
	{
		// An action inside one event can start another (On error, say). Afterwards the first one goes on
		// with its own player, not with none: no player means every player.
		const outer = this._ev;
		this._ev = ev;
		this._trigger(condition);
		this._ev = outer;
	}

	_onBridge(type, d)
	{
		const Cnds = C3.Plugins.ControllerPlus_Phones.Cnds;
		const base = { playerId: d.playerId ?? "", name: d.name ?? "", kind: d.kind ?? "", index: d.index ?? -1, event: d.event ?? "", target: d.target ?? "" };
		// A code on the screen is always the one that lets phones in: a new room or invitation has a new one.
		if (this._qrSize !== undefined && (type === "ready" || type === "invitation")) this._showQR(this._qrSize);
		if (type === "closed") this._hideQR();
		switch (type)
		{
			case "ready": return this._fire(Cnds.OnRoomReady, base);
			case "error": return this._fire(Cnds.OnError, base);
			case "connection-lost": return this._fire(Cnds.OnConnectionLost, base);
			case "connection-restored": return this._fire(Cnds.OnConnectionRestored, base);
			case "invitation": return this._fire(Cnds.OnInvitationChanged, base);
			case "closed": return this._fire(Cnds.OnRoomClosed, base);
			case "joined": return this._fire(Cnds.OnPlayerJoined, base);
			case "resumed": return this._fire(Cnds.OnPlayerResumed, base);
			case "left": return this._fire(Cnds.OnPlayerLeft, base);
			case "removed": return this._fire(Cnds.OnPlayerRemoved, base);
			case "player-event": return this._fire(Cnds.OnPlayerEvent, base);
			case "pressed":
				return this._fire(d.kind === "button" ? Cnds.OnButtonPressed : Cnds.OnActionPressed, base);
			case "released":
				return this._fire(d.kind === "button" ? Cnds.OnButtonReleased : Cnds.OnActionReleased, base);
		}
	}

	async _open(start)
	{
		try { await start(); } catch (error) { /* the bridge already reported it: LastError and On error */ }
	}

	_openHosted(name, maxPlayers)
	{
		return this._open(() => this._bridge.openHosted({ gameId: this._gameId, gameName: name || this._gameName,
			maxPlayers: maxPlayers || this._maxPlayers, relay: this._relay }));
	}

	_hideQR()
	{
		this._qrSize = undefined;
		this._postToDOM("hide-qr", {});
	}

	_showQR(size)
	{
		this._qrSize = size;
		const png = this._bridge.qrPNG(8);
		if (png) this._postToDOM("show-qr", { "png": png, "joinURL": this._bridge.joinURL, "size": size });
	}

	_saveToJson()
	{
		// A room cannot be saved into a savegame: its connections and tokens are live.
		return {};
	}

	_loadFromJson(o)
	{
	}
};

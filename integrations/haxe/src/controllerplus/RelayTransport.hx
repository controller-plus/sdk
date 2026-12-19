package controllerplus;

import controllerplus.Transport;
import controllerplus.RelayRoom;
import js.lib.Promise;

/**
	`Transport` over a `RelayRoom`: a browser game, or any JS game, using a relay (the Controller+
	relay from `RelayTransport.create`, or a host that speaks the relay's host protocol).
	When the page loses its link to the relay, subscribers hear `offline`, then `online`.
**/
class RelayTransport implements Transport {
	final room:RelayRoom;
	final offs:Array<() -> Dynamic> = [];

	public function new(room:RelayRoom) {
		this.room = room;
	}

	/** Opens a room on the Controller+ relay. Needs network access to the service. */
	public static function create(options:CreateRoomOptions):Promise<RelayTransport>
		return RelayHost.createRoom(options).then(r -> new RelayTransport(r));

	/**
		Attaches to a room that exists (see the `CreatedRoom` fields). The host token stays inside the SDK
		session. `webSocket` is the constructor to use (the browser's `WebSocket`, or Node's).
	**/
	public static function attach(created:CreatedRoom, webSocket:Dynamic):Promise<RelayTransport> {
		var r = new RelayRoom(created, webSocket, {peer: false, localControllers: false});
		return r.session.connect().then(_ -> new RelayTransport(r));
	}

	public function subscribe(type:String, handler:Dynamic->Void):Void {
		if (type == "offline" || type == "online") {
			offs.push(room.session.on(type == "offline" ? "disconnected" : "state", e -> handler(e)));
			return;
		}
		offs.push(room.on(type, handler));
	}

	public function unsubscribeAll():Void {
		for (off in offs.splice(0, offs.length))
			off();
	}

	public function existing():Array<Dynamic> {
		var out:Array<Dynamic> = [];
		room.players.forEach((p, _, _) -> out.push(p));
		return out;
	}

	public function setView(playerId:String, view:Dynamic):Bool {
		if (!room.players.has(playerId))
			return false;
		room.view(playerId, view);
		return true;
	}

	public function publish(state:Dynamic):Bool
		return room.state(state);

	public function feedback(playerId:String, cue:String, ?options:FeedbackOptions):Bool
		return room.feedback(playerId, cue, options);

	public function rumble(playerId:String, low:Float, high:Float, durationMs:Int, ?id:String):Bool {
		var o:{?low:Float, ?high:Float, ?durationMs:Int, ?id:String} = {low: low, high: high, durationMs: durationMs};
		if (id != null)
			o.id = id;
		return room.rumble(playerId, o);
	}

	public function remove(playerId:String):Void
		room.remove(playerId);

	public function invitation():Invitation
		return {joinURL: room.joinURL, joinCode: room.joinCode, qrSVG: () -> Promise.resolve(room.qrSVG)};

	public function close():Promise<Dynamic> {
		unsubscribeAll();
		room.close();
		return Promise.resolve(null);
	}
}

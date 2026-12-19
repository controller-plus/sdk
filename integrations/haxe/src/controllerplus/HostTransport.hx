package controllerplus;

import controllerplus.Transport;
import js.lib.Promise;

/** `Transport` over your own Node `ControllerHost`. The game keeps the server and the authority. */
class HostTransport implements Transport {
	final host:ControllerHost;
	final subs:Array<{type:String, handler:Dynamic->Void}> = [];

	public function new(host:ControllerHost)
		this.host = host;

	public function subscribe(type:String, handler:Dynamic->Void):Void {
		subs.push({type: type, handler: handler});
		host.on(type, handler);
	}

	public function unsubscribeAll():Void {
		for (s in subs.splice(0, subs.length))
			host.off(s.type, s.handler);
	}

	public function existing():Array<Dynamic> {
		var out:Array<Dynamic> = [];
		host.players.forEach((p, _, _) -> out.push({
			id: p.id,
			name: p.name,
			connected: p.connection != null && p.connection.state == "connected",
			reservedUntil: p.reservedUntil,
			route: p.connection != null ? p.connection.route : "unknown",
			network: p.connection != null ? p.connection.network : "unknown"
		}));
		return out;
	}

	public function setView(playerId:String, view:Dynamic):Bool
		return host.setView(playerId, view);

	public function publish(state:Dynamic):Bool {
		host.publish(state);
		return true;
	}

	public function feedback(playerId:String, cue:String, ?options:FeedbackOptions):Bool
		return host.playFeedback(playerId, cue, options);

	public function rumble(playerId:String, low:Float, high:Float, durationMs:Int, ?id:String):Bool {
		var o:{low:Float, high:Float, durationMs:Int, ?id:String} = {low: low, high: high, durationMs: durationMs};
		if (id != null)
			o.id = id;
		return host.rumble(playerId, o);
	}

	public function remove(playerId:String):Void
		host.remove(playerId);

	public function invitation():Invitation {
		var url = host.credentials().joinURL;
		return {joinURL: url, joinCode: null, qrSVG: () -> host.qrSVG()};
	}

	public function close():Promise<Dynamic> {
		unsubscribeAll();
		return cast host.close();
	}
}

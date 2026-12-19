package controllerplus;

import controllerplus.Transport;
import js.lib.Promise;

typedef Joined<T> = {seat:Seat<T>, resumed:Bool};
typedef PlayerEvent<T> = {seat:Seat<T>, event:String, payload:Dynamic};
typedef FeedbackResult<T> = {seat:Seat<T>, id:String, status:String};

typedef RoomOptions<T> = {
	/** The game's record for a new seat. It stays with the seat through every return. */
	var create:(id:String, name:String) -> T;
	/** Adopt seats the transport already holds when the room starts (default true). They are in `seats()`; `joined` does not fire for them. */
	@:optional var adoptExisting:Bool;
}

/**
	The game-facing room. It turns host events into seats keyed by stable player id, with typed
	handlers, and keeps the rules that make a held controller safe:

	- a phone that leaves, drops, or whose host link dies is released to neutral at once;
	- its seat and `data` stay until `removed` (the host keeps the seat about five minutes);
	- coming back (`joined` with `resumed: true`) returns the same seat and `data`;
	- a button already down on return, or restored by a host refresh, is not a new press.

	Handlers only fire for known seats. Input for an unknown or away seat is ignored.
**/
class Room<T> {
	final transport:Transport;
	final create:(String, String) -> T;
	final order:Array<String> = [];
	final byId:Map<String, Seat<T>> = [];
	var offline = false;
	var closed = false;

	/** A phone took a seat (`resumed: false`) or came back to it (`true`). Send its view here. */
	public final joined = new Signal<Joined<T>>();
	/** A phone is away and released. The seat stays: pause this player, do not delete. */
	public final lost = new Signal<Seat<T>>();
	/** Final: the seat was removed or expired. Free the game's record. */
	public final removed = new Signal<Seat<T>>();
	/** A custom action from a phone's view. Validate payload and rules yourself. */
	public final action = new Signal<PlayerEvent<T>>();
	public final feedbackResult = new Signal<FeedbackResult<T>>();
	/** Roster or connection quality changed. Never fired for input. */
	public final changed = new Signal<Room<T>>();
	/** Raised when a handler or the transport reports a problem. */
	public final errors = new Signal<String>();

	public function new(transport:Transport, options:RoomOptions<T>) {
		this.transport = transport;
		this.create = options.create;
		on("join", e -> {
			var seat = seatFor(e.playerId, e.name);
			var resumed = e.resumed == true;
			seat.arrive(e.name, resumed);
			seat.describe(seat.route, e.network != null ? e.network : seat.network);
			changed.dispatch(this);
			joined.dispatch({seat: seat, resumed: resumed});
		});
		on("input", e -> {
			var seat = byId.get(e.playerId);
			if (seat == null || !seat.connected)
				return;
			seat.apply(e.input, e.recovered == true);
		});
		on("leave", e -> away(e.playerId, null));
		on("disconnect", e -> away(e.playerId, e.reservedUntil));
		on("removed", e -> {
			var seat = byId.get(e.playerId);
			if (seat == null)
				return;
			seat.lose(null);
			byId.remove(e.playerId);
			order.remove(e.playerId);
			changed.dispatch(this);
			removed.dispatch(seat);
		});
		on("event", e -> {
			var seat = byId.get(e.playerId);
			if (seat != null && seat.connected)
				action.dispatch({seat: seat, event: e.event, payload: e.payload});
		});
		on("feedback-result", e -> {
			var seat = byId.get(e.playerId);
			if (seat != null)
				feedbackResult.dispatch({seat: seat, id: e.id, status: e.status});
		});
		on("player-connection", e -> {
			var seat = byId.get(e.playerId);
			if (seat == null || e.connection == null)
				return;
			seat.describe(e.connection.route, e.connection.network);
			changed.dispatch(this);
		});
		on("offline", _ -> {
			offline = true;
			for (id in order)
				if (byId.get(id).connected)
					away(id, null);
		});
		on("online", _ -> {
			// The relay reports state continuously; only the first one after a drop matters.
			if (!offline)
				return;
			offline = false;
			changed.dispatch(this);
		});
		if (options.adoptExisting != false)
			for (p in transport.existing()) {
				var seat = seatFor(p.id, p.name);
				if (p.connected == true)
					seat.arrive(p.name, false);
				else
					seat.lose(p.reservedUntil);
			}
	}

	function on(type:String, handler:Dynamic->Void):Void
		transport.subscribe(type, e -> {
			if (closed)
				return;
			try
				handler(e)
			catch (err:Dynamic) {
				// Without an `errors` handler the failure goes back to the SDK, which reports it (never swallowed).
				if (errors.count() == 0)
					throw err;
				errors.dispatch(type + ": " + Std.string(err));
			}
		});

	function seatFor(id:String, name:String):Seat<T> {
		var seat = byId.get(id);
		if (seat == null) {
			seat = new Seat<T>(id, name, create(id, name));
			byId.set(id, seat);
			order.push(id);
		}
		return seat;
	}

	function away(id:String, reservedUntil:Null<Float>):Void {
		var seat = byId.get(id);
		if (seat == null)
			return;
		var was = seat.connected;
		seat.lose(reservedUntil);
		if (was) {
			changed.dispatch(this);
			lost.dispatch(seat);
		}
	}

	/** Seats in join order, including away ones whose seat is kept. */
	public function seats():Array<Seat<T>>
		return [for (id in order) byId.get(id)];

	public function seat(id:String):Null<Seat<T>>
		return byId.get(id);

	/** True while the transport's own link to the host or relay is up. */
	public var online(get, never):Bool;

	inline function get_online():Bool
		return !offline;

	// ---- output: private screen, public state, feedback ----

	/** Replace one phone's private controller view. False for an unknown seat. */
	public function setView(seat:Seat<T>, view:Dynamic):Bool
		return byId.get(seat.id) == seat && transport.setView(seat.id, view);

	/** Broadcast public state (JSON, bounded by the host). Never put roles, answers or tokens in it. */
	public function publish(state:Dynamic):Bool
		return transport.publish(state);

	/** Play a built-in cue on one phone. Only a present phone gets it. */
	public function feedback(seat:Seat<T>, cue:String, ?options:FeedbackOptions):Bool
		return seat.connected && transport.feedback(seat.id, cue, options);

	public function rumble(seat:Seat<T>, low:Float = 0.6, high:Float = 0.3, durationMs:Int = 150, ?id:String):Bool
		return seat.connected && transport.rumble(seat.id, low, high, durationMs, id);

	/** Remove a seat for good. `removed` fires when the host confirms. */
	public function remove(seat:Seat<T>):Void
		transport.remove(seat.id);

	public function invitation():Invitation
		return transport.invitation();

	/** Stop listening, release every seat and end the host side. */
	public function close():Promise<Dynamic> {
		closed = true;
		for (s in seats())
			s.lose(null);
		return transport.close();
	}
}

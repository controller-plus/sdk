package controllerplus;

enum ActionKind {
	/** Counts each new press once (kick, jump). */
	Press;
	/** True while any bound button is down (sprint, charge). */
	Hold;
}

private typedef Binding = {kind:ActionKind, buttons:Array<Button>};

/**
	Names a game's actions and binds them to positional buttons, so game code says `kick` and not
	`face.south`. Movement always comes from the left stick plus D-pad.

		var actions = new ActionMap().press("kick", [South]).hold("sprint", [ShoulderRight, East]);
		for (seat in room.seats()) {
			var m = seat.move();
			for (_ in 0...actions.pressed(seat, "kick")) game.kick(seat.id);
		}
**/
class ActionMap {
	final bindings:Map<String, Binding> = [];

	public function new() {}

	public function press(name:String, buttons:Array<Button>):ActionMap {
		bindings.set(name, {kind: Press, buttons: buttons});
		return this;
	}

	public function hold(name:String, buttons:Array<Button>):ActionMap {
		bindings.set(name, {kind: Hold, buttons: buttons});
		return this;
	}

	function get(name:String, kind:ActionKind):Binding {
		var b = bindings.get(name);
		if (b == null || b.kind != kind)
			throw 'No ${kind == Press ? "press" : "hold"} action named "$name".';
		return b;
	}

	/** New presses of a `press` action since the last read. Reading clears them. */
	public function pressed<T>(seat:Seat<T>, name:String):Int {
		var n = 0;
		for (b in get(name, Press).buttons)
			n += seat.pressed(b);
		return n;
	}

	public function held<T>(seat:Seat<T>, name:String):Bool {
		for (b in get(name, Hold).buttons)
			if (seat.held(b))
				return true;
		return false;
	}
}

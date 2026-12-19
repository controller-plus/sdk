package controllerplus;

/**
	One player's seat, owned by the stable player id (`p1`, `p2`, ...). The id survives a phone
	dropping out and coming back; display names do not identify anyone.

	Presses are edges, counted once. A held button is `held`, never a new press. Three cases give
	no press: a button already down when a phone returns to its seat, a button restored by the
	host's `recovered` refresh after a stale release, and a button still down after any loss.
	While the phone is away `input` is neutral and every `held` is false.
**/
class Seat<T> {
	public final id:String;
	public var name(default, null):String;
	public var connected(default, null):Bool = false;
	/** Host deadline (Unix milliseconds) for the kept seat while the phone is away, else null. */
	public var reservedUntil(default, null):Null<Float> = null;
	public var route(default, null):String = "unknown";
	public var network(default, null):String = "unknown";
	/** The game's own record for this seat. Kept through every return. */
	public var data:T;
	/** Newest input, neutral while away. Treat as read-only. */
	public var input(default, null):ControlState;

	final down:Array<Bool> = [for (_ in 0...Button.COUNT) false];
	/** Buttons that must be seen released before they can press again. */
	final latched:Array<Bool> = [for (_ in 0...Button.COUNT) false];
	final presses:Array<Int> = [for (_ in 0...Button.COUNT) 0];
	var firstAfterReturn = false;

	public function new(id:String, name:String, data:T) {
		this.id = id;
		this.name = name;
		this.data = data;
		input = Sdk.NEUTRAL();
	}

	public inline function held(button:Button):Bool
		return down[button];

	/** Presses since the last call for this button. Reading clears the count. */
	public function pressed(button:Button):Int {
		var n = presses[button];
		presses[button] = 0;
		return n;
	}

	/** Presses since the last read, without clearing. */
	public inline function peekPressed(button:Button):Int
		return presses[button];

	public function axis(index:Int):Float
		return input.axes[index];

	/** Left stick plus D-pad as the SDK computes it, clamped to -1...1. */
	public function move():{x:Float, y:Float} {
		var m = Sdk.movement(input);
		return {x: m[0], y: m[1]};
	}

	// ---- driven by Room ----

	@:allow(controllerplus)
	function apply(next:ControlState, recovered:Bool):Void {
		var skip = recovered || firstAfterReturn;
		firstAfterReturn = false;
		input = next;
		for (i in 0...Button.COUNT) {
			var isDown = next.buttons[i] >= 0.5;
			if (isDown && !down[i] && !latched[i]) {
				if (skip)
					latched[i] = true;
				else
					presses[i]++;
			}
			if (!isDown)
				latched[i] = false;
			down[i] = isDown;
		}
	}

	/** The phone is gone or the host's connection is: release everything, drop unread presses. */
	@:allow(controllerplus)
	function lose(reservedUntil:Null<Float>):Void {
		connected = false;
		this.reservedUntil = reservedUntil;
		input = Sdk.NEUTRAL();
		for (i in 0...Button.COUNT) {
			down[i] = false;
			latched[i] = false;
			presses[i] = 0;
		}
	}

	@:allow(controllerplus)
	function arrive(name:String, resumed:Bool):Void {
		this.name = name;
		connected = true;
		reservedUntil = null;
		// A returning phone may still be holding a button from before the drop.
		firstAfterReturn = resumed;
	}

	@:allow(controllerplus)
	function describe(route:String, network:String):Void {
		this.route = route;
		this.network = network;
	}
}

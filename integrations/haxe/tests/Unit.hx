import controllerplus.*;
import controllerplus.Transport;
import js.lib.Promise;

/** A transport that replays hand-made events. These tests are synthetic: they check Room and Seat rules only. */
class FakeTransport implements Transport {
	public final handlers:Map<String, Array<Dynamic->Void>> = [];
	public final sent:Array<String> = [];
	public var listed:Array<Dynamic> = [];

	public function new() {}

	public function subscribe(type:String, handler:Dynamic->Void):Void {
		if (!handlers.exists(type))
			handlers.set(type, []);
		handlers.get(type).push(handler);
	}

	public function unsubscribeAll():Void
		handlers.clear();

	public function emit(type:String, payload:Dynamic):Void
		for (h in (handlers.get(type) ?? []))
			h(payload);

	public function existing():Array<Dynamic>
		return listed;

	public function setView(id:String, view:Dynamic):Bool {
		sent.push('view $id ${view.kind}');
		return true;
	}

	public function publish(state:Dynamic):Bool {
		sent.push("publish");
		return true;
	}

	public function feedback(id:String, cue:String, ?o:FeedbackOptions):Bool {
		sent.push('feedback $id $cue');
		return true;
	}

	public function rumble(id:String, low:Float, high:Float, ms:Int, ?rid:String):Bool {
		sent.push('rumble $id');
		return true;
	}

	public function remove(id:String):Void
		sent.push('remove $id');

	public function invitation():Invitation
		return {joinURL: "http://127.0.0.1:1/join", joinCode: null, qrSVG: () -> Promise.resolve("<svg/>")};

	public function close():Promise<Dynamic>
		return Promise.resolve(null);
}

class Unit {
	static var passed = 0;
	static var failed = 0;

	static function check(ok:Bool, what:String):Void {
		if (ok)
			passed++;
		else {
			failed++;
			trace("FAIL: " + what);
		}
	}

	static function pad(south:Float = 0, right:Float = 0):ControlState {
		var s = Sdk.NEUTRAL();
		s.buttons[0] = south;
		s.axes[0] = right;
		return s;
	}

	static function join(t:FakeTransport, id = "p1", name = "Ana", resumed = false)
		t.emit("join", {playerId: id, name: name, resumed: resumed});

	static function input(t:FakeTransport, s:ControlState, recovered = false, id = "p1")
		t.emit("input", {playerId: id, input: s, recovered: recovered ? true : null});

	static function room(t:FakeTransport):Room<{n:Int}>
		return new Room<{n:Int}>(t, {create: (_, _) -> {n: 0}});

	static function main() {
		// The positions match the real SDK's button list.
		var ids = Sdk.BUTTONS;
		check(ids.length == Button.COUNT, "sixteen buttons");
		for (i in 0...ids.length)
			check(Button.ids()[i] == ids[i], 'button $i id matches the SDK: ${ids[i]}');
		check((Button.South : Int) == 0 && Button.DpadRight.id == "dpad.right", "named buttons");

		// One tap is one press; holding does not repeat.
		var t = new FakeTransport();
		var r = room(t);
		join(t);
		var s = r.seat("p1");
		input(t, pad(1));
		input(t, pad(1));
		input(t, pad(1));
		check(s.held(South), "held after press");
		check(s.pressed(South) == 1, "one press from three refreshes");
		check(s.pressed(South) == 0, "reading clears presses");
		input(t, pad(0));
		input(t, pad(1));
		check(s.peekPressed(South) == 1, "release then press counts again");

		// A refresh after a stale release restores the hold without a press.
		t = new FakeTransport();
		r = room(t);
		join(t);
		s = r.seat("p1");
		input(t, pad(1));
		s.pressed(South);
		input(t, pad(0)); // the host's synthetic release
		input(t, pad(1), true); // recovered
		check(s.held(South), "recovered hold is held");
		check(s.pressed(South) == 0, "recovered hold is not a press");
		input(t, pad(1)); // ordinary refresh, still held
		check(s.pressed(South) == 0, "still no press while held after recovery");
		input(t, pad(0));
		input(t, pad(1));
		check(s.pressed(South) == 1, "a real press after recovery counts");

		// Loss releases at once, keeps the seat and drops unread presses.
		t = new FakeTransport();
		r = room(t);
		var losses = 0;
		r.lost.add(_ -> losses++);
		join(t);
		s = r.seat("p1");
		s.data.n = 7;
		input(t, pad(1, 1));
		t.emit("leave", {playerId: "p1", name: "Ana"});
		check(!s.connected && !s.held(South) && s.input.axes[0] == 0 && s.peekPressed(South) == 0, "loss: neutral, no presses");
		check(losses == 1, "lost fired once");
		t.emit("disconnect", {playerId: "p1", name: "Ana", reservedUntil: 123.0});
		check(losses == 1, "disconnect after leave does not repeat lost");
		check(s.reservedUntil == 123.0, "reserved deadline kept");
		input(t, pad(1, 1)); // stray input for an away seat
		check(!s.held(South), "input for an away seat is ignored");

		// Return: same seat, same data, a button still down is not a press.
		join(t, "p1", "Ana", true);
		check(r.seat("p1") == s && s.data.n == 7 && r.seats().length == 1, "same seat and data after return");
		input(t, pad(1));
		check(s.held(South) && s.pressed(South) == 0, "held on return gives no press");
		input(t, pad(1));
		input(t, pad(0));
		input(t, pad(1));
		check(s.pressed(South) == 1, "press after release counts");

		// A fresh phone's first press counts (nothing to suppress).
		t = new FakeTransport();
		r = room(t);
		join(t, "p2", "Ben");
		input(t, pad(1), false, "p2");
		check(r.seat("p2").pressed(South) == 1, "first press of a new seat counts");

		// Removal is final; unknown ids are ignored.
		var gone = 0;
		r.removed.add(_ -> gone++);
		t.emit("removed", {playerId: "p2", name: "Ben", reason: "expired"});
		check(r.seat("p2") == null && gone == 1, "removed deletes the seat");
		input(t, pad(1), false, "p9");
		t.emit("removed", {playerId: "p9"});
		check(gone == 1, "unknown ids ignored");

		// The host link drops: everyone is released; roster returns on online.
		t = new FakeTransport();
		r = room(t);
		join(t);
		join(t, "p2", "Ben");
		input(t, pad(1));
		t.emit("offline", {});
		check(!r.online && r.seats().filter(x -> x.connected).length == 0, "offline releases every seat");
		t.emit("online", {});
		t.emit("online", {});
		check(r.online, "online again");

		// Existing seats are adopted, away ones released.
		t = new FakeTransport();
		t.listed = [{id: "p1", name: "A", connected: true}, {id: "p2", name: "B", connected: false, reservedUntil: 5.0}];
		r = room(t);
		check(r.seat("p1").connected && !r.seat("p2").connected && r.seat("p2").reservedUntil == 5.0, "adopts existing seats");

		// Actions, outputs and errors.
		t = new FakeTransport();
		r = room(t);
		join(t);
		s = r.seat("p1");
		var events = [];
		r.action.add(a -> events.push(a.event));
		t.emit("event", {playerId: "p1", event: "nickname", payload: {text: "x"}});
		t.emit("event", {playerId: "zz", event: "nickname", payload: {}});
		check(events.length == 1, "events only for known seats");
		check(r.setView(s, Views.waiting("a", "b")) && r.feedback(s, "ui.confirm") && r.rumble(s), "outputs reach a present seat");
		t.emit("leave", {playerId: "p1"});
		check(!r.feedback(s, "ui.confirm") && !r.rumble(s), "no feedback to an away seat");
		var seen = [];
		r.errors.add(m -> seen.push(m));
		r.joined.add(_ -> throw "boom");
		join(t);
		check(seen.length == 1 && seen[0].indexOf("boom") >= 0, "a throwing handler reports to errors");
		var map = new ActionMap().press("kick", [South]).hold("run", [East]);
		input(t, pad(1));
		check(map.pressed(s, "kick") == 1 && !map.held(s, "run"), "action map press");
		var threw = false;
		try
			map.held(s, "kick")
		catch (_:Dynamic)
			threw = true;
		check(threw, "wrong action kind throws");

		trace('unit: $passed passed, $failed failed');
		js.Syntax.code("process.exitCode = {0}", failed == 0 ? 0 : 1);
	}
}

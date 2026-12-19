import controllerplus.ActionMap;
import controllerplus.Button;
import controllerplus.Room;
import controllerplus.Seat;
import controllerplus.Transport;
import controllerplus.Views;

/**
	Glue between the controller room and the game rules. Authority stays here: phones send only
	buttons and sticks, and nothing a phone sends moves the ball except through `Soccer.kick`.
**/
@:keep
class SoccerGame {
	public final sim = new Soccer();
	public final room:Room<Footballer>;
	final actions = new ActionMap().press("kick", [South]).hold("sprint", [ShoulderRight, East]);
	var sinceState = 0.0;

	public function new(transport:Transport) {
		room = new Room<Footballer>(transport, {create: (id, name) -> sim.ensure(id, name)});
		sim.onGoal = id -> {
			var seat = room.seat(id);
			if (seat != null) {
				room.feedback(seat, "game.win");
				room.rumble(seat, 0.5, 0.3, 250);
			}
		};
		room.joined.add(j -> {
			j.seat.data.present = true;
			// Same seat, same footballer, same view after a return. A new seat gets its footballer from `create`.
			room.setView(j.seat, padFor(j.seat));
			publish();
		});
		room.lost.add(seat -> {
			// Released at once; the footballer stays where it stood until the seat expires.
			seat.data.present = false;
			sim.setMove(seat.id, 0, 0, false);
			publish();
		});
		room.removed.add(seat -> {
			sim.remove(seat.id);
			publish();
		});
		room.action.add(a -> {
			// Phone-sent events are untrusted. This game only knows one: a name tag; anything else is ignored.
			if (a.event == "nickname" && Std.isOfType(a.payload.text, String))
				a.seat.data.name = StringTools.trim(Std.string(a.payload.text)).substr(0, 12);
		});
	}

	function padFor(seat:Seat<Footballer>):Dynamic
		return Views.compactPad(seat.data.team == 0 ? "Red team" : "Blue team", [{button: Button.South, label: "Kick"}]);

	/** One game step: read the held controllers, apply them, advance, publish a few times a second. */
	public function tick(dt:Float):Void {
		for (seat in room.seats()) {
			if (!seat.connected)
				continue;
			var m = seat.move();
			sim.setMove(seat.id, m.x, m.y, actions.held(seat, "sprint"));
			for (_ in 0...actions.pressed(seat, "kick"))
				if (sim.kick(seat.id)) {
					room.feedback(seat, "game.hit");
					room.rumble(seat, 0.4, 0.2, 80);
				}
		}
		sim.step(dt);
		sinceState += dt;
		if (sinceState >= 0.1) {
			sinceState = 0;
			publish();
		}
	}

	public function publish():Void
		room.publish(sim.snapshot());
}

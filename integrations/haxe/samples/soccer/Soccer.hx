/** The game rules, with no controller code in it: a small two-team soccer field. Units are metres, seconds. */
@:keep
class Soccer {
	public static inline var WIDTH = 100.0;
	public static inline var HEIGHT = 60.0;
	public static inline var GOAL_TOP = 24.0;
	public static inline var GOAL_BOTTOM = 36.0;
	public static inline var REACH = 3.0;

	public final players:Map<String, Footballer> = [];
	final order:Array<String> = [];
	public var bx = WIDTH / 2;
	public var by = HEIGHT / 2;
	public var bvx = 0.0;
	public var bvy = 0.0;
	public final score = [0, 0];
	public var lastKicker:Null<String> = null;
	/** Called with the scoring footballer's id whenever a goal is scored. */
	public var onGoal:Null<String->Void> = null;

	public function new() {}

	/** A seat's footballer: the same one every time for the same id. Teams alternate in join order. */
	public function ensure(id:String, name:String):Footballer {
		var p = players.get(id);
		if (p != null)
			return p;
		var team = order.length % 2;
		var lane = Std.int(order.length / 2) % 4;
		p = new Footballer(id, name, team, team == 0 ? 25.0 : 75.0, 12.0 + lane * 12.0);
		players.set(id, p);
		order.push(id);
		return p;
	}

	public function remove(id:String):Void {
		players.remove(id);
		order.remove(id);
	}

	public function setMove(id:String, x:Float, y:Float, sprint:Bool):Void {
		var p = players.get(id);
		if (p == null)
			return;
		p.mx = x;
		p.my = y;
		p.sprint = sprint;
	}

	/** True when the ball was in reach and was struck. */
	public function kick(id:String):Bool {
		var p = players.get(id);
		if (p == null || !p.present)
			return false;
		p.presses++;
		if (Math.sqrt((bx - p.x) * (bx - p.x) + (by - p.y) * (by - p.y)) > REACH)
			return false;
		bvx = p.fx * 40;
		bvy = p.fy * 40;
		p.kicks++;
		lastKicker = id;
		return true;
	}

	public function step(dt:Float):Void {
		for (p in players) {
			if (!p.present || (p.mx == 0 && p.my == 0))
				continue;
			var len = Math.sqrt(p.mx * p.mx + p.my * p.my);
			p.fx = p.mx / len;
			p.fy = p.my / len;
			var speed = (p.sprint ? 26.0 : 16.0) * Math.min(1, len);
			p.x = clamp(p.x + p.fx * speed * dt, 0, WIDTH);
			p.y = clamp(p.y + p.fy * speed * dt, 0, HEIGHT);
		}
		bx += bvx * dt;
		by += bvy * dt;
		var drag = Math.pow(0.35, dt);
		bvx *= drag;
		bvy *= drag;
		if (by < 0 || by > HEIGHT) {
			by = clamp(by, 0, HEIGHT);
			bvy = -bvy;
		}
		if (bx < 0 || bx > WIDTH) {
			if (by > GOAL_TOP && by < GOAL_BOTTOM) {
				score[bx > WIDTH ? 0 : 1]++; // the right goal is team 0's to score in
				var scorer = lastKicker;
				bx = WIDTH / 2;
				by = HEIGHT / 2;
				bvx = 0;
				bvy = 0;
				lastKicker = null;
				if (onGoal != null && scorer != null)
					onGoal(scorer);
			} else {
				bx = clamp(bx, 0, WIDTH);
				bvx = -bvx;
			}
		}
	}

	public function snapshot():Dynamic {
		return {
			score: score.copy(),
			ball: {x: round(bx), y: round(by)},
			players: [
				for (id in order)
					{
						id: id,
						name: players.get(id).name,
						team: players.get(id).team,
						x: round(players.get(id).x),
						y: round(players.get(id).y),
						present: players.get(id).present,
						kicks: players.get(id).kicks,
						presses: players.get(id).presses
					}
			]
		};
	}

	static function clamp(v:Float, lo:Float, hi:Float):Float
		return v < lo ? lo : v > hi ? hi : v;

	static function round(v:Float):Float
		return Math.round(v * 100) / 100;
}

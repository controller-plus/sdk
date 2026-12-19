import controllerplus.RelayRoom;
import controllerplus.RelayTransport;
import js.Browser;
import js.html.CanvasElement;
import js.html.CanvasRenderingContext2D;
import js.lib.Promise;

/**
	The same soccer game running in a browser page. The page is the host, the screen and the authority.
	By default it opens a room on the Controller+ relay. For local work against your own
	`ControllerHost` (which the tests do), open the page with `#local=` and base64url JSON of the
	host's `credentials()`. The address bar is cleared at once because those credentials are private.
**/
@:expose("SoccerWeb")
class WebMain {
	static var game:Null<SoccerGame>;
	static var transport:Null<RelayTransport>;
	public static var ready = false;
	public static var joinURL:Null<String> = null;
	public static var failure:Null<String> = null;

	public static function state():Dynamic
		return game != null ? game.sim.snapshot() : null;

	public static function seatInfo(id:String):Dynamic {
		var s = game == null ? null : game.room.seat(id);
		return s == null ? null : {
			id: s.id,
			connected: s.connected,
			southHeld: s.held(controllerplus.Button.South),
			axisX: s.input.axes[0]
		};
	}

	static function connect():Promise<RelayTransport> {
		var hash = Browser.location.hash;
		Browser.window.history.replaceState(null, "", Browser.location.pathname + Browser.location.search);
		if (StringTools.startsWith(hash, "#local=")) {
			var b64 = hash.substr(7).split("-").join("+").split("_").join("/");
			var created:CreatedRoom = haxe.Json.parse(Browser.window.atob(b64));
			return RelayTransport.attach(created, js.Syntax.code("globalThis.WebSocket"));
		}
		return RelayTransport.create({game: {id: "haxe-soccer", name: "Haxe Soccer"}, maxPlayers: 8});
	}

	static function main():Void {
		var info = Browser.document.getElementById("status");
		connect().then(t -> {
			transport = t;
			game = new SoccerGame(t);
			var inv = t.invitation();
			joinURL = inv.joinURL;
			var link:js.html.AnchorElement = cast Browser.document.getElementById("join");
			link.href = inv.joinURL;
			link.textContent = inv.joinCode != null ? "Join code " + inv.joinCode : "Join link";
			inv.qrSVG().then(svg -> if (svg != null) Browser.document.getElementById("qr").innerHTML = svg);
			var canvas:CanvasElement = cast Browser.document.getElementById("field");
			var g = canvas.getContext2d();
			new haxe.Timer(33).run = () -> {
				game.tick(0.033);
				draw(g, canvas);
			};
			// Free the room on the relay when the page goes.
			Browser.window.addEventListener("pagehide", () -> game.room.close());
			ready = true;
			info.textContent = "Ready. Scan to join.";
		}).catchError(e -> {
			failure = Std.string(e);
			info.textContent = "Could not open a room: " + failure;
		});
	}

	static function draw(g:CanvasRenderingContext2D, c:CanvasElement):Void {
		var sx = c.width / Soccer.WIDTH, sy = c.height / Soccer.HEIGHT;
		g.fillStyle = "#1b5e20";
		g.fillRect(0, 0, c.width, c.height);
		for (p in game.sim.players) {
			g.globalAlpha = p.present ? 1 : 0.35;
			g.fillStyle = p.team == 0 ? "#ef5350" : "#42a5f5";
			g.beginPath();
			g.arc(p.x * sx, p.y * sy, 12, 0, 7);
			g.fill();
		}
		g.globalAlpha = 1;
		g.fillStyle = "#fff";
		g.beginPath();
		g.arc(game.sim.bx * sx, game.sim.by * sy, 7, 0, 7);
		g.fill();
		Browser.document.getElementById("score").textContent = game.sim.score[0] + " : " + game.sim.score[1];
	}
}

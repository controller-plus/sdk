import controllerplus.ControllerHost;
import controllerplus.HostTransport;
import controllerplus.Invitations;
import controllerplus.node.Http;
import js.lib.Promise;

typedef HostConfig = {
	@:optional var port:Int;
	@:optional var bind:String;
	/** The address phones use to reach this computer, with port. Default: loopback. */
	@:optional var origin:String;
	@:optional var maxPlayers:Int;
	@:optional var tickMs:Int;
}

@:keep
class RunningHost {
	public final game:SoccerGame;
	public final joinURL:String;
	public final port:Int;
	final server:Server;
	final host:ControllerHost;
	final timer:haxe.Timer;
	var stopping:Null<Promise<Dynamic>> = null;

	public function new(game, joinURL, port, server, host, timer) {
		this.game = game;
		this.joinURL = joinURL;
		this.port = port;
		this.server = server;
		this.host = host;
		this.timer = timer;
	}

	public function state():Dynamic
		return game.sim.snapshot();

	/** The game removes a seat for good (a kick from the lobby). The footballer goes when the host confirms. */
	public function removeSeat(id:String):Void {
		var s = game.room.seat(id);
		if (s != null)
			game.room.remove(s);
	}

	/** Listen to the SDK host's own events (join, leave, input...). For tests and logging. */
	public function onHost(type:String, handler:Dynamic->Void):Void
		host.on(type, handler);

	/** What the room knows about one seat, as plain data (tests and diagnostics). */
	public function seatInfo(id:String):Dynamic {
		var s = game.room.seat(id);
		return s == null ? null : {
			id: s.id,
			name: s.name,
			connected: s.connected,
			southHeld: s.held(controllerplus.Button.South),
			axisX: s.input.axes[0],
			reservedUntil: s.reservedUntil
		};
	}

	/** The invitation as terminal text (compact Unicode blocks). */
	public function qrText():Promise<String>
		return host.qrText({small: true});

	/** Ends the game loop, closes sockets and the server. Safe to call twice. */
	public function stop():Promise<Dynamic> {
		if (stopping == null) {
			timer.stop();
			stopping = game.room.close().then(_ -> ServerTools.stop(server));
		}
		return stopping;
	}
}

/**
	The soccer game with its own Node host: this process is the server, the authority and the
	screen. Phones scan the QR on `/`, and play in their browser (or the Controller+ app).
**/
@:expose("SoccerHost")
class HostMain {
	static var page:String;

	public static function start(?config:HostConfig):Promise<RunningHost> {
		var c = config != null ? config : {};
		var port = c.port != null ? c.port : 49060;
		var bind = c.bind != null ? c.bind : "127.0.0.1";
		var origin = c.origin != null ? c.origin : 'http://127.0.0.1:$port';
		var host:ControllerHost = null;
		var server = Http.createServer((req, res) -> {
			NodeHost.serveControllerAssets(req, res).then(handled -> {
				if (handled)
					return;
				route(host, req.url, res);
			}).catchError(e -> {
				res.writeHead(500);
				res.end();
			});
		});
		return ServerTools.start(server, port, bind).then(actual -> {
			// Port 0 picks a free port; keep the origin in step with it.
			if (c.port == 0 && c.origin == null)
				origin = 'http://127.0.0.1:$actual';
			host = new ControllerHost({
				server: server,
				origin: origin,
				game: {id: "haxe-soccer", name: "Haxe Soccer", controls: {}},
				maxPlayers: c.maxPlayers != null ? c.maxPlayers : 8
			});
			var game = new SoccerGame(new HostTransport(host));
			var ms = c.tickMs != null ? c.tickMs : 33;
			var timer = new haxe.Timer(ms);
			timer.run = () -> game.tick(ms / 1000);
			return new RunningHost(game, host.credentials().joinURL, actual, server, host, timer);
		}).then(r -> {
			current = r;
			return r;
		});
	}

	static var current:Null<RunningHost>;

	static function route(host:ControllerHost, url:String, res:ServerResponse):Void {
		var path = url.split("?")[0];
		switch path {
			case "/":
				res.writeHead(200, {"Content-Type": "text/html; charset=utf-8"});
				res.end(haxe.Resource.getString("index.html"));
			case "/qr.svg":
				host.qrSVG().then(svg -> {
					res.writeHead(200, {"Content-Type": "image/svg+xml"});
					res.end(svg);
				});
			case "/state":
				res.writeHead(200, {"Content-Type": "application/json", "Cache-Control": "no-store"});
				res.end(haxe.Json.stringify(current != null ? current.state() : {}));
			default:
				res.writeHead(404);
				res.end();
		}
	}

	static function env(name:String):Null<String>
		return js.Syntax.code("process.env[{0}]", name);

	/** `node soccer-host.js`. Environment: PORT, BIND (default 127.0.0.1), PUBLIC_ORIGIN (what phones can reach). */
	static function main():Void {
		var isMain:Bool = js.Syntax.code("(typeof require !== 'undefined' && require.main === module)");
		if (!isMain)
			return;
		var port = env("PORT") != null ? Std.parseInt(env("PORT")) : 49060;
		start({port: port, bind: env("BIND"), origin: env("PUBLIC_ORIGIN")}).then(r -> {
			Sys_println('Soccer on port ${r.port}. Open the address on this computer, scan the QR with a phone.');
			Sys_println("Invitation: " + Invitations.describe(r.joinURL));
			r.qrText().then(t -> Sys_println(t));
			var stopAndExit = () -> r.stop().then(_ -> js.Syntax.code("process.exit(0)"));
			js.Syntax.code("process.once('SIGINT', {0})", stopAndExit);
			js.Syntax.code("process.once('SIGTERM', {0})", stopAndExit);
			return null;
		}).catchError(e -> {
			js.Syntax.code("console.error({0})", "Could not start: " + Std.string(e));
			js.Syntax.code("process.exitCode = 1");
		});
	}

	static function Sys_println(s:String):Void
		js.Syntax.code("console.log({0})", s);
}

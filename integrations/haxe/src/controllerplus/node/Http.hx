package controllerplus.node;

import js.lib.Promise;

/** Node's HTTP request, reduced to what a game page needs. */
extern class IncomingMessage {
	final url:String;
	final method:String;
}

extern class ServerResponse {
	function writeHead(status:Int, ?headers:Dynamic):Dynamic;
	function end(?body:Dynamic):Void;
}

/** Node's `http.Server`, reduced to what a game needs. No `hxnodejs` required. */
extern class Server {
	function listen(port:Int, host:String, callback:() -> Void):Server;
	function once(event:String, handler:Dynamic->Void):Server;
	function close(?callback:Dynamic->Void):Server;
	function closeAllConnections():Void;
	final listening:Bool;
	function address():Dynamic;
}

@:jsRequire("node:http")
extern class Http {
	static function createServer(handler:(IncomingMessage, ServerResponse) -> Void):Server;
}

class ServerTools {
	/** Binds a port on this computer's loopback or a LAN address; rejects on `EADDRINUSE` and other errors. */
	public static function start(server:Server, port:Int, host:String):Promise<Int> {
		return new Promise((resolve, reject) -> {
			server.once("error", e -> reject(e));
			server.listen(port, host, () -> resolve(server.address().port));
		});
	}

	public static function stop(server:Server):Promise<Dynamic> {
		return new Promise((resolve, reject) -> {
			server.closeAllConnections();
			if (!server.listening)
				return resolve(null);
			server.close(e -> e != null ? reject(e) : resolve(null));
		});
	}
}

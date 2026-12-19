package controllerplus;

import js.lib.Map;
import js.lib.Promise;
import controllerplus.Transport.FeedbackOptions;

typedef RoomGame = {
	var id:String;
	var name:String;
}

typedef RelayPlayer = {
	var id:String;
	var name:String;
	var connected:Bool;
	var source:String;
	var network:String;
	var route:String;
	var reservedUntil:Null<Float>;
}

typedef CreateRoomOptions = {
	var game:RoomGame;
	@:optional var maxPlayers:Int;
	@:optional var relay:String;
	@:optional var allowedOrigins:Array<String>;
	@:optional var peer:Bool;
	@:optional var localControllers:Bool;
}

/** What `createRoom` returns (and what `new RelayRoom` takes) for a room that exists already. */
typedef CreatedRoom = {
	var room:String;
	var endpoint:String;
	var hostToken:String;
	var joinURL:String;
	@:optional var joinCode:String;
	@:optional var qrSVG:String;
	@:optional var expires:String;
}

/** The host's authenticated connection. Use for catalogs and advanced commands. */
extern class HostSession {
	function connect():Promise<Dynamic>;
	function on(event:String, handler:Dynamic->Void):() -> Dynamic;
	final features:js.lib.Set<String>;
}

/**
	A browser (or Node) game room on a relay (`@controller-plus/sdk/relay-host`). Open one with
	`RelayRoom.create`. Never show `session` to players: it holds the host token.
**/
#if controllerplus_global
@:native("ControllerPlusSDK.RelayRoom")
#else
@:jsRequire("@controller-plus/sdk/relay-host", "RelayRoom")
#end
extern class RelayRoom {
	/** Attach to a room you already created. Then `await room.session.connect()`. */
	function new(created:CreatedRoom, webSocket:Dynamic, ?options:{?peer:Bool, ?localControllers:Bool, ?features:Array<String>});
	final code:String;
	final joinCode:Null<String>;
	final joinURL:String;
	final qrSVG:String;
	final lifecycle:String;
	final players:Map<String, RelayPlayer>;
	final session:HostSession;
	function on(type:String, handler:Dynamic->Void):() -> Dynamic;
	function view(playerId:String, view:Dynamic):Void;
	function state(value:Dynamic):Bool;
	function feedback(playerId:String, cue:String, ?options:FeedbackOptions):Bool;
	function rumble(playerId:String, ?options:{?low:Float, ?high:Float, ?durationMs:Int, ?id:String}):Bool;
	function stopFeedback(playerId:String, ?channel:String):Bool;
	function patchSurface(playerId:String, patch:Dynamic):Bool;
	function instruments(playerId:String, patch:Dynamic):Bool;
	function remove(playerId:String):Void;
	function close(?options:{?keep:Bool}):Void;
}

/** `createRoom` and `trackPlayers` of the relay-host module. */
#if controllerplus_global
@:native("ControllerPlusSDK")
#else
@:jsRequire("@controller-plus/sdk/relay-host")
#end
extern class RelayHost {
	/** Opens a room on the Controller+ relay (needs network access). Resolves once the host is welcomed. */
	static function createRoom(options:CreateRoomOptions):Promise<RelayRoom>;
}

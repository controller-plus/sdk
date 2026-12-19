package controllerplus;

import js.lib.Map;
import js.lib.Promise;

typedef HostGame = {
	var id:String;
	var name:String;
	var controls:Dynamic;
	@:optional var privateView:String;
}

typedef HostOptions = {
	/** An existing Node HTTP(S) server. The host adds an upgrade handler; you call `listen`. */
	var server:Dynamic;
	/** Phone-reachable origin with port. `localhost` on a phone means the phone. */
	var origin:String;
	@:optional var game:HostGame;
	@:optional var path:String;
	@:optional var allowedOrigins:Array<String>;
	@:optional var maxPlayers:Int;
	@:optional var features:Array<String>;
}

/** `host.credentials()`. `hostToken` grants game authority: show only `joinURL` to players. */
typedef HostCredentials = {
	var room:String;
	var hostToken:String;
	var joinURL:String;
	var endpoint:String;
	var manifest:Dynamic;
}

typedef HostPlayer = {
	var id:String;
	var name:String;
	var connection:{state:String, route:String, network:String, pingMs:Null<Float>};
	var reservedUntil:Null<Float>;
}

/** The SDK's direct Node host (`@controller-plus/sdk/node-host`): your game owns the server. Node only. */
#if controllerplus_global
@:native("ControllerPlusSDK.ControllerHost")
#else
@:jsRequire("@controller-plus/sdk/node-host", "ControllerHost")
#end
extern class ControllerHost {
	function new(options:HostOptions);
	final room:String;
	final origin:String;
	final players:Map<String, HostPlayer>;
	function credentials():HostCredentials;
	function qrSVG():Promise<String>;
	function qrText(?options:{?small:Bool}):Promise<String>;
	function setView(playerId:String, view:Dynamic):Bool;
	function setDefaultView(view:Dynamic):Void;
	function publish(state:Dynamic):Void;
	function playFeedback(playerId:String, cue:String, ?options:Dynamic):Bool;
	function rumble(playerId:String, options:{low:Float, high:Float, durationMs:Int, ?id:String}):Bool;
	function stopFeedback(playerId:String, ?channel:String):Bool;
	function patchSurface(playerId:String, patch:Dynamic):Bool;
	function instruments(playerId:String, patch:Dynamic):Bool;
	function remove(playerId:String):Void;
	function rotateInvitation():String;
	function close():Promise<Void>;
	function on(event:String, handler:Dynamic->Void):ControllerHost;
	function off(event:String, handler:Dynamic->Void):ControllerHost;
}

/** Static helpers of the same module. */
#if controllerplus_global
@:native("ControllerPlusSDK")
#else
@:jsRequire("@controller-plus/sdk/node-host")
#end
extern class NodeHost {
	/** Serves `/join` and `/sdk/` (the phone page and its files). Await before your own routes; true means it answered. */
	static function serveControllerAssets(req:Dynamic, res:Dynamic, ?options:{?supportEmail:String}):Promise<Bool>;
}

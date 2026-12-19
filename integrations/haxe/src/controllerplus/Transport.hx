package controllerplus;

import js.lib.Promise;

typedef FeedbackOptions = {
	@:optional var id:String;
	@:optional var volume:Float;
}

/** The player invitation to show on screen. Keep it out of permanent logs. */
typedef Invitation = {
	var joinURL:String;
	/** Six characters to type under ENTER CODE, or null. Relay rooms only. */
	var joinCode:Null<String>;
	/** The QR code as SVG markup. */
	var qrSVG:() -> Promise<String>;
}

/**
	What `Room` needs from a host connection. `HostTransport` (your own Node `ControllerHost`) and
	`RelayTransport` (a browser relay room) implement it; a game with a different host can supply
	its own. Event names follow the SDK: join, input, leave, disconnect, removed, event,
	feedback-result, player-connection, plus `offline` and `online` for a host link that drops.
**/
interface Transport {
	function subscribe(type:String, handler:Dynamic->Void):Void;
	function unsubscribeAll():Void;
	/** Players the host already has when the room starts watching: `{id, name, connected, ...}`. */
	function existing():Array<Dynamic>;
	function setView(playerId:String, view:Dynamic):Bool;
	function publish(state:Dynamic):Bool;
	function feedback(playerId:String, cue:String, ?options:FeedbackOptions):Bool;
	function rumble(playerId:String, low:Float, high:Float, durationMs:Int, ?id:String):Bool;
	function remove(playerId:String):Void;
	function invitation():Invitation;
	function close():Promise<Dynamic>;
}

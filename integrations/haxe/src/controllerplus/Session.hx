package controllerplus;

import js.lib.Promise;

typedef SessionOptions = {
	@:optional var endpoint:String;
	@:optional var room:String;
	@:optional var token:String;
	@:optional var name:String;
	@:optional var resume:String;
	@:optional var reconnect:Bool;
	@:optional var WebSocketImpl:Dynamic;
	@:optional var features:Array<String>;
	@:optional var peer:Bool;
}

/**
	A phone-side connection (`Session` of the SDK root). Use it for a custom controller written in
	Haxe, or to drive a simulated phone from tests. Hold-and-release input is your job: send
	neutral on release, blur and page hide (`neutralize()`).
**/
#if controllerplus_global
@:native("ControllerPlusSDK.Session")
#else
@:jsRequire("@controller-plus/sdk", "Session")
#end
extern class Session {
	function new(options:SessionOptions);
	static function fromQR(joinURL:String, ?options:SessionOptions):Session;
	var ready(default, null):Bool;
	var playerId(default, null):Null<String>;
	/** Latest resume ticket. Keep it to take the same seat after a reload. */
	var resume(default, null):Null<String>;
	function connect():Promise<Dynamic>;
	function on(event:String, handler:Dynamic->Void):() -> Dynamic;
	function input(state:ControlState, ?force:Bool):Void;
	function neutralize():Void;
	function event(name:String, ?payload:Dynamic):Bool;
	function close():Void;
}

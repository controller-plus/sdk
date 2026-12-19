package controllerplus;

/** Parsed player invitation. */
typedef JoinAddress = {
	var v:Int;
	var origin:String;
	var endpoint:String;
	var room:String;
	var token:String;
}

/**
	Functions of the Controller+ JavaScript SDK root module (`@controller-plus/sdk`).

	Two ways to reach the SDK, chosen when you compile:
	- default: `require("@controller-plus/sdk")` (Node 22.12+ can require the SDK's ES modules);
	- `-D controllerplus_global`: a global `ControllerPlusSDK` object that your page or launcher
	  sets first (see `bootstrap/` in this library). Use this for browsers.
**/
#if controllerplus_global
@:native("ControllerPlusSDK")
#else
@:jsRequire("@controller-plus/sdk")
#end
extern class Sdk {
	static final SDK_VERSION:String;
	static final BUTTONS:Array<String>;
	static final AXES:Array<String>;
	static function NEUTRAL():ControlState;
	static function movement(state:ControlState):Array<Float>;
	static function controlValue(state:ControlState, id:String):Float;
	static function parseJoinURL(url:String):JoinAddress;
	static function evaluateActions(state:ControlState, ?bindings:Dynamic):Dynamic;
}

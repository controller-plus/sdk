package controllerplus;

/** Positional button, as an index into the wire's sixteen buttons. Letters on a phone vary; positions do not. */
enum abstract Button(Int) to Int {
	var South = 0;
	var East = 1;
	var West = 2;
	var North = 3;
	var ShoulderLeft = 4;
	var ShoulderRight = 5;
	var TriggerLeft = 6;
	var TriggerRight = 7;
	var Select = 8;
	var Start = 9;
	var LeftStickPress = 10;
	var RightStickPress = 11;
	var DpadUp = 12;
	var DpadDown = 13;
	var DpadLeft = 14;
	var DpadRight = 15;

	public static inline var COUNT = 16;
	static final IDS = [
		"face.south", "face.east", "face.west", "face.north", "shoulder.left", "shoulder.right", "trigger.left", "trigger.right", "menu.select",
		"menu.start", "stick.left.press", "stick.right.press", "dpad.up", "dpad.down", "dpad.left", "dpad.right"
	];

	/** The SDK's positional id, such as `face.south`. Use it in views. */
	public var id(get, never):String;

	inline function get_id():String
		return IDS[this];

	public static function ids():Array<String>
		return IDS.copy();
}

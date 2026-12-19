package controllerplus;

/** One input state: four axes (-1...1) and sixteen buttons (0...1), as the wire carries it. */
typedef ControlState = {
	var axes:Array<Float>;
	var buttons:Array<Float>;
	@:optional var motion:Dynamic;
}

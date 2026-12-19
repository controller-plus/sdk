package controllerplus;

/** Private controller views a phone shows. Plain data in the SDK's documented shapes. */
class Views {
	/** A small pad: movement plus up to four named positional buttons (names up to 12 characters). */
	public static function compactPad(title:String, buttons:Array<{button:Button, label:String}>, ?moveWith:String = "stick"):Dynamic {
		return {
			kind: "gamepad",
			title: title,
			layout: "compact",
			move: moveWith,
			buttons: [for (b in buttons) {id: b.button.id, label: b.label}]
		};
	}

	/** A full gamepad with every control. */
	public static function gamepad(title:String):Dynamic
		return {kind: "gamepad", title: title, completeControls: true};

	public static function waiting(title:String, text:String):Dynamic
		return {kind: "waiting", title: title, text: text};
}

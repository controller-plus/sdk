package controllerplus;

/** Helpers for showing and logging the player invitation. */
class Invitations {
	/** `https://host:port room abcd`: safe to log. The join token is left out. */
	public static function describe(joinURL:String):String {
		var a = Sdk.parseJoinURL(joinURL);
		return a.origin + " room " + a.room;
	}

	/** Terminal-friendly text for a QR: the link under it. QR image comes from `Room.invitation().qrSVG()`. */
	public static function caption(i:Transport.Invitation):String
		return i.joinCode != null ? 'Scan, or enter code ${i.joinCode}' : "Scan with your phone";
}

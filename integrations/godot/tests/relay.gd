extends SceneTree

# open_relay_room against a stand-in Room API (run.mjs answers with its ControllerHost's
# credentials): a refusal is reported with its wait, the answer comes back, the hub connects, a
# phone's input arrives, and close() ends the room. The first connection hangs, so the hub has to try again.
var hub: Node
var elapsed: float = 0
var phase: int = 0
var failed: bool = false

func check(value: bool, message: String) -> bool:
	if not value:
		failed = true
		push_error(message)
		quit(1)
	return value

func tell(stage: String) -> void:
	check(hub._command("qa", {"phase": stage}) == OK, "QA command did not send")

func _initialize() -> void:
	var Hub = load("res://addons/controller_plus/controller_hub.gd")
	hub = Hub.new()
	root.add_child(hub)

func _open() -> void:
	var relay: String = OS.get_environment("CONTROLLER_PLUS_QA_RELAY")
	var busy: Dictionary = await hub.open_relay_room("busy-game", "Busy", 4, relay)
	if not check(busy.get("error") == "room_limit" and busy.get("retry_after") == 60 and not hub.connected, "A refused room was not reported: %s" % busy):
		return
	var room: Dictionary = await hub.open_relay_room("godot-relay", "Godot relay", 4, relay + "/")
	if not check(room.get("joinCode") == "ABC234" and room.get("room") is String and str(room.get("qrSVG", "")).begins_with("<svg"), "The relay's answer was not returned: %s" % room):
		return
	check(Image.new().load_svg_from_string(room.qrSVG) == OK, "The QR could not be drawn")
	phase = 1

func _process(delta: float) -> bool:
	if failed:
		return false
	elapsed += delta
	if not check(elapsed < 32, "Godot relay test timed out at phase %d" % phase):
		return false
	match phase:
		0:
			# The tree runs from the first frame on (an HTTPRequest needs it).
			phase = -1
			_open()
		1:
			if hub.connected:
				tell("relay-connected")
				phase = 2
		2:
			for player in hub.get_roster():
				if player.name == "Cy" and hub.pressed(player.id, "primary"):
					tell("relay-input")
					phase = 3
		3:
			# Ends the room: run.mjs checks that the end command reached the host.
			hub.close()
			print("Godot relay passed: refusal with its wait, the relay's answer, QR, connection, input and the room ended")
			quit(1 if failed else 0)
			phase = 4
	return false

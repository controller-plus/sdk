extends SceneTree

# open_relay_room without a relay address. relays.mjs runs the servers, names the one that stands in for controller.plus in
# each case, says how many rooms to open there, and checks where they opened.
const Relays = preload("res://addons/controller_plus/controller_relays.gd")
var hub: Node
var elapsed: float = 0
var started: bool = false

func _initialize() -> void:
	hub = load("res://addons/controller_plus/controller_hub.gd").new()
	root.add_child(hub)

func _open_all() -> void:
	var results: Array = []
	for item: Dictionary in JSON.parse_string(OS.get_environment("CONTROLLER_PLUS_QA_CASES")):
		Relays.home = item.home
		Relays._known = PackedStringArray()
		for _i in int(item.rooms):
			var began: int = Time.get_ticks_msec()
			var room: Dictionary = await hub.open_relay_room("my-game", "My Game")
			results.append([room.get("joinURL", room.get("error")), Time.get_ticks_msec() - began])
			hub.close(true)
	print("RELAYS ", JSON.stringify(results))
	quit()

func _process(delta: float) -> bool:
	elapsed += delta
	if not started:
		started = true
		_open_all()
	if elapsed > 40:
		push_error("The nearest relay test timed out")
		quit(1)
	return false

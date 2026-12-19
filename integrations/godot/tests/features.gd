extends SceneTree

var hub: Node
var player_id: String
var phase: int = 0
var elapsed: float = 0
var snapshots: int = 0
var reports: int = 0
var results: Dictionary = {}
var advance: bool = false
var legacy: bool = false
var failed: bool = false
var patch_times: Array[int] = []

func record_patch_send() -> void:
	var stamp: int = int(hub._surface_sent_at.get(player_id, -1))
	if stamp >= 0 and (patch_times.is_empty() or patch_times.back() != stamp):
		patch_times.append(stamp)

func check(value: bool, message: String) -> bool:
	if not value:
		failed = true
		push_error(message)
		quit(1)
	return value

func tell(stage: String) -> void:
	check(hub._command("qa", {"phase": stage}) == OK, "QA command failed")

func _initialize() -> void:
	var Hub = load("res://addons/controller_plus/controller_hub.gd")
	hub = Hub.new()
	root.add_child(hub)
	player_id = OS.get_environment("CONTROLLER_PLUS_QA_PLAYER")
	legacy = OS.get_environment("CONTROLLER_PLUS_QA_LEGACY") == "1"
	hub.roster_snapshot.connect(func(_players): snapshots += 1)
	hub.status.connect(func(id: String, motion: Dictionary):
		check(id == player_id and motion == {"tilt": "needs-permission", "receiving": false}, "Motion report changed")
		reports += 1)
	hub.view_result.connect(func(id: String, view_id: String, result: String):
		check(id == player_id, "View result has another player")
		results[view_id] = result)
	hub.player_event.connect(func(_id: String, event: String, _payload: Dictionary):
		if event == "qa-next":
			advance = true)
	hub.connection_changed.connect(func(ready: bool):
		if not ready:
			check(hub.clock(player_id).is_empty() and hub.features.is_empty() and hub._surface_pending.is_empty(), "Host loss retained timing or patches")
			for seat in hub.get_roster():
				check(seat.motion.is_empty(), "Host loss retained motion state"))
	hub.connection_error.connect(func(message: String): check(false, message))
	check(hub.connect_host(OS.get_environment("CONTROLLER_PLUS_QA_ENDPOINT"), OS.get_environment("CONTROLLER_PLUS_QA_ROOM"), OS.get_environment("CONTROLLER_PLUS_QA_HOST_TOKEN")) == OK, "Connect failed")

func _process(delta: float) -> bool:
	elapsed += delta
	if not check(elapsed < 15, "Feature test timed out at %d" % phase):
		return false
	match phase:
		0:
			if snapshots == 0:
				return false
			if legacy:
				check(hub.features.is_empty() and hub.clock(player_id).is_empty(), "Legacy host negotiated extensions")
				check(hub.patch_surface(player_id, {"surface": "round"}) == ERR_UNAVAILABLE, "New patch frame reached old host")
				check(hub.set_private_view(player_id, {"kind": "gamepad", "title": "Legacy", "id": "legacy-1"}) == OK, "Legacy full view failed")
				tell("features-legacy")
				hub.close()
				quit(1 if failed else 0)
				phase = 10
				return false
			check(hub.features.size() == 4 and reports == 1, "Features or pre-roster motion replay missing")
			check(hub.get_roster()[0].motion.tilt == "needs-permission", "Roster did not retain motion")
			var copy = hub.get_roster()
			copy[0].motion.tilt = "off"
			check(hub.get_roster()[0].motion.tilt == "needs-permission", "Motion roster copy was shared")
			check(hub.clock(player_id).samples >= 1 and hub.input_for(player_id).time <= Time.get_ticks_usec() / 1000.0, "Timed input missing")
			var view: Dictionary = {"kind": "surface", "id": "surface-1", "surface": {"v": 1, "id": "round", "root": {"type": "column", "children": [{"type": "lcd", "id": "score", "text": "Ready"}, {"type": "keys", "keys": [{"id": "hit", "label": "Hit", "button": 0}]}]}}}
			view.surface.root.children[0].merge({"title": "t".repeat(80), "text": "q".repeat(512), "sub": "s".repeat(256), "tips": ["i".repeat(256)], "secret": true, "cover": "c".repeat(80)}, true)
			check(hub.set_private_view(player_id, view) == OK, "Surface view failed")
			for i in range(200):
				check(hub.patch_surface(player_id, {"surface": "round", "parts": {"score": {"title": null, "text": str(i), "sub": "s".repeat(256), "meter": {"label": "m".repeat(24), "value": i, "max": 200}, "flash": {"text": "f".repeat(120), "tone": "good", "id": str(i)}}}, "keys": {"hit": {"label": "a".repeat(96), "badge": str(i), "badgeTone": "good"}}}) == OK, "Surface burst failed")
				record_patch_send()
			phase = 1
		1:
			if hub._surface_pending.is_empty() and results.get("surface-1") == "shown":
				check(hub.pressed(player_id, "primary"), "Patch released held input")
				record_patch_send()
				check(hub._command("qa", {"phase": "features-final", "patchTimes": patch_times}) == OK, "QA command failed")
				phase = 2
		2:
			if advance:
				advance = false
				check(hub.patch_surface(player_id, {"surface": "round", "parts": {"score": {"meter": {"value": 7}, "flash": {"text": "Partial"}}}}) == OK, "Partial LCD replacement failed")
				phase = 6
		6:
			if hub._surface_pending.is_empty():
				tell("features-partial")
				phase = 7
		7:
			if advance:
				advance = false
				check(hub.patch_surface(player_id, {"surface": "round", "parts": {"score": {"sub": null, "meter": null, "flash": null}}}) == OK, "LCD clear failed")
				phase = 8
		8:
			if hub._surface_pending.is_empty():
				tell("features-cleared")
				phase = 9
		9:
			if advance:
				advance = false
				check(hub.patch_surface(player_id, {"surface": "round", "parts": {"score": {"text": "cancel"}}}) == OK, "First replacement patch failed")
				check(hub.patch_surface(player_id, {"surface": "round", "parts": {"score": {"text": "pending"}}}) == OK, "Pending replacement patch failed")
				check(hub.set_private_view(player_id, {"kind": "gamepad", "id": "compact-1", "layout": "compact", "move": "dpad", "start": true, "buttons": [{"id": "face.south", "label": "Jump"}], "captions": {"stick.left": "Move", "face.south": "Jump"}}) == OK, "Compact view failed")
				check(hub._surface_pending.is_empty(), "Full view did not cancel patches")
				phase = 3
		3:
			if results.get("compact-1") == "shown":
				tell("features-drop-ready")
				phase = 4
		4:
			if snapshots == 2:
				check(reports == 2 and hub.clock(player_id).samples == 1, "Reconnect did not restart timing and replay motion")
				tell("features-done")
				print("Godot features passed: negotiation, local input time, motion replay, receipts, patches, compact view, reconnect")
				hub.close()
				quit(1 if failed else 0)
				phase = 5
	return false

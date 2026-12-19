extends SceneTree

class CaptureHub extends "res://addons/controller_plus/controller_hub.gd":
	var sent: Array[Dictionary] = []
	var send_result: Error = OK

	func _command(command: String, payload: Dictionary) -> Error:
		if send_result == OK:
			sent.append({"command": command, "payload": payload.duplicate(true)})
		return send_result

var failed: bool = false

func check(value: bool, message: String) -> bool:
	if not value:
		failed = true
		push_error(message)
	return value

func ready_hub() -> CaptureHub:
	var hub := CaptureHub.new()
	hub._connected = true
	hub._has_roster = true
	hub.features["surface-patch"] = true
	return hub

func hold(hub: CaptureHub, id: String = "p1") -> void:
	# Hold the current slot without relying on how fast the test machine runs.
	hub._surface_sent_at[id] = Time.get_ticks_msec() + 60000

func flush_one(hub: CaptureHub, id: String = "p1") -> void:
	hub._surface_sent_at[id] = Time.get_ticks_msec() - 50
	hub._flush_surfaces()

func clearing(first: int, last: int) -> Dictionary:
	var changes: Dictionary = {}
	for index in range(first, last):
		changes[str(index).lpad(40, "k")] = {"label": null, "badge": null, "badgeTone": null, "selected": null, "disabled": null, "color": null}
	return {"surface": "dense", "keys": changes}

func delivered(hub: CaptureHub) -> Dictionary:
	var result: Dictionary = {"parts": {}, "keys": {}}
	for entry: Dictionary in hub.sent:
		check(entry.command == "surface-patch", "Unexpected command in patch drain")
		var patch: Dictionary = entry.payload.patch
		check(hub._valid_surface_patch(patch), "Drain emitted an invalid patch")
		check(JSON.stringify({"v": 1, "type": "command", "command": entry.command, "payload": entry.payload}).to_utf8_buffer().size() <= 16384, "Drain exceeded the command envelope budget")
		for group: String in ["parts", "keys"]:
			for id: String in patch.get(group, {}):
				var fields: Dictionary = result[group].get(id, {})
				fields.merge(patch[group][id], true)
				result[group][id] = fields
	return result

func drain(hub: CaptureHub) -> void:
	for index in range(10):
		if hub._surface_pending.is_empty():
			return
		var before: int = hub.sent.size()
		flush_one(hub)
		check(hub.sent.size() == before + 1, "One eligible flush must send exactly one packet")
		hold(hub)
		hub._flush_surfaces()
		check(hub.sent.size() == before + 1, "A second packet escaped the 50 ms cadence")
	check(hub._surface_pending.is_empty(), "Pending patches did not finish draining")

func overflow_repro() -> void:
	var hub := ready_hub()
	hold(hub)
	var first: Dictionary = clearing(0, 70)
	var second: Dictionary = clearing(70, 120)
	check(hub._valid_surface_patch(first) and hub._valid_surface_patch(second), "Overflow repro inputs must each be valid")
	var a: Error = hub.patch_surface("p1", first)
	var b: Error = hub.patch_surface("p1", second)
	print(JSON.stringify({"first_bytes": JSON.stringify(first).to_utf8_buffer().size(), "second_bytes": JSON.stringify(second).to_utf8_buffer().size(), "returns": [a, b]}))
	if check(a == OK and b == OK, "Valid clears were rejected because their pending union exceeds one packet"):
		check(hub.sent.is_empty(), "Occupied slot sent a patch early")
		drain(hub)
		check(hub.sent.size() >= 2, "Oversized union was not split into bounded packets")
		check(delivered(hub).keys == clearing(0, 120).keys, "Drain lost a target or null clear")
	hub.free()

func latest_fields() -> void:
	var hub := ready_hub()
	check(hub.patch_surface("p1", {"surface": "dense", "parts": {"score": {"text": "Go"}}}) == OK and hub.sent.size() == 1, "First patch did not send immediately")
	hold(hub)
	check(hub.patch_surface("p1", clearing(0, 70)) == OK, "First pending clear failed")
	check(hub.patch_surface("p1", clearing(70, 120)) == OK, "Second pending clear failed")
	var id: String = str(119).lpad(40, "k")
	var patch: Dictionary = {"surface": "dense", "parts": {"score": {"title": "Keep", "meter": {"label": "Old", "max": 100}, "flash": {"text": "Old", "tone": "good"}}}, "keys": {id: {"label": "Earlier", "selected": true}}}
	check(hub.patch_surface("p1", patch) == OK, "Overlapping pending fields failed")
	patch.keys[id].label = "Caller mutation"
	flush_one(hub)
	check(not hub._surface_pending.is_empty(), "First bounded packet consumed the whole oversized union")
	hold(hub)
	check(hub.patch_surface("p1", {"surface": "dense", "parts": {"score": {"meter": {"value": 7}, "flash": {"text": "Final"}}}, "keys": {id: {"label": "Final", "selected": null}}}) == OK, "Update during a multi-packet drain failed")
	var queued: Variant = hub._surface_pending.duplicate(true)
	check(hub.patch_surface("p1", {"surface": "dense", "keys": {id: {"label": "x".repeat(97)}}}) == ERR_INVALID_PARAMETER, "Invalid patch was accepted")
	check(hub._surface_pending == queued, "Rejected patch changed accepted pending fields")
	drain(hub)
	var final: Dictionary = delivered(hub)
	var expected: Dictionary = clearing(0, 120).keys
	expected[id].merge({"label": "Final", "selected": null}, true)
	check(final.keys == expected, "Latest fields or unaffected clears were lost during drain")
	check(final.parts.score == {"text": "Go", "title": "Keep", "meter": {"value": 7}, "flash": {"text": "Final"}}, "Nested display fields did not replace whole objects")
	hub.free()

func target_budget_and_readiness() -> void:
	var hub := ready_hub()
	hub._has_roster = false
	for group: String in ["parts", "keys"]:
		var targets: Dictionary = {}
		for index in range(100):
			targets[str(index)] = {"text" if group == "parts" else "label": str(index)}
		check(hub.patch_surface("p1", {"surface": "many", group: targets}) == OK, "Valid target batch failed")
	check(hub.sent.is_empty(), "Patch sent before the roster arrived")
	hub._has_roster = true
	hub.features.clear()
	flush_one(hub)
	check(hub.sent.is_empty(), "Patch sent without feature negotiation")
	hub.features["surface-patch"] = true
	hub.send_result = ERR_BUSY
	var queued: Variant = hub._surface_pending.duplicate(true)
	flush_one(hub)
	check(hub._surface_pending == queued and hub.sent.is_empty(), "Failed send discarded pending packets")
	hub.send_result = OK
	drain(hub)
	var final: Dictionary = delivered(hub)
	check(hub.sent.size() == 2 and final.parts.size() == 100 and final.keys.size() == 100, "Drain did not enforce the 160-target packet limit across both groups")
	hub.free()

func replacement_and_cancellation() -> void:
	for action: String in ["surface", "view", "remove", "close", "loss"]:
		var hub := ready_hub()
		hub._accept_frame({"v": 1, "type": "state", "room": {"players": [{"id": "p1", "name": "Ada", "connected": true}]}})
		hold(hub)
		check(hub.patch_surface("p1", clearing(0, 70)) == OK and hub.patch_surface("p1", clearing(70, 120)) == OK, "Cancellation setup failed")
		flush_one(hub)
		check(not hub._surface_pending.is_empty(), "Cancellation setup had no remaining packet")
		hold(hub)
		hub.sent.clear()
		match action:
			"surface":
				check(hub.patch_surface("p1", {"surface": "new", "keys": {"hit": {"label": "New"}}}) == OK, "New surface patch failed")
				drain(hub)
				check(hub.sent.size() == 1 and hub.sent[0].payload.patch == {"surface": "new", "keys": {"hit": {"label": "New"}}}, "Different surfaces mixed their pending fields")
			"view":
				check(hub.set_private_view("p1", {"kind": "gamepad"}) == OK, "Full view failed")
				hub.sent.clear()
			"remove":
				hub._accept_frame({"v": 1, "type": "state", "room": {"players": []}})
			"close":
				hub.close()
				# close() ends a relay room: the end command is the only thing it sends.
				check(hub.sent.size() == 1 and hub.sent[0].command == "end", "close did not end the room")
				hub.sent.clear()
			"loss":
				hub._connection_lost()
		check(hub._surface_pending.is_empty(), action + " retained pending packets")
		if action != "surface":
			# Even a later ready connection must not replay cancelled fields.
			hub._connected = true
			hub._has_roster = true
			hub.features["surface-patch"] = true
			flush_one(hub)
			check(hub.sent.is_empty(), action + " replayed cancelled fields")
		hub.free()

func _initialize() -> void:
	overflow_repro()
	if not failed:
		latest_fields()
		target_budget_and_readiness()
		replacement_and_cancellation()
	if not failed:
		print("Godot surface patch drain passed: packet budgets, cadence, final fields, retries and cancellation")
	quit(1 if failed else 0)

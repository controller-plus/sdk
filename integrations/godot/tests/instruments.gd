extends SceneTree

var hub: Node
var failed: bool = false
var next_stage: bool = false
var errors: int = 0
var drops: int = 0
var snapshots: int = 0

func check(value: bool, message: String) -> bool:
	if not value:
		failed = true
		push_error(message)
		quit(1)
	return value

func stage(name: String) -> void:
	next_stage = false
	check(hub._command("qa", {"phase": name}) == OK, "Readout test stage did not send")
	while not next_stage and not failed:
		await process_frame

func _initialize() -> void:
	var Hub = load("res://addons/controller_plus/controller_hub.gd")
	hub = Hub.new()
	root.add_child(hub)
	hub.player_event.connect(func(_id, event, _payload):
		if event == "qa-next":
			next_stage = true)
	hub.connection_error.connect(func(_message): errors += 1)
	hub.connection_changed.connect(func(ready):
		if not ready:
			drops += 1)
	hub.roster_snapshot.connect(func(_players): snapshots += 1)
	check(hub.connect_host(OS.get_environment("CONTROLLER_PLUS_QA_ENDPOINT"), OS.get_environment("CONTROLLER_PLUS_QA_ROOM"), OS.get_environment("CONTROLLER_PLUS_QA_HOST_TOKEN")) == OK, "Readout host connection did not start")
	run.call_deferred()

func run() -> void:
	await hub.roster_snapshot
	var id: String = OS.get_environment("CONTROLLER_PLUS_QA_PLAYER")
	check(hub.instruments(id, {"rpm": 0.1, "lcd": ["FIRST"], "attitude": {"roll": -180, "pitch": 90}}) == OK, "First readout did not send")
	for index in range(200):
		check(hub.instruments(id, {"rpm": float(index + 1) / 200}) == OK, "Burst patch was rejected")
	var patch: Dictionary = {"lcd": ["FINAL"], "shift": null}
	check(hub.instruments(id, patch) == OK, "Trailing patch was rejected")
	patch.lcd[0] = "MUTATED CALLER"
	check(hub.instruments(id, {"rpm": NAN}) == ERR_INVALID_PARAMETER, "Invalid patch changed pending readouts")
	for ring: Variant in [0.5, {"trigger.left": 0.5}, {"face.south": 1.1}, {"face.south": null}, {"face.south": 0, "face.east": 0, "face.west": 0, "face.north": 0, "menu.select": 0}]:
		check(hub.instruments(id, {"charge": ring}) == ERR_INVALID_PARAMETER, "Invalid ring was accepted")
	check(hub.instruments(id, {"charge": {"face.south": 0.65}}) == OK, "Ring was rejected")
	await create_timer(0.2).timeout
	await stage("instruments-final")

	check(hub.instruments(id, {"lcd": ["BEFORE"]}) == OK, "Immediate patch did not send")
	check(hub.instruments(id, {"lcd": ["STALE"]}) == OK, "Pending patch was rejected")
	check(hub.set_private_view(id, {"kind": "waiting", "title": "Replaced"}) == OK, "Full view did not send")
	await create_timer(0.1).timeout
	check(hub._instrument_pending.is_empty(), "Full view left an obsolete patch queued")
	await stage("instruments-view-replaced")

	check(hub.set_private_view(id, {"kind": "gamepad", "instruments": {"stall": false}}) == OK, "Gamepad view did not send")
	check(hub.instruments(id, {"rpm": 0.5}) == OK, "Pre-drop patch did not send")
	check(hub.instruments(id, {"rpm": 0.9}) == OK, "Pre-drop trailing patch was rejected")
	check(hub._command("qa", {"phase": "instruments-pending-drop"}) == OK, "Drop stage did not send")
	while drops == 0 or snapshots < 2:
		await process_frame
	await create_timer(0.1).timeout
	await stage("instruments-host-rejoined")

	check(hub.instruments(id, {"lcd": ["OFFLINE"]}) == OK, "Reserved seat patch was rejected")
	await create_timer(0.1).timeout
	await stage("instruments-offline")

	# The host has no command IDs or acknowledgements. These errors must remain
	# generic, and a rejected command must leave the host connection usable.
	check(hub.set_private_view(id, {"kind": 4}) == OK, "Invalid view did not reach server validation")
	check(hub.register_feedback_catalog([{"id": "bad cue"}]) == OK, "Invalid catalog did not reach server validation")
	while errors < 2:
		await process_frame
	check(errors == 2 and hub.connected, "Rejected commands disconnected the host")
	check(hub._command("qa", {"phase": "instruments-done"}) == OK, "Host stopped accepting commands after validation errors")
	print("Godot instruments passed: strict patches, 200-update burst, trailing delivery, merge/delete, detached data, full-view replacement, host reconnect, reserved seat, phone resume and generic command errors")
	hub.close()
	quit(1 if failed else 0)

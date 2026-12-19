extends SceneTree
func _initialize() -> void:
	print("Godot user data: ", OS.get_user_data_dir())
	var Hub = load("res://addons/controller_plus/controller_hub.gd")
	var hub = Hub.new()
	root.add_child(hub)
	hub.set_process(false)
	var counts: Dictionary = {"snapshots":0}
	hub.roster_snapshot.connect(func(_players): counts.snapshots += 1)
	hub._accept_frame({"v":1,"type":"welcome","role":"host"})
	hub._accept_frame({"v":1,"type":"state","room":{"players":[]}})
	if counts.snapshots != 1 or not hub.get_roster().is_empty():
		push_error("Empty ready roster did not emit a snapshot")
		quit(1)
		return
	hub._accept_frame({"v":1,"type":"state","room":{"players":[{"id":"p1","name":"Ada","connected":true}]}})
	if counts.snapshots != 1:
		push_error("Later state repeated the ready snapshot")
		quit(1)
		return
	var buttons: Array = []
	buttons.resize(16)
	buttons.fill(0.0)
	buttons[0] = 1.0
	buttons[15] = 1.0
	hub._accept_frame({"v":1,"type":"device-input","playerId":"p1","input":{"axes":[0.0,0.0,0.0,0.0],"buttons":buttons}})
	if not hub.pressed("p1","primary") or hub.move_vector("p1") != Vector2.RIGHT:
		push_error("Phone actions did not map to game input")
		quit(1)
		return
	hub._accept_frame({"v":1,"type":"device-left","playerId":"p1"})
	if hub.pressed("p1","primary") or hub.move_vector("p1") != Vector2.ZERO:
		push_error("Disconnect did not neutralize")
		quit(1)
		return
	# Input alone cannot reconnect a reserved seat (remove sends a neutral input first).
	hub._accept_frame({"v":1,"type":"device-input","playerId":"p1","input":{"axes":[0,0,0,0],"buttons":buttons}})
	if not hub.phones.is_empty() or not hub.get_roster()[0].reserved:
		push_error("Input recreated a reserved seat")
		quit(1)
		return
	var roster = hub.get_roster()
	roster[0].name = "Changed copy"
	if hub.get_roster()[0].name != "Ada":
		push_error("Roster snapshot changed internal state")
		quit(1)
		return
	hub._accept_frame({"v":1,"type":"state","room":{"players":[{"id":"p1","name":"Ada","connected":"invalid"}]}})
	if hub.get_roster().size() != 1 or not hub.get_roster()[0].reserved:
		push_error("Malformed roster changed seats")
		quit(1)
		return
	hub._accept_frame({"v":1,"type":"join-token","token":"example-token","joinURL":"https://game.example/join#token=example-token"})
	hub._accept_frame({"v":1,"type":"join-token","token":"relay-example-token"})
	if not hub.join_url.is_empty() or hub.invitation_token != "relay-example-token":
		push_error("Token-only rotation retained an old invitation URL")
		quit(1)
		return
	var receipts: Dictionary = {"typed":0, "raw":0}
	hub.feedback_result.connect(func(_id, _request, _status): receipts.typed += 1)
	hub.player_event.connect(func(_id, event, _payload):
		if event == "feedback-result":
			receipts.raw += 1)
	for payload in [{"id":"check-1","status":"rate_limited"}, {"id":"","status":"played"}, {"id":"check-2","status":"unknown"}]:
		hub._accept_frame({"v":1,"type":"player-event","playerId":"p1","event":"feedback-result","payload":payload})
	if receipts.typed != 1 or receipts.raw != 3:
		push_error("Receipt validation changed raw player-event forwarding")
		quit(1)
		return
	if hub.play_feedback("p1", "bad cue") != ERR_INVALID_PARAMETER or hub.rumble("p1", NAN, 0) != ERR_INVALID_PARAMETER or hub.stop_feedback("p1", "bad") != ERR_INVALID_PARAMETER:
		push_error("Invalid feedback was accepted")
		quit(1)
		return
	var invalid_patches: Array = [null, [], {"speed": 1}, {"rpm": true}, {"rpm": -0.01}, {"rpm": 1.01}, {"rpm": NAN}, {"rpm": INF}, {"shift": 1}, {"stall": "false"}, {"lcd": "LAP"}, {"lcd": [1]}, {"lcd": ["1", "2", "3", "4"]}, {"lcd": ["123456789012345678901"]}, {"lcd": ["bad\n"]}, {"lcd": ["é"]}, {"lcd": [String.chr(127)]}, {"attitude": []}, {"attitude": {"roll": 0}}, {"attitude": {"roll": 181, "pitch": 0}}, {"attitude": {"roll": 0, "pitch": -91}}, {"attitude": {"roll": false, "pitch": 0}}, {"attitude": {"roll": 0, "pitch": 0, "yaw": 0}}]
	for patch: Variant in invalid_patches:
		if hub.instruments("p1", patch) != ERR_INVALID_PARAMETER:
			push_error("Invalid instrument patch was accepted: %s" % str(patch))
			quit(1)
			return
	for patch: Dictionary in [{}, {"rpm": 0}, {"rpm": 1, "shift": true, "stall": false, "lcd": ["12345678901234567890", " !~", ""], "attitude": {"roll": -180, "pitch": 90}}, {"rpm": null, "shift": null, "stall": null, "lcd": null, "attitude": null}]:
		if hub.instruments("p1", patch) != ERR_UNCONFIGURED:
			push_error("Valid instrument patch did not reach readiness check")
			quit(1)
			return
	var Clock = load("res://addons/controller_plus/input_clock.gd")
	var clock = Clock.new()
	if clock.sample(100, 1000, 1) != 1000 or clock.sample(110, 1015, 2) != 1010 or clock.read() != {"offsetMs": 900.0, "jitterMs": 5.0, "samples": 2}:
		push_error("Clock minimum or jitter differs from protocol")
		quit(1)
		return
	clock.sample(110, 1020, 2)
	if clock.read().samples != 2:
		push_error("Repeated input biased the estimate")
		quit(1)
		return
	clock = Clock.new()
	clock.sample(4294967290.0, 1000, 65535, true)
	if clock.sample(4, 1012, 0, true) != 1010 or clock.source != 4294967300.0:
		push_error("Clock or sequence wrap failed")
		quit(1)
		return
	clock.sample(1, 1020, 1, true)
	if clock.read().samples != 1:
		push_error("Backward source clock did not restart")
		quit(1)
		return
	for patch: Variant in [{}, [], {"surface": "round", "keys": {"hit": {"event": "bad"}}}, {"surface": "round", "parts": {"score": {"text": 1}}}, {"surface": "round", "keys": {"__proto__": {}}}, {"surface": "round", "keys": {"hit": {"label": "🎮".repeat(49)}}}, {"surface": "round", "keys": {"hit": {"color": "red"}}}]:
		if hub.patch_surface("p1", patch) != ERR_INVALID_PARAMETER:
			push_error("Invalid surface patch accepted")
			quit(1)
			return
	if not hub._valid_surface_patch({"surface": "round", "keys": {"hit": {"label": "🎮".repeat(48), "badge": null, "color": "#aA22ff88"}}}):
		push_error("Valid Unicode or null surface patch rejected")
		quit(1)
		return
	hub.close()
	if hub.play_feedback("p1", "game.hit", 1, "hit-1") != ERR_UNCONFIGURED or not hub.phones.is_empty() or not hub.get_roster().is_empty():
		push_error("Closed hub retained seats or accepted a command")
		quit(1)
		return
	print("Controller+ Godot action and disconnect checks passed")
	hub.queue_free()
	quit(0)

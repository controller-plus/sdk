extends SceneTree

var hub: Node
var elapsed: float = 0
var phase: int = 0
var snapshots: int = 0
var drops: int = 0
var joined: Dictionary = {}
var left: Dictionary = {}
var resumed: Dictionary = {}
var removed: Dictionary = {}
var receipts: Dictionary = {}
var generic_receipts: int = 0
var invitations: int = 0
var saw_vote: bool = false
var failed: bool = false

func check(value: bool, message: String) -> bool:
	if not value:
		failed = true
		push_error(message)
		quit(1)
	return value

func count(events: Dictionary, id: String) -> void:
	events[id] = int(events.get(id, 0)) + 1

func seat(id: String) -> Variant:
	for player in hub.get_roster():
		if player.id == id:
			return player
	return null

func tell(stage: String) -> void:
	check(hub._command("qa", {"phase":stage}) == OK, "QA command did not send")

func _initialize() -> void:
	var Hub = load("res://addons/controller_plus/controller_hub.gd")
	hub = Hub.new()
	root.add_child(hub)
	hub.controller_joined.connect(func(id: String): count(joined, id))
	hub.controller_left.connect(func(id: String): count(left, id))
	hub.controller_resumed.connect(func(id: String): count(resumed, id))
	hub.controller_removed.connect(func(id: String): count(removed, id))
	hub.roster_snapshot.connect(func(_players): snapshots += 1)
	hub.feedback_result.connect(func(id: String, request: String, status: String):
		check(id == "p1", "Receipt came from the wrong phone")
		receipts[request] = status)
	hub.player_event.connect(func(id: String, event: String, payload: Dictionary):
		if event == "feedback-result":
			generic_receipts += 1
		if id == "p1" and event == "vote" and payload.get("choice") == "ready":
			saw_vote = true)
	hub.invitation_changed.connect(func(token: String, url: String):
		check(not token.is_empty() and url.contains(token), "Developer invitation did not carry its new URL")
		invitations += 1)
	hub.connection_changed.connect(func(ready: bool):
		if not ready:
			drops += 1
			check(hub.phones.is_empty() and not hub.pressed("p1", "primary"), "Host loss retained phone input")
			for player in hub.get_roster():
				check(player.reserved, "Host loss left an active seat"))
	hub.connection_error.connect(func(message: String): check(false, message))
	check(hub.connect_host(OS.get_environment("CONTROLLER_PLUS_QA_ENDPOINT"), OS.get_environment("CONTROLLER_PLUS_QA_ROOM"), OS.get_environment("CONTROLLER_PLUS_QA_HOST_TOKEN")) == OK, "Host connection did not start")

func _process(delta: float) -> bool:
	if failed:
		return false
	elapsed += delta
	if not check(elapsed < 30, "Godot lifecycle test timed out at phase %d" % phase):
		return false
	match phase:
		0:
			if snapshots == 1:
				if not check(hub.get_roster().size() == 2 and seat("p1").name == "Ada" and seat("p1").connected and seat("p2").name == "Bo" and seat("p2").reserved, "Initial typed roster is wrong"):
					return false
				if not check(joined == {"p1":1} and hub.phones.keys() == ["p1"] and hub.pressed("p1", "primary"), "Offline seat replayed or connected input was lost"):
					return false
				check(hub.set_private_view("p1", {"kind":"waiting","title":"Engine test","text":"Ready"}) == OK, "View send failed")
				check(hub.play_feedback("p1", "game.pickup", 0.7, "cue-check") == OK, "Cue send failed")
				check(hub.rumble("p1", 0.3, 0.1, 90, "rumble-check") == OK, "Rumble send failed")
				check(hub.stop_feedback("p1", "vibration", "stop-check") == OK, "Stop send failed")
				check(hub.play_feedback("p1", "game.hit", 1, "bad id") == ERR_INVALID_PARAMETER, "Invalid request ID was sent")
				check(hub.publish_state({"large":"x".repeat(16384)}) == ERR_INVALID_PARAMETER, "Oversize frame was sent")
				tell("initial")
				phase = 1
		1:
			if joined.get("p2") == 1:
				check(resumed.get("p2") == 1 and seat("p2").connected, "Known phone did not resume")
				tell("phone-resumed")
				phase = 2
		2:
			if left.get("p2") == 1 and seat("p2").reserved:
				check(hub.remove_player("p2") == OK, "Reserved seat removal did not send")
				phase = 3
		3:
			if removed.get("p2") == 1 and invitations == 1:
				check(joined.get("p2") == 1 and not hub.phones.has("p2") and seat("p2") == null, "Removing an offline seat announced a phantom join")
				tell("reserved-removed")
				phase = 4
		4:
			if joined.get("p3") == 1:
				check(hub.remove_player("p3") == OK, "Connected seat removal did not send")
				phase = 5
		5:
			if removed.get("p3") == 1 and invitations == 2:
				check(left.get("p3") == 1 and not hub.phones.has("p3"), "Connected removal did not leave once")
				tell("connected-removed")
				phase = 6
		6:
			if joined.get("p4") == 1 and left.get("p4", 0) == 0:
				tell("expiry-ready")
			if left.get("p4") == 1 and seat("p4") != null and seat("p4").reserved:
				tell("expire-reserved")
				phase = 7
		7:
			if removed.get("p4") == 1:
				check(invitations == 2, "Expiry unexpectedly rotated invitation")
				tell("expired")
				phase = 8
		8:
			if drops == 1 and snapshots == 2:
				check(hub.phones.keys() == ["p1"] and joined.get("p1") == 2 and resumed.get("p1") == 1, "Host replay missed the returning controller")
				check(receipts == {"cue-check":"fallback","rumble-check":"played","stop-check":"unavailable"} and generic_receipts == 3 and saw_vote, "Receipt or player-event forwarding failed")
				tell("host-rejoined")
				phase = 9
		9:
			if joined.get("p5") == 1:
				tell("second-drop-ready")
				phase = 10
		10:
			if drops == 2 and snapshots == 3:
				check(hub.phones.keys() == ["p6"] and seat("p1").reserved and seat("p5") == null and seat("p6").connected, "Host return did not reconcile current seats")
				check(removed.get("p5") == 1 and joined.get("p1") == 2 and joined.get("p6") == 1, "Host return lost a join or removal")
				check(hub.publish_state({"qa":"complete"}) == OK, "Public state send failed")
				tell("done")
				print("Godot network lifecycle passed: roster, offline replay, resume, removal, expiry, invitation, receipts and two host reconnects")
				hub.close()
				quit(1 if failed else 0)
				phase = 11
	return false

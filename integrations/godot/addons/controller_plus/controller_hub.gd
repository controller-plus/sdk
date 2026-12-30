extends Node
class_name ControllerPlusHub

const InputClock = preload("input_clock.gd")
const Relays = preload("controller_relays.gd")
const FEATURES = ["input-time", "surface-patch", "motion-state", "view-result"]

class ControllerPlusRosterPlayer extends RefCounted:
	var id: String
	var name: String
	var connected: bool
	var motion: Dictionary = {}
	var reserved: bool:
		get:
			return not connected

	func _init(player_id: String, player_name: String, is_connected: bool) -> void:
		id = player_id
		name = player_name
		connected = is_connected

# Keep the public Hub.Player type without hiding a game's global Player class.
const Player = ControllerPlusRosterPlayer

signal controller_joined(player_id: String)
signal controller_left(player_id: String)
signal controller_resumed(player_id: String)
signal controller_removed(player_id: String)
signal roster_changed(players: Array[ControllerPlusRosterPlayer])
signal roster_snapshot(players: Array[ControllerPlusRosterPlayer])
signal invitation_changed(token: String, join_url: String)
signal feedback_result(player_id: String, request_id: String, status: String)
signal input_received(player_id: String, input: Dictionary, time: float)
signal status(player_id: String, motion: Dictionary)
signal view_result(player_id: String, view_id: String, result: String)
signal player_event(player_id: String, event: String, payload: Dictionary)
signal connection_changed(connected: bool)
signal connection_error(message: String)

var deadzone: float = 0.12
var bindings: Dictionary = {"primary": [0], "secondary": [1], "extra": [2], "special": [3], "pause": [9], "back": [8]}
var phones: Dictionary = {}
var physical: Dictionary = {}
var profiles: Dictionary = {}
var invitation_token: String = ""
var join_url: String = ""
var connected: bool:
	get:
		return _connected
var features: Dictionary = {}
var _clocks: Dictionary = {}
var _clock_kinds: Dictionary = {}
var _motion: Dictionary = {}
var _surface_pending: Dictionary = {}
var _surface_sent_at: Dictionary = {}
var _roster: Dictionary = {}
var _pending_inputs: Dictionary = {}
var _has_roster: bool = false
var _snapshot_pending: bool = false
var _socket: WebSocketPeer
var _endpoint: String = ""
var _room: String = ""
var _token: String = ""
var _hello_sent: bool = false
var _connected: bool = false
var _closed: bool = true
var _retry_at: int = 0
var _retry: int = 0
const CONNECT_LIMIT: int = 8000 # ms; a connection that hangs this long is given up like a lost one
var _opened_at: int = 0
var _instrument_pending: Dictionary = {}
var _instrument_sent_at: Dictionary = {}

## Opens a room on the hosted Controller+ relay and connects to it, so the game needs no server of
## its own (the Room API: controller.plus/docs/protocol.html). Returns the relay's answer: room,
## joinURL, joinCode (six characters a phone types under ENTER CODE), qrSVG (show it with
## Image.load_svg_from_string) and expires. On failure: {"error": code, "message": text} and, when
## the relay says, "retry_after" in seconds. Usage: var room := await ControllerPlus.open_relay_room("my-game", "My Game")
## Without a relay address the room opens on the Controller+ relay that answers this computer fastest.
func open_relay_room(game_id: String, game_name: String, max_players: int = 8, relay: String = "", requires: Dictionary = {}) -> Dictionary:
	if not is_inside_tree():
		return {"error": "not_ready", "message": "Add the hub to the scene tree first (the ControllerPlus autoload is)."}
	var game := {"id": game_id, "name": game_name}
	if not requires.is_empty():
		game["requires"] = requires
	var body: String = JSON.stringify({"game": game, "maxPlayers": max_players})
	if relay != "":
		return _take_room(await _ask_relay(relay, body))
	if Relays.known().is_empty():
		var search := Relays.new()
		add_child(search)
		await search.finished
		search.queue_free()
	# The nearest relay takes the room, or the next one when it does not answer. A refusal is final.
	var order: PackedStringArray = Relays.known()
	var first: String = Relays.home if order.is_empty() else order[0]
	var answer: Dictionary = await _ask_relay(first, body)
	if answer.code == 0 or answer.code >= 500:
		Relays.failed(first)
		if order.size() > 1:
			answer = await _ask_relay(order[1], body)
			if answer.code == 0 or answer.code >= 500:
				Relays.forget()
	return _take_room(answer)

# The relay's answer to a new room: its HTTP code (0 when it did not answer), headers and value.
func _ask_relay(relay: String, body: String) -> Dictionary:
	var request := HTTPRequest.new()
	request.timeout = 15.0
	add_child(request)
	if request.request(relay.trim_suffix("/") + "/relay/api/rooms", PackedStringArray(["Content-Type: application/json", "Accept: application/json"]), HTTPClient.METHOD_POST, body) != OK:
		request.queue_free()
		return {"code": 0}
	var answer: Array = await request.request_completed
	request.queue_free()
	if int(answer[0]) != HTTPRequest.RESULT_SUCCESS:
		return {"code": 0}
	var parsed: Variant = JSON.parse_string((answer[3] as PackedByteArray).get_string_from_utf8())
	return {"code": int(answer[1]), "headers": answer[2], "value": parsed if parsed is Dictionary else {}}

func _take_room(answer: Dictionary) -> Dictionary:
	if answer.code == 0:
		return {"error": "unreachable", "message": "Could not reach the relay."}
	var value: Dictionary = answer.value
	if answer.code != 201 or not (value.get("endpoint") is String and value.get("room") is String and value.get("hostToken") is String):
		var refused: Dictionary = {"error": str(value.get("error", answer.code)), "message": str(value.get("message", "The relay could not open a room."))}
		for header: String in answer.headers:
			if header.to_lower().begins_with("retry-after:") and header.get_slice(":", 1).strip_edges().is_valid_int():
				refused["retry_after"] = header.get_slice(":", 1).strip_edges().to_int()
		return refused
	if connect_host(value.endpoint, value.room, value.hostToken) != OK:
		return {"error": "invalid_endpoint", "message": "The relay sent an address the add-on cannot open."}
	return value

func connect_host(endpoint: String, room: String, host_token: String) -> Error:
	# A new connection replaces the old one without ending its room (close() ends a room).
	close(true)
	if not (endpoint.begins_with("ws://") or endpoint.begins_with("wss://")):
		return ERR_INVALID_PARAMETER
	_endpoint = endpoint
	_room = room
	_token = host_token
	_closed = false
	_retry = 0
	return _open()

func _open() -> Error:
	_socket = WebSocketPeer.new()
	_socket.inbound_buffer_size = 262144
	_socket.outbound_buffer_size = 32768
	_hello_sent = false
	_opened_at = Time.get_ticks_msec()
	return _socket.connect_to_url(_endpoint)

func _process(_delta: float) -> void:
	if _closed or _socket == null:
		return
	_socket.poll()
	var state: int = _socket.get_ready_state()
	if not _connected and state != WebSocketPeer.STATE_CLOSED and Time.get_ticks_msec() - _opened_at > CONNECT_LIMIT:
		_socket.close(-1)
		state = WebSocketPeer.STATE_CLOSED
	if state == WebSocketPeer.STATE_OPEN:
		if not _hello_sent:
			_socket.send_text(JSON.stringify({"v": 1, "type": "hello", "role": "host", "room": _room, "token": _token, "features": FEATURES}))
			_hello_sent = true
		while _socket != null and _socket.get_available_packet_count() > 0:
			var packet: PackedByteArray = _socket.get_packet()
			if packet.size() > 262144:
				continue
			var frame: Variant = JSON.parse_string(packet.get_string_from_utf8())
			if frame is Dictionary:
				_accept_frame(frame)
		_flush_instruments()
		_flush_surfaces()
	elif state == WebSocketPeer.STATE_CLOSED:
		if _connected:
			_connection_lost()
		if _retry_at == 0:
			# Quick at first, so a relay update is a short pause, then slower up to five seconds. Half of the
			# wait is random: every game comes back, but not in the same instant.
			_retry_at = Time.get_ticks_msec() + int(minf(5000.0, 400.0 * pow(1.5, mini(_retry, 10))) * randf_range(0.5, 1.0))
			_retry += 1
		elif Time.get_ticks_msec() >= _retry_at:
			_retry_at = 0
			_open()

func _accept_frame(frame: Dictionary) -> void:
	if int(frame.get("v", 0)) != 1:
		return
	match str(frame.get("type", "")):
		"welcome":
			features.clear()
			var accepted: Variant = frame.get("features", [])
			if accepted is Array:
				for feature: Variant in accepted:
					if feature in FEATURES:
						features[feature] = true
			_connected = true
			_retry = 0
			_retry_at = 0
			_snapshot_pending = true
			connection_changed.emit(true)
		"state":
			if _connected:
				_reconcile(frame)
		"ping":
			if _socket != null:
				_socket.send_text(JSON.stringify({"v": 1, "type": "pong", "at": frame.get("at", 0)}))
		"device-input":
			var id: String = str(frame.get("playerId", ""))
			var input: Variant = frame.get("input", {})
			if not _connected or not input is Dictionary:
				return
			var axes: Variant = input.get("axes", [])
			var buttons: Variant = input.get("buttons", [])
			if id.is_empty() or not axes is Array or not buttons is Array or axes.size() != 4 or buttons.size() != 16:
				return
			for value: Variant in axes:
				if not (value is float or value is int) or not is_finite(float(value)) or absf(float(value)) > 1:
					return
			for value: Variant in buttons:
				if not (value is float or value is int) or not is_finite(float(value)) or float(value) < 0 or float(value) > 1:
					return
			var received: float = Time.get_ticks_usec() / 1000.0
			var sample_time: float = received
			if features.has("input-time") and (frame.has("time") or frame.has("at")):
				var stamp: Variant = frame.get("time", frame.get("at"))
				if not _instrument_number(stamp, 0, 9007199254740991.0) or (frame.has("time") and frame.has("at")):
					return
				var seq: Variant = frame.get("seq")
				var wire: bool = frame.get("wire") == 1
				if seq != null and (not _instrument_number(seq, 0, 65535 if wire else 9007199254740991.0) or floor(float(seq)) != float(seq)):
					return
				var kind: String = "host" if frame.has("time") else "source"
				if not _clocks.has(id) or _clock_kinds.get(id) != kind:
					_clocks[id] = InputClock.new()
					_clock_kinds[id] = kind
				sample_time = _clocks[id].sample(float(stamp), received, seq, wire)
			var sample: Dictionary = {"axes": axes.duplicate(), "buttons": buttons.duplicate(), "at": Time.get_ticks_msec(), "name": str(frame.get("name", id)), "time": sample_time}
			if not _has_roster:
				if _pending_inputs.size() < 256:
					_pending_inputs[id] = sample
			elif _roster.has(id) and _roster[id].connected:
				phones[id] = sample
				input_received.emit(id, {"axes": sample.axes.duplicate(), "buttons": sample.buttons.duplicate()}, sample.time)
		"device-left":
			var id: String = str(frame.get("playerId", ""))
			_pending_inputs.erase(id)
			if _disconnect_phone(id):
				roster_changed.emit(get_roster())
		"join-token":
			invitation_token = str(frame.get("token", ""))
			join_url = str(frame.get("joinURL", ""))
			invitation_changed.emit(invitation_token, join_url)
		"status":
			var id: String = str(frame.get("playerId", ""))
			var motion: Variant = frame.get("motion")
			if not _connected or not features.has("motion-state") or id.is_empty() or not motion is Dictionary or motion.get("tilt") not in ["on", "off", "needs-permission", "denied", "unavailable"] or not motion.get("receiving") is bool:
				return
			if _has_roster and (not _roster.has(id) or not _roster[id].connected):
				return
			_motion[id] = {"tilt": motion.tilt, "receiving": motion.receiving}
			if _roster.has(id):
				_roster[id].motion = _motion[id].duplicate()
			status.emit(id, _motion[id].duplicate())
		"view-result":
			var id: Variant = frame.get("id")
			var player_id: String = str(frame.get("playerId", ""))
			if _connected and features.has("view-result") and id is String and not id.is_empty() and _utf16_length(id) <= 64 and frame.get("status") in ["shown", "fallback", "unsupported"]:
				view_result.emit(player_id, id, frame.status)
		"player-event":
			var id: String = str(frame.get("playerId", ""))
			var event: String = str(frame.get("event", ""))
			var payload: Variant = frame.get("payload", {})
			if not payload is Dictionary:
				return
			player_event.emit(id, event, payload)
			if event == "feedback-result" and payload.get("id") is String and _feedback_id(payload.id) and payload.get("status") in ["played", "fallback", "unavailable", "rate_limited"]:
				feedback_result.emit(id, payload.id, payload.status)
		"error":
			connection_error.emit(str(frame.get("message", "Connection error")))
			if frame.get("code", "") in ["unauthorized", "room_expired"]:
				close(true)

func get_roster() -> Array[ControllerPlusRosterPlayer]:
	var result: Array[ControllerPlusRosterPlayer] = []
	for seat: ControllerPlusRosterPlayer in _roster.values():
		var copy := ControllerPlusRosterPlayer.new(seat.id, seat.name, seat.connected)
		copy.motion = seat.motion.duplicate()
		result.append(copy)
	return result

func _neutral_input(player_name: String) -> Dictionary:
	var buttons: Array = []
	buttons.resize(16)
	buttons.fill(0.0)
	return {"axes": [0.0, 0.0, 0.0, 0.0], "buttons": buttons, "at": Time.get_ticks_msec(), "name": player_name, "time": Time.get_ticks_usec() / 1000.0}

func _reconcile(frame: Dictionary) -> void:
	var room: Variant = frame.get("room")
	if not room is Dictionary or not room.get("players") is Array:
		return
	var next: Dictionary = {}
	for entry: Variant in room.players:
		if not entry is Dictionary or not entry.get("id") is String or not entry.get("name") is String or not entry.get("connected") is bool:
			return
		var id: String = entry.id
		if id.is_empty() or next.has(id):
			return
		next[id] = ControllerPlusRosterPlayer.new(id, entry.name, entry.connected)
		if entry.connected and _motion.has(id):
			next[id].motion = _motion[id].duplicate()
	var previous: Dictionary = _roster
	_roster = next
	_has_roster = true
	for id: String in phones.keys():
		if not next.has(id) or not next[id].connected:
			_disconnect_phone(id)
	for id: String in previous:
		if not next.has(id):
			profiles.erase(id)
			_instrument_pending.erase(id)
			_instrument_sent_at.erase(id)
			_surface_pending.erase(id)
			_surface_sent_at.erase(id)
			_clocks.erase(id)
			_clock_kinds.erase(id)
			_motion.erase(id)
			controller_removed.emit(id)
	for seat: ControllerPlusRosterPlayer in next.values():
		if not seat.connected:
			continue
		if not phones.has(seat.id):
			phones[seat.id] = _pending_inputs.get(seat.id, _neutral_input(seat.name))
			if _pending_inputs.has(seat.id):
				input_received.emit(seat.id, {"axes": phones[seat.id].axes.duplicate(), "buttons": phones[seat.id].buttons.duplicate()}, phones[seat.id].time)
			controller_joined.emit(seat.id)
			if previous.has(seat.id):
				controller_resumed.emit(seat.id)
		if phones.has(seat.id):
			phones[seat.id].name = seat.name
	_pending_inputs.clear()
	roster_changed.emit(get_roster())
	if _snapshot_pending:
		_snapshot_pending = false
		roster_snapshot.emit(get_roster())

func _disconnect_phone(id: String) -> bool:
	_clocks.erase(id)
	_clock_kinds.erase(id)
	_motion.erase(id)
	if _roster.has(id):
		_roster[id].connected = false
		_roster[id].motion = {}
	if not phones.has(id):
		return false
	phones.erase(id)
	controller_left.emit(id)
	return true

func _connection_lost() -> void:
	_connected = false
	features.clear()
	_clocks.clear()
	_clock_kinds.clear()
	_motion.clear()
	_surface_pending.clear()
	_surface_sent_at.clear()
	_instrument_sent_at.clear()
	_has_roster = false
	_snapshot_pending = false
	_pending_inputs.clear()
	for id: String in phones.keys():
		_disconnect_phone(id)
	roster_changed.emit(get_roster())
	connection_changed.emit(false)

func assign_physical(player_id: String, device_id: int) -> void:
	physical[player_id] = device_id

func unassign_physical(player_id: String) -> void:
	physical.erase(player_id)

func remap(player_id: String, button_indices: Array) -> Error:
	if button_indices.size() != 16:
		return ERR_INVALID_PARAMETER
	for index: Variant in button_indices:
		if not index is int or index < 0 or index > 15:
			return ERR_INVALID_PARAMETER
	profiles[player_id] = button_indices.duplicate()
	return OK

func input_for(player_id: String) -> Dictionary:
	var axes: Array = [0.0, 0.0, 0.0, 0.0]
	var buttons: Array = []
	buttons.resize(16)
	buttons.fill(0.0)
	var time: float = Time.get_ticks_usec() / 1000.0
	var phone: Dictionary = phones.get(player_id, {})
	if not phone.is_empty() and Time.get_ticks_msec() - int(phone.at) <= 1000:
		axes = phone.axes.duplicate()
		buttons = phone.buttons.duplicate()
		time = phone.get("time", time)
	if physical.has(player_id):
		var device: int = physical[player_id]
		if Input.get_connected_joypads().has(device):
			time = Time.get_ticks_usec() / 1000.0
			for index in range(4):
				var value: float = Input.get_joy_axis(device, index)
				if absf(value) > absf(float(axes[index])):
					axes[index] = value
			var map: Array = [JOY_BUTTON_A, JOY_BUTTON_B, JOY_BUTTON_X, JOY_BUTTON_Y, JOY_BUTTON_LEFT_SHOULDER, JOY_BUTTON_RIGHT_SHOULDER, -1, -1, JOY_BUTTON_BACK, JOY_BUTTON_START, JOY_BUTTON_LEFT_STICK, JOY_BUTTON_RIGHT_STICK, JOY_BUTTON_DPAD_UP, JOY_BUTTON_DPAD_DOWN, JOY_BUTTON_DPAD_LEFT, JOY_BUTTON_DPAD_RIGHT]
			for index in range(16):
				if int(map[index]) >= 0 and Input.is_joy_button_pressed(device, map[index]):
					buttons[index] = 1.0
			buttons[6] = maxf(float(buttons[6]), Input.get_joy_axis(device, JOY_AXIS_TRIGGER_LEFT))
			buttons[7] = maxf(float(buttons[7]), Input.get_joy_axis(device, JOY_AXIS_TRIGGER_RIGHT))
	if profiles.has(player_id):
		var original: Array = buttons.duplicate()
		for index in range(16):
			buttons[index] = original[profiles[player_id][index]]
	return {"axes": axes, "buttons": buttons, "time": time}

func pressed(player_id: String, action: String) -> bool:
	var input: Dictionary = input_for(player_id)
	for index: Variant in bindings.get(action, []):
		if float(input.buttons[index]) >= 0.5:
			return true
	return false

func move_vector(player_id: String, right_stick: bool = false) -> Vector2:
	var input: Dictionary = input_for(player_id)
	var offset: int = 2 if right_stick else 0
	var vector := Vector2(float(input.axes[offset]), float(input.axes[offset + 1]))
	if vector.length() < deadzone:
		vector = Vector2.ZERO
	if not right_stick:
		vector += Vector2(float(input.buttons[15]) - float(input.buttons[14]), float(input.buttons[13]) - float(input.buttons[12]))
	return vector.limit_length(1.0)

func clock(player_id: String) -> Dictionary:
	return _clocks[player_id].read() if _clocks.has(player_id) else {}

func set_private_view(player_id: String, view: Dictionary) -> Error:
	if view.has("id") and (not view.id is String or view.id.is_empty() or _utf16_length(view.id) > 64):
		return ERR_INVALID_PARAMETER
	if JSON.stringify(view).to_utf8_buffer().size() > 14000:
		return ERR_INVALID_PARAMETER
	var result: Error = _command("view", {"playerId": player_id, "view": view})
	if result == OK:
		# A full view replaces readouts, including a patch waiting for its turn.
		_instrument_pending.erase(player_id)
		_surface_pending.erase(player_id)
	return result

func instruments(player_id: String, patch: Variant) -> Error:
	if player_id.is_empty() or not _valid_instruments(patch):
		return ERR_INVALID_PARAMETER
	if not _connected or _socket == null or _socket.get_ready_state() != WebSocketPeer.STATE_OPEN:
		return ERR_UNCONFIGURED
	var next: Dictionary = _instrument_pending.get(player_id, {}).duplicate(true)
	next.merge(patch.duplicate(true), true)
	# Check the envelope before retaining it, even if this patch will be coalesced.
	var json: String = JSON.stringify({"v": 1, "type": "command", "command": "instruments", "payload": {"playerId": player_id, "patch": next}})
	if json.to_utf8_buffer().size() > 16384:
		return ERR_INVALID_PARAMETER
	var now: int = Time.get_ticks_msec()
	# Until the roster arrives after a reconnect, keep the patch: the roster drops seats that ended.
	if _has_roster and now - int(_instrument_sent_at.get(player_id, -50)) >= 50:
		var result: Error = _command("instruments", {"playerId": player_id, "patch": next})
		if result != OK:
			return result
		_instrument_pending.erase(player_id)
		_instrument_sent_at[player_id] = now
	else:
		_instrument_pending[player_id] = next
	return OK

func _valid_instruments(patch: Variant) -> bool:
	if not patch is Dictionary:
		return false
	for key: Variant in patch:
		if key not in ["rpm", "shift", "stall", "lcd", "attitude", "charge"]:
			return false
		var value: Variant = patch[key]
		if value == null:
			continue
		match key:
			"rpm":
				if not _instrument_number(value, 0, 1):
					return false
			"shift", "stall":
				if not value is bool:
					return false
			"lcd":
				if not value is Array or value.size() > 3:
					return false
				for line: Variant in value:
					if not line is String or line.length() > 20:
						return false
					for index in range(line.length()):
						if line.unicode_at(index) < 32 or line.unicode_at(index) > 126:
							return false
			"attitude":
				if not value is Dictionary or value.size() != 2 or not _instrument_number(value.get("roll"), -180, 180) or not _instrument_number(value.get("pitch"), -90, 90):
					return false
			"charge":
				if not value is Dictionary or value.size() > 4:
					return false
				for button: Variant in value:
					if button not in ["face.south", "face.east", "face.west", "face.north", "shoulder.left", "shoulder.right", "menu.select"] or not _instrument_number(value[button], 0, 1):
						return false
	return true

func _instrument_number(value: Variant, low: float, high: float) -> bool:
	return (value is float or value is int) and is_finite(float(value)) and float(value) >= low and float(value) <= high

func _flush_instruments() -> void:
	# After a reconnect, wait for the roster: patches for seats that ended meanwhile are dropped there.
	if not _connected or not _has_roster:
		return
	var now: int = Time.get_ticks_msec()
	for id: String in _instrument_pending.keys():
		if now - int(_instrument_sent_at.get(id, -50)) < 50:
			continue
		if _command("instruments", {"playerId": id, "patch": _instrument_pending[id]}) == OK:
			_instrument_pending.erase(id)
			_instrument_sent_at[id] = now

func publish_state(public_state: Dictionary) -> Error:
	return _command("state", {"state": public_state})

func remove_player(player_id: String) -> Error:
	if player_id.is_empty():
		return ERR_INVALID_PARAMETER
	return _command("remove", {"playerId": player_id})

func haptic(player_id: String, intensity: float = 0.5) -> Error:
	if not is_finite(intensity):
		return ERR_INVALID_PARAMETER
	return _command("haptic", {"playerId": player_id, "intensity": clampf(intensity, 0, 1)})

func register_feedback_catalog(entries: Array) -> Error:
	return _command("feedback-catalog", {"entries": entries})

func play_feedback(player_id: String, cue: String, volume: float = 1.0, request_id: String = "") -> Error:
	if not _feedback_id(cue) or not is_finite(volume):
		return ERR_INVALID_PARAMETER
	return _feedback({"playerId": player_id, "mode": "cue", "cue": cue, "volume": clampf(volume, 0, 1)}, request_id)

func rumble(player_id: String, low: float, high: float, duration_ms: int = 150, request_id: String = "") -> Error:
	if not is_finite(low) or not is_finite(high):
		return ERR_INVALID_PARAMETER
	return _feedback({"playerId": player_id, "mode": "rumble", "low": clampf(low, 0, 1), "high": clampf(high, 0, 1), "durationMs": clampi(duration_ms, 0, 5000)}, request_id)

func stop_feedback(player_id: String, channel: String = "all", request_id: String = "") -> Error:
	if channel not in ["all", "sound", "vibration"]:
		return ERR_INVALID_PARAMETER
	return _feedback({"playerId": player_id, "mode": "stop", "channel": channel}, request_id)

func _feedback_id(value: String) -> bool:
	if value.is_empty() or value.length() > 64:
		return false
	for index in range(value.length()):
		var code: int = value.unicode_at(index)
		if (code >= 48 and code <= 57) or (code >= 65 and code <= 90) or (code >= 97 and code <= 122):
			continue
		if index == 0 or value[index] not in [".", "_", "-"]:
			return false
	return true

func _feedback(payload: Dictionary, request_id: String) -> Error:
	if not request_id.is_empty():
		if not _feedback_id(request_id):
			return ERR_INVALID_PARAMETER
		payload["id"] = request_id
	return _command("feedback", payload)

func _command(command: String, payload: Dictionary) -> Error:
	if not _connected or _socket == null or _socket.get_ready_state() != WebSocketPeer.STATE_OPEN:
		return ERR_UNCONFIGURED
	var json: String = JSON.stringify({"v": 1, "type": "command", "command": command, "payload": payload})
	if json.to_utf8_buffer().size() > 16384:
		return ERR_INVALID_PARAMETER
	return _socket.send_text(json)

func neutralize() -> void:
	for id: String in phones:
		phones[id].axes = [0.0, 0.0, 0.0, 0.0]
		phones[id].buttons.fill(0.0)

## Stops the connection. On a relay the room ends too, so it stops counting against the network;
## close(true) leaves it open for the same credentials to connect again. A local ControllerHost
## ignores the end command.
func close(keep: bool = false) -> void:
	if not keep and _command("end", {}) == OK and _socket != null:
		_socket.poll()
	_closed = true
	_retry_at = 0
	if _connected:
		_connection_lost()
	phones.clear()
	_roster.clear()
	_pending_inputs.clear()
	_instrument_pending.clear()
	_instrument_sent_at.clear()
	_surface_pending.clear()
	_surface_sent_at.clear()
	_clocks.clear()
	_clock_kinds.clear()
	_motion.clear()
	features.clear()
	_has_roster = false
	_snapshot_pending = false
	invitation_token = ""
	join_url = ""
	if _socket != null:
		_socket.close(1000, "Leaving")
		_socket = null

func _exit_tree() -> void:
	close()

func _utf16_length(value: String) -> int:
	var count: int = 0
	for index in range(value.length()):
		count += 2 if value.unicode_at(index) > 65535 else 1
	return count

func _patch_id(value: Variant, maximum: int) -> bool:
	return value is String and not value.is_empty() and _utf16_length(value) <= maximum and value not in ["__proto__", "constructor", "prototype"]

func _valid_lcd_display(field: String, value: Variant) -> bool:
	if not value is Dictionary:
		return false
	for key: Variant in value:
		var item: Variant = value[key]
		if field == "meter":
			match key:
				"label":
					if not item is String or _utf16_length(item) > 24:
						return false
				"value", "max":
					if not _instrument_number(item, 1.0 if key == "max" else 0.0, 1e9):
						return false
				_:
					return false
		else:
			match key:
				"text", "id":
					if not item is String or _utf16_length(item) > (120 if key == "text" else 40):
						return false
				"tone":
					if item not in ["normal", "good", "bad", "alert", "dim"]:
						return false
				_:
					return false
	return true

func _valid_surface_patch(patch: Variant) -> bool:
	if not patch is Dictionary or not _patch_id(patch.get("surface"), 60):
		return false
	for key: Variant in patch:
		if key not in ["surface", "parts", "keys"]:
			return false
	var targets: int = 0
	for group: String in ["parts", "keys"]:
		if not patch.has(group):
			continue
		if not patch[group] is Dictionary:
			return false
		for id: Variant in patch[group]:
			targets += 1
			var fields: Variant = patch[group][id]
			if targets > 160 or not _patch_id(id, 40) or not fields is Dictionary:
				return false
			for field: Variant in fields:
				var value: Variant = fields[field]
				if field not in (["title", "text", "sub", "meter", "flash"] if group == "parts" else ["label", "badge", "badgeTone", "selected", "disabled", "color"]):
					return false
				if value == null:
					continue
				match field:
					"title", "text", "sub", "label", "badge":
						var limits: Dictionary = {"title": 80, "text": 512, "sub": 256, "label": 96, "badge": 12}
						if not value is String or _utf16_length(value) > int(limits[field]):
							return false
					"meter", "flash":
						if not _valid_lcd_display(field, value):
							return false
					"selected", "disabled":
						if not value is bool:
							return false
					"badgeTone":
						if value not in ["normal", "alert", "good"]:
							return false
					"color":
						if not value is String or value.length() not in [7, 9] or not value.begins_with("#"):
							return false
						for c: String in value.substr(1):
							if c.to_lower() not in "0123456789abcdef":
								return false
	return JSON.stringify(patch).to_utf8_buffer().size() <= 14000

func _merge_surface_patch_fields(previous: Dictionary, patch: Dictionary) -> Dictionary:
	var next: Dictionary = patch.duplicate(true)
	if previous.get("surface") == next.surface:
		for group: String in ["parts", "keys"]:
			var fields: Dictionary = previous.get(group, {}).duplicate(true)
			for id: String in next.get(group, {}):
				var changed: Dictionary = fields.get(id, {}).duplicate(true)
				changed.merge(next[group][id], true)
				fields[id] = changed
			if not fields.is_empty():
				next[group] = fields
	return next

func _surface_patch_packets(patch: Dictionary) -> Array[Dictionary]:
	var packets: Array[Dictionary] = []
	var packet: Dictionary = {"surface": patch.surface}
	for group: String in ["parts", "keys"]:
		for id: String in patch.get(group, {}):
			var candidate: Dictionary = packet.duplicate(true)
			if not candidate.has(group):
				candidate[group] = {}
			candidate[group][id] = patch[group][id]
			if not _valid_surface_patch(candidate):
				packets.append(packet)
				candidate = {"surface": patch.surface, group: {id: patch[group][id]}}
				if not _valid_surface_patch(candidate):
					return []
			packet = candidate
	packets.append(packet)
	return packets

func patch_surface(player_id: String, patch: Variant) -> Error:
	if player_id.is_empty() or not _valid_surface_patch(patch):
		return ERR_INVALID_PARAMETER
	if not _connected:
		return ERR_UNCONFIGURED
	if not features.has("surface-patch"):
		return ERR_UNAVAILABLE
	# Merge only unsent fields, then bound each packet instead of rejecting their union.
	var next: Dictionary = {}
	for previous: Dictionary in _surface_pending.get(player_id, []):
		next = _merge_surface_patch_fields(next, previous)
	var packets: Array[Dictionary] = _surface_patch_packets(_merge_surface_patch_fields(next, patch))
	if packets.is_empty():
		return ERR_INVALID_PARAMETER
	var now: int = Time.get_ticks_msec()
	if _has_roster and now - int(_surface_sent_at.get(player_id, -50)) >= 50:
		var result: Error = _command("surface-patch", {"playerId": player_id, "patch": packets[0]})
		if result != OK:
			return result
		packets.pop_front()
		_surface_sent_at[player_id] = now
	if packets.is_empty():
		_surface_pending.erase(player_id)
	else:
		_surface_pending[player_id] = packets
	return OK

func _flush_surfaces() -> void:
	if not _connected or not _has_roster or not features.has("surface-patch"):
		return
	var now: int = Time.get_ticks_msec()
	for id: String in _surface_pending.keys():
		var packets: Array = _surface_pending[id]
		if now - int(_surface_sent_at.get(id, -50)) >= 50 and _command("surface-patch", {"playerId": id, "patch": packets[0]}) == OK:
			packets.pop_front()
			if packets.is_empty():
				_surface_pending.erase(id)
			_surface_sent_at[id] = now

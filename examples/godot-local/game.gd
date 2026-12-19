extends Node2D

var players: Dictionary = {}
var qr: ImageTexture
var qr_revision: int = 0
var elapsed: float = 0.0
var pulse: int = 0
var request: HTTPRequest
var qr_pending: bool = false
var view: Dictionary = {"kind": "gamepad", "id": "godot-controls", "title": "Godot local", "completeControls": true,
	"captions": {"stick.left": "Move", "stick.right": "Aim", "face.south": "Score"},
	"hint": "Left stick: move · Right stick: aim · Bottom button: score"}

func _ready() -> void:
	request = HTTPRequest.new()
	add_child(request)
	request.request_completed.connect(_qr_received)
	ControllerPlus.controller_joined.connect(_joined)
	ControllerPlus.controller_left.connect(func(id: String):
		if players.has(id): players[id].down = false)
	ControllerPlus.controller_removed.connect(func(id: String): players.erase(id))
	ControllerPlus.controller_resumed.connect(func(_id: String): _publish())
	ControllerPlus.invitation_changed.connect(func(_token: String, _url: String):
		qr_revision += 1
		_load_qr())
	ControllerPlus.connection_changed.connect(func(ready: bool):
		if ready:
			for seat in ControllerPlus.get_roster(): ControllerPlus.set_private_view(seat.id, view)
		else: ControllerPlus.neutralize())
	ControllerPlus.connection_error.connect(func(message: String): push_error(message))
	ControllerPlus.feedback_result.connect(func(_id: String, _request_id: String, _status: String):
		pulse += 1)
	var error := ControllerPlus.connect_host(OS.get_environment("CONTROLLER_PLUS_ENDPOINT"),
		OS.get_environment("CONTROLLER_PLUS_ROOM"), OS.get_environment("CONTROLLER_PLUS_HOST_TOKEN"))
	if error != OK:
		push_error("Could not start the local host connection.")
		get_tree().quit(1)
	_load_qr()

func _joined(id: String) -> void:
	if not players.has(id):
		players[id] = {"id": id, "x": 220.0 + players.size() * 210.0, "y": 290.0,
			"aimX": 0.0, "aimY": 0.0, "score": 0, "down": false}
	ControllerPlus.set_private_view(id, view)

func _load_qr() -> void:
	if request.get_http_client_status() != HTTPClient.STATUS_DISCONNECTED:
		qr_pending = true
		return
	request.request(OS.get_environment("CONTROLLER_PLUS_ORIGIN") + "/qr.png?v=" + str(qr_revision))

func _qr_received(result: int, code: int, _headers: PackedStringArray, body: PackedByteArray) -> void:
	if result == HTTPRequest.RESULT_SUCCESS and code == 200:
		var image := Image.new()
		if image.load_png_from_buffer(body) == OK:
			qr = ImageTexture.create_from_image(image)
	if qr_pending:
		qr_pending = false
		_load_qr()

func _process(dt: float) -> void:
	if Input.is_action_just_pressed("ui_cancel"):
		get_tree().quit()
	for seat in ControllerPlus.get_roster():
		if not seat.connected or not players.has(seat.id): continue
		var p: Dictionary = players[seat.id]
		var move := ControllerPlus.move_vector(seat.id)
		var aim := ControllerPlus.move_vector(seat.id, true)
		p.x = clampf(float(p.x) + move.x * dt * 180.0, 25.0, 720.0)
		p.y = clampf(float(p.y) + move.y * dt * 180.0, 100.0, 540.0)
		p.aimX = aim.x
		p.aimY = aim.y
		var down := ControllerPlus.pressed(seat.id, "primary")
		if down and not p.down:
			p.score += 1
			var key := "score-" + seat.id + "-" + str(p.score)
			ControllerPlus.play_feedback(seat.id, "ui.confirm", 1.0, key + "-cue")
			ControllerPlus.rumble(seat.id, 0.4, 0.2, 100, key + "-rumble")
		p.down = down
	elapsed += dt
	if elapsed >= 0.1:
		elapsed = 0.0
		_publish()
	queue_redraw()

func _svg() -> String:
	var svg := '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="560" viewBox="0 0 900 560"><rect width="900" height="560" fill="#172f3d"/><path d="M0 80H900M0 480H900M450 80V480" stroke="#3b5b68" stroke-width="2"/>'
	var index := 0
	for p: Dictionary in players.values():
		var color := "#78e2c5" if index == 0 else "#ffb492"
		svg += '<circle cx="%s" cy="%s" r="24" fill="%s"/><path d="M%s %s l%s %s" stroke="white" stroke-width="5"/>' % [p.x, p.y, color, p.x, p.y, float(p.aimX) * 50, float(p.aimY) * 50]
		index += 1
	return svg + '</svg>'

func _publish() -> void:
	if not ControllerPlus.connected: return
	var visible: Array = []
	for p: Dictionary in players.values():
		visible.append({"id": p.id, "x": p.x, "y": p.y, "aimX": p.aimX, "aimY": p.aimY, "score": p.score})
	ControllerPlus.publish_state({"players": visible, "qrLoaded": qr != null,
		"qrWidth": qr.get_width() if qr != null else 0, "qrRevision": qr_revision, "receipts": pulse, "svg": _svg()})

func _draw() -> void:
	draw_rect(Rect2(0, 0, 1100, 620), Color("172f3d"))
	var font := ThemeDB.fallback_font
	draw_string(font, Vector2(30, 45), "Godot local · Move, aim, score", HORIZONTAL_ALIGNMENT_LEFT, -1, 25)
	var index := 0
	for p: Dictionary in players.values():
		var color := Color("78e2c5") if index == 0 else Color("ffb492")
		draw_circle(Vector2(p.x, p.y), 24, color)
		draw_line(Vector2(p.x, p.y), Vector2(p.x + float(p.aimX) * 50, p.y + float(p.aimY) * 50), Color.WHITE, 5)
		draw_string(font, Vector2(30 + index * 270, 590), "%s: %s %s" % [p.id, p.score, "point" if p.score == 1 else "points"], HORIZONTAL_ALIGNMENT_LEFT, -1, 24, color)
		index += 1
	if qr != null:
		draw_texture_rect(qr, Rect2(780, 90, 280, 280), false)
		draw_string(font, Vector2(800, 410), "Scan to join", HORIZONTAL_ALIGNMENT_LEFT, -1, 24)

func _exit_tree() -> void:
	ControllerPlus.neutralize()
	ControllerPlus.close()

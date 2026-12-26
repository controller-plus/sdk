extends SceneTree

const Hub = preload("res://addons/controller_plus/controller_hub.gd")

func _initialize() -> void:
	var hub := Hub.new()
	var game_class_registered := false
	for script: Dictionary in ProjectSettings.get_global_class_list():
		if script["class"] == "Player" and script.path == "res://player.gd":
			game_class_registered = true
	assert(game_class_registered)
	var game_player: Node = load("res://player.gd").new()
	var entry: Hub.Player = Hub.Player.new("one", "First", true)
	var snapshots: Array = []
	hub.roster_snapshot.connect(func(players: Array[Hub.Player]) -> void: snapshots.append(players))
	hub._accept_frame({"v": 1, "type": "welcome", "role": "host"})
	hub._accept_frame({"v": 1, "type": "state", "room": {"players": [
		{"id": entry.id, "name": entry.name, "connected": true},
	]}})
	var roster: Array[Hub.Player] = hub.get_roster()
	assert(game_player is Node and entry is RefCounted)
	assert(snapshots.size() == 1 and snapshots[0][0] is Hub.Player)
	assert(roster.size() == 1 and roster[0].id == entry.id)
	roster[0].name = "Changed"
	assert(hub.get_roster()[0].name == entry.name)
	game_player.free()
	hub.free()
	print("Godot roster types passed with a global Player class")
	quit()

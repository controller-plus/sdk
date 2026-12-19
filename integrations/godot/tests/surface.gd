extends SceneTree

func _initialize() -> void:
	var Hub = load("res://addons/controller_plus/controller_hub.gd")
	var hub = Hub.new()
	var limits: Dictionary = {"title": 80, "text": 512, "sub": 256, "label": 96, "meter.label": 24, "flash.text": 120, "flash.id": 40, "badge": 12}
	for field: String in limits:
		for symbol: String in ["x", "界", "🎮"]:
			var text: String = symbol.repeat(int(limits[field]) / (2 if symbol == "🎮" else 1))
			for extra: int in range(2):
				var fields: Dictionary
				if field.contains("."):
					var names: PackedStringArray = field.split(".")
					fields = {names[0]: {names[1]: text + "x".repeat(extra)}}
				else:
					fields = {field: text + "x".repeat(extra)}
				var patch: Dictionary = {"surface": "round", "keys" if field in ["label", "badge"] else "parts": {"score": fields}}
				if hub._valid_surface_patch(patch) != (extra == 0):
					push_error("Surface text boundary failed: %s %s +%d" % [field, symbol, extra])
					hub.free()
					quit(1)
					return
	var good: Array = [{"meter": {}, "flash": {}}, {"meter": {"value": 0, "max": 1e9}}, {"meter": {"value": 1e9}}, {"sub": null, "meter": null, "flash": null}]
	for tone: String in ["normal", "good", "bad", "alert", "dim"]:
		good.append({"flash": {"tone": tone, "id": ""}})
	var bad: Array = [{"meter": []}, {"flash": false}, {"meter": {"value": true}}, {"meter": {"value": -1}}, {"meter": {"value": 1000000001}}, {"meter": {"max": 0}}, {"meter": {"max": INF}}, {"meter": {"value": NAN}}, {"meter": {"label": null}}, {"meter": {"extra": null}}, {"flash": {"tone": "unknown"}}, {"flash": {"text": null}}, {"flash": {"id": 1}}, {"flash": {"extra": null}}, {"timer": null}]
	for valid: bool in [true, false]:
		for fields: Dictionary in (good if valid else bad):
			if hub._valid_surface_patch({"surface": "round", "parts": {"score": fields}}) != valid:
				push_error("Surface display validation failed: %s" % str(fields))
				hub.free()
				quit(1)
				return
	hub.free()
	print("Godot surface validation passed: UTF-16 limits, nested fields, partial objects and clears")
	quit(0)

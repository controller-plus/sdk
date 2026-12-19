@tool
extends EditorPlugin
func _enter_tree() -> void:
	add_autoload_singleton("ControllerPlus", "res://addons/controller_plus/controller_hub.gd")
func _exit_tree() -> void:
	remove_autoload_singleton("ControllerPlus")

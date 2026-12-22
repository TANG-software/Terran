extends SceneTree
## Boots the real main scene headless and reports what got built.
##   godot --headless --path . --script res://tools/scenecheck.gd

var frames := 0
var scene: Node

func _initialize() -> void:
	scene = load("res://scenes/main.tscn").instantiate()
	root.add_child(scene)

func _process(_delta: float) -> bool:
	frames += 1
	if frames < 420:
		return false
	var world = scene.get_node_or_null("Terrain")
	var player = scene.get_node_or_null("Player")
	var hud = scene.get_node_or_null("Hud")
	var sun = scene.get_node_or_null("Sun")
	var env = scene.get_node_or_null("WorldEnvironment")
	var ocean = scene.get_node_or_null("Ocean")
	var chunks := 0
	var water := 0
	var tris := 0
	for c in world.get_children():
		if c is MeshInstance3D and c.mesh != null:
			if c.name.begins_with("Chunk"):
				chunks += 1
				for s in c.mesh.get_surface_count():
					tris += c.mesh.surface_get_array_len(0) / 3
			elif c.name.begins_with("Water"):
				water += 1
	print("frames: ", frames)
	print("terrain chunks with mesh: ", chunks, " / ", TerranWorld.CHUNK_TOTAL)
	print("water chunk meshes: ", water)
	print("approx triangles: ", tris)
	print("player: ", player != null, "  camera: ", player.camera != null)
	print("hud: ", hud != null, "  sun: ", sun != null, "  env: ", env != null, "  ocean: ", ocean != null)
	print("player position: ", player.global_position)
	print("loading overlay visible: ", hud._loading.visible)
	print("info text: ", hud._info.text.replace("\n", " | "))
	print("terrain material shader: ", world.terrain_material.shader != null)
	print("water material shader: ", world.water_material.shader != null)
	quit(0)
	return true

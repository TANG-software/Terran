extends Node3D
## Terran — assembly of the 16 x 16 km world.
## Builds the environment, sun, terrain streaming, player rig and HUD in code, then
## generates (or loads from cache) the height field and streams the chunks in.

const VERSION := "0.1.0"
const BUILD := "2026-12-22"
const DEFAULT_SEED := 20261222

var field: TerranField
var world: TerranWorld
var player: TerranPlayer
var hud: TerranHud
var sun: DirectionalLight3D
var env: Environment
var ocean: MeshInstance3D

var _hour := 9.5
var _generating := false


func _ready() -> void:
	var seed_value := _seed_from_cmdline()
	_build_environment()
	_build_sun()

	world = TerranWorld.new()
	world.name = "Terrain"
	world.build_budget = 24
	add_child(world)

	player = TerranPlayer.new()
	player.name = "Player"
	player.world = world
	add_child(player)

	hud = TerranHud.new()
	hud.name = "Hud"
	add_child(hud)
	hud.bind(player, world)
	hud.regenerate_requested.connect(_on_regenerate)
	hud.time_changed.connect(_set_hour)
	hud.quality_changed.connect(_on_quality)
	hud.set_time_slider(_hour)

	world.load_progress.connect(hud.loading_progress)
	world.load_finished.connect(_on_world_ready)

	world.camera = player.camera
	_set_hour(_hour)
	await get_tree().process_frame
	_start_world(seed_value)


func _seed_from_cmdline() -> int:
	var args := OS.get_cmdline_user_args()
	for i in args.size():
		if args[i] == "--seed" and i + 1 < args.size():
			return int(args[i + 1])
	return DEFAULT_SEED


# ---------------------------------------------------------------- world start

func _start_world(world_seed: int) -> void:
	if _generating:
		return
	_generating = true
	hud.show_loading("generating height field…")
	await get_tree().process_frame
	await get_tree().process_frame

	field = TerranField.new()
	field.generate(world_seed)

	hud.show_loading("simulating hydrology and carving rivers…")
	await get_tree().process_frame

	world.setup(field)
	world.build_budget = 24
	world.rebuild_all()

	var spawn := _find_spawn(field)
	player.spawn(spawn.x, spawn.z, spawn.y)
	_build_ocean()
	hud.set_field(field)
	_generating = false


## A ridge-and-valley viewpoint: moderate altitude, a river nearby, facing the middle.
func _find_spawn(f: TerranField) -> Vector3:
	var best := Vector3(0.0, 0.0, 0.0)
	var best_score := 1.0e9
	for i in 600:
		var ang := float(i) * 2.39996323
		var rad := 600.0 + fmod(float(i) * 173.0, 5600.0)
		var x := cos(ang) * rad
		var z := sin(ang) * rad
		var h := f.surface_height(x, z)
		if h < 140.0 or h > 1100.0:
			continue
		var s := f.river_strength(x, z)
		var score := absf(h - 380.0) - 900.0 * s
		if score < best_score:
			best_score = score
			best = Vector3(x, atan2(x, z), z)
	if best_score > 1.0e8:
		best = Vector3(0.0, 0.0, 0.0)
	return best


func _on_world_ready() -> void:
	world.build_budget = TerranHud.QUALITY_BUDGET[hud._quality.selected]
	hud.hide_loading()
	Input.set_mouse_mode(Input.MOUSE_MODE_CAPTURED)
	player.mouse_captured = true


func _on_regenerate(new_seed: int) -> void:
	if _generating:
		return
	_start_world(new_seed)


func _on_quality(idx: int) -> void:
	world.build_budget = TerranHud.QUALITY_BUDGET[clampi(idx, 0, 3)]


# ---------------------------------------------------------------- scene bits

func _build_environment() -> void:
	env = Environment.new()
	env.background_mode = Environment.BG_SKY

	var sky := Sky.new()
	var mat := ProceduralSkyMaterial.new()
	mat.sky_top_color = Color(0.15, 0.30, 0.56)
	mat.sky_horizon_color = Color(0.63, 0.70, 0.77)
	mat.sky_curve = 0.12
	mat.ground_bottom_color = Color(0.08, 0.09, 0.11)
	mat.ground_horizon_color = Color(0.55, 0.61, 0.66)
	mat.sun_angle_max = 14.0
	mat.sun_curve = 0.10
	sky.sky_material = mat
	env.sky = sky

	env.ambient_light_source = Environment.AMBIENT_SOURCE_SKY
	env.ambient_light_sky_contribution = 0.85
	env.ambient_light_energy = 0.9

	env.tonemap_mode = Environment.TONE_MAPPER_ACES
	env.tonemap_white = 6.0
	env.tonemap_exposure = 1.0

	env.ssao_enabled = true
	env.ssao_radius = 1.8
	env.ssao_intensity = 2.2
	env.ssao_power = 1.6
	env.ssil_enabled = true
	env.ssil_radius = 12.0
	env.ssil_intensity = 0.9

	env.glow_enabled = true
	env.glow_intensity = 0.22
	env.glow_bloom = 0.04
	env.glow_hdr_threshold = 1.1

	env.fog_enabled = true
	env.fog_light_color = Color(0.66, 0.73, 0.82)
	env.fog_density = 0.00075
	env.fog_aerial_perspective = 0.65
	env.fog_sky_affect = 0.35

	env.volumetric_fog_enabled = true
	env.volumetric_fog_density = 0.00055
	env.volumetric_fog_albedo = Color(0.86, 0.90, 0.95)
	env.volumetric_fog_length = 3000.0

	env.adjustment_enabled = true
	env.adjustment_contrast = 1.06
	env.adjustment_saturation = 1.08
	env.adjustment_brightness = 1.0

	var we := WorldEnvironment.new()
	we.name = "WorldEnvironment"
	we.environment = env
	add_child(we)


func _build_sun() -> void:
	sun = DirectionalLight3D.new()
	sun.name = "Sun"
	sun.light_energy = 1.6
	sun.light_color = Color(1.0, 0.96, 0.90)
	sun.shadow_enabled = true
	sun.directional_shadow_mode = DirectionalLight3D.SHADOW_PARALLEL_4_SPLITS
	sun.directional_shadow_max_distance = 5000.0
	sun.directional_shadow_split_1 = 0.06
	sun.directional_shadow_split_2 = 0.16
	sun.directional_shadow_split_3 = 0.42
	sun.shadow_bias = 0.03
	sun.shadow_normal_bias = 1.2
	sun.shadow_blur = 1.2
	add_child(sun)


func _build_ocean() -> void:
	if ocean != null:
		ocean.queue_free()
	var plane := PlaneMesh.new()
	plane.size = Vector2(44000.0, 44000.0)
	plane.subdivide_width = 120
	plane.subdivide_depth = 120

	var mat := ShaderMaterial.new()
	mat.shader = load("res://shaders/water.gdshader")
	mat.set_shader_parameter("wave_amplitude", 0.55)
	mat.set_shader_parameter("wave_scale", 1.7)
	mat.set_shader_parameter("flow_strength", 0.30)
	mat.set_shader_parameter("clarity", 1.5)
	mat.set_shader_parameter("deep_color", Color(0.014, 0.055, 0.090))
	mat.set_shader_parameter("shallow_color", Color(0.10, 0.30, 0.34))

	ocean = MeshInstance3D.new()
	ocean.name = "Ocean"
	ocean.mesh = plane
	ocean.material_override = mat
	ocean.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	ocean.position = Vector3(0.0, 0.0, 0.0)
	add_child(ocean)


# ---------------------------------------------------------------- time of day

func _set_hour(h: float) -> void:
	_hour = h
	var t := (h - 6.0) / 12.0 * PI          # 06:00 -> 0, 12:00 -> PI/2, 18:00 -> PI
	var elev := sin(t) * 1.15
	sun.rotation = Vector3(-elev, deg_to_rad(-38.0), 0.0)
	sun.light_energy = clampf(sin(t) * 1.9, 0.0, 1.9)
	sun.visible = sin(t) > -0.05
	if env != null:
		var day := clampf(sin(t) * 1.4 + 0.15, 0.0, 1.0)
		env.ambient_light_energy = 0.18 + day * 0.85
		env.background_energy_multiplier = 0.06 + day * 0.94
		env.fog_light_color = Color(0.66, 0.73, 0.82).lerp(Color(0.10, 0.12, 0.18), 1.0 - day)


# ---------------------------------------------------------------- input

func _unhandled_input(event: InputEvent) -> void:
	if not (event is InputEventKey) or not event.pressed or event.echo:
		return
	var k := event as InputEventKey
	match k.keycode:
		KEY_1:
			player.set_mode(TerranPlayer.Mode.WALK)
		KEY_2:
			player.set_mode(TerranPlayer.Mode.FLY)
		KEY_3:
			player.set_mode(TerranPlayer.Mode.ORBIT)
		KEY_TAB:
			hud.toggle_settings()
		KEY_F1:
			hud.toggle_help()
		KEY_F2:
			hud.toggle_ui()
		KEY_M:
			hud.toggle_minimap()
		KEY_G:
			_on_regenerate(int(Time.get_unix_time_from_system()))
		KEY_BRACKETLEFT:
			_set_hour(fmod(_hour + 23.5, 24.0))
			hud.set_time_slider(_hour)
		KEY_BRACKETRIGHT:
			_set_hour(fmod(_hour + 0.5, 24.0))
			hud.set_time_slider(_hour)
		KEY_ESCAPE:
			if player.mouse_captured:
				player.release_mouse()
			else:
				Input.set_mouse_mode(Input.MOUSE_MODE_VISIBLE)
		KEY_F10:
			get_tree().quit()

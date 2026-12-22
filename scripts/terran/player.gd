class_name TerranPlayer
extends Node3D
## Camera rig with three control schemes over the same world.
##   1 WALK  — first person, walks the terrain, jump, slope-aware speed
##   2 FLY   — free flight, fast and smooth
##   3 ORBIT — drag to orbit a focus point, wheel to zoom (cinematic inspection)
## Mouse: click the window to capture, Esc to release.

signal mode_changed(mode: int)

enum Mode { WALK, FLY, ORBIT }

const WALK_SPEED := 5.4
const RUN_SPEED := 11.0
const FLY_SPEED := 90.0
const FLY_BOOST := 4.0
const EYE_HEIGHT := 1.72
const GRAVITY := 22.0
const JUMP_SPEED := 7.4

var world: TerranWorld
var camera: Camera3D

var mode: int = Mode.WALK
var yaw := 0.0
var pitch := -0.06
var velocity := Vector3.ZERO
var vertical := 0.0
var on_ground := true
var mouse_captured := false

var orbit_focus := Vector3.ZERO
var orbit_distance := 900.0
var orbit_auto := true
var _bob := 0.0

var _walk_pos := Vector3.ZERO


func _ready() -> void:
	camera = Camera3D.new()
	camera.name = "Camera"
	camera.fov = 72.0
	camera.near = 0.15
	camera.far = 24000.0
	camera.current = true
	add_child(camera)
	set_physics_process(true)


## Place the rig at a sensible starting spot: a ridge looking over the plains.
func spawn(x: float, z: float, facing: float) -> void:
	yaw = facing
	_walk_pos = Vector3(x, 0.0, z)
	if world != null and world.field != null:
		_walk_pos.y = world.field.surface_height(x, z)
	position = _walk_pos
	orbit_focus = _walk_pos + Vector3(0.0, 60.0, 0.0)
	_update_camera(0.0)


func set_mode(m: int) -> void:
	if m == mode:
		return
	var cam_pos := camera.global_position
	match m:
		Mode.WALK:
			_walk_pos = cam_pos - Vector3(0.0, EYE_HEIGHT, 0.0)
			vertical = 0.0
		Mode.FLY:
			position = cam_pos
		Mode.ORBIT:
			var fwd := Vector3(-sin(yaw), 0.0, -cos(yaw))
			orbit_focus = cam_pos + fwd * 400.0
			orbit_distance = 600.0
	mode = m
	mode_changed.emit(mode)


func mode_name() -> String:
	match mode:
		Mode.WALK:
			return "WALK"
		Mode.FLY:
			return "FLY"
		Mode.ORBIT:
			return "ORBIT"
	return "?"


func _unhandled_input(event: InputEvent) -> void:
	if event is InputEventMouseButton:
		var mb := event as InputEventMouseButton
		if mb.button_index == MOUSE_BUTTON_LEFT and mb.pressed:
			if mode != Mode.ORBIT and not mouse_captured:
				Input.set_mouse_mode(Input.MOUSE_MODE_CAPTURED)
				mouse_captured = true
		elif mb.button_index == MOUSE_BUTTON_WHEEL_UP and mb.pressed:
			if mode == Mode.ORBIT:
				orbit_distance = maxf(20.0, orbit_distance * 0.88)
			else:
				camera.fov = maxf(25.0, camera.fov - 2.0)
		elif mb.button_index == MOUSE_BUTTON_WHEEL_DOWN and mb.pressed:
			if mode == Mode.ORBIT:
				orbit_distance = minf(12000.0, orbit_distance * 1.14)
			else:
				camera.fov = minf(95.0, camera.fov + 2.0)

	if event is InputEventMouseMotion:
		var mm := event as InputEventMouseMotion
		if mode == Mode.ORBIT:
			if Input.is_mouse_button_pressed(MOUSE_BUTTON_LEFT):
				yaw -= mm.relative.x * 0.004
				pitch = clampf(pitch - mm.relative.y * 0.004, -1.45, 1.35)
				orbit_auto = false
		elif mouse_captured:
			yaw -= mm.relative.x * 0.0022
			pitch = clampf(pitch - mm.relative.y * 0.0022, -1.45, 1.45)


func release_mouse() -> void:
	if mouse_captured:
		Input.set_mouse_mode(Input.MOUSE_MODE_VISIBLE)
		mouse_captured = false


func _physics_process(delta: float) -> void:
	match mode:
		Mode.WALK:
			_process_walk(delta)
		Mode.FLY:
			_process_fly(delta)
		Mode.ORBIT:
			_process_orbit(delta)
	_update_camera(delta)


func _move_input() -> Vector2:
	var v := Vector2.ZERO
	if Input.is_key_pressed(KEY_W) or Input.is_key_pressed(KEY_UP):
		v.y -= 1.0
	if Input.is_key_pressed(KEY_S) or Input.is_key_pressed(KEY_DOWN):
		v.y += 1.0
	if Input.is_key_pressed(KEY_A) or Input.is_key_pressed(KEY_LEFT):
		v.x -= 1.0
	if Input.is_key_pressed(KEY_D) or Input.is_key_pressed(KEY_RIGHT):
		v.x += 1.0
	if v.length_squared() > 1.0:
		v = v.normalized()
	return v


func _process_walk(delta: float) -> void:
	var input := _move_input()
	var sprint := Input.is_key_pressed(KEY_SHIFT)
	var speed := RUN_SPEED if sprint else WALK_SPEED

	var fwd := Vector3(-sin(yaw), 0.0, -cos(yaw))
	var right := Vector3(cos(yaw), 0.0, -sin(yaw))
	var wish := (right * input.x + fwd * -input.y)
	if wish.length_squared() > 0.0:
		wish = wish.normalized() * speed

	# slope: uphill is slower, very steep ground is refused
	var slope_factor := 1.0
	if world != null and world.field != null:
		var here := world.field.surface_height(position.x, position.z)
		var ahead := world.field.surface_height(position.x + wish.x * 2.0, position.z + wish.z * 2.0)
		var grade := (ahead - here) / maxf(wish.length() * 2.0, 0.001)
		if grade > 0.0:
			slope_factor = clampf(1.0 - grade * 0.85, 0.18, 1.0)
		else:
			slope_factor = 1.0

	velocity = velocity.lerp(wish * slope_factor, clampf(delta * 12.0, 0.0, 1.0))
	position.x += velocity.x * delta
	position.z += velocity.z * delta

	if world != null:
		var p := world.clamp_to_world(position)
		position.x = p.x
		position.z = p.z

	var ground := 0.0
	if world != null and world.field != null:
		ground = world.field.surface_height(position.x, position.z)
		# water: float at the surface instead of walking the lake bed
		if world.field.wetness(position.x, position.z) > 0.5:
			var wy := world.field.water_height(position.x, position.z)
			if wy > ground:
				ground = wy - 1.25
				on_ground = true

	if Input.is_key_pressed(KEY_SPACE) and on_ground:
		vertical = JUMP_SPEED
		on_ground = false
	vertical -= GRAVITY * delta
	position.y += vertical * delta

	if position.y <= ground:
		position.y = ground
		vertical = 0.0
		on_ground = true
	else:
		on_ground = false

	_walk_pos = position
	_bob += velocity.length() * delta * 1.9
	if velocity.length() < 0.2:
		_bob = lerpf(_bob, 0.0, delta * 4.0)


func _process_fly(delta: float) -> void:
	var input := _move_input()
	var boost := FLY_BOOST if Input.is_key_pressed(KEY_SHIFT) else 1.0
	var speed := FLY_SPEED * boost

	var basis := Basis.from_euler(Vector3(pitch, yaw, 0.0))
	var wish := basis * Vector3(input.x, 0.0, input.y) * speed
	if Input.is_key_pressed(KEY_SPACE) or Input.is_key_pressed(KEY_E):
		wish.y += speed * 0.8
	if Input.is_key_pressed(KEY_CTRL) or Input.is_key_pressed(KEY_Q):
		wish.y -= speed * 0.8

	velocity = velocity.lerp(wish, clampf(delta * 6.0, 0.0, 1.0))
	position += velocity * delta

	if world != null:
		position = world.clamp_to_world(position)
		if world.field != null:
			var g := world.field.surface_height(position.x, position.z) + 2.0
			position.y = maxf(position.y, g)
	position.y = minf(position.y, 9000.0)


func _process_orbit(delta: float) -> void:
	if orbit_auto:
		yaw += delta * 0.05
	if world != null:
		var g := 0.0
		if world.field != null:
			g = world.field.surface_height(orbit_focus.x, orbit_focus.z)
		orbit_focus.y = maxf(orbit_focus.y, g)


func _update_camera(delta: float) -> void:
	if camera == null:
		return
	match mode:
		Mode.WALK:
			var bob := sin(_bob * 3.1) * 0.045 * clampf(velocity.length() / WALK_SPEED, 0.0, 1.4)
			camera.global_position = position + Vector3(0.0, EYE_HEIGHT + bob, 0.0)
			camera.rotation = Vector3(pitch, yaw, 0.0)
		Mode.FLY:
			camera.global_position = position
			camera.rotation = Vector3(pitch, yaw, 0.0)
		Mode.ORBIT:
			var dir := Vector3(
				cos(pitch) * sin(yaw),
				sin(pitch),
				cos(pitch) * cos(yaw)).normalized()
			camera.global_position = orbit_focus + dir * orbit_distance
			camera.look_at(orbit_focus, Vector3.UP)


func eye_position() -> Vector3:
	return camera.global_position if camera != null else global_position


func speed() -> float:
	if mode == Mode.WALK:
		return Vector2(velocity.x, velocity.z).length()
	return velocity.length()

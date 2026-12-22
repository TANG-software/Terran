class_name TerranHud
extends CanvasLayer
## HUD: live readout, minimap, help, settings and the loading screen.
## Built in code so the scene file stays a single node.

signal regenerate_requested(new_seed: int)
signal time_changed(hour: float)
signal quality_changed(level: int)

const VERSION := "0.1.0"
const BUILD := "2026-12-22"

var player: TerranPlayer
var world: TerranWorld
var field: TerranField

var _root: Control
var _info: Label
var _minimap: Minimap
var _help: PanelContainer
var _settings: PanelContainer
var _loading: Control
var _load_bar: ProgressBar
var _load_label: Label
var _seed_edit: LineEdit
var _time_slider: HSlider
var _time_label: Label
var _quality: OptionButton
var _crosshair: Crosshair
var _foot: Label
var _hint: Label
var _ui_hidden := false
var _fps := 60.0

const QUALITY_NAMES := ["Low", "Medium", "High", "Ultra"]
const QUALITY_BUDGET := [2, 4, 8, 16]


class Crosshair extends Control:
	func _draw() -> void:
		var c := size * 0.5
		draw_line(c + Vector2(-7, 0), c + Vector2(-2, 0), Color(1, 1, 1, 0.75), 1.0)
		draw_line(c + Vector2(2, 0), c + Vector2(7, 0), Color(1, 1, 1, 0.75), 1.0)
		draw_line(c + Vector2(0, -7), c + Vector2(0, -2), Color(1, 1, 1, 0.75), 1.0)
		draw_line(c + Vector2(0, 2), c + Vector2(0, 7), Color(1, 1, 1, 0.75), 1.0)


class Minimap extends Control:
	var tex: Texture2D
	var marker := Vector2.ZERO
	var heading := 0.0
	var show_marker := true

	func _draw() -> void:
		draw_rect(Rect2(Vector2.ZERO, size), Color(0.03, 0.05, 0.07, 0.72))
		if tex != null:
			draw_texture_rect(tex, Rect2(Vector2(3, 3), size - Vector2(6, 6)), false)
		# centre lines
		var c := size * 0.5
		draw_line(Vector2(c.x, 3), Vector2(c.x, size.y - 3), Color(1, 1, 1, 0.10), 1.0)
		draw_line(Vector2(3, c.y), Vector2(size.x - 3, c.y), Color(1, 1, 1, 0.10), 1.0)
		if show_marker and tex != null:
			var p := Vector2(3, 3) + marker * (size - Vector2(6, 6))
			var f := Vector2(-sin(heading), -cos(heading))
			var r := Vector2(-f.y, f.x)
			var tip := p + f * 8.0
			var l := p - f * 5.0 + r * 5.0
			var rr := p - f * 5.0 - r * 5.0
			draw_colored_polygon(PackedVector2Array([tip, l, rr]), Color(1.0, 0.35, 0.15, 0.95))
			draw_circle(p, 2.0, Color(1, 1, 1, 0.9))
		draw_rect(Rect2(Vector2.ZERO, size), Color(0.6, 0.7, 0.8, 0.45), false, 1.0)


func _ready() -> void:
	layer = 10
	_build_ui()


func bind(p_player: TerranPlayer, p_world: TerranWorld) -> void:
	player = p_player
	world = p_world


func set_field(p_field: TerranField) -> void:
	field = p_field
	if p_field != null:
		_minimap.tex = ImageTexture.create_from_image(p_field.build_minimap_image(256))
		_minimap.queue_redraw()


func _panel(alpha := 0.62) -> PanelContainer:
	var p := PanelContainer.new()
	var sb := StyleBoxFlat.new()
	sb.bg_color = Color(0.03, 0.05, 0.07, alpha)
	sb.border_color = Color(0.55, 0.68, 0.80, 0.30)
	sb.set_border_width_all(1)
	sb.set_corner_radius_all(6)
	sb.content_margin_left = 12
	sb.content_margin_right = 12
	sb.content_margin_top = 10
	sb.content_margin_bottom = 10
	p.add_theme_stylebox_override("panel", sb)
	return p


func _build_ui() -> void:
	_root = Control.new()
	_root.name = "Root"
	_root.set_anchors_preset(Control.PRESET_FULL_RECT)
	_root.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(_root)

	# --- crosshair
	_crosshair = Crosshair.new()
	_crosshair.set_anchors_preset(Control.PRESET_FULL_RECT)
	_crosshair.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_root.add_child(_crosshair)

	# --- info readout (top left)
	var info_panel := _panel()
	info_panel.position = Vector2(16, 16)
	info_panel.custom_minimum_size = Vector2(330, 0)
	info_panel.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_root.add_child(info_panel)
	_info = Label.new()
	_info.add_theme_font_size_override("font_size", 13)
	_info.add_theme_color_override("font_color", Color(0.88, 0.93, 0.98))
	info_panel.add_child(_info)

	# --- minimap (bottom right)
	_minimap = Minimap.new()
	_minimap.custom_minimum_size = Vector2(210, 210)
	_minimap.size = Vector2(210, 210)
	_minimap.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_root.add_child(_minimap)

	# --- footer
	_foot = Label.new()
	_foot.text = "Terran v%s  ·  build %s  ·  Godot 4.8 Forward+" % [VERSION, BUILD]
	_foot.add_theme_font_size_override("font_size", 11)
	_foot.add_theme_color_override("font_color", Color(0.75, 0.82, 0.90, 0.55))
	_foot.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_root.add_child(_foot)

	# --- hint bar
	_hint = Label.new()
	_hint.text = "1 walk   2 fly   3 orbit   ·   Tab settings   ·   F1 help   ·   click to capture mouse"
	_hint.add_theme_font_size_override("font_size", 12)
	_hint.add_theme_color_override("font_color", Color(0.85, 0.90, 0.96, 0.62))
	_hint.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_root.add_child(_hint)

	_build_help()
	_build_settings()
	_build_loading()

	_root.resized.connect(_layout)
	_layout()


## Absolute layout, recomputed on resize: predictable on every window size.
func _layout() -> void:
	var s := _root.size
	if s.x < 10.0:
		s = get_viewport().get_visible_rect().size
	_minimap.position = Vector2(s.x - 226, s.y - 226)
	_help.position = Vector2(16, maxf(80.0, s.y - 420.0))
	_settings.position = Vector2(maxf(16.0, s.x - 396.0), 120.0)
	_foot.position = Vector2(18, s.y - 24)
	_hint.position = Vector2(18, s.y - 46)


func _build_help() -> void:
	_help = _panel(0.78)
	_help.visible = false
	_root.add_child(_help)
	var l := Label.new()
	l.add_theme_font_size_override("font_size", 13)
	l.text = """CONTROLS

Walk / Fly        W A S D  or arrow keys
Look              mouse  (click window to capture)
Run / boost       Shift
Up / down         Space / Ctrl   (Q / E in fly)
Jump              Space
Orbit             drag left mouse, wheel to zoom
Modes             1 walk   2 fly   3 orbit
Settings          Tab
New world         G
Time of day       [  ]
Minimap           M
Hide interface    F2
Release mouse     Esc"""
	_help.add_child(l)


func _build_settings() -> void:
	_settings = _panel(0.86)
	_settings.custom_minimum_size = Vector2(360, 0)
	_settings.visible = false
	_root.add_child(_settings)

	var box := VBoxContainer.new()
	box.add_theme_constant_override("separation", 8)
	_settings.add_child(box)

	var title := Label.new()
	title.text = "SETTINGS"
	title.add_theme_font_size_override("font_size", 15)
	box.add_child(title)

	box.add_child(_hsep())

	var seed_label := Label.new()
	seed_label.text = "World seed"
	seed_label.add_theme_font_size_override("font_size", 12)
	box.add_child(seed_label)

	var row := HBoxContainer.new()
	box.add_child(row)
	_seed_edit = LineEdit.new()
	_seed_edit.text = "20261222"
	_seed_edit.custom_minimum_size = Vector2(150, 0)
	row.add_child(_seed_edit)
	var regen := Button.new()
	regen.text = "Generate"
	regen.pressed.connect(_on_regenerate)
	row.add_child(regen)

	box.add_child(_hsep())

	_time_label = Label.new()
	_time_label.text = "Time of day: 09:30"
	_time_label.add_theme_font_size_override("font_size", 12)
	box.add_child(_time_label)
	_time_slider = HSlider.new()
	_time_slider.min_value = 0.0
	_time_slider.max_value = 24.0
	_time_slider.step = 0.1
	_time_slider.value = 9.5
	_time_slider.value_changed.connect(_on_time)
	box.add_child(_time_slider)

	box.add_child(_hsep())

	var q_label := Label.new()
	q_label.text = "Streaming budget"
	q_label.add_theme_font_size_override("font_size", 12)
	box.add_child(q_label)
	_quality = OptionButton.new()
	for i in QUALITY_NAMES.size():
		_quality.add_item(QUALITY_NAMES[i], i)
	_quality.selected = 1
	_quality.item_selected.connect(_on_quality)
	box.add_child(_quality)

	var close := Button.new()
	close.text = "Close  (Tab)"
	close.pressed.connect(func(): _settings.visible = false)
	box.add_child(close)


func _hsep() -> HSeparator:
	var s := HSeparator.new()
	s.custom_minimum_size = Vector2(0, 8)
	return s


func _build_loading() -> void:
	_loading = Control.new()
	_loading.set_anchors_preset(Control.PRESET_FULL_RECT)
	_root.add_child(_loading)

	var bg := ColorRect.new()
	bg.color = Color(0.02, 0.03, 0.05, 1.0)
	bg.set_anchors_preset(Control.PRESET_FULL_RECT)
	_loading.add_child(bg)

	var center := CenterContainer.new()
	center.set_anchors_preset(Control.PRESET_FULL_RECT)
	_loading.add_child(center)

	var box := VBoxContainer.new()
	box.add_theme_constant_override("separation", 14)
	box.custom_minimum_size = Vector2(520, 0)
	center.add_child(box)

	var title := Label.new()
	title.text = "T E R R A N"
	title.add_theme_font_size_override("font_size", 40)
	title.add_theme_color_override("font_color", Color(0.90, 0.95, 1.0))
	title.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	box.add_child(title)

	var sub := Label.new()
	sub.text = "16 x 16 km  ·  256 km²  ·  procedural mountains, plateaus, plains and rivers"
	sub.add_theme_font_size_override("font_size", 13)
	sub.add_theme_color_override("font_color", Color(0.70, 0.80, 0.90, 0.75))
	sub.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	box.add_child(sub)

	_load_bar = ProgressBar.new()
	_load_bar.min_value = 0.0
	_load_bar.max_value = 100.0
	_load_bar.value = 0.0
	_load_bar.custom_minimum_size = Vector2(520, 10)
	_load_bar.show_percentage = false
	box.add_child(_load_bar)

	_load_label = Label.new()
	_load_label.text = "generating height field…"
	_load_label.add_theme_font_size_override("font_size", 12)
	_load_label.add_theme_color_override("font_color", Color(0.70, 0.80, 0.90, 0.7))
	_load_label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	box.add_child(_load_label)


func show_loading(text: String) -> void:
	_loading.visible = true
	_load_bar.value = 0.0
	_load_label.text = text


func loading_progress(built: int, total: int) -> void:
	_loading.visible = true
	var frac := 100.0 * float(built) / maxf(float(total), 1.0)
	_load_bar.value = frac
	_load_label.text = "carving chunks…  %d / %d" % [built, total]


func hide_loading() -> void:
	_loading.visible = false


func toggle_settings() -> void:
	_settings.visible = not _settings.visible
	if _settings.visible:
		_help.visible = false


func toggle_help() -> void:
	_help.visible = not _help.visible
	if _help.visible:
		_settings.visible = false


func toggle_minimap() -> void:
	_minimap.visible = not _minimap.visible


func toggle_ui() -> void:
	_ui_hidden = not _ui_hidden
	_info.visible = not _ui_hidden
	_minimap.visible = not _ui_hidden
	_crosshair.visible = not _ui_hidden


func set_time_slider(hour: float) -> void:
	_time_slider.set_value_no_signal(hour)
	_time_label.text = "Time of day: %02d:%02d" % [int(hour), int(fmod(hour, 1.0) * 60.0)]


func _on_regenerate() -> void:
	var s := _seed_edit.text.to_int()
	if s == 0:
		s = int(Time.get_unix_time_from_system())
	_seed_edit.text = str(s)
	regenerate_requested.emit(s)


func _on_time(v: float) -> void:
	_time_label.text = "Time of day: %02d:%02d" % [int(v), int(fmod(v, 1.0) * 60.0)]
	time_changed.emit(v)


func _on_quality(idx: int) -> void:
	quality_changed.emit(idx)


func _process(delta: float) -> void:
	_fps = lerpf(_fps, 1.0 / maxf(delta, 0.0001), 0.08)
	if player == null or field == null:
		return
	var p := player.eye_position()
	var ground := field.surface_height(p.x, p.z)
	_info.text = """%s MODE   %s
X %8.1f m    Z %8.1f m
ALTITUDE %6.1f m   (ground %.1f)
%s
SPEED %5.1f m/s      FPS %3d
SEED %d      chunks %d/1024""" % [
		player.mode_name(), _biome(p, ground),
		p.x, p.z, p.y, ground,
		"WATER" if field.wetness(p.x, p.z) > 0.5 else ("RIVER" if field.river_strength(p.x, p.z) > 0.05 else ""),
		player.speed(), int(_fps), field.world_seed, world.chunks_built() if world != null else 0]

	var m := _minimap
	m.marker = Vector2((p.x + TerranField.HALF) / TerranField.WORLD_SIZE, (p.z + TerranField.HALF) / TerranField.WORLD_SIZE)
	m.heading = player.yaw
	m.queue_redraw()


func _biome(p: Vector3, ground: float) -> String:
	if field.wetness(p.x, p.z) > 0.5:
		return "lake / river" if ground > 3.0 else "ocean"
	if ground < 4.0:
		return "shoreline"
	var gx := field.surface_height(p.x + 8.0, p.z) - field.surface_height(p.x - 8.0, p.z)
	var gz := field.surface_height(p.x, p.z + 8.0) - field.surface_height(p.x, p.z - 8.0)
	var slope := sqrt(gx * gx + gz * gz) / 16.0
	if ground > 1330.0 and slope < 0.55:
		return "snowfield"
	if ground > 900.0:
		return "alpine ridge" if slope > 0.35 else "high plateau"
	if ground > 420.0:
		return "plateau" if slope < 0.25 else "mountain slope"
	if slope > 0.45:
		return "cliff"
	if field.river_strength(p.x, p.z) > 0.03:
		return "river valley"
	return "grass plain"

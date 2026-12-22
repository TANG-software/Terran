class_name TerranWorld
extends Node3D
## Chunked-LOD renderer for the 16 x 16 km field.
##
## 32 x 32 chunks of 500 m. Each chunk is rebuilt at one of five LOD levels chosen by
## camera distance, a few chunks per frame from a nearest-first queue, so the world
## streams in without a hitch. Terrain and water meshes are generated from the same
## TerranField, so geometry, water surface and shader wetness always agree.

signal load_progress(built: int, total: int)
signal load_finished()

const CHUNK_SIZE := 500.0
const CHUNKS := 32
const CHUNK_TOTAL := CHUNKS * CHUNKS
const SUBDIV := [100, 50, 25, 12, 6]          # 5 m, 10 m, 20 m, 41.7 m, 83.3 m spacing
const LOD_DIST := [750.0, 1500.0, 3000.0, 6000.0, 1.0e9]
const LOD_HYST := 90.0
const WATER_LEVEL := 0.0

var field: TerranField
var camera: Camera3D
var build_budget := 4
var draw_distance := 16000.0

var terrain_material: ShaderMaterial
var water_material: ShaderMaterial

var _chunk_nodes: Array[MeshInstance3D] = []
var _water_nodes: Array[MeshInstance3D] = []
var _lod := PackedInt32Array()
var _dirty := {}
var _last_center := Vector3(1e9, 0, 1e9)
var _built := 0
var _announced := false


func _ready() -> void:
	_ensure_arrays()
	_make_materials()


## Chunk arrays and the LOD table must exist before any build, whether or not the
## node has entered the tree yet (the headless self-test builds chunks directly).
func _ensure_arrays() -> void:
	if _chunk_nodes.size() != CHUNK_TOTAL:
		_chunk_nodes.resize(CHUNK_TOTAL)
		_water_nodes.resize(CHUNK_TOTAL)
	if _lod.size() != CHUNK_TOTAL:
		_lod.resize(CHUNK_TOTAL)
		_lod.fill(-1)


func _make_materials() -> void:
	terrain_material = ShaderMaterial.new()
	terrain_material.shader = load("res://shaders/terrain.gdshader")
	water_material = ShaderMaterial.new()
	water_material.shader = load("res://shaders/water.gdshader")
	water_material.set_shader_parameter("wave_amplitude", 0.0)
	water_material.set_shader_parameter("flow_strength", 1.0)


func setup(p_field: TerranField) -> void:
	field = p_field
	_ensure_arrays()
	if terrain_material == null:
		_make_materials()


func _process(_delta: float) -> void:
	if field == null or camera == null:
		return
	var cp := camera.global_position
	if cp.distance_to(_last_center) > 60.0:
		_update_lods(cp)
	_build_step(cp)


## Queue every chunk whose LOD no longer matches the camera distance.
func _update_lods(cp: Vector3) -> void:
	_last_center = cp
	for cz in CHUNKS:
		for cx in CHUNKS:
			var i := cz * CHUNKS + cx
			var center := Vector3(-TerranField.HALF + (cx + 0.5) * CHUNK_SIZE, 0.0,
					-TerranField.HALF + (cz + 0.5) * CHUNK_SIZE)
			var d := Vector2(center.x - cp.x, center.z - cp.z).length()
			var want := 4
			for l in LOD_DIST.size():
				if d < LOD_DIST[l]:
					want = l
					break
			var cur := _lod[i]
			if cur == -1:
				_dirty[i] = true
			elif want < cur:
				# camera came closer: refine now
				_dirty[i] = true
			elif want > cur and d > LOD_DIST[cur] + LOD_HYST:
				# clearly past this level's range: coarsen
				_dirty[i] = true


func _build_step(cp: Vector3) -> void:
	if _dirty.is_empty():
		if not _announced and _built >= CHUNK_TOTAL:
			_announced = true
			load_finished.emit()
		return
	var keys := _dirty.keys()
	keys.sort_custom(func(a, b):
		return _dist_to(a, cp) < _dist_to(b, cp))
	var budget := build_budget
	for k in keys:
		if budget <= 0:
			break
		var i: int = k
		_build_chunk(i, _wanted_lod(i, cp))
		_dirty.erase(i)
		budget -= 1
	load_progress.emit(_built, CHUNK_TOTAL)


func _dist_to(i: int, cp: Vector3) -> float:
	var cx := i % CHUNKS
	var cz := i / CHUNKS
	var x := -TerranField.HALF + (cx + 0.5) * CHUNK_SIZE
	var z := -TerranField.HALF + (cz + 0.5) * CHUNK_SIZE
	return Vector2(x - cp.x, z - cp.z).length()


func _wanted_lod(i: int, cp: Vector3) -> int:
	var d := _dist_to(i, cp)
	for l in LOD_DIST.size():
		if d < LOD_DIST[l]:
			return l
	return 4


# ---------------------------------------------------------------- meshing

func _build_chunk(i: int, lod: int) -> void:
	_ensure_arrays()
	var cx := i % CHUNKS
	var cz := i / CHUNKS
	var n: int = SUBDIV[lod]
	var step := CHUNK_SIZE / float(n)
	var vw := n + 1
	var vcount := vw * vw
	var x0 := -TerranField.HALF + float(cx) * CHUNK_SIZE
	var z0 := -TerranField.HALF + float(cz) * CHUNK_SIZE

	var hs := PackedFloat32Array()
	hs.resize(vcount)
	var verts := PackedVector3Array()
	verts.resize(vcount)
	var norms := PackedVector3Array()
	norms.resize(vcount)
	var cols := PackedColorArray()
	cols.resize(vcount)
	var uvs := PackedVector2Array()
	uvs.resize(vcount)
	var wsurf := PackedFloat32Array()
	wsurf.resize(vcount)
	var wmask := PackedFloat32Array()
	wmask.resize(vcount)

	var j := 0
	while j < vw:
		var z := z0 + float(j) * step
		var i2 := 0
		while i2 < vw:
			var x := x0 + float(i2) * step
			var idx := j * vw + i2
			var h := field.surface_height(x, z)
			hs[idx] = h
			verts[idx] = Vector3(x, h, z)
			uvs[idx] = Vector2(x * 0.004, z * 0.004)
			var wl := field.water_height(x, z)
			wsurf[idx] = wl
			wmask[idx] = field.wetness(x, z)
			var wetv := clampf((wl - h) / 1.6, 0.0, 1.0) * wmask[idx]
			cols[idx] = Color(wetv, field.river_strength(x, z), 0.0, 1.0)
			i2 += 1
		j += 1

	# normals from the height grid itself, so they match the drawn surface
	j = 0
	while j < vw:
		var i2 := 0
		while i2 < vw:
			var idx := j * vw + i2
			var hl: float = hs[idx - 1] if i2 > 0 else field.surface_height(x0 + float(i2) * step - step, z0 + float(j) * step)
			var hr: float = hs[idx + 1] if i2 < vw - 1 else field.surface_height(x0 + float(i2) * step + step, z0 + float(j) * step)
			var hu: float = hs[idx - vw] if j > 0 else field.surface_height(x0 + float(i2) * step, z0 + float(j) * step - step)
			var hd: float = hs[idx + vw] if j < vw - 1 else field.surface_height(x0 + float(i2) * step, z0 + float(j) * step + step)
			norms[idx] = Vector3(-(hr - hl) / (2.0 * step), 1.0, -(hd - hu) / (2.0 * step)).normalized()
			i2 += 1
		j += 1

	var indices := PackedInt32Array()
	indices.resize(n * n * 6)
	var t := 0
	j = 0
	while j < n:
		var i2 := 0
		while i2 < n:
			var a := j * vw + i2
			var b := a + 1
			var c := a + vw
			var d := c + 1
			indices[t] = a
			indices[t + 1] = b
			indices[t + 2] = d
			indices[t + 3] = a
			indices[t + 4] = d
			indices[t + 5] = c
			t += 6
			i2 += 1
		j += 1

	var arrays := []
	arrays.resize(Mesh.ARRAY_MAX)
	arrays[Mesh.ARRAY_VERTEX] = verts
	arrays[Mesh.ARRAY_NORMAL] = norms
	arrays[Mesh.ARRAY_COLOR] = cols
	arrays[Mesh.ARRAY_TEX_UV] = uvs
	arrays[Mesh.ARRAY_INDEX] = indices

	var mesh := ArrayMesh.new()
	mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arrays)
	mesh.surface_set_material(0, terrain_material)

	var node := _chunk_nodes[i]
	if node == null:
		node = MeshInstance3D.new()
		node.name = "Chunk_%d_%d" % [cx, cz]
		node.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_ON
		add_child(node)
		_chunk_nodes[i] = node
	node.mesh = mesh

	_build_water(i, cx, cz, n, step, x0, z0, wsurf, wmask, hs)

	_lod[i] = lod
	if _built < CHUNK_TOTAL:
		_built += 1


func _build_water(i: int, cx: int, cz: int, n: int, step: float, x0: float, z0: float,
		wsurf: PackedFloat32Array, wmask: PackedFloat32Array, hs: PackedFloat32Array) -> void:
	var vw := n + 1
	var verts := PackedVector3Array()
	var norms := PackedVector3Array()
	var cols := PackedColorArray()
	var uvs := PackedVector2Array()

	var j := 0
	while j < n:
		var i2 := 0
		while i2 < n:
			var a := j * vw + i2
			var b := a + 1
			var c := a + vw
			var d := c + 1
			var wa := wmask[a] > 0.35 and wsurf[a] > hs[a] + 0.02
			var wb := wmask[b] > 0.35 and wsurf[b] > hs[b] + 0.02
			var wc := wmask[c] > 0.35 and wsurf[c] > hs[c] + 0.02
			var wd := wmask[d] > 0.35 and wsurf[d] > hs[d] + 0.02
			var count := int(wa) + int(wb) + int(wc) + int(wd)
			if count < 3:
				i2 += 1
				continue
			var corners := [a, b, c, d]
			var flags := [wa, wb, wc, wd]
			# fan over the wet corners of this cell
			var first := -1
			for k in 4:
				if flags[k] and first < 0:
					first = k
			var ring: Array[int] = []
			for k in 4:
				var ci: int = (first + k) % 4
				if flags[ci]:
					ring.append(corners[ci])
			for k in range(1, ring.size() - 1):
				for vi in [ring[0], ring[k], ring[k + 1]]:
					var idx: int = vi
					var x := x0 + float(idx % vw) * step
					var z := z0 + float(idx / vw) * step
					verts.append(Vector3(x, wsurf[idx] + 0.04, z))
					norms.append(Vector3.UP)
					var depth := clampf((wsurf[idx] - hs[idx]) / 6.0, 0.0, 1.0)
					cols.append(Color(depth, wmask[idx], 0.0, 1.0))
					uvs.append(Vector2(x * 0.02, z * 0.02))
			i2 += 1
		j += 1

	var node := _water_nodes[i]
	if verts.is_empty():
		if node != null:
			node.mesh = null
		return

	var indices := PackedInt32Array()
	indices.resize(verts.size())
	for k in verts.size():
		indices[k] = k

	var arrays := []
	arrays.resize(Mesh.ARRAY_MAX)
	arrays[Mesh.ARRAY_VERTEX] = verts
	arrays[Mesh.ARRAY_NORMAL] = norms
	arrays[Mesh.ARRAY_COLOR] = cols
	arrays[Mesh.ARRAY_TEX_UV] = uvs
	arrays[Mesh.ARRAY_INDEX] = indices

	var mesh := ArrayMesh.new()
	mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arrays)
	mesh.surface_set_material(0, water_material)

	if node == null:
		node = MeshInstance3D.new()
		node.name = "Water_%d_%d" % [cx, cz]
		node.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		add_child(node)
		_water_nodes[i] = node
	node.mesh = mesh


# ---------------------------------------------------------------- helpers

## Ground height, for gameplay and for the walk controller.
func ground_height(x: float, z: float) -> float:
	if field == null:
		return 0.0
	return field.surface_height(x, z)


## Highest terrain point under the given xz, clamped into the world.
func clamp_to_world(p: Vector3) -> Vector3:
	var lim := TerranField.HALF - 20.0
	return Vector3(clampf(p.x, -lim, lim), p.y, clampf(p.z, -lim, lim))


func chunks_built() -> int:
	return _built


## Force a rebuild of every chunk (used when the seed changes).
func rebuild_all() -> void:
	for i in CHUNK_TOTAL:
		_lod[i] = -1
	_dirty.clear()
	_built = 0
	_announced = false
	_last_center = Vector3(1e9, 0, 1e9)

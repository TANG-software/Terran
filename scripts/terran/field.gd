class_name TerranField
extends RefCounted
## Height field and hydrology for the 16 x 16 km world.
##
## Pure data + maths: no nodes, no rendering. Everything the world needs to agree on
## (terrain surface, water surface, river strength, wetness) comes from here, so the
## mesh, the water mesh, the shader and the minimap can never disagree.
##
## Coordinate system: metres, centred on the origin, X east, Z south, Y up.
##   x, z in [-8000, +8000]  ->  grid sample [0, 512] on both axes (31.25 m spacing).

const WORLD_SIZE := 16000.0
const HALF := WORLD_SIZE * 0.5
const GRID := 512                 # cells per axis
const NODES := GRID + 1           # samples per axis (513)
const NODE_COUNT := NODES * NODES
const CELL := WORLD_SIZE / float(GRID)

const FLOW_EPS := 0.005            # metres per cell: keeps flow routing downhill in filled basins
const CACHE_VERSION := 4
const CACHE_DIR := "user://worldcache"

var world_seed: int = 20261222

# --- fields, all NODE_COUNT long, row-major (index = z * NODES + x) ---
var heights := PackedFloat32Array()   ## macro terrain before river carving
var filled := PackedFloat32Array()    ## depression-filled surface = water level where wet
var bed := PackedFloat32Array()       ## carved terrain: this is the ground you stand on
var strength := PackedFloat32Array()  ## river strength 0..1 from flow accumulation
var wet := PackedFloat32Array()       ## 1.0 where there is a water surface
var flow := PackedVector2Array()      ## downstream direction (xz), zero where dry

var stats := {}

var _warp: FastNoiseLite
var _cont: FastNoiseLite
var _mtn: FastNoiseLite
var _ridge: FastNoiseLite
var _plateau: FastNoiseLite
var _detail: FastNoiseLite

# binary heap scratch for the priority flood
var _heap_h := PackedFloat32Array()
var _heap_i := PackedInt32Array()
var _heap_n := 0

const NX: Array[int] = [0, 1, 0, -1, 1, 1, -1, -1]
const NZ: Array[int] = [-1, 0, 1, 0, -1, 1, 1, -1]
const NDIST: Array[float] = [1.0, 1.0, 1.0, 1.0, 1.41421356, 1.41421356, 1.41421356, 1.41421356]


# ---------------------------------------------------------------- generation

func generate(p_seed: int) -> void:
	var t0 := Time.get_ticks_msec()
	world_seed = p_seed
	# the detail noise is not cached (it is analytic), so set it up either way
	_setup_noise(p_seed)

	if load_cache():
		stats["cached"] = true
		stats["ms"] = Time.get_ticks_msec() - t0
		_analyse()
		return

	stats["cached"] = false
	var t1 := Time.get_ticks_msec()
	_build_macro()
	var t2 := Time.get_ticks_msec()
	_build_hydrology()
	var t3 := Time.get_ticks_msec()
	_carve()
	_analyse()
	stats["ms_macro"] = t2 - t1
	stats["ms_hydro"] = t3 - t2
	stats["ms_total"] = Time.get_ticks_msec() - t0
	save_cache()


func _setup_noise(p_seed: int) -> void:
	_warp = _make_noise(p_seed + 11, 1.0 / 5200.0, 3, FastNoiseLite.TYPE_SIMPLEX_SMOOTH, FastNoiseLite.FRACTAL_FBM)
	_cont = _make_noise(p_seed + 23, 1.0 / 8200.0, 4, FastNoiseLite.TYPE_SIMPLEX_SMOOTH, FastNoiseLite.FRACTAL_FBM)
	_mtn = _make_noise(p_seed + 37, 1.0 / 3600.0, 3, FastNoiseLite.TYPE_SIMPLEX_SMOOTH, FastNoiseLite.FRACTAL_FBM)
	_ridge = _make_noise(p_seed + 41, 1.0 / 3100.0, 4, FastNoiseLite.TYPE_SIMPLEX, FastNoiseLite.FRACTAL_RIDGED)
	_plateau = _make_noise(p_seed + 53, 1.0 / 4200.0, 3, FastNoiseLite.TYPE_SIMPLEX_SMOOTH, FastNoiseLite.FRACTAL_FBM)
	_detail = _make_noise(p_seed + 67, 1.0 / 190.0, 4, FastNoiseLite.TYPE_SIMPLEX_SMOOTH, FastNoiseLite.FRACTAL_FBM)


func _make_noise(s: int, freq: float, octaves: int, ntype: int, ftype: int) -> FastNoiseLite:
	var n := FastNoiseLite.new()
	n.seed = s
	n.noise_type = ntype
	n.frequency = freq
	n.fractal_type = ftype
	n.fractal_octaves = octaves
	n.fractal_gain = 0.5
	n.fractal_lacunarity = 2.05
	return n


func _build_macro() -> void:
	heights.resize(NODE_COUNT)
	var i := 0
	for z in NODES:
		var wz := -HALF + float(z) * CELL
		for x in NODES:
			var wx := -HALF + float(x) * CELL
			heights[i] = _macro_height(wx, wz)
			i += 1


func _macro_height(x: float, z: float) -> float:
	# domain warp keeps ranges from looking like noise blobs
	var wx := _warp.get_noise_2d(x, z) * 780.0
	var wz := _warp.get_noise_2d(x + 9137.0, z - 4271.0) * 780.0
	var px := x + wx
	var pz := z + wz

	var cont := _cont.get_noise_2d(px, pz)
	var mtn := _mtn.get_noise_2d(px, pz)
	var rid := clampf(_ridge.get_noise_2d(px, pz) * 0.5 + 0.5, 0.0, 1.0)
	var pl := _plateau.get_noise_2d(px, pz)

	# the lowland surface tilts toward the coast (high in the middle, low at the edge),
	# which is what gives the whole map one consistent drainage direction
	var plain := 182.0 - 96.0 * clampf(sqrt(x * x + z * z) / HALF, 0.0, 1.0) + cont * 42.0
	var mmask := smoothstep(0.46, 0.80, mtn * 0.5 + 0.5)
	# the belt floor is lifted too, so mountain valleys are high ground rather than
	# 2 km-deep bowls that fill with water
	var mountains := mmask * (220.0 + 1580.0 * pow(rid, 1.30))
	# plateau provinces: sharp-edged regions that get quantised into tablelands
	var prov := smoothstep(0.50, 0.66, pl * 0.5 + 0.5) * (1.0 - mmask)
	var plateaus := prov * (250.0 + cont * 130.0)

	var h := plain + mountains + plateaus
	var r := sqrt(x * x + z * z) / HALF
	h = lerpf(h, _terrace(h, 140.0), prov * 0.96)
	# A gentle tilt added AFTER terracing: without it every tableland is a perfectly
	# level plane and the depression fill turns each one into a flooded basin.
	h += (1.0 - clampf(r, 0.0, 1.0)) * 22.0

	# coast: the map edge falls under the sea, but the shoreline is broken up by noise
	# so the landmass reads as a lobed coastline instead of a disc
	var lobes := _cont.get_noise_2d(x, z) * 0.30 + _mtn.get_noise_2d(x * 2.1, z * 2.1) * 0.07
	var d := r * (1.0 + lobes)
	var coast := 1.0 - smoothstep(0.86, 1.14, d)
	return lerpf(-160.0, h, coast)


func _terrace(h: float, step: float) -> float:
	var f := h / step
	var fl := floorf(f)
	# 78% of every step is dead flat, the rest is the riser between terraces
	return (fl + smoothstep(0.78, 1.0, f - fl)) * step


# ---------------------------------------------------------------- hydrology

func _build_hydrology() -> void:
	var n := NODE_COUNT
	filled.resize(n)
	var visited := PackedByteArray()
	visited.resize(n)
	visited.fill(0)
	_heap_h.resize(n + 8)
	_heap_i.resize(n + 8)
	_heap_n = 0

	# seed the border: every edge node is an outlet
	for x in NODES:
		_seed_node(x, visited)
		_seed_node((NODES - 1) * NODES + x, visited)
	for z in NODES:
		_seed_node(z * NODES, visited)
		_seed_node(z * NODES + NODES - 1, visited)

	# priority flood: fill depressions, lowest outlet first
	while _heap_n > 0:
		var idx := _heap_pop()
		var hc := filled[idx]
		var cx := idx % NODES
		var cz := idx / NODES
		for k in 8:
			var nx := cx + NX[k]
			var nz := cz + NZ[k]
			if nx < 0 or nz < 0 or nx >= NODES or nz >= NODES:
				continue
			var ni := nz * NODES + nx
			if visited[ni] == 1:
				continue
			visited[ni] = 1
			var v := maxf(heights[ni], hc + FLOW_EPS)
			filled[ni] = v
			_heap_push(v, ni)

	# flow accumulation, processed high to low through a bucket sort
	acc = PackedFloat32Array()
	acc.resize(n)
	acc.fill(1.0)
	var minv := INF
	var maxv := -INF
	for i in n:
		var f := filled[i]
		if f < minv:
			minv = f
		if f > maxv:
			maxv = f
	var bins := 4096
	var bin_of := PackedInt32Array()
	bin_of.resize(n)
	var counts := PackedInt32Array()
	counts.resize(bins)
	counts.fill(0)
	var inv := float(bins - 1) / maxf(maxv - minv, 0.001)
	for i in n:
		var b := clampi(int((filled[i] - minv) * inv), 0, bins - 1)
		bin_of[i] = b
		counts[b] += 1
	var total := 0
	for b in bins:
		var c := counts[b]
		counts[b] = total
		total += c
	var order := PackedInt32Array()
	order.resize(n)
	for i in n:
		var b := bin_of[i]
		order[counts[b]] = i
		counts[b] += 1

	flow.resize(n)
	flow.fill(Vector2.ZERO)
	for k in range(n - 1, -1, -1):
		var i := order[k]
		var dn := _downstream(i)
		if dn >= 0:
			acc[dn] += acc[i]
			var dx := float(dn % NODES - i % NODES)
			var dz := float(dn / NODES - i / NODES)
			var l := sqrt(dx * dx + dz * dz)
			if l > 0.0:
				flow[i] = Vector2(dx / l, dz / l)


var acc := PackedFloat32Array()  ## upstream node count per sample


func _seed_node(idx: int, visited: PackedByteArray) -> void:
	if visited[idx] == 1:
		return
	visited[idx] = 1
	filled[idx] = heights[idx]
	_heap_push(heights[idx], idx)


func _downstream(i: int) -> int:
	var cx := i % NODES
	var cz := i / NODES
	var best := -1
	var best_slope := 0.0
	var hc := filled[i]
	for k in 8:
		var nx := cx + NX[k]
		var nz := cz + NZ[k]
		if nx < 0 or nz < 0 or nx >= NODES or nz >= NODES:
			continue
		var ni := nz * NODES + nx
		var drop := hc - filled[ni]
		if drop <= 0.0:
			continue
		var s := drop / NDIST[k]
		if s > best_slope:
			best_slope = s
			best = ni
	return best


func _carve() -> void:
	var n := NODE_COUNT
	strength.resize(n)
	wet.resize(n)
	bed.resize(n)

	# discharge -> strength, then depth; a 5-cell blur gives the valleys shoulders
	var carve := PackedFloat32Array()
	carve.resize(n)
	for i in n:
		var s := smoothstep(70.0, 7000.0, acc[i])
		strength[i] = s
		carve[i] = s * (1.5 + 17.0 * pow(s, 0.8))

	for z in NODES:
		var row := z * NODES
		for x in NODES:
			var i := row + x
			var m := carve[i]
			if x > 0:
				m = maxf(m, carve[i - 1] * 0.45)
			if x < NODES - 1:
				m = maxf(m, carve[i + 1] * 0.45)
			if z > 0:
				m = maxf(m, carve[i - NODES] * 0.45)
			if z < NODES - 1:
				m = maxf(m, carve[i + NODES] * 0.45)
			var b := heights[i] - m
			bed[i] = b
			var depth := filled[i] - b
			var lake := filled[i] - heights[i]
			var is_river := strength[i] > 0.02
			var is_lake := lake > 8.0
			wet[i] = 1.0 if (depth > 0.6 and (is_river or is_lake)) else 0.0


func _analyse() -> void:
	var lo := INF
	var hi := -INF
	var wet_cells := 0
	var lake_cells := 0
	var river_cells := 0
	for i in NODE_COUNT:
		var b := bed[i]
		if b < lo:
			lo = b
		if b > hi:
			hi = b
		if wet[i] > 0.5:
			wet_cells += 1
			if strength[i] > 0.02:
				river_cells += 1
			else:
				lake_cells += 1
	var max_acc := 0.0
	for i in NODE_COUNT:
		if acc.size() > i and acc[i] > max_acc:
			max_acc = acc[i]
	stats["max_acc"] = max_acc
	var area := CELL * CELL / 1000000.0  # km^2 per sample
	stats["min_h"] = lo
	stats["max_h"] = hi
	stats["water_km2"] = wet_cells * area
	stats["river_km2"] = river_cells * area
	stats["lake_km2"] = lake_cells * area


# ---------------------------------------------------------------- queries

## Ground height (carved terrain + fine detail) at a world position.
func surface_height(x: float, z: float) -> float:
	var b := _bilinear(bed, x, z)
	var s := _bilinear(strength, x, z)
	var gx := _bilinear(bed, x + 24.0, z) - _bilinear(bed, x - 24.0, z)
	var gz := _bilinear(bed, x, z + 24.0) - _bilinear(bed, x, z - 24.0)
	var slope := sqrt(gx * gx + gz * gz) / 48.0
	var amp := 0.45 + 2.3 * clampf(slope * 2.0, 0.0, 1.0) + 1.4 * smoothstep(400.0, 1400.0, b)
	return b + _detail.get_noise_2d(x, z) * amp * (1.0 - 0.9 * s)


## Terrain height without the fine detail octave: the macro shape, as stored in the grid.
## Use this for analysis (slope, plateaus, drainage); use surface_height for geometry.
func terrain_at(x: float, z: float) -> float:
	return _bilinear(bed, x, z)


func water_height(x: float, z: float) -> float:
	return _bilinear(filled, x, z)


func wetness(x: float, z: float) -> float:
	return _bilinear(wet, x, z)


func river_strength(x: float, z: float) -> float:
	return _bilinear(strength, x, z)


func flow_at(x: float, z: float) -> Vector2:
	var fx := clampi(int((x + HALF) / CELL), 0, GRID)
	var fz := clampi(int((z + HALF) / CELL), 0, GRID)
	return flow[fz * NODES + fx]


func is_inside(x: float, z: float) -> bool:
	return absf(x) <= HALF and absf(z) <= HALF


func _bilinear(grid: PackedFloat32Array, x: float, z: float) -> float:
	var fx := (x + HALF) / CELL
	var fz := (z + HALF) / CELL
	var x0 := clampi(int(floor(fx)), 0, GRID - 1)
	var z0 := clampi(int(floor(fz)), 0, GRID - 1)
	var tx := clampf(fx - float(x0), 0.0, 1.0)
	var tz := clampf(fz - float(z0), 0.0, 1.0)
	var i00 := z0 * NODES + x0
	var a := lerpf(grid[i00], grid[i00 + 1], tx)
	var b := lerpf(grid[i00 + NODES], grid[i00 + NODES + 1], tx)
	return lerpf(a, b, tz)


# ---------------------------------------------------------------- heap

func _heap_push(h: float, idx: int) -> void:
	var n := _heap_n
	_heap_h[n] = h
	_heap_i[n] = idx
	_heap_n = n + 1
	var c := n
	while c > 0:
		var p := (c - 1) >> 1
		if _heap_h[p] <= _heap_h[c]:
			break
		var th := _heap_h[p]
		_heap_h[p] = _heap_h[c]
		_heap_h[c] = th
		var ti := _heap_i[p]
		_heap_i[p] = _heap_i[c]
		_heap_i[c] = ti
		c = p


func _heap_pop() -> int:
	var top := _heap_i[0]
	_heap_n -= 1
	if _heap_n > 0:
		_heap_h[0] = _heap_h[_heap_n]
		_heap_i[0] = _heap_i[_heap_n]
		var c := 0
		while true:
			var l := c * 2 + 1
			if l >= _heap_n:
				break
			var r := l + 1
			var m := l
			if r < _heap_n and _heap_h[r] < _heap_h[l]:
				m = r
			if _heap_h[c] <= _heap_h[m]:
				break
			var th := _heap_h[c]
			_heap_h[c] = _heap_h[m]
			_heap_h[m] = th
			var ti := _heap_i[c]
			_heap_i[c] = _heap_i[m]
			_heap_i[m] = ti
			c = m
	return top


# ---------------------------------------------------------------- cache

func _cache_path() -> String:
	return "%s/w%d_g%d_v%d.bin" % [CACHE_DIR, world_seed, GRID, CACHE_VERSION]


func save_cache() -> void:
	DirAccess.make_dir_recursive_absolute(ProjectSettings.globalize_path(CACHE_DIR))
	var f := FileAccess.open(_cache_path(), FileAccess.WRITE)
	if f == null:
		return
	f.store_32(CACHE_VERSION)
	f.store_float(float(stats.get("max_acc", 0.0)))
	for arr in [heights, filled, bed, strength, wet]:
		f.store_buffer(arr.to_byte_array())
	var fb := PackedFloat32Array()
	fb.resize(NODE_COUNT * 2)
	for i in NODE_COUNT:
		fb[i * 2] = flow[i].x
		fb[i * 2 + 1] = flow[i].y
	f.store_buffer(fb.to_byte_array())
	f.close()


func load_cache() -> bool:
	var path := _cache_path()
	if not FileAccess.file_exists(path):
		return false
	var f := FileAccess.open(path, FileAccess.READ)
	if f == null:
		return false
	if f.get_32() != CACHE_VERSION:
		return false
	stats["max_acc"] = f.get_float()
	var arrays: Array[PackedFloat32Array] = []
	for k in 5:
		var raw := f.get_buffer(NODE_COUNT * 4)
		if raw.size() != NODE_COUNT * 4:
			return false
		arrays.append(raw.to_float32_array())
	if arrays[0].size() != NODE_COUNT:
		return false
	heights = arrays[0]
	filled = arrays[1]
	bed = arrays[2]
	strength = arrays[3]
	wet = arrays[4]
	var raw2 := f.get_buffer(NODE_COUNT * 8)
	if raw2.size() != NODE_COUNT * 8:
		return false
	var fb := raw2.to_float32_array()
	flow.resize(NODE_COUNT)
	for i in NODE_COUNT:
		flow[i] = Vector2(fb[i * 2], fb[i * 2 + 1])
	f.close()
	return true


# ---------------------------------------------------------------- minimap

## Hill-shaded, hypsometrically tinted overview of the generated world.
func build_minimap_image(size: int) -> Image:
	var img := Image.create_empty(size, size, false, Image.FORMAT_RGB8)
	var step := float(GRID) / float(size)
	for py in size:
		for px in size:
			var gx := clampi(int(px * step), 0, GRID)
			var gz := clampi(int(py * step), 0, GRID)
			var i := gz * NODES + gx
			var h := bed[i]
			var col: Color
			if wet[i] > 0.5:
				var d := clampf((filled[i] - h) / 20.0, 0.0, 1.0)
				col = Color(0.10, 0.32, 0.46).lerp(Color(0.05, 0.16, 0.30), d)
			elif h < 3.0:
				col = Color(0.62, 0.57, 0.42)
			elif h < 250.0:
				col = Color(0.26, 0.40, 0.20).lerp(Color(0.36, 0.40, 0.22), h / 250.0)
			elif h < 800.0:
				col = Color(0.34, 0.36, 0.22).lerp(Color(0.38, 0.34, 0.27), (h - 250.0) / 550.0)
			elif h < 1450.0:
				col = Color(0.38, 0.34, 0.27).lerp(Color(0.52, 0.50, 0.48), (h - 800.0) / 650.0)
			else:
				col = Color(0.52, 0.50, 0.48).lerp(Color(0.93, 0.95, 0.98), clampf((h - 1450.0) / 350.0, 0.0, 1.0))
			# hillshade from the north-west
			var hl := bed[clampi(i - 1, 0, NODE_COUNT - 1)]
			var hr := bed[clampi(i + 1, 0, NODE_COUNT - 1)]
			var shade := clampf(0.85 + (hl - hr) * 0.02, 0.45, 1.35)
			img.set_pixel(px, py, Color(col.r * shade, col.g * shade, col.b * shade))
	return img

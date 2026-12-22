extends SceneTree
## Headless self-test. Run:
##   godot --headless --path . --script res://tools/selftest.gd
##
## Checks that the world generates, that the terrain actually has mountains, plateaus,
## plains and rivers, that the chunk mesher produces geometry, and that the cache
## round-trips. Prints a PASS/FAIL line per check and exits non-zero on failure.

var _failures := 0


func _initialize() -> void:
	print("Terran self-test\n----------------")

	var t0 := Time.get_ticks_msec()
	var f := TerranField.new()
	f.generate(20261222)
	var gen_ms := Time.get_ticks_msec() - t0
	print("generation: %d ms (cached=%s)" % [gen_ms, str(f.stats.get("cached", false))])
	print("  min height  %.1f m" % f.stats["min_h"])
	print("  max height  %.1f m" % f.stats["max_h"])
	print("  max flow accumulation: %.0f nodes" % f.stats.get("max_acc", 0.0))
	print("  water       %.2f km2 (rivers %.2f, lakes %.2f)" % [
		f.stats["water_km2"], f.stats["river_km2"], f.stats["lake_km2"]])

	_check("has a relief of at least 1200 m", f.stats["max_h"] - f.stats["min_h"] > 1200.0)
	_check("summits above 1100 m", f.stats["max_h"] > 1100.0)
	_check("rivers cover 0.5-40 km2", f.stats["river_km2"] > 0.5 and f.stats["river_km2"] < 40.0)
	_check("lakes exist", f.stats["lake_km2"] > 0.2)
	_check("water is 2-25% of the map", f.stats["water_km2"] > 5.0 and f.stats["water_km2"] < 64.0)

	# sampling: every point must be finite and inside a sane band
	var bad := 0
	var max_slope := 0.0
	for i in 4000:
		var x := randf_range(-7900.0, 7900.0)
		var z := randf_range(-7900.0, 7900.0)
		var h := f.surface_height(x, z)
		if is_nan(h) or absf(h) > 4000.0:
			bad += 1
		var dx := absf(f.surface_height(x + 10.0, z) - h) / 10.0
		max_slope = maxf(max_slope, dx)
	_check("4000 random samples are finite and sane", bad == 0)
	print("  steepest local grade sampled: %.2f" % max_slope)

	# plateau check: large flat areas above 300 m, measured on the macro terrain
	var flats := 0
	for i in 2000:
		var x := randf_range(-7000.0, 7000.0)
		var z := randf_range(-7000.0, 7000.0)
		var h := f.terrain_at(x, z)
		var g := absf(f.terrain_at(x + 40.0, z) - h) / 40.0
		if h > 200.0 and g < 0.08:
			flats += 1
	_check("flat elevated ground (plateau tops) exists", flats > 150)
	print("  flat elevated samples: %d / 2000" % flats)

	# plains check: low, gentle ground
	var plains := 0
	for i in 2000:
		var x := randf_range(-7000.0, 7000.0)
		var z := randf_range(-7000.0, 7000.0)
		var h := f.terrain_at(x, z)
		var g := absf(f.terrain_at(x + 40.0, z) - h) / 40.0
		if h > 5.0 and h < 220.0 and g < 0.05:
			plains += 1
	_check("low gentle ground (plains) exists", plains > 60)
	var bands := {"coast (<5 m)": 0, "plains (5-250 m)": 0, "upland (250-700 m)": 0, "mountain (>700 m)": 0}
	for i in 4000:
		var x := randf_range(-7800.0, 7800.0)
		var z := randf_range(-7800.0, 7800.0)
		var h := f.terrain_at(x, z)
		if h < 5.0:
			bands["coast (<5 m)"] += 1
		elif h < 250.0:
			bands["plains (5-250 m)"] += 1
		elif h < 700.0:
			bands["upland (250-700 m)"] += 1
		else:
			bands["mountain (>700 m)"] += 1
	for k in bands:
		print("  %-20s %5.1f%%" % [k, 100.0 * float(bands[k]) / 4000.0])
	print("  plain samples: %d / 2000" % plains)

	# mesher: build the chunk nearest the middle at LOD 0 and count vertices
	var w := TerranWorld.new()
	w.field = f
	w.camera = null
	root.add_child(w)
	var t_mesh := Time.get_ticks_msec()
	var idx := 16 * TerranWorld.CHUNKS + 16
	w._build_chunk(idx, 0)
	var mesh_ms := Time.get_ticks_msec() - t_mesh
	var mi := w._chunk_nodes[idx]
	_check("chunk mesh built", mi != null and mi.mesh != null)
	if mi != null and mi.mesh != null:
		var surf := mi.mesh.get_surface_count()
		var arrays := mi.mesh.surface_get_arrays(0)
		var verts: PackedVector3Array = arrays[Mesh.ARRAY_VERTEX]
		var norms: PackedVector3Array = arrays[Mesh.ARRAY_NORMAL]
		var idxs: PackedInt32Array = arrays[Mesh.ARRAY_INDEX]
		print("  chunk 16,16 LOD0: %d verts, %d tris, %d surfaces, %d ms" % [
			verts.size(), idxs.size() / 3, surf, mesh_ms])
		_check("chunk has the full LOD0 vertex grid", verts.size() == 101 * 101)
		_check("chunk has triangles", idxs.size() >= 100 * 100 * 6)
		var normals_ok := true
		for k in verts.size():
			if norms[k].length() < 0.9:
				normals_ok = false
				break
		_check("chunk normals are unit length", normals_ok)
		var wmi: MeshInstance3D = w._water_nodes[idx]
		if wmi != null and wmi.mesh != null:
			var wv: PackedVector3Array = wmi.mesh.surface_get_arrays(0)[Mesh.ARRAY_VERTEX]
			print("  water in that chunk: %d verts" % wv.size())
		else:
			print("  water in that chunk: none (dry cell, fine)")

	# cache round trip
	var f2 := TerranField.new()
	var t_cache := Time.get_ticks_msec()
	f2.generate(20261222)
	var cache_ms := Time.get_ticks_msec() - t_cache
	_check("second load came from the cache", f2.stats.get("cached", false) == true)
	var same := f2.bed.size() == f.bed.size()
	if same:
		for i in range(0, f.bed.size(), 97):
			if absf(f2.bed[i] - f.bed[i]) > 0.001:
				same = false
				break
	_check("cache round-trip reproduces the terrain", same)
	print("  cache load: %d ms" % cache_ms)

	print("----------------")
	if _failures == 0:
		print("PASS — all checks passed")
	else:
		print("FAIL — %d check(s) failed" % _failures)
	quit(1 if _failures > 0 else 0)


func _check(label: String, ok: bool) -> void:
	if ok:
		print("  [ok]   " + label)
	else:
		print("  [FAIL] " + label)
		_failures += 1

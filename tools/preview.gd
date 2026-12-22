extends SceneTree
## Renders the generated world to a top-down PNG for inspection:
##   godot --headless --path . --script res://tools/preview.gd -- --seed 20261222 --out /tmp/preview.png
func _initialize() -> void:
	var seed_value := 20261222
	var out := "/tmp/preview.png"
	var args := OS.get_cmdline_user_args()
	for i in args.size():
		if args[i] == "--seed" and i + 1 < args.size():
			seed_value = int(args[i + 1])
		if args[i] == "--out" and i + 1 < args.size():
			out = args[i + 1]
	var f := TerranField.new()
	f.generate(seed_value)
	var img := f.build_minimap_image(512)
	img.save_png(out)
	print("wrote ", out, "  seed ", seed_value)
	print("stats: ", f.stats)
	quit()

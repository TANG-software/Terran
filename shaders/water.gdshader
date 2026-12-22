shader_type spatial;
render_mode blend_mix, depth_draw_always, cull_disabled, diffuse_burley, specular_schlick_ggx;
// Water material for rivers, lakes and the ocean.
// Per-vertex COLOR: (depth 0..1, wetness mask, flow speed, -).
// Scene depth is sampled so shorelines fade softly and colour follows real depth.

uniform vec3 deep_color : source_color = vec3(0.016, 0.062, 0.093);
uniform vec3 shallow_color : source_color = vec3(0.11, 0.30, 0.32);
uniform vec3 foam_color : source_color = vec3(0.86, 0.91, 0.93);
uniform float wave_amplitude = 0.0;
uniform float wave_speed = 1.0;
uniform float wave_scale = 1.0;
uniform float flow_strength = 1.0;
uniform float clarity = 1.0;
uniform float opacity = 0.94;

uniform sampler2D depth_texture : hint_depth_texture, filter_nearest;

varying vec3 wpos;
varying vec4 vdata;

float hash21(vec2 p) {
	p = fract(p * vec2(123.34, 456.21));
	p += dot(p, p + 45.32);
	return fract(p.x * p.y);
}

float vnoise(vec2 p) {
	vec2 i = floor(p);
	vec2 f = fract(p);
	f = f * f * (3.0 - 2.0 * f);
	float a = hash21(i);
	float b = hash21(i + vec2(1.0, 0.0));
	float c = hash21(i + vec2(0.0, 1.0));
	float d = hash21(i + vec2(1.0, 1.0));
	return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

void vertex() {
	wpos = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
	vdata = COLOR;
	if (wave_amplitude > 0.001) {
		float t = TIME * wave_speed;
		vec2 q = wpos.xz * 0.010 * wave_scale;
		float w = sin(q.x * 3.1 + t) * 0.5
				+ sin(q.y * 2.3 - t * 0.85) * 0.33
				+ sin((q.x + q.y) * 1.7 + t * 1.25) * 0.22;
		VERTEX.y += w * wave_amplitude;
	}
}

void fragment() {
	// scene depth in view space, so we know how deep this water is
	float raw_depth = texture(depth_texture, SCREEN_UV).r;
	vec4 ndc = vec4(SCREEN_UV * 2.0 - 1.0, raw_depth, 1.0);
	vec4 vpos = INV_PROJECTION_MATRIX * ndc;
	vpos.xyz /= vpos.w;
	float scene_z = -vpos.z;
	float frag_z = -VERTEX.z;
	float depth = clamp(scene_z - frag_z, 0.0, 400.0);
	depth = max(depth, vdata.r * 6.0 * 0.15);

	float speed = 0.25 + vdata.b * 2.2;
	float t = TIME * wave_speed * speed * flow_strength;

	// ripples: two scrolling layers of value noise
	vec2 p = wpos.xz * 0.09;
	float e = 0.6;
	float n0 = vnoise(p + vec2(t * 0.6, t * 0.25)) + 0.5 * vnoise(p * 2.3 - vec2(t * 0.4, 0.0));
	float nx = vnoise((p + vec2(e, 0.0)) + vec2(t * 0.6, t * 0.25)) + 0.5 * vnoise((p + vec2(e, 0.0)) * 2.3 - vec2(t * 0.4, 0.0));
	float nz = vnoise((p + vec2(0.0, e)) + vec2(t * 0.6, t * 0.25)) + 0.5 * vnoise((p + vec2(0.0, e)) * 2.3 - vec2(t * 0.4, 0.0));
	vec3 ripple = vec3(-(nx - n0) / e, 0.0, -(nz - n0) / e) * (0.10 + 0.22 * wave_amplitude);
	vec3 N = normalize(vec3(0.0, 1.0, 0.0) + ripple);
	NORMAL = normalize((VIEW_MATRIX * vec4(N, 0.0)).xyz);

	// colour by depth
	float d = clamp(depth / (5.0 * clarity), 0.0, 1.0);
	vec3 col = mix(shallow_color, deep_color, d);

	// shoreline foam
	float foam = (1.0 - smoothstep(0.0, 1.1, depth)) * 0.55;
	foam *= 0.55 + 0.45 * vnoise(wpos.xz * 1.7 + vec2(t * 0.5, 0.0));
	col = mix(col, foam_color, clamp(foam, 0.0, 1.0));

	ALBEDO = col;
	ALPHA = clamp(mix(0.62, opacity, d) + foam * 0.5, 0.0, 1.0);
	ROUGHNESS = 0.045;
	SPECULAR = 0.62;
	METALLIC = 0.0;
	// fresnel-ish edge darkening, keeps far water from washing out
	AO = clamp(1.0 - foam * 0.3, 0.6, 1.0);
}

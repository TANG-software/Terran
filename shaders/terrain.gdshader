shader_type spatial;
render_mode cull_disabled, diffuse_burley, specular_schlick_ggx;
// Terrain material: blends sand / grass / scree / rock / snow by altitude and slope,
// adds strata banding on cliffs, procedural bump detail and wet banks near water.
// Per-vertex COLOR carries (wetness, river strength, -, -) from TerranWorld.

uniform vec3 sand_color : source_color = vec3(0.66, 0.60, 0.45);
uniform vec3 grass_color : source_color = vec3(0.23, 0.32, 0.14);
uniform vec3 dry_grass_color : source_color = vec3(0.41, 0.38, 0.21);
uniform vec3 rock_color : source_color = vec3(0.33, 0.30, 0.27);
uniform vec3 scree_color : source_color = vec3(0.43, 0.41, 0.38);
uniform vec3 snow_color : source_color = vec3(0.93, 0.95, 0.98);
uniform float snow_line = 1330.0;
uniform float snow_fade = 420.0;
uniform float strata_scale = 0.55;
uniform float bump_strength = 1.4;
uniform float detail_scale = 0.055;

varying vec3 wpos;
varying vec3 wnormal;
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

float fbm3(vec2 p) {
	float s = 0.0;
	float a = 0.5;
	for (int i = 0; i < 3; i++) {
		s += a * vnoise(p);
		p *= 2.07;
		a *= 0.5;
	}
	return s;
}

void vertex() {
	wpos = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
	wnormal = normalize((MODEL_MATRIX * vec4(NORMAL, 0.0)).xyz);
	vdata = COLOR;
}

void fragment() {
	float h = wpos.y;
	vec2 p = wpos.xz;
	float slope = 1.0 - clamp(wnormal.y, 0.0, 1.0);
	float wet = clamp(vdata.r, 0.0, 1.0);
	float river = clamp(vdata.g, 0.0, 1.0);

	float macro = fbm3(p * 0.0035);
	float mid = fbm3(p * detail_scale);
	float fine = vnoise(p * 0.62);
	float grain = vnoise(p * 3.1);

	// --- base palette -------------------------------------------------------
	vec3 grass = mix(grass_color, dry_grass_color, smoothstep(0.34, 0.72, macro + mid * 0.22));
	grass = mix(grass, grass * vec3(0.80, 1.05, 0.78), river * 0.6);
	grass *= 0.90 + 0.20 * mid;

	vec3 col = grass;

	// --- scree on high, moderately flat ground ------------------------------
	float scree = smoothstep(620.0, 1080.0, h) * (1.0 - smoothstep(0.30, 0.58, slope)) * 0.85;
	col = mix(col, scree_color * (0.86 + 0.28 * mid), scree);

	// --- rock on steep ground ----------------------------------------------
	float rock = smoothstep(0.26, 0.56, slope + (mid - 0.5) * 0.14);
	col = mix(col, rock_color * (0.85 + 0.30 * mid), rock);
	float strata = sin(h * strata_scale + mid * 7.0) * 0.5 + 0.5;
	col = mix(col, col * (0.76 + 0.38 * strata), rock * 0.55);

	// --- snow: high, and only where it can settle ---------------------------
	float snow = smoothstep(snow_line, snow_line + snow_fade, h + (macro - 0.5) * 460.0);
	snow *= smoothstep(0.62, 0.28, slope);
	col = mix(col, snow_color, snow);

	// --- beach and river silt ----------------------------------------------
	float sand = smoothstep(7.0, 0.8, h) * (1.0 - smoothstep(0.20, 0.40, slope));
	col = mix(col, sand_color * (0.9 + 0.2 * grain), sand);
	col = mix(col, sand_color * 0.82, river * (1.0 - rock) * 0.25);

	// --- wet ground near water ---------------------------------------------
	col *= mix(1.0, 0.52, wet);
	col *= 0.94 + 0.12 * grain;

	ALBEDO = col;

	// --- roughness / specular ----------------------------------------------
	float rough = mix(0.92, 0.84, rock);
	rough = mix(rough, 0.55, snow);
	ROUGHNESS = mix(rough, 0.16, wet);
	SPECULAR = 0.42;
	METALLIC = 0.0;
	AO = clamp(1.0 - slope * 0.30 - wet * 0.10, 0.55, 1.0);

	// --- procedural bump ----------------------------------------------------
	float e = 1.2;
	float s1 = 0.075;
	float b0 = fbm3(p * s1) + 0.45 * vnoise(p * 0.55);
	float bx = fbm3((p + vec2(e, 0.0)) * s1) + 0.45 * vnoise((p + vec2(e, 0.0)) * 0.55);
	float bz = fbm3((p + vec2(0.0, e)) * s1) + 0.45 * vnoise((p + vec2(0.0, e)) * 0.55);
	vec3 bump = vec3(-(bx - b0) / e, 0.0, -(bz - b0) / e) * bump_strength;
	bump *= (1.0 - wet * 0.85) * (0.55 + 0.75 * rock + 0.5 * snow);
	vec3 N = normalize(wnormal + bump);
	NORMAL = normalize((VIEW_MATRIX * vec4(N, 0.0)).xyz);
}

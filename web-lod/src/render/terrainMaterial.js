// Terrain shading: PBR base from MeshStandardMaterial, with a procedural
// biome blend (grass / dirt / rock / snow) injected into the shader.

import * as THREE from 'three';

export function createTerrainMaterial(textures, opts = {}) {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.94,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });

  const uniforms = {
    tGrass: { value: textures.grass },
    tRock: { value: textures.rock },
    tSnow: { value: textures.snow },
    tDirt: { value: textures.dirt },
    tMacro: { value: textures.macro },
    uSnowLine: { value: opts.snowLine ?? 1500.0 },
    uTint: { value: new THREE.Color(1, 1, 1) },
  };
  mat.userData.uniforms = uniforms;

  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vWorldPos;
varying vec3 vWorldNormal;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;
vWorldNormal = normalize(mat3(modelMatrix) * normal);`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
uniform sampler2D tGrass;
uniform sampler2D tRock;
uniform sampler2D tSnow;
uniform sampler2D tDirt;
uniform sampler2D tMacro;
uniform float uSnowLine;
uniform vec3 uTint;`
      )
      .replace(
        '#include <map_fragment>',
        `
vec3 wN = normalize(vWorldNormal);
float jitter = (texture2D(tMacro, vWorldPos.xz * 0.021).r - 0.5) * 0.16;
float slope = 1.0 - clamp(wN.y, 0.0, 1.0) + jitter;
vec3 wp = vWorldPos;
vec3 macro = texture2D(tMacro, wp.xz * 0.00035).rgb;
vec3 macro2 = texture2D(tMacro, wp.xz * 0.0042).rgb;

// triplanar weights: how much each axis-aligned plane faces the viewer
vec3 tw = pow(abs(wN), vec3(4.0));
tw /= (tw.x + tw.y + tw.z + 0.0001);
float side = clamp(tw.x + tw.z, 0.0, 1.0);

float s1 = 0.075;
float s2 = 0.31;

// rotate the fine layer so its grid does not line up with the coarse one
mat2 rot = mat2(0.8, -0.6, 0.6, 0.8);
vec2 pA = wp.xz * s1;
vec2 pB = (wp.xz * rot) * s2;

vec3 cRock = texture2D(tRock, wp.zy * s1).rgb * tw.x
           + texture2D(tRock, wp.xz * s1).rgb * tw.y
           + texture2D(tRock, wp.xy * s1).rgb * tw.z;
cRock = mix(cRock, texture2D(tRock, pB * 1.3).rgb, 0.35);

vec3 cGrass = mix(texture2D(tGrass, pA).rgb, texture2D(tGrass, pB).rgb, 0.42);
cGrass = mix(cGrass, texture2D(tGrass, wp.zy * s1).rgb, side * 0.5);

vec3 cDirt = mix(texture2D(tDirt, pA * 1.2).rgb, texture2D(tDirt, wp.zy * s1 * 1.2).rgb, side * 0.7);
vec3 cSnow = mix(texture2D(tSnow, pA * 0.8).rgb, texture2D(tSnow, wp.zy * s1 * 0.8).rgb, side * 0.7);
cSnow = mix(cSnow, texture2D(tSnow, pB * 0.6).rgb, 0.35);

float hh = wp.y + (macro.r - 0.5) * 300.0;
float snowBlend = smoothstep(uSnowLine, uSnowLine + 420.0, hh) * smoothstep(0.92, 0.34, slope);
float rockBlend = smoothstep(0.22, 0.74, slope + (macro.g - 0.5) * 0.34);
rockBlend = max(rockBlend, smoothstep(760.0, 1180.0, hh + (macro2.r - 0.5) * 200.0) * 0.88);
float bankBlend = smoothstep(70.0, 8.0, wp.y) * 0.45;

vec3 col = cGrass * (0.66 + 0.62 * macro2.g) * (0.80 + 0.35 * macro.b);
col = mix(col, cDirt, bankBlend);
col = mix(col, cRock, rockBlend);
col = mix(col, cSnow, snowBlend);

// a touch of saturation, otherwise the PBR + haze reads washed out
float lum = dot(col, vec3(0.299, 0.587, 0.114));
col = mix(vec3(lum), col, 1.18);

diffuseColor.rgb *= col * 1.32 * uTint;
`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
roughnessFactor = mix(roughnessFactor, 0.52, snowBlend);
roughnessFactor = mix(roughnessFactor, 0.97, rockBlend * 0.7);
`
      );
  };

  mat.customProgramCacheKey = () => 'terran-terrain-v1';
  return mat;
}

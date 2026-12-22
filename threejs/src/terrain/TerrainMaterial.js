// Height + slope + curvature driven surface blending injected into three's PBR
// material, so we keep real shadows, fog and tone mapping for free.

import * as THREE from 'three';

export function createTerrainMaterial(textures, bakeTexture, opts = {}) {
  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.95,
    metalness: 0.0,
    dithering: true,
    fog: true,
  });

  const uniforms = {
    uGrass: { value: textures.grass },
    uRock: { value: textures.rock },
    uSnow: { value: textures.snow },
    uSand: { value: textures.sand },
    uDirt: { value: textures.dirt },
    uNormalA: { value: textures.normalA },
    uNormalB: { value: textures.normalB },
    uNoise: { value: textures.noiseTex },
    uBake: { value: bakeTexture },
    uSnowLine: { value: opts.snowLine ?? 1500 },
    uWaterRef: { value: opts.waterLevel ?? 0 },
    uAOStrength: { value: opts.aoStrength ?? 1.0 },
    uSunMaskStrength: { value: opts.sunMaskStrength ?? 0.92 },
    uWorldSize: { value: opts.worldSize ?? 16384 },
    uMinH: { value: opts.minH ?? 0 },
    uMaxH: { value: opts.maxH ?? 2000 },
    uTreeLine: { value: opts.treeLine ?? 1250 },
    uTexScale: { value: opts.texScale ?? 1.0 },
  };
  material.userData.uniforms = uniforms;

  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         varying vec3 vWPos;
         varying vec3 vWNrm;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
         vWNrm = normalize(mat3(modelMatrix) * objectNormal);`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         varying vec3 vWPos;
         varying vec3 vWNrm;
         uniform sampler2D uGrass, uRock, uSnow, uSand, uDirt;
         uniform sampler2D uNormalA, uNormalB, uNoise, uBake;
         uniform float uSnowLine, uWaterRef, uAOStrength, uSunMaskStrength, uWorldSize, uTexScale, uMinH, uMaxH, uTreeLine;
         float gRockAmt; float gSnowAmt; float gSandAmt; float gWet;`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
         {
           vec3 wN = normalize(vWNrm);
           float slope = 1.0 - clamp(wN.y, 0.0, 1.0);
           float hgt = vWPos.y;

           float n1 = texture2D(uNoise, vWPos.xz * 0.00055).r;   // ~1.8 km features
           float n2 = texture2D(uNoise, vWPos.xz * 0.0042).r;    // ~240 m features
           float n3 = texture2D(uNoise, vWPos.xz * 0.021).r;     // ~48 m features

           vec2 buv = (vWPos.xz + uWorldSize * 0.5) / uWorldSize;
           vec4 bk = texture2D(uBake, buv);
           float wenc = bk.a * 255.0;
           float waterH = wenc < 1.0 ? -9999.0 : mix(uMinH, uMaxH, (wenc - 1.0) / 254.0);
           float rel = hgt - waterH;

           float snowLine = uSnowLine + (n1 - 0.5) * 320.0 + (n2 - 0.5) * 90.0;
           float snowAmt = smoothstep(snowLine - 40.0, snowLine + 340.0, hgt);
           snowAmt *= smoothstep(0.74, 0.28, slope);
           snowAmt = clamp(snowAmt + smoothstep(0.35, 0.72, slope) * smoothstep(snowLine + 380.0, snowLine + 900.0, hgt) * 0.85, 0.0, 1.0);
           snowAmt *= 0.75 + 0.25 * n3;

           float rockAmt = smoothstep(0.20, 0.44, slope + (n2 - 0.5) * 0.20);
           rockAmt = clamp(rockAmt + smoothstep(0.55, 0.9, n1) * smoothstep(0.1, 0.35, slope) * 0.35, 0.0, 1.0);
           float bare = smoothstep(uTreeLine + 120.0, uTreeLine + 760.0, hgt + (n2 - 0.5) * 300.0);
           rockAmt = clamp(max(rockAmt, bare * 0.85), 0.0, 1.0);

           float sandAmt = 1.0 - smoothstep(0.6, 9.0, rel);
           sandAmt *= smoothstep(0.30, 0.06, slope);
           gWet = 1.0 - smoothstep(0.0, 4.5, rel);

           vec3 grassC = texture2D(uGrass, vWPos.xz * 0.030 * uTexScale).rgb;
           vec3 grassC2 = texture2D(uGrass, vWPos.xz * 0.0085 * uTexScale).rgb;
           vec3 dirtC = texture2D(uDirt, vWPos.xz * 0.018 * uTexScale).rgb;
           vec3 rockC = texture2D(uRock, vWPos.xz * 0.052 * uTexScale).rgb * 0.85
                      + texture2D(uRock, vWPos.xz * 0.0095 * uTexScale).rgb * 0.35;
           vec3 sandC = texture2D(uSand, vWPos.xz * 0.045 * uTexScale).rgb;
           vec3 snowC = texture2D(uSnow, vWPos.xz * 0.020 * uTexScale).rgb;

           vec3 albedo = mix(grassC, grassC2, 0.35);
           albedo = mix(albedo, dirtC, smoothstep(0.42, 0.78, n2) * 0.55);
           albedo = mix(albedo, rockC, rockAmt);
           albedo = mix(albedo, sandC, sandAmt * 0.92);
           albedo = mix(albedo, snowC, snowAmt);

           // large-scale dry / lush patches
           albedo *= mix(vec3(1.0), vec3(1.14, 1.03, 0.80), smoothstep(0.48, 0.86, n1));
           albedo *= mix(vec3(1.0), vec3(0.86, 0.95, 1.04), smoothstep(0.52, 0.14, n1));
           albedo *= mix(vec3(1.0), vec3(1.06, 1.0, 0.92), smoothstep(0.40, 0.70, n2) * 0.6);
           // altitude tint: cooler and drier up high, lush down low
           albedo *= mix(vec3(1.04, 1.0, 0.90), vec3(0.90, 0.94, 1.02), smoothstep(400.0, 1900.0, hgt));
           // wet ground darkens
           albedo *= mix(1.0, 0.62, gWet * 0.8);

           float ao = mix(1.0, bk.g, uAOStrength);
           float sunMask = mix(1.0, bk.r, uSunMaskStrength);

           gRockAmt = rockAmt;
           gSnowAmt = snowAmt;
           gSandAmt = sandAmt;

           diffuseColor.rgb *= albedo * ao * sunMask;
         }`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
         roughnessFactor = mix(0.96, 0.74, gRockAmt);
         roughnessFactor = mix(roughnessFactor, 0.48, gSnowAmt);
         roughnessFactor = mix(roughnessFactor, 0.42, gSandAmt * 0.7);
         roughnessFactor = mix(roughnessFactor, 0.22, gWet * 0.85);
         roughnessFactor = clamp(roughnessFactor, 0.05, 1.0);`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
         {
           vec3 nW = normalize(vWNrm);
           vec3 ref = abs(nW.y) < 0.95 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
           vec3 tW = normalize(cross(nW, ref));
           vec3 bW = cross(nW, tW);
           vec3 d1 = texture2D(uNormalA, vWPos.xz * 0.020 * uTexScale).xyz * 2.0 - 1.0;
           vec3 d2 = texture2D(uNormalB, vWPos.xz * 0.115 * uTexScale).xyz * 2.0 - 1.0;
           float detail = mix(0.55, 1.0, gRockAmt);
           float camDist = length(vWPos - cameraPosition);
           float detailFade = 1.0 - smoothstep(600.0, 4200.0, camDist);
           vec3 pert = (tW * (d1.x + d2.x * 0.65) + bW * (d1.y + d2.y * 0.65)) * 0.6 * detail * detailFade;
           vec3 finalN = normalize(nW + pert);
           normal = normalize((viewMatrix * vec4(finalN, 0.0)).xyz);
         }`
      );
  };

  material.customProgramCacheKey = () => 'terran-terrain-v1';
  return material;
}

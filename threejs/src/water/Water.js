// Rivers and lakes built straight from the hydrology pass, shaded with a
// custom fresnel / ripple water shader.

import * as THREE from 'three';

export function buildWaterGeometry(hf) {
  const h = hf.hydro;
  if (!h) return null;
  const NC = h.NC;
  const cell = h.cellSize;
  const half = hf.half;

  const positions = [];
  const uvs = [];
  const flows = [];
  const indices = [];
  let vcount = 0;
  let along = 0;

  const pushQuad = (cx, cz, y, ax, az, fx, fz, hw, hl, v) => {
    // ax/az: across direction, fx/fz: flow direction
    const c0x = cx - ax * hw - fx * hl;
    const c0z = cz - az * hw - fz * hl;
    const c1x = cx + ax * hw - fx * hl;
    const c1z = cz + az * hw - fz * hl;
    const c2x = cx + ax * hw + fx * hl;
    const c2z = cz + az * hw + fz * hl;
    const c3x = cx - ax * hw + fx * hl;
    const c3z = cz - az * hw + fz * hl;
    positions.push(c0x, y, c0z, c1x, y, c1z, c2x, y, c2z, c3x, y, c3z);
    uvs.push(0, v, 1, v, 1, v + 0.4, 0, v + 0.4);
    flows.push(fx, fz, fx, fz, fx, fz, fx, fz);
    indices.push(vcount, vcount + 2, vcount + 1, vcount, vcount + 3, vcount + 2);
    vcount += 4;
  };

  // ---- rivers -----------------------------------------------------------
  for (let j = 1; j < NC - 1; j++) {
    for (let i = 1; i < NC - 1; i++) {
      const c = j * NC + i;
      const w = h.water[c];
      if (w < -1e8 || h.lake[c]) continue;
      const a = h.accum[c];
      if (a < 260) continue;
      if (a < 9000 && ((i + j) & 1)) continue; // thin out small tributaries
      let fx = h.flowX[c];
      let fz = h.flowZ[c];
      const len = Math.hypot(fx, fz);
      if (len < 1e-3) continue;
      fx /= len;
      fz /= len;
      const ax = -fz;
      const az = fx;
      const wm = h.widthM[c] || 6;
      const hw = Math.max(9, wm * 0.75);
      const hl = cell * 1.25;
      const cx = -half + i * cell;
      const cz = -half + j * cell;
      along += cell * 0.004;
      pushQuad(cx, cz, w, ax, az, fx, fz, hw, hl, along);
    }
  }

  // ---- lakes (coarser blocks, they are flat) ----------------------------
  const LS = 4;
  for (let jb = 0; jb + LS <= NC; jb += LS) {
    for (let ib = 0; ib + LS <= NC; ib += LS) {
      let n = 0;
      let wsum = 0;
      for (let jj = 0; jj < LS; jj++) {
        for (let ii = 0; ii < LS; ii++) {
          const c = (jb + jj) * NC + (ib + ii);
          if (h.lake[c]) {
            n++;
            wsum += h.water[c];
          }
        }
      }
      if (n < LS * LS * 0.55) continue;
      const level = wsum / n;
      const cx = -half + (ib + LS / 2) * cell;
      const cz = -half + (jb + LS / 2) * cell;
      const hs = (LS * cell) / 2 + 1.5;
      pushQuad(cx, cz, level, 1, 0, 0, 1, hs, hs, along);
    }
  }

  if (!positions.length) return null;

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aFlow', new THREE.Float32BufferAttribute(flows, 2));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

const vert = /* glsl */ `
  attribute vec2 aFlow;
  varying vec2 vUv;
  varying vec2 vFlow;
  varying vec3 vWorld;
  varying float vDist;
  uniform float uTime;
  void main() {
    vUv = uv;
    vFlow = aFlow;
    vec3 p = position;
    float wave = sin(p.x * 0.06 + uTime * 1.1) * 0.09 + sin(p.z * 0.045 - uTime * 0.9) * 0.07;
    p.y += wave;
    vec4 wp = modelMatrix * vec4(p, 1.0);
    vWorld = wp.xyz;
    vec4 mv = viewMatrix * wp;
    vDist = -mv.z;
    gl_Position = projectionMatrix * mv;
  }
`;

const frag = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  varying vec2 vFlow;
  varying vec3 vWorld;
  varying float vDist;

  uniform float uTime;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uSkyColor;
  uniform vec3 uHorizonColor;
  uniform vec3 uDeepColor;
  uniform vec3 uShallowColor;
  uniform vec3 uFogColor;
  uniform float uFogDensity;
  uniform float uFresnelMax;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
  }
  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash(i);
    float b = hash(i + vec2(1.0, 0.0));
    float c = hash(i + vec2(0.0, 1.0));
    float d = hash(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  void main() {
    vec2 flow = normalize(vFlow + 1e-4);
    float along = dot(vWorld.xz, flow);
    float across = dot(vWorld.xz, vec2(-flow.y, flow.x));

    vec2 p = vec2(across * 0.09, along * 0.05 - uTime * 0.55);
    float n1 = vnoise(p * 1.6);
    float n2 = vnoise(p * 4.3 + 11.0);
    float n3 = vnoise(p * 9.1 - 5.0);
    vec3 nrm = normalize(vec3(
      (n1 - 0.5) * 0.32 + (n2 - 0.5) * 0.16 + (n3 - 0.5) * 0.07,
      1.0,
      (n2 - 0.5) * 0.30 + (n3 - 0.5) * 0.10
    ));
    // fade ripple detail with distance so it does not alias into sparkle
    float detailFade = 1.0 - smoothstep(120.0, 1600.0, vDist);
    nrm = normalize(mix(vec3(0.0, 1.0, 0.0), nrm, 0.25 + 0.75 * detailFade));

    vec3 viewDir = normalize(cameraPosition - vWorld);
    float fres = pow(1.0 - clamp(dot(viewDir, nrm), 0.0, 1.0), 3.2);
    fres = mix(0.03, uFresnelMax, fres);

    vec3 refl = normalize(reflect(-viewDir, nrm));
    float skyMix = clamp(refl.y * 1.6 + 0.25, 0.0, 1.0);
    vec3 skyRefl = mix(uHorizonColor, uSkyColor, skyMix);

    vec3 halfV = normalize(uSunDir + viewDir);
    float spec = pow(max(dot(nrm, halfV), 0.0), 220.0) * 1.15 * detailFade;
    float glint = pow(max(dot(nrm, halfV), 0.0), 24.0) * 0.06;

    vec3 body = mix(uDeepColor, uShallowColor, 0.45 + 0.55 * n1);
    vec3 col = mix(body, skyRefl, fres);
    col += uSunColor * (spec + glint);

    float alpha = mix(0.80, 0.97, fres);

    float fog = 1.0 - exp(-uFogDensity * uFogDensity * vDist * vDist);
    fog = clamp(fog, 0.0, 1.0);
    col = mix(col, uFogColor, fog);
    alpha = mix(alpha, 1.0, fog);

    gl_FragColor = vec4(col, alpha);
  }
`;

export function createWaterMaterial(opts = {}) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0.4, 0.7, 0.3).normalize() },
      uSunColor: { value: new THREE.Color(1.0, 0.95, 0.85) },
      uSkyColor: { value: new THREE.Color(0.22, 0.38, 0.62) },
      uHorizonColor: { value: new THREE.Color(0.62, 0.72, 0.86) },
      uDeepColor: { value: new THREE.Color(0.02, 0.07, 0.10) },
      uShallowColor: { value: new THREE.Color(0.06, 0.20, 0.22) },
      uFogColor: { value: new THREE.Color(0.62, 0.72, 0.86) },
      uFogDensity: { value: opts.fogDensity ?? 0.00007 },
      uFresnelMax: { value: opts.fresnelMax ?? 0.9 },
    },
    vertexShader: vert,
    fragmentShader: frag,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
  });
}

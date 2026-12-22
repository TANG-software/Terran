// Sky dome, sun light rig and atmosphere colours driven by time of day.

import * as THREE from 'three';

const VERT = `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_Position.z = gl_Position.w; // always on the far plane
}
`;

const FRAG = `
precision highp float;
varying vec3 vDir;
uniform vec3 uSunDir;
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uGround;
uniform vec3 uSunColor;
uniform float uTime;
uniform float uCloud;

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

float fbm2(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 5; i++) {
    s += a * vnoise(p);
    p *= 2.03;
    a *= 0.5;
  }
  return s;
}

void main() {
  vec3 d = normalize(vDir);
  float y = d.y;

  float t = pow(clamp(y, 0.0, 1.0), 0.42);
  vec3 col = mix(uHorizon, uZenith, t);

  float sd = max(dot(d, normalize(uSunDir)), 0.0);
  col += uSunColor * pow(sd, 1200.0) * 12.0;
  col += uSunColor * pow(sd, 32.0) * 0.28;
  col += uSunColor * pow(sd, 5.0) * 0.07;

  float haze = pow(1.0 - clamp(abs(y) * 3.2, 0.0, 1.0), 3.0);
  col = mix(col, uHorizon * 1.12, haze * 0.55);

  if (y > 0.015 && uCloud > 0.001) {
    vec2 cuv = d.xz / max(y, 0.02);
    cuv = cuv * 0.35 + vec2(uTime * 0.0035, uTime * 0.0012);
    float base = fbm2(cuv * 1.6);
    float detail = fbm2(cuv * 5.0 + 13.0);
    float mask = smoothstep(0.52, 0.86, base * 0.75 + detail * 0.35);
    mask *= smoothstep(0.015, 0.22, y) * uCloud;
    float lit = clamp(dot(d, normalize(uSunDir)) * 0.5 + 0.62, 0.0, 1.0);
    vec3 cloudCol = mix(vec3(0.42, 0.46, 0.55), vec3(1.02, 1.0, 0.98), lit);
    cloudCol = mix(cloudCol, uSunColor * 1.1, pow(max(dot(d, normalize(uSunDir)), 0.0), 4.0) * 0.35);
    col = mix(col, cloudCol, mask * 0.9);
  }

  col = mix(col, uGround, smoothstep(0.0, -0.09, y));
  col += (hash21(gl_FragCoord.xy + uTime) - 0.5) * 0.006;

  gl_FragColor = vec4(col, 1.0);
}
`;

function lerpColor(a, b, t) {
  return new THREE.Color(
    a.r + (b.r - a.r) * t,
    a.g + (b.g - a.g) * t,
    a.b + (b.b - a.b) * t
  );
}

const PALETTE = {
  day: {
    zenith: new THREE.Color(0x2f6fc4),
    horizon: new THREE.Color(0xbcd7f2),
    ground: new THREE.Color(0x8fa3b8),
    sun: new THREE.Color(0xfff3dc),
  },
  dusk: {
    zenith: new THREE.Color(0x22355f),
    horizon: new THREE.Color(0xf09a5c),
    ground: new THREE.Color(0x6b5a52),
    sun: new THREE.Color(0xffb070),
  },
  night: {
    zenith: new THREE.Color(0x050a18),
    horizon: new THREE.Color(0x111d33),
    ground: new THREE.Color(0x0a0f18),
    sun: new THREE.Color(0x2a3b5c),
  },
};

export class Sky {
  constructor(scene, opts = {}) {
    this.scene = scene;
    this.hour = opts.hour ?? 9.5;
    this.sunDir = new THREE.Vector3(0.4, 0.7, 0.3).normalize();

    const geo = new THREE.SphereGeometry(5000, 48, 32);
    this.uniforms = {
      uSunDir: { value: this.sunDir.clone() },
      uZenith: { value: new THREE.Color() },
      uHorizon: { value: new THREE.Color() },
      uGround: { value: new THREE.Color() },
      uSunColor: { value: new THREE.Color() },
      uTime: { value: 0 },
      uCloud: { value: 0.55 },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: VERT,
      fragmentShader: FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: true,
      fog: false,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1000;
    this.mesh.name = 'sky';
    scene.add(this.mesh);

    this.sun = new THREE.DirectionalLight(0xffffff, 2.4);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.camera.near = 10;
    this.sun.shadow.camera.far = 9000;
    const s = 2200;
    this.sun.shadow.camera.left = -s;
    this.sun.shadow.camera.right = s;
    this.sun.shadow.camera.top = s;
    this.sun.shadow.camera.bottom = -s;
    this.sun.shadow.bias = -0.0008;
    this.sun.shadow.normalBias = 2.5;
    scene.add(this.sun);
    scene.add(this.sun.target);

    this.hemi = new THREE.HemisphereLight(0xbdd6f0, 0x3a3226, 0.65);
    scene.add(this.hemi);

    this.fogDensity = 0.00014;
    scene.fog = new THREE.FogExp2(0xbcd7f2, this.fogDensity);

    this.horizonColor = new THREE.Color();
    this.setHour(this.hour);
  }

  setHour(hour) {
    this.hour = ((hour % 24) + 24) % 24;
    const t = ((this.hour - 6) / 12) * Math.PI;
    const elev = Math.sin(t);
    const azim = Math.cos(t);
    this.sunDir.set(azim * 0.95, elev, 0.32 + azim * 0.18).normalize();

    const dayW = THREE.MathUtils.smoothstep(elev, 0.06, 0.42);
    const duskW = THREE.MathUtils.smoothstep(elev, -0.22, 0.12);
    const nightW = 1 - duskW;

    const z = lerpColor(PALETTE.night.zenith, PALETTE.dusk.zenith, duskW);
    const hz = lerpColor(PALETTE.night.horizon, PALETTE.dusk.horizon, duskW);
    const gr = lerpColor(PALETTE.night.ground, PALETTE.dusk.ground, duskW);
    const sc = lerpColor(PALETTE.night.sun, PALETTE.dusk.sun, duskW);

    this.uniforms.uZenith.value.copy(lerpColor(z, PALETTE.day.zenith, dayW));
    this.uniforms.uHorizon.value.copy(lerpColor(hz, PALETTE.day.horizon, dayW));
    const groundCol = lerpColor(gr, PALETTE.day.ground, dayW);
    this.uniforms.uGround.value.copy(groundCol).lerp(this.uniforms.uHorizon.value, 0.75);
    this.uniforms.uSunColor.value.copy(lerpColor(sc, PALETTE.day.sun, dayW));
    this.uniforms.uSunDir.value.copy(this.sunDir);

    const sunUp = Math.max(0, elev);
    this.sun.intensity = 0.12 + 2.9 * Math.pow(sunUp, 0.75);
    this.sun.color.copy(lerpColor(PALETTE.dusk.sun, PALETTE.day.sun, dayW));
    this.hemi.intensity = 0.16 + 0.62 * sunUp;

    this.horizonColor.copy(this.uniforms.uHorizon.value);
    if (this.scene.fog) this.scene.fog.color.copy(this.horizonColor);
    this.scene.background = null;
  }

  setFog(density) {
    this.fogDensity = density;
    if (this.scene.fog) this.scene.fog.density = density;
  }

  setClouds(v) {
    this.uniforms.uCloud.value = v;
  }

  update(dt, camera) {
    this.uniforms.uTime.value += dt;
    this.mesh.position.copy(camera.position);

    // keep the shadow frustum around the viewer
    const d = 1600;
    this.sun.position.copy(camera.position).addScaledVector(this.sunDir, 4000);
    this.sun.target.position.copy(camera.position);
    this.sun.target.updateMatrixWorld();
    this.sun.shadow.camera.left = -d;
    this.sun.shadow.camera.right = d;
    this.sun.shadow.camera.top = d;
    this.sun.shadow.camera.bottom = -d;
    this.sun.shadow.camera.updateProjectionMatrix();
  }
}

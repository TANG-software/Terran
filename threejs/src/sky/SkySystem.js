// Physical sky (three's atmospheric scattering shader) + drifting cloud dome +
// sun light + image based lighting baked from the sky itself.

import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';

const cloudVert = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
  }
`;

const cloudFrag = /* glsl */ `
  precision highp float;
  varying vec3 vDir;
  uniform float uTime;
  uniform vec3 uSunDir;
  uniform vec3 uLit;
  uniform vec3 uShadow;
  uniform float uCoverage;
  uniform float uOpacity;

  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
  float vnoise(vec2 p) {
    vec2 i = floor(p); vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash(i), b = hash(i + vec2(1.0, 0.0)), c = hash(i + vec2(0.0, 1.0)), d = hash(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }
  float fbm(vec2 p) {
    float s = 0.0, a = 0.5;
    for (int i = 0; i < 5; i++) { s += a * vnoise(p); p *= 2.03; a *= 0.5; }
    return s;
  }

  void main() {
    vec3 d = normalize(vDir);
    if (d.y < 0.015) discard;
    vec2 uv = d.xz / (d.y + 0.16) * 0.55;
    vec2 drift = vec2(uTime * 0.0045, uTime * 0.0022);
    float f = fbm(uv * 1.6 + drift);
    f = f * 0.62 + fbm(uv * 4.1 - drift * 1.7) * 0.38;
    float cover = smoothstep(uCoverage, uCoverage + 0.30, f);
    cover *= smoothstep(0.01, 0.16, d.y);
    if (cover <= 0.001) discard;

    float shade = fbm(uv * 3.0 + uSunDir.xz * 2.0);
    vec3 col = mix(uShadow, uLit, smoothstep(0.25, 0.75, shade));
    float sun = pow(max(dot(d, normalize(uSunDir)), 0.0), 8.0);
    col += uLit * sun * 0.55;
    float horizonFade = smoothstep(0.02, 0.35, d.y);
    gl_FragColor = vec4(col, cover * uOpacity * mix(0.55, 1.0, horizonFade));
  }
`;

export class SkySystem {
  constructor(renderer, scene) {
    this.renderer = renderer;
    this.scene = scene;

    this.sky = new Sky();
    this.sky.scale.setScalar(450000);
    this.sky.material.depthWrite = false;
    this.sky.material.side = THREE.BackSide;
    scene.add(this.sky);

    const u = this.sky.material.uniforms;
    u.turbidity.value = 2.6;
    u.rayleigh.value = 1.15;
    u.mieCoefficient.value = 0.005;
    u.mieDirectionalG.value = 0.82;

    this.cloudUniforms = {
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uLit: { value: new THREE.Color(1.0, 0.98, 0.94) },
      uShadow: { value: new THREE.Color(0.45, 0.5, 0.6) },
      uCoverage: { value: 0.40 },
      uOpacity: { value: 1.0 },
    };
    this.clouds = new THREE.Mesh(
      new THREE.SphereGeometry(42000, 48, 24),
      new THREE.ShaderMaterial({
        uniforms: this.cloudUniforms,
        vertexShader: cloudVert,
        fragmentShader: cloudFrag,
        transparent: true,
        depthWrite: false,
        side: THREE.BackSide,
        fog: false,
      })
    );
    this.clouds.frustumCulled = false;
    this.clouds.renderOrder = 1;
    scene.add(this.clouds);

    this.sunDir = new THREE.Vector3(0.4, 0.6, 0.3).normalize();
    this.sunLight = new THREE.DirectionalLight(0xffffff, 3.0);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.bias = -0.0008;
    this.sunLight.shadow.normalBias = 1.2;
    this.sunLight.shadow.camera.near = 1;
    this.sunLight.shadow.camera.far = 12000;
    this.setShadowExtent(2200);
    scene.add(this.sunLight);
    scene.add(this.sunLight.target);

    this.hemi = new THREE.HemisphereLight(0x9fc0e8, 0x3b3226, 0.55);
    scene.add(this.hemi);

    this.fogColor = new THREE.Color(0.62, 0.72, 0.86);
    this.sunColor = new THREE.Color(1, 0.97, 0.92);
    this.horizonColor = new THREE.Color(0.62, 0.72, 0.86);
    this.zenithColor = new THREE.Color(0.22, 0.38, 0.62);

    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.envScene = new THREE.Scene();
    this.envSky = new Sky();
    this.envSky.scale.setScalar(1200);
    this.envScene.add(this.envSky);
    this.envRT = null;

    this.scene.fog = new THREE.FogExp2(this.fogColor.getHex(), 0.00003);
    this.exposure = 0.58;
    renderer.toneMappingExposure = this.exposure;

    this.setSun(26, 128);
  }

  setShadowExtent(halfSize) {
    const c = this.sunLight.shadow.camera;
    c.left = -halfSize;
    c.right = halfSize;
    c.top = halfSize;
    c.bottom = -halfSize;
    c.updateProjectionMatrix();
  }

  setShadowQuality(size) {
    this.sunLight.shadow.mapSize.set(size, size);
    if (this.sunLight.shadow.map) {
      this.sunLight.shadow.map.dispose();
      this.sunLight.shadow.map = null;
    }
  }

  setSun(elevationDeg, azimuthDeg) {
    this.elevation = elevationDeg;
    this.azimuth = azimuthDeg;
    const phi = THREE.MathUtils.degToRad(90 - elevationDeg);
    const theta = THREE.MathUtils.degToRad(azimuthDeg);
    this.sunDir.setFromSphericalCoords(1, phi, theta).normalize();

    const u = this.sky.material.uniforms;
    u.sunPosition.value.copy(this.sunDir);
    this.envSky.material.uniforms.sunPosition.value.copy(this.sunDir);

    // light colour + intensity follow the sun height
    const t = THREE.MathUtils.clamp(elevationDeg / 55, 0, 1);
    const dusk = new THREE.Color(1.0, 0.42, 0.16);
    const noon = new THREE.Color(1.0, 0.97, 0.92);
    this.sunColor.copy(dusk).lerp(noon, Math.pow(t, 0.65));
    this.sunLight.color.copy(this.sunColor);
    this.sunLight.intensity = 0.35 + 3.1 * Math.pow(Math.max(0, elevationDeg) / 55, 0.9);

    // horizon / zenith approximation used for fog + water
    const low = new THREE.Color(0.98, 0.55, 0.34);
    const high = new THREE.Color(0.66, 0.76, 0.90);
    this.horizonColor.copy(low).lerp(high, THREE.MathUtils.clamp((elevationDeg + 1) / 15, 0, 1));
    this.zenithColor.setRGB(0.16, 0.32, 0.60).lerp(new THREE.Color(0.28, 0.47, 0.78), Math.pow(t, 0.8));
    this.fogColor.copy(this.horizonColor);
    this.hemi.color.copy(this.horizonColor).lerp(this.zenithColor, 0.6);
    this.hemi.intensity = 0.18 + 0.34 * Math.pow(Math.max(0, elevationDeg) / 55, 0.8);
    this.cloudUniforms.uSunDir.value.copy(this.sunDir);
    this.cloudUniforms.uLit.value.copy(this.sunColor).multiplyScalar(1.15);
    this.cloudUniforms.uShadow.value.copy(this.zenithColor).multiplyScalar(0.9).lerp(new THREE.Color(0.9, 0.75, 0.7), 0.25);
    this.scene.fog.color.copy(this.fogColor);
    this.renderer.toneMappingExposure = this.exposure * (0.72 + 0.42 * t);
  }

  updateEnvironment() {
    try {
      const rt = this.pmrem.fromScene(this.envScene, 0, 1, 4000);
      if (this.envRT) this.envRT.dispose();
      this.envRT = rt;
      this.scene.environment = rt.texture;
      if ('environmentIntensity' in this.scene) this.scene.environmentIntensity = 0.85;
    } catch (e) {
      console.warn('Environment bake skipped:', e);
    }
  }

  update(dt, camera) {
    this.sky.position.copy(camera.position);
    this.clouds.position.copy(camera.position);
    this.cloudUniforms.uTime.value += dt;
  }
}

// River water: ribbon meshes with a fresnel + sun-specular water shader.

import * as THREE from 'three';

const VERT = `
varying vec2 vUv;
varying vec3 vWorld;
varying float vDist;
void main() {
  vUv = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vec4 mv = viewMatrix * wp;
  vDist = length(mv.xyz);
  gl_Position = projectionMatrix * mv;
}
`;

const FRAG = `
precision highp float;
uniform sampler2D tNormal;
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uSkyTop;
uniform vec3 uSkyHorizon;
uniform vec3 uDeep;
uniform vec3 uShallow;
uniform vec3 uFogColor;
uniform float uFogDensity;
varying vec2 vUv;
varying vec3 vWorld;
varying float vDist;

void main() {
  vec2 flow = vec2(0.0, -uTime * 0.05);
  vec3 n1 = texture2D(tNormal, vUv * vec2(2.0, 1.0) + flow).rgb * 2.0 - 1.0;
  vec3 n2 = texture2D(tNormal, vUv * vec2(3.4, 1.8) - flow * 1.6).rgb * 2.0 - 1.0;
  vec3 nrm = normalize(vec3((n1.xy + n2.xy) * 0.6, 1.0));

  vec3 V = normalize(cameraPosition - vWorld);
  float fres = pow(1.0 - clamp(dot(V, nrm), 0.0, 1.0), 3.0);
  vec3 R = reflect(-V, nrm);
  vec3 skyRefl = mix(uSkyHorizon, uSkyTop, pow(clamp(R.y, 0.0, 1.0), 0.5));

  vec3 base = mix(uDeep, uShallow, 0.4);
  vec3 col = mix(base, skyRefl, clamp(fres * 0.95, 0.0, 0.9));

  float spec = pow(max(dot(R, normalize(uSunDir)), 0.0), 240.0);
  col += uSunColor * spec * 1.8;

  float edge = smoothstep(0.0, 0.20, vUv.x) * smoothstep(1.0, 0.80, vUv.x);
  float alpha = 0.74 + 0.24 * fres;

  float f = 1.0 - exp(-pow(vDist * uFogDensity, 2.0));
  col = mix(col, uFogColor, clamp(f, 0.0, 0.95));

  gl_FragColor = vec4(col, alpha * edge);
}
`;

export class Rivers {
  constructor(scene, data, textures) {
    this.uniforms = {
      tNormal: { value: textures.waterNormal },
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0.4, 0.8, 0.3) },
      uSunColor: { value: new THREE.Color(1, 0.96, 0.9) },
      uSkyTop: { value: new THREE.Color(0x2f6fc4) },
      uSkyHorizon: { value: new THREE.Color(0xbcd7f2) },
      uDeep: { value: new THREE.Color(0x0d2a3a) },
      uShallow: { value: new THREE.Color(0x2c6f7a) },
      uFogColor: { value: new THREE.Color(0xbcd7f2) },
      uFogDensity: { value: 0.000085 },
    };

    this.material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });

    this.mesh = null;
    this.setData(data);
  }

  setData(data) {
    if (this.mesh) {
      this.mesh.parent.remove(this.mesh);
      this.mesh.geometry.dispose();
      this.mesh = null;
    }
    if (!data || !data.positions || data.positions.length === 0) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(data.uvs, 2));
    geo.setIndex(new THREE.BufferAttribute(data.indices, 1));
    geo.computeBoundingSphere();
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.renderOrder = 2;
    this.mesh.frustumCulled = false;
    this.mesh.name = 'rivers';
    this.pendingScene && this.pendingScene.add(this.mesh);
    return this.mesh;
  }

  attach(scene) {
    this.pendingScene = scene;
    if (this.mesh && !this.mesh.parent) scene.add(this.mesh);
  }

  update(dt, sky) {
    this.uniforms.uTime.value += dt;
    this.uniforms.uSunDir.value.copy(sky.sunDir);
    this.uniforms.uSunColor.value.copy(sky.uniforms.uSunColor.value);
    this.uniforms.uSkyTop.value.copy(sky.uniforms.uZenith.value);
    this.uniforms.uSkyHorizon.value.copy(sky.uniforms.uHorizon.value);
    this.uniforms.uFogColor.value.copy(sky.horizonColor);
    this.uniforms.uFogDensity.value = sky.fogDensity;
  }
}

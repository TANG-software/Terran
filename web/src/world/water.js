/*
 * Terran — river water. One merged ribbon mesh for the whole network.
 */
import * as THREE from 'three';

export class Rivers {
  constructor(world, uniforms) {
    this.world = world;
    this.group = new THREE.Group();
    this.group.name = 'rivers';
    this.uniforms = uniforms;
    this.material = new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        attribute float aFlow;
        varying vec3 vPosW;
        varying float vFlow;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vPosW = wp.xyz;
          vFlow = aFlow;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uFogDensity;
        uniform vec3 uDeep;
        uniform vec3 uShallow;
        uniform vec3 uSkyColor;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform vec3 uFogColor;
        varying vec3 vPosW;
        varying float vFlow;

        void main() {
          vec3 v = normalize(cameraPosition - vPosW);
          float t = uTime;
          vec3 n = normalize(vec3(
            sin(vPosW.x * 0.33 + t * 1.7 + vPosW.z * 0.11) * 0.07 +
            sin(vPosW.z * 0.87 - t * 2.2) * 0.035,
            1.0,
            cos(vPosW.z * 0.29 + t * 1.9 - vPosW.x * 0.09) * 0.07 +
            cos(vPosW.x * 0.81 + t * 2.4) * 0.035
          ));

          float fres = pow(1.0 - max(dot(n, v), 0.0), 3.0);
          vec3 col = mix(uDeep, uShallow, 0.18 + 0.28 * n.y);
          col = mix(col, uSkyColor * 0.55, clamp(fres * 0.8, 0.0, 0.32));

          float spec = pow(max(dot(reflect(-uSunDir, n), v), 0.0), 80.0);
          col += uSunColor * spec * 1.3;

          float streak = sin((vFlow * 22.0 - t * 1.9) * 6.2832) * 0.5 + 0.5;
          col += uShallow * streak * 0.10;

          float dist = length(cameraPosition - vPosW);
          float fogAmt = 1.0 - exp(-pow(dist * uFogDensity, 2.0));
          col = mix(col, uFogColor, clamp(fogAmt, 0.0, 1.0));

          gl_FragColor = vec4(col, 0.96);
          #include <tonemapping_fragment>
        #include <colorspace_fragment>
        }
      `,
    });
    this.build();
  }

  build() {
    const rivers = this.world.rivers || [];
    let vCount = 0, tCount = 0;
    for (const r of rivers) { vCount += r.length * 2; tCount += (r.length - 1) * 6; }
    if (!vCount) return;

    const pos = new Float32Array(vCount * 3);
    const flow = new Float32Array(vCount);
    const index = new Uint32Array(tCount);

    let v = 0, p = 0, f = 0;
    for (const r of rivers) {
      const base = v / 2;
      const n = r.length;
      for (let i = 0; i < n; i++) {
        const cur = r[i];
        const prev = r[Math.max(0, i - 1)];
        const next = r[Math.min(n - 1, i + 1)];
        let dx = next.x - prev.x, dz = next.z - prev.z;
        const len = Math.hypot(dx, dz) || 1;
        dx /= len; dz /= len;
        const px = -dz, pz = dx;
        const w = cur.w * 0.5;
        pos[v * 3] = cur.x + px * w; pos[v * 3 + 1] = cur.y; pos[v * 3 + 2] = cur.z + pz * w;
        flow[v] = i / (n - 1 || 1);
        v++;
        pos[v * 3] = cur.x - px * w; pos[v * 3 + 1] = cur.y; pos[v * 3 + 2] = cur.z - pz * w;
        flow[v] = i / (n - 1 || 1);
        v++;
      }
      for (let i = 0; i < n - 1; i++) {
        const a = base + i * 2, b = a + 1, c = a + 2, d = a + 3;
        index[p++] = a; index[p++] = c; index[p++] = b;
        index[p++] = b; index[p++] = c; index[p++] = d;
      }
      f = base;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aFlow', new THREE.BufferAttribute(flow, 1));
    geo.setIndex(new THREE.BufferAttribute(index, 1));
    geo.computeBoundingSphere();

    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    this.group.add(this.mesh);
  }

  update(time) {
    this.uniforms.uTime.value = time;
  }
}

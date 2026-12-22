/*
 * Terran — sky dome, sun and haze
 */
import * as THREE from 'three';

export function createSky(uniforms, { mobile = false } = {}) {
  const geo = new THREE.SphereGeometry(26000, 32, 20);
  const mat = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uZenith;
      uniform vec3 uHorizon;
      uniform vec3 uFogColor;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform float uClouds;
      uniform float uTime;
      varying vec3 vDir;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }
      float vnoise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash(i), b = hash(i + vec2(1.0, 0.0));
        float c = hash(i + vec2(0.0, 1.0)), d = hash(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }

      void main() {
        vec3 d = normalize(vDir);
        float up = clamp(d.y, -1.0, 1.0);

        vec3 col = mix(uHorizon, uZenith, pow(clamp(up, 0.0, 1.0), 0.55));
        col = mix(uFogColor * 1.02, col, smoothstep(-0.10, 0.16, up));

        // sun disc and glow
        float sd = max(dot(d, uSunDir), 0.0);
        col += uSunColor * pow(sd, 900.0) * 2.2;
        col += uSunColor * pow(sd, 14.0) * 0.20;

        // wispy cloud deck
        if (up > 0.02) {
          vec2 uv = d.xz / max(up + 0.22, 0.05) * 0.55;
          float n = vnoise(uv * 4.5 + vec2(uTime * 0.008, uTime * 0.004));
          n += 0.5 * vnoise(uv * 11.0 - vec2(uTime * 0.014, 0.0));
          n += 0.25 * vnoise(uv * 24.0 + vec2(0.0, uTime * 0.010));
          n /= 1.75;
          float cl = smoothstep(0.55, 0.74, n) * smoothstep(0.02, 0.26, up) * uClouds;
          vec3 cloudCol = mix(uHorizon * 1.15, vec3(1.0), 0.55);
          col = mix(col, cloudCol, cl * 0.85);
        }

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;
  mesh.name = 'sky';
  return mesh;
}

export function sunDirection(elevationDeg = 34, azimuthDeg = 128) {
  const el = (elevationDeg * Math.PI) / 180;
  const az = (azimuthDeg * Math.PI) / 180;
  return new THREE.Vector3(
    Math.cos(el) * Math.cos(az),
    Math.sin(el),
    Math.cos(el) * Math.sin(az),
  ).normalize();
}

import * as THREE from 'three';

/**
 * A single, cheap overlay pass: radial vignette drawn after the scene.
 *
 * Deliberately not a full EffectComposer stack. Rendering the scene to a render
 * target would add a full-resolution copy per frame and drag colour-space
 * handling into M1, which is a measurement exercise, not look development.
 * Bloom/DOF/grain land in M5. This pass exists so the benchmark can measure the
 * real cost of *having* a post pass at all.
 */
export interface OverlayPass {
  scene: THREE.Scene;
  camera: THREE.OrthographicCamera;
  material: THREE.ShaderMaterial;
  setFrame(frame: number): void;
  setSize(width: number, height: number): void;
  dispose(): void;
}

const vertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  precision mediump float;
  varying vec2 vUv;
  uniform float uStrength;
  uniform float uFrame;

  // Deterministic value noise, seeded by the frame index so a re-render at the
  // same frame produces byte-identical output.
  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
  }

  void main() {
    float d = length((vUv - 0.5) * vec2(1.0, 1.15)) * 1.45;
    float vignette = smoothstep(0.62, 1.25, d) * uStrength;

    // Very light grain, quantised by the frame index for determinism.
    float grain = (hash(vUv * 1024.0 + uFrame) - 0.5) * 0.035;

    vec3 colour = vec3(max(grain, 0.0));
    float alpha = clamp(vignette + abs(grain) * 0.6, 0.0, 0.92);
    gl_FragColor = vec4(colour, alpha);
  }
`;

export function createOverlayPass(_width: number, _height: number): OverlayPass {
  const material = new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms: {
      uStrength: { value: 0.55 },
      uFrame: { value: 0 },
    },
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });

  const geometry = new THREE.PlaneGeometry(2, 2);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;

  const scene = new THREE.Scene();
  scene.add(mesh);

  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  return {
    scene,
    camera,
    material,
    setFrame(frame: number) {
      material.uniforms.uFrame.value = frame % 997;
    },
    setSize(_w: number, _h: number) {
      // The quad is in clip space, so no resize maths is needed. Kept for API
      // symmetry with the engine's setSize.
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}

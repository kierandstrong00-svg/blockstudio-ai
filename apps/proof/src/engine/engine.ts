import * as THREE from 'three';
import { applyPose, applyViseme, createCharacter, DEFAULT_PALETTE, type Character } from './character';
import { createOverlayPass, type OverlayPass } from './postfx';

/**
 * Host-agnostic frame engine. The identical module runs on the main thread (for
 * the live preview) and inside the render worker (for export). It never reads
 * wall-clock time: `renderFrame(frame)` is a pure function of the frame index,
 * which is what makes an interrupted render resumable and reproducible.
 */

export interface EngineOptions {
  canvas: HTMLCanvasElement | OffscreenCanvas;
  width: number;
  height: number;
  fps: number;
  postFx: boolean;
  /**
   * Keep the drawing buffer after each render. Required on the export path:
   * the frame is snapshotted into a VideoFrame immediately after rendering and
   * a discarded buffer would risk an empty frame. Off for the live preview,
   * where nothing is read back.
   */
  preserveDrawingBuffer?: boolean;
}

export interface EngineInfo {
  rendererDescription: string;
  drawCalls: number;
  triangles: number;
  textures: number;
  programs: number;
}

export interface FrameEngine {
  width: number;
  height: number;
  renderFrame(frame: number): void;
  setViseme(open: number, wide: number): void;
  info(): EngineInfo;
  dispose(): void;
}

/** Deterministic PRNG — never Math.random, so every render is reproducible. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildRoom(scene: THREE.Scene): () => void {
  const disposables: Array<THREE.BufferGeometry | THREE.Material> = [];
  const rand = mulberry32(20261227);

  const material = (
    color: number,
    opts: { rough?: number; emissive?: number; emissiveIntensity?: number } = {},
  ) => {
    const m = new THREE.MeshStandardMaterial({
      color,
      roughness: opts.rough ?? 0.9,
      metalness: 0.02,
      emissive: opts.emissive ?? 0x000000,
      emissiveIntensity: opts.emissiveIntensity ?? 0,
    });
    disposables.push(m);
    return m;
  };

  const plane = (w: number, h: number, mat: THREE.Material) => {
    const g = new THREE.PlaneGeometry(w, h);
    disposables.push(g);
    const mesh = new THREE.Mesh(g, mat);
    mesh.receiveShadow = true;
    return mesh;
  };

  // Floor
  const floor = plane(16, 16, material(0x39414d, { rough: 0.95 }));
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);

  // Back wall with a bright "window" so the shot has depth and a light source
  const backWall = plane(16, 8, material(0x4a5361));
  backWall.position.set(0, 4, -3.4);
  scene.add(backWall);

  const windowFrame = plane(3.2, 2.4, material(0x8899aa, { rough: 0.6 }));
  windowFrame.position.set(-1.6, 2.5, -3.36);
  scene.add(windowFrame);

  const windowGlow = plane(2.9, 2.1, material(0xffe6c0, { emissive: 0xffe6c0, emissiveIntensity: 1.6 }));
  windowGlow.position.set(-1.6, 2.5, -3.34);
  scene.add(windowGlow);

  const sideWall = plane(16, 8, material(0x424a57));
  sideWall.rotation.y = Math.PI / 2;
  sideWall.position.set(-4.2, 4, 0);
  scene.add(sideWall);

  // Rug
  const rug = plane(5.2, 3.6, material(0x5a3f4a, { rough: 1 }));
  rug.rotation.x = -Math.PI / 2;
  rug.position.set(0.2, 0.012, 0.4);
  scene.add(rug);

  // Deterministic prop scatter: a table, a lamp, and stacked crates.
  const crate = (w: number, h: number, d: number, color: number) => {
    const g = new THREE.BoxGeometry(w, h, d);
    disposables.push(g);
    const mesh = new THREE.Mesh(g, material(color, { rough: 0.85 }));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  };

  const table = crate(1.6, 0.12, 0.9, 0x6b4b32);
  table.position.set(1.5, 0.72, -1.2);
  scene.add(table);
  for (const [x, z] of [
    [0.85, -1.55],
    [2.15, -1.55],
    [0.85, -0.85],
    [2.15, -0.85],
  ]) {
    const leg = crate(0.1, 0.72, 0.1, 0x533a26);
    leg.position.set(x, 0.36, z);
    scene.add(leg);
  }

  const lampBase = crate(0.34, 0.06, 0.34, 0x2b2f38);
  lampBase.position.set(1.6, 0.82, -1.2);
  const lampShade = new THREE.Mesh(
    new THREE.CylinderGeometry(0.16, 0.24, 0.26, 16, 1, true),
    material(0xffd9a0, { emissive: 0xffb066, emissiveIntensity: 2.2, rough: 0.5 }),
  );
  lampShade.position.set(1.6, 1.02, -1.2);
  scene.add(lampBase, lampShade);

  for (let i = 0; i < 5; i += 1) {
    const size = 0.34 + rand() * 0.34;
    const c = crate(size, size, size, i % 2 === 0 ? 0x7a5c3e : 0x8a6a48);
    c.position.set(-2.4 + rand() * 0.7, size / 2, -2.1 + rand() * 1.6);
    c.rotation.y = rand() * Math.PI;
    scene.add(c);
  }

  return () => {
    for (const d of disposables) d.dispose();
  };
}

export function createEngine(options: EngineOptions): FrameEngine {
  const { canvas, width, height, fps, postFx, preserveDrawingBuffer = false } = options;

  const renderer = new THREE.WebGLRenderer({
    canvas: canvas as HTMLCanvasElement,
    antialias: false,
    alpha: false,
    powerPreference: 'high-performance',
    preserveDrawingBuffer,
    stencil: false,
    depth: true,
  });
  renderer.setPixelRatio(1);
  renderer.setSize(width, height, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x1b2029);
  scene.fog = new THREE.Fog(0x1b2029, 9, 20);

  const disposeRoom = buildRoom(scene);
  const character: Character = createCharacter(DEFAULT_PALETTE);
  character.group.position.set(0.1, 0, 0.6);
  scene.add(character.group);

  const camera = new THREE.PerspectiveCamera(38, width / height, 0.1, 60);
  camera.position.set(0, 1.7, 4.4);

  const hemi = new THREE.HemisphereLight(0x93a8c8, 0x30241c, 0.85);
  scene.add(hemi);

  const key = new THREE.DirectionalLight(0xffe8cc, 2.1);
  key.position.set(3.2, 5.4, 3.6);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.camera.near = 0.5;
  key.shadow.camera.far = 16;
  key.shadow.camera.left = -4;
  key.shadow.camera.right = 4;
  key.shadow.camera.top = 4;
  key.shadow.camera.bottom = -4;
  key.shadow.bias = -0.0006;
  scene.add(key);

  const fill = new THREE.PointLight(0xff8a4c, 9, 9, 2);
  fill.position.set(-2.2, 1.9, 1.4);
  scene.add(fill);

  const overlay: OverlayPass | null = postFx ? createOverlayPass(width, height) : null;

  let visemeOpen = 0;
  let visemeWide = 0;

  function renderFrame(frame: number): void {
    const t = frame / fps;

    applyPose(character, t);
    applyViseme(character, visemeOpen, visemeWide);

    // Deterministic camera: a slow push-in over the first five seconds, then a
    // gentle drift, so long timelines keep moving without a jump.
    const push = Math.min(t / 5, 1);
    const drift = Math.max(t - 5, 0);
    camera.position.set(
      Math.sin(t * 0.32) * 0.26 + 0.05,
      1.66 + Math.sin(t * 0.55) * 0.04,
      4.45 - push * 0.95 - Math.min(drift * 0.02, 0.25),
    );
    camera.lookAt(0.08, 1.28, 0.4);

    renderer.render(scene, camera);

    if (overlay) {
      overlay.setFrame(frame);
      renderer.autoClear = false;
      renderer.render(overlay.scene, overlay.camera);
      renderer.autoClear = true;
    }
  }

  const gl = renderer.getContext();
  let rendererDescription = 'undisclosed';
  try {
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    if (dbg) rendererDescription = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL));
  } catch {
    /* ignore */
  }

  return {
    width,
    height,
    renderFrame,
    setViseme(open: number, wide: number) {
      visemeOpen = open;
      visemeWide = wide;
    },
    info(): EngineInfo {
      return {
        rendererDescription,
        drawCalls: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
        textures: renderer.info.memory.textures,
        programs: renderer.info.programs?.length ?? 0,
      };
    },
    dispose() {
      overlay?.dispose();
      disposeRoom();
      character.dispose();
      renderer.dispose();
    },
  };
}

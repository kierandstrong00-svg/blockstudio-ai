import * as THREE from 'three';
import type { SetId, Vec3 } from './types';
import { SET_BOUNDS } from './catalog';

/**
 * Environments are built from a shared prop kit rather than from imported
 * models. That is a licensing decision (nothing third-party ships) and a
 * performance decision (boxes are cheap, and the art direction is blocky by
 * design).
 *
 * Adding a set means adding a builder to SET_BUILDERS and an id to SetId.
 */

export interface StageSet {
  id: SetId;
  name: string;
  scene: THREE.Scene;
  anchors: Record<string, Vec3>;
  /** Actors are kept inside this rectangle by the validator. */
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  dispose(): void;
}

interface Kit {
  disposables: Array<THREE.BufferGeometry | THREE.Material>;
  mat(color: number, opts?: { rough?: number; metalness?: number; emissive?: number }): THREE.MeshStandardMaterial;
  box(parent: THREE.Object3D, size: Vec3, position: Vec3, material: THREE.Material, rotationY?: number): THREE.Mesh;
}

function createKit(): Kit {
  const disposables: Array<THREE.BufferGeometry | THREE.Material> = [];
  return {
    disposables,
    mat(color, opts = {}) {
      const material = new THREE.MeshStandardMaterial({
        color,
        roughness: opts.rough ?? 0.85,
        metalness: opts.metalness ?? 0.04,
        emissive: opts.emissive ?? 0x000000,
        emissiveIntensity: opts.emissive ? 1.1 : 0,
      });
      disposables.push(material);
      return material;
    },
    box(parent, size, position, material, rotationY = 0) {
      const geometry = new THREE.BoxGeometry(size[0], size[1], size[2]);
      disposables.push(geometry);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(position[0], position[1], position[2]);
      mesh.rotation.y = rotationY;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      parent.add(mesh);
      return mesh;
    },
  };
}

function addLights(scene: THREE.Scene, options: {
  sky: number;
  ground: number;
  keyColor: number;
  keyIntensity: number;
  keyPosition: Vec3;
  hemiIntensity: number;
}): void {
  const hemi = new THREE.HemisphereLight(options.sky, options.ground, options.hemiIntensity);
  scene.add(hemi);

  const key = new THREE.DirectionalLight(options.keyColor, options.keyIntensity);
  key.position.set(options.keyPosition[0], options.keyPosition[1], options.keyPosition[2]);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.camera.near = 0.5;
  key.shadow.camera.far = 30;
  key.shadow.camera.left = -8;
  key.shadow.camera.right = 8;
  key.shadow.camera.top = 8;
  key.shadow.camera.bottom = -8;
  key.shadow.bias = -0.0015;
  scene.add(key);

  const rim = new THREE.DirectionalLight(0x88a9ff, 0.5);
  rim.position.set(-4, 6, -6);
  scene.add(rim);
}

/** A school corridor: lockers, doors, strip lights, a poster wall. */
function buildCorridor(): StageSet {
  const kit = createKit();
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x1a1f2b);
  scene.fog = new THREE.Fog(0x1a1f2b, 12, 26);

  addLights(scene, {
    sky: 0xa8c4ff,
    ground: 0x2a2320,
    keyColor: 0xffe9c9,
    keyIntensity: 2.2,
    keyPosition: [4, 7, 5],
    hemiIntensity: 0.9,
  });

  const floorMat = kit.mat(0x39404d, { rough: 0.92 });
  const wallMat = kit.mat(0x2b3341, { rough: 0.95 });
  const lockerMat = kit.mat(0x3f6d8f, { rough: 0.6, metalness: 0.35 });
  const doorMat = kit.mat(0x6b4a33, { rough: 0.8 });
  const trimMat = kit.mat(0xd8e2f0, { rough: 0.5 });
  const lightMat = kit.mat(0xfff4d6, { emissive: 0xfff4d6, rough: 0.3 });
  const posterMat = kit.mat(0xff7a59, { rough: 0.7 });
  const posterMat2 = kit.mat(0x5ce1a6, { rough: 0.7 });

  // Room: 14 wide (x), 10 deep (z), floor at y=0.
  kit.box(scene, [14, 0.2, 10], [0, -0.1, 0], floorMat);
  kit.box(scene, [14, 4.2, 0.2], [0, 2.1, -5], wallMat); // back
  kit.box(scene, [0.2, 4.2, 10], [-7, 2.1, 0], wallMat); // left
  kit.box(scene, [0.2, 4.2, 10], [7, 2.1, 0], wallMat); // right
  kit.box(scene, [14, 0.2, 10], [0, 4.2, 0], wallMat); // ceiling

  // Skirting, to stop the walls reading as a flat backdrop.
  kit.box(scene, [14, 0.24, 0.06], [0, 0.12, -4.88], trimMat);
  kit.box(scene, [0.06, 0.24, 10], [-6.88, 0.12, 0], trimMat);

  // Lockers along the back wall.
  for (let i = 0; i < 7; i += 1) {
    const x = -5.4 + i * 1.5;
    kit.box(scene, [1.3, 2.2, 0.5], [x, 1.1, -4.6], lockerMat);
    kit.box(scene, [1.2, 0.06, 0.02], [x, 1.9, -4.34], trimMat);
    kit.box(scene, [0.1, 0.1, 0.06], [x + 0.45, 1.2, -4.33], trimMat);
  }

  // Doors on the left wall.
  for (const z of [-2.6, 1.4]) {
    kit.box(scene, [0.1, 2.2, 1.0], [-6.85, 1.1, z], doorMat);
    kit.box(scene, [0.12, 0.08, 0.08], [-6.78, 1.05, z + 0.36], trimMat);
  }

  // Ceiling strip lights, emissive so they read as light sources.
  for (const z of [-3, 0, 3]) {
    kit.box(scene, [5.5, 0.08, 0.34], [0, 4.08, z], lightMat);
  }

  // Posters.
  kit.box(scene, [1.1, 1.4, 0.04], [3.2, 2.4, -4.86], posterMat);
  kit.box(scene, [1.0, 1.2, 0.04], [4.6, 2.5, -4.86], posterMat2);
  kit.box(scene, [1.6, 0.9, 0.04], [-2.2, 2.6, -4.86], trimMat);

  // A bench, so characters have something to sit on later.
  kit.box(scene, [2.2, 0.12, 0.5], [0.6, 0.45, 2.6], doorMat);
  kit.box(scene, [0.12, 0.45, 0.4], [-0.4, 0.22, 2.6], doorMat);
  kit.box(scene, [0.12, 0.45, 0.4], [1.6, 0.22, 2.6], doorMat);

  return {
    id: 'corridor',
    name: 'School corridor',
    scene,
    anchors: { center: [0, 0, 0], left: [-4, 0, 1], right: [4, 0, 1], back: [0, 0, -3] },
    bounds: SET_BOUNDS.corridor,
    dispose() {
      for (const item of kit.disposables) item.dispose();
    },
  };
}

/** A rooftop at dusk: parapet, skyline, water tank, antenna. */
function buildRooftop(): StageSet {
  const kit = createKit();
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x27203a);
  scene.fog = new THREE.Fog(0x3a2c4d, 18, 44);

  addLights(scene, {
    sky: 0xffb27a,
    ground: 0x241a2c,
    keyColor: 0xffa868,
    keyIntensity: 2.6,
    keyPosition: [-5, 6, 4],
    hemiIntensity: 0.75,
  });

  const roofMat = kit.mat(0x3b3946, { rough: 0.94 });
  const parapetMat = kit.mat(0x4b4758, { rough: 0.9 });
  const metalMat = kit.mat(0x5c6270, { rough: 0.45, metalness: 0.55 });
  const skylineMat = kit.mat(0x1f2233, { rough: 1 });
  const windowMat = kit.mat(0xffd27f, { emissive: 0xffd27f, rough: 0.4 });
  const tankMat = kit.mat(0x6d5a4a, { rough: 0.85 });

  // Roof deck 16 x 12, with a parapet.
  kit.box(scene, [16, 0.2, 12], [0, -0.1, 0], roofMat);
  kit.box(scene, [16, 0.9, 0.3], [0, 0.45, -6], parapetMat);
  kit.box(scene, [16, 0.9, 0.3], [0, 0.45, 6], parapetMat);
  kit.box(scene, [0.3, 0.9, 12], [-8, 0.45, 0], parapetMat);
  kit.box(scene, [0.3, 0.9, 12], [8, 0.45, 0], parapetMat);

  // Skyline: distant blocks of varying height, with lit windows.
  const rand = (index: number) => ((Math.sin(index * 12.9898) * 43758.5453) % 1 + 1) % 1;
  for (let i = 0; i < 18; i += 1) {
    const angle = (i / 18) * Math.PI * 2;
    const radius = 18 + rand(i) * 10;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    const h = 4 + rand(i + 7) * 14;
    kit.box(scene, [3 + rand(i + 3) * 3, h, 3 + rand(i + 5) * 3], [x, h / 2 - 2, z], skylineMat);
    kit.box(scene, [1.2, 0.5, 0.1], [x, h / 2, z + 1.6], windowMat);
  }

  // Water tank on legs.
  kit.box(scene, [2.2, 2.0, 2.2], [-5.2, 2.2, -4.2], tankMat);
  for (const [dx, dz] of [[-0.8, -0.8], [0.8, -0.8], [-0.8, 0.8], [0.8, 0.8]] as const) {
    kit.box(scene, [0.16, 1.2, 0.16], [-5.2 + dx, 0.6, -4.2 + dz], metalMat);
  }
  kit.box(scene, [2.4, 0.2, 2.4], [-5.2, 3.3, -4.2], metalMat);

  // Antenna with a warning light.
  kit.box(scene, [0.12, 6, 0.12], [6.2, 3, -3.4], metalMat);
  kit.box(scene, [0.5, 0.3, 0.5], [6.2, 6.1, -3.4], kit.mat(0xff4d4d, { emissive: 0xff4d4d }));

  // A few crates and a vent for foreground interest.
  kit.box(scene, [1.2, 1.0, 1.2], [3.4, 0.5, 2.8], tankMat);
  kit.box(scene, [1.0, 0.8, 1.0], [4.3, 0.4, 3.6], tankMat);
  kit.box(scene, [1.6, 0.6, 1.6], [-3.0, 0.3, 3.2], metalMat);

  return {
    id: 'rooftop',
    name: 'City rooftop at dusk',
    scene,
    anchors: { center: [0, 0, 0], left: [-3, 0, 1.5], right: [3, 0, 1.5], back: [0, 0, -4] },
    bounds: SET_BOUNDS.rooftop,
    dispose() {
      for (const item of kit.disposables) item.dispose();
    },
  };
}


/** A town square with a stopped clock tower — the establishing set for stories. */
function buildTown(): StageSet {
  const kit = createKit();
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x9fb2c9);
  scene.fog = new THREE.Fog(0x9fb2c9, 22, 52);

  addLights(scene, {
    sky: 0xbcd2ee,
    ground: 0x4a4038,
    keyColor: 0xfff0d8,
    keyIntensity: 2.3,
    keyPosition: [6, 9, 6],
    hemiIntensity: 1.05,
  });

  const cobble = kit.mat(0x6b6459, { rough: 0.95 });
  const stone = kit.mat(0x8c8577, { rough: 0.9 });
  const darkStone = kit.mat(0x5d574d, { rough: 0.92 });
  const wood = kit.mat(0x6b4c33, { rough: 0.85 });
  const cloth = kit.mat(0xb04a3c, { rough: 0.8 });
  const clockFace = kit.mat(0xf4efe2, { rough: 0.5 });
  const metal = kit.mat(0x4a4f58, { rough: 0.4, metalness: 0.6 });

  kit.box(scene, [20, 0.2, 16], [0, -0.1, 0], cobble);

  // Clock tower: the story's centrepiece.
  kit.box(scene, [3.2, 12, 3.2], [0, 6, -7], stone);
  kit.box(scene, [3.6, 0.5, 3.6], [0, 12.2, -7], darkStone);
  kit.box(scene, [2.2, 2.2, 0.12], [0, 9.2, -5.34], clockFace);
  kit.box(scene, [0.1, 1.0, 0.16], [0, 9.6, -5.3], metal);
  kit.box(scene, [0.7, 0.1, 0.16], [0.3, 9.2, -5.3], metal);

  // Buildings framing the square.
  for (const [x, h, w] of [[-8.4, 7, 4.2], [8.4, 8.5, 4.2], [-8.6, 5.5, 3.6], [8.6, 6.4, 3.6]] as const) {
    kit.box(scene, [w, h, 5], [x, h / 2, -3], darkStone);
  }
  // Windows.
  for (let i = 0; i < 4; i += 1) {
    kit.box(scene, [1.0, 1.3, 0.1], [-8.4, 3 + i * 1.4, -0.52], kit.mat(0xffd98a, { emissive: 0xffd98a }));
    kit.box(scene, [1.0, 1.3, 0.1], [8.4, 2.6 + i * 1.5, -0.52], kit.mat(0xffd98a, { emissive: 0xffd98a }));
  }

  // Market stalls.
  for (const x of [-4.4, 4.2]) {
    kit.box(scene, [3.0, 0.16, 1.6], [x, 1.0, 2.4], wood);
    kit.box(scene, [2.8, 0.05, 1.7], [x, 2.0, 2.4], cloth);
    for (const dx of [-1.3, 1.3]) kit.box(scene, [0.14, 2.0, 0.14], [x + dx, 1.0, 2.4], wood);
  }

  // Lamp posts and a low fountain wall.
  for (const x of [-5.6, 5.6]) {
    kit.box(scene, [0.16, 3.2, 0.16], [x, 1.6, 0.6], metal);
    kit.box(scene, [0.5, 0.4, 0.5], [x, 3.3, 0.6], kit.mat(0xffe6b0, { emissive: 0xffe6b0 }));
  }
  kit.box(scene, [3.0, 0.5, 3.0], [0, 0.25, 0.4], stone);
  kit.box(scene, [2.4, 0.2, 2.4], [0, 0.55, 0.4], kit.mat(0x6f8fa8, { rough: 0.3 }));

  return {
    id: 'town',
    name: 'Town square',
    scene,
    anchors: { center: [0, 0, 0.5], left: [-3.5, 0, 1.5], right: [3.5, 0, 1.5], back: [0, 0, -3] },
    bounds: SET_BOUNDS.town,
    dispose() {
      for (const item of kit.disposables) item.dispose();
    },
  };
}

/** A cramped clockmaker's workshop: bench, shelves, hanging bulbs, clutter. */
function buildWorkshop(): StageSet {
  const kit = createKit();
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x241d18);
  scene.fog = new THREE.Fog(0x241d18, 10, 22);

  addLights(scene, {
    sky: 0xffd9a8,
    ground: 0x2a211a,
    keyColor: 0xffc27a,
    keyIntensity: 2.4,
    keyPosition: [2.5, 5, 3],
    hemiIntensity: 0.7,
  });

  const wallMat = kit.mat(0x3a2f26, { rough: 0.96 });
  const wood = kit.mat(0x6a4a2e, { rough: 0.8 });
  const floorMat = kit.mat(0x2e2620, { rough: 0.95 });
  const metal = kit.mat(0x5a5f6a, { rough: 0.35, metalness: 0.65 });
  const bulb = kit.mat(0xffe9b8, { emissive: 0xffe9b8 });
  const clockMat = kit.mat(0xd8cfae, { rough: 0.6 });

  kit.box(scene, [10, 0.2, 8], [0, -0.1, 0], floorMat);
  kit.box(scene, [10, 3.4, 0.2], [0, 1.7, -4], wallMat);
  kit.box(scene, [0.2, 3.4, 8], [-5, 1.7, 0], wallMat);
  kit.box(scene, [0.2, 3.4, 8], [5, 1.7, 0], wallMat);
  kit.box(scene, [10, 0.2, 8], [0, 3.4, 0], wallMat);

  // Workbench.
  kit.box(scene, [4.4, 0.14, 1.4], [0.4, 1.0, -1.6], wood);
  for (const dx of [-1.9, 2.1]) {
    kit.box(scene, [0.16, 1.0, 0.16], [0.4 + dx, 0.5, -1.6], wood);
  }
  // Tools on the bench.
  kit.box(scene, [0.3, 0.12, 0.3], [1.5, 1.12, -1.5], metal);
  kit.box(scene, [0.5, 0.08, 0.2], [-0.6, 1.1, -1.6], metal);

  // Shelf of clocks: literally the story's subject.
  kit.box(scene, [7.2, 0.1, 0.5], [-0.6, 2.2, -3.7], wood);
  for (let i = 0; i < 9; i += 1) {
    kit.box(scene, [0.36, 0.36, 0.12], [-3.4 + i * 0.78, 2.46, -3.66], clockMat);
    kit.box(scene, [0.04, 0.14, 0.05], [-3.4 + i * 0.78, 2.48, -3.58], metal);
  }

  // Hanging bulbs and cable.
  for (const x of [-2.6, 0.4, 3.0]) {
    kit.box(scene, [0.03, 0.8, 0.03], [x, 3.0, -0.8], metal);
    kit.box(scene, [0.22, 0.22, 0.22], [x, 2.5, -0.8], bulb);
  }

  // Stools and a barrel.
  kit.box(scene, [0.7, 0.1, 0.7], [-2.2, 0.55, 0.6], wood);
  kit.box(scene, [0.12, 0.55, 0.12], [-2.2, 0.27, 0.6], wood);
  kit.box(scene, [1.0, 1.2, 1.0], [3.4, 0.6, 1.6], wood);

  return {
    id: 'workshop',
    name: "Clockmaker's workshop",
    scene,
    anchors: { center: [0.4, 0, -0.4], left: [-2.4, 0, 0.6], right: [3.0, 0, 0.4], back: [0, 0, -2.4] },
    bounds: SET_BOUNDS.workshop,
    dispose() {
      for (const item of kit.disposables) item.dispose();
    },
  };
}

const SET_BUILDERS: Record<SetId, () => StageSet> = {
  corridor: buildCorridor,
  rooftop: buildRooftop,
  town: buildTown,
  workshop: buildWorkshop,
};

export function buildSet(id: SetId): StageSet {
  const builder = SET_BUILDERS[id];
  if (!builder) throw new Error(`unknown set: ${id}`);
  return builder();
}


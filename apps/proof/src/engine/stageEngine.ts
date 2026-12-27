import * as THREE from 'three';
import { CHARACTERS } from '../stage/catalog';
import { applyPoseToRig, buildRig, type Rig } from '../stage/rig';
import { blendPoses, sampleClip } from '../stage/clips';
import { buildSet, type StageSet } from '../stage/sets';
import { evaluateStory } from '../stage/director';
import { getStory } from '../stage/stories';
import type { ActorFrame, SetId, Story, StoryFrame } from '../stage/types';

/**
 * The Stage 1 engine.
 *
 * Implements the same `FrameEngine` contract as before — `renderFrame(n)` is
 * still a pure function of the frame index — but it now renders a *story*:
 * cast, sets, shots, cuts, transitions, camera moves and locomotion, all driven
 * by data from the director.
 *
 * The engine knows nothing about the story's content. It asks the director what
 * is true at this instant and applies it. That is what lets the same engine run
 * a different story by swapping the data.
 */

export interface StageEngineOptions {
  canvas: HTMLCanvasElement | OffscreenCanvas;
  width: number;
  height: number;
  fps: number;
  postFx: boolean;
  preserveDrawingBuffer?: boolean;
  /** Defaults to the Stage 1 demo; any structurally valid story works. */
  story?: Story;
}

export interface StageEngineInfo {
  rendererDescription: string;
  drawCalls: number;
  triangles: number;
  textures: number;
  programs: number;
  scenes: number;
  shots: number;
  actors: number;
  storyTitle: string;
}

export interface StageFrameEngine {
  width: number;
  height: number;
  renderFrame(frame: number): void;
  setViseme(open: number, wide: number): void;
  info(): StageEngineInfo;
  /** Description of the current frame, for diagnostics on device. */
  describe(frame: number): { sceneId: string; shotId: string; camera: string; clipIds: string[] };
  dispose(): void;
}

const POST_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

/**
 * One full-screen pass handles everything that is not geometry: the crossfade
 * between two scenes, the outro fade to black, and the optional grade. Keeping
 * it to a single pass means a transition costs exactly one extra scene render,
 * not a chain of post effects.
 */
const POST_FRAGMENT = /* glsl */ `
  precision mediump float;
  varying vec2 vUv;
  uniform sampler2D tPrimary;
  uniform sampler2D tSecondary;
  uniform float uUseSecondary;
  uniform float uMix;
  uniform float uFade;
  uniform float uGrade;
  uniform float uFrame;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
  }

  void main() {
    vec4 primary = texture2D(tPrimary, vUv);
    if (uUseSecondary > 0.5) {
      vec4 secondary = texture2D(tSecondary, vUv);
      primary = mix(primary, secondary, uMix);
    }

    vec3 color = primary.rgb;

    if (uGrade > 0.5) {
      // Subtle vignette + film grain: enough to read as "graded" without
      // pretending to be a film emulation pipeline.
      vec2 centred = vUv - 0.5;
      float vignette = smoothstep(0.85, 0.25, length(centred));
      color *= mix(0.82, 1.0, vignette);
      float grain = (hash(vUv * vec2(1920.0, 1080.0) + uFrame) - 0.5) * 0.035;
      color += grain;
    }

    color = mix(color, vec3(0.02, 0.02, 0.03), clamp(uFade, 0.0, 1.0));
    gl_FragColor = vec4(color, 1.0);
  }
`;

interface SceneActors {
  sceneId: string;
  actors: Map<string, { rig: Rig; }>;
}

export function createStageEngine(options: StageEngineOptions): StageFrameEngine {
  const { canvas, width, height, fps, postFx, preserveDrawingBuffer = false } = options;
  const story = options.story ?? getStory('clocks');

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
  renderer.toneMappingExposure = 1.06;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const camera = new THREE.PerspectiveCamera(36, width / height, 0.1, 120);

  // One StageSet per set id actually used by the story.
  const sets = new Map<SetId, StageSet>();
  const collectSets = () => {
    for (const scene of story.scenes) {
      if (!sets.has(scene.setId)) sets.set(scene.setId, buildSet(scene.setId));
    }
  };
  collectSets();

  // Crowds: one InstancedMesh per scene that asks for figures. Rigid boxes are
  // enough at this distance, and a single instanced draw keeps 48 people almost
  // free. Placement is seeded, so it is identical on every render.
  const crowdMeshes: THREE.InstancedMesh[] = [];
  const crowdGeometry = new THREE.BoxGeometry(0.42, 1.15, 0.3);
  const crowdMaterial = new THREE.MeshStandardMaterial({ color: 0x2f3646, roughness: 0.9 });
  story.scenes.forEach((scene, sceneIndex) => {
    const count = scene.crowd ?? 0;
    if (count <= 0) return;
    const stageSet = sets.get(scene.setId);
    if (!stageSet) return;
    const mesh = new THREE.InstancedMesh(crowdGeometry, crowdMaterial, Math.min(count, 48));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const rand = (n: number) => {
      const value = Math.sin((n + 1) * 12.9898 + sceneIndex * 78.233) * 43758.5453;
      return value - Math.floor(value);
    };
    const bounds = stageSet.bounds;
    const matrix = new THREE.Matrix4();
    for (let i = 0; i < Math.min(count, 48); i += 1) {
      const x = bounds.minX * 0.2 + rand(i) * bounds.maxX * 1.15;
      const z = bounds.minZ + 1.6 + rand(i + 31) * 2.2;
      const scale = 0.9 + rand(i + 61) * 0.25;
      matrix.makeRotationY(rand(i + 91) * Math.PI * 2);
      matrix.scale(new THREE.Vector3(scale, scale, scale));
      matrix.setPosition(x, 0.58 * scale, z);
      mesh.setMatrixAt(i, matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
    stageSet.scene.add(mesh);
    crowdMeshes.push(mesh);
  });

  // Characters are instantiated per scene, so two scenes can place the same
  // character in different places without sharing transforms.
  const sceneActors: SceneActors[] = story.scenes.map((scene) => {
    const actors = new Map<string, { rig: Rig }>();
    for (const actor of scene.actors) {
      const spec = CHARACTERS[actor.characterId];
      if (!spec) continue;
      const rig = buildRig(spec);
      rig.root.position.set(actor.start[0], actor.start[1], actor.start[2]);
      rig.root.rotation.y = (actor.facingDeg * Math.PI) / 180;
      sets.get(scene.setId)!.scene.add(rig.root);
      actors.set(actor.id, { rig });
    }
    return { sceneId: scene.id, actors };
  });

  const actorsForScene = (sceneId: string) =>
    sceneActors.find((entry) => entry.sceneId === sceneId)?.actors ?? new Map<string, { rig: Rig }>();

  // Offscreen targets: the scene is always rendered here so one post pass can
  // apply crossfade, grade and fade uniformly.
  const primaryTarget = new THREE.WebGLRenderTarget(width, height, {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: true,
  });
  const secondaryTarget = new THREE.WebGLRenderTarget(width, height, {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: true,
  });

  const postScene = new THREE.Scene();
  const postCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const postMaterial = new THREE.ShaderMaterial({
    vertexShader: POST_VERTEX,
    fragmentShader: POST_FRAGMENT,
    uniforms: {
      tPrimary: { value: primaryTarget.texture },
      tSecondary: { value: secondaryTarget.texture },
      uUseSecondary: { value: 0 },
      uMix: { value: 0 },
      uFade: { value: 0 },
      uGrade: { value: postFx ? 1 : 0 },
      uFrame: { value: 0 },
    },
    depthTest: false,
    depthWrite: false,
  });
  const postQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), postMaterial);
  postQuad.frustumCulled = false;
  postScene.add(postQuad);

  // Burned-in captions. Drawn into a 2D canvas and composited over the frame,
  // because most Shorts are watched muted: the captions are part of the picture,
  // not an accessibility extra bolted on later.
  const captionCanvas: HTMLCanvasElement | OffscreenCanvas | null =
    typeof document !== 'undefined'
      ? document.createElement('canvas')
      : typeof OffscreenCanvas !== 'undefined'
        ? new OffscreenCanvas(1024, 512)
        : null;
  if (captionCanvas) {
    captionCanvas.width = 1024;
    captionCanvas.height = 512;
  }
  const captionCtx = captionCanvas
    ? (captionCanvas.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null)
    : null;
  const captionTexture = captionCanvas ? new THREE.CanvasTexture(captionCanvas as HTMLCanvasElement) : null;
  const captionScene = new THREE.Scene();
  const captionCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  if (captionTexture) {
    captionTexture.colorSpace = THREE.SRGBColorSpace;
    const captionMaterial = new THREE.MeshBasicMaterial({
      map: captionTexture,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), captionMaterial);
    quad.frustumCulled = false;
    captionScene.add(quad);
  }
  let lastCaption = '\u0000';

  const drawCaption = (text: string) => {
    if (!captionCtx || !captionCanvas || !captionTexture) return;
    captionCtx.clearRect(0, 0, captionCanvas.width, captionCanvas.height);
    if (!text) {
      captionTexture.needsUpdate = true;
      return;
    }
    const maxWidth = captionCanvas.width * 0.84;
    const fontSize = 46;
    captionCtx.font = `700 ${fontSize}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
    captionCtx.textAlign = 'center';
    captionCtx.textBaseline = 'middle';

    // Greedy wrap by measured width, max three lines.
    const words = text.split(/\s+/);
    const lines: string[] = [];
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (captionCtx.measureText(candidate).width > maxWidth && current) {
        lines.push(current);
        current = word;
      } else {
        current = candidate;
      }
      if (lines.length === 3) break;
    }
    if (current && lines.length < 3) lines.push(current);

    const lineHeight = fontSize * 1.28;
    const startY = captionCanvas.height - 96 - (lines.length - 1) * lineHeight;

    lines.forEach((line, index) => {
      const y = startY + index * lineHeight;
      captionCtx.lineWidth = 10;
      captionCtx.strokeStyle = 'rgba(0,0,0,0.85)';
      captionCtx.strokeText(line, captionCanvas.width / 2, y);
      captionCtx.fillStyle = '#ffffff';
      captionCtx.fillText(line, captionCanvas.width / 2, y);
    });
    captionTexture.needsUpdate = true;
  };

  const captionAt = (timeMs: number): string => {
    for (const cue of story.captions) {
      if (timeMs >= cue.atMs && timeMs < cue.atMs + cue.durationMs) return cue.text;
    }
    return '';
  };

  let visemeOpen = 0;
  let visemeWide = 0;
  let lastFrame: StoryFrame | null = null;

  /** Apply one scene's actor states to its rigs. */
  const applyActors = (sceneFrame: StoryFrame['primary'], timeMs: number) => {
    const rigs = actorsForScene(sceneFrame.sceneId);
    for (const actorFrame of sceneFrame.actors) {
      const entry = rigs.get(actorFrame.actorId);
      if (!entry) continue;
      applyActor(entry.rig, actorFrame, timeMs);
    }
  };

  const applyActor = (rig: Rig, actorFrame: ActorFrame, timeMs: number) => {
    rig.root.position.set(actorFrame.position[0], actorFrame.position[1], actorFrame.position[2]);
    rig.root.rotation.y = actorFrame.facing;

    let pose = sampleClip(actorFrame.clipId, actorFrame.clipTimeMs).joints;
    let offsetY = sampleClip(actorFrame.clipId, actorFrame.clipTimeMs).offsetY;

    if (actorFrame.transition) {
      // Blend the outgoing clip into the new one so action changes are not pops.
      const previous = sampleClip(actorFrame.transition.fromClipId, actorFrame.clipTimeMs);
      pose = blendPoses(previous.joints, pose, actorFrame.transition.weight);
      offsetY = previous.offsetY + (offsetY - previous.offsetY) * actorFrame.transition.weight;
    }

    applyPoseToRig(rig, pose);
    rig.root.position.y = actorFrame.position[1] + offsetY;

    // Blink: derived from time so it is identical on every render of a frame.
    const blinkPhase = ((timeMs / 1000) * 0.37) % 1;
    const blink = blinkPhase > 0.94 ? 0.12 : 1;
    for (const eye of rig.eyes) eye.scale.y = blink;

    // Mouth follows the narration only for characters who are talking.
    const talking = actorFrame.clipId === 'talk' || actorFrame.clipId === 'nod';
    const open = talking ? visemeOpen : 0;
    const wide = talking ? visemeWide : 0;
    rig.mouth.scale.y = 1 + open * 3.4;
    rig.mouth.scale.x = 1 + wide * 1.9;
  };

  const renderScene = (sceneFrame: StoryFrame['primary'], target: THREE.WebGLRenderTarget, timeMs: number) => {
    const stageSet = sets.get(sceneFrame.setId);
    if (!stageSet) return;
    applyActors(sceneFrame, timeMs);
    camera.fov = sceneFrame.camera.fov;
    camera.position.set(
      sceneFrame.camera.position[0],
      sceneFrame.camera.position[1],
      sceneFrame.camera.position[2],
    );
    camera.lookAt(
      sceneFrame.camera.target[0],
      sceneFrame.camera.target[1],
      sceneFrame.camera.target[2],
    );
    camera.updateProjectionMatrix();
    renderer.setRenderTarget(target);
    renderer.clear();
    renderer.render(stageSet.scene, camera);
  };

  function renderFrame(frame: number): void {
    const loopMs = story.durationMs;
    const timeMs = loopMs > 0 ? ((frame * 1000) / fps) % loopMs : 0;
    const state = evaluateStory(story, timeMs);
    lastFrame = state;

    renderScene(state.primary, primaryTarget, timeMs);

    const crossfading = state.secondary !== null && state.mix > 0;
    if (crossfading && state.secondary) {
      renderScene(state.secondary, secondaryTarget, timeMs);
    }

    postMaterial.uniforms.uUseSecondary.value = crossfading ? 1 : 0;
    postMaterial.uniforms.uMix.value = state.mix;
    postMaterial.uniforms.uFade.value = state.fadeOut;
    postMaterial.uniforms.uFrame.value = frame % 997;

    renderer.setRenderTarget(null);
    renderer.clear();
    renderer.render(postScene, postCamera);

    const caption = captionAt(timeMs);
    if (caption !== lastCaption) {
      lastCaption = caption;
      drawCaption(caption);
    }
    if (caption && captionTexture) {
      renderer.autoClear = false;
      renderer.render(captionScene, captionCamera);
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

  const shotCount = story.scenes.reduce((total, scene) => total + scene.shots.length, 0);
  const actorCount = story.scenes.reduce((total, scene) => total + scene.actors.length, 0);

  return {
    width,
    height,
    renderFrame,
    setViseme(open: number, wide: number) {
      visemeOpen = open;
      visemeWide = wide;
    },
    info(): StageEngineInfo {
      return {
        rendererDescription,
        drawCalls: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
        textures: renderer.info.memory.textures,
        programs: renderer.info.programs?.length ?? 0,
        scenes: story.scenes.length,
        shots: shotCount,
        actors: actorCount,
        storyTitle: story.title,
      };
    },
    describe(frame: number) {
      const state = lastFrame ?? evaluateStory(story, ((frame * 1000) / fps) % story.durationMs);
      return {
        sceneId: state.primary.sceneId,
        shotId: state.primary.shotId,
        camera: state.primary.camera.id,
        clipIds: state.primary.actors.map((actor) => actor.clipId),
      };
    },
    dispose() {
      postQuad.geometry.dispose();
      postMaterial.dispose();
      primaryTarget.dispose();
      secondaryTarget.dispose();
      for (const rigs of sceneActors) {
        for (const entry of rigs.actors.values()) entry.rig.dispose();
      }
      crowdGeometry.dispose();
      crowdMaterial.dispose();
      for (const mesh of crowdMeshes) mesh.dispose();
      captionTexture?.dispose();
      for (const stageSet of sets.values()) stageSet.dispose();
      renderer.dispose();
    },
  };
}

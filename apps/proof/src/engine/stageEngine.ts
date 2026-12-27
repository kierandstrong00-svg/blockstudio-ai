import * as THREE from 'three';
import { CHARACTERS } from '../stage/catalog';
import { applyPoseToRig, buildRig, type Rig } from '../stage/rig';
import { blendPoses, sampleClip } from '../stage/clips';
import { buildSet, type StageSet } from '../stage/sets';
import { evaluateStory } from '../stage/director';
import { DEMO_STORY } from '../stage/story';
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
  const story = options.story ?? DEMO_STORY;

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
      for (const stageSet of sets.values()) stageSet.dispose();
      renderer.dispose();
    },
  };
}

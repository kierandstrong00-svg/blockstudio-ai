import * as THREE from 'three';
import { CHARACTERS } from '../stage/catalog';
import { applyPoseToRig, buildRig, type Rig } from '../stage/rig';
import { blendPoses, sampleClip } from '../stage/clips';
import { buildSet, type StageSet } from '../stage/sets';
import { evaluateStory } from '../stage/director';
import { getStory } from '../stage/stories';
import { captionChunkAt, type CaptionChunk } from '../stage/captions';
import type { ActorFrame, Mood, SetId, Story, StoryFrame } from '../stage/types';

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

/**
 * Expressions are a small, explicit table rather than procedural noise: a brow
 * angle has to mean the same thing every time or the character reads as broken.
 * Numbers are fractions of head size, which is why the rig exposes it.
 */
interface Expression {
  /** Brow height offset, in head-size fractions. Negative lowers. */
  browLift: number;
  /** Inner-end drop, in radians. Positive is the angry /\ shape. */
  browTilt: number;
  /** Rest width multiplier for the mouth. */
  mouthX: number;
  /** Rest height multiplier for the mouth. */
  mouthY: number;
}

const EXPRESSIONS: Record<Mood, Expression> = {
  neutral: { browLift: 0, browTilt: 0.03, mouthX: 1, mouthY: 1 },
  happy: { browLift: 0.09, browTilt: -0.1, mouthX: 1.2, mouthY: 1.55 },
  sad: { browLift: 0.05, browTilt: -0.26, mouthX: 0.86, mouthY: 0.7 },
  tense: { browLift: -0.06, browTilt: 0.16, mouthX: 0.9, mouthY: 0.78 },
  angry: { browLift: -0.1, browTilt: 0.34, mouthX: 0.8, mouthY: 0.62 },
  fearful: { browLift: 0.13, browTilt: -0.2, mouthX: 0.72, mouthY: 2.1 },
};

/** How strongly a shot type makes the subject hold eye contact with the lens. */
const LOOK_STRENGTH: Partial<Record<string, number>> = {
  closeup: 0.75,
  medium: 0.45,
  lowAngle: 0.3,
};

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
  /** Static placement plus the phase each figure sways on. */
  interface CrowdFigure {
    x: number;
    y: number;
    z: number;
    scale: number;
    facing: number;
    phase: number;
  }
  const crowdScenes: Array<{ mesh: THREE.InstancedMesh; figures: CrowdFigure[] }> = [];
  story.scenes.forEach((scene, sceneIndex) => {
    const count = scene.crowd ?? 0;
    if (count <= 0) return;
    const stageSet = sets.get(scene.setId);
    if (!stageSet) return;
    const total = Math.min(count, 48);
    const mesh = new THREE.InstancedMesh(crowdGeometry, crowdMaterial, total);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const rand = (n: number) => {
      const value = Math.sin((n + 1) * 12.9898 + sceneIndex * 78.233) * 43758.5453;
      return value - Math.floor(value);
    };
    const bounds = stageSet.bounds;
    const matrix = new THREE.Matrix4();
    const figures: CrowdFigure[] = [];
    const tint = new THREE.Color();
    for (let i = 0; i < total; i += 1) {
      const x = bounds.minX * 0.2 + rand(i) * bounds.maxX * 1.15;
      const z = bounds.minZ + 1.6 + rand(i + 31) * 2.2;
      const scale = 0.88 + rand(i + 61) * 0.32;
      const facing = rand(i + 91) * Math.PI * 2;
      const phase = rand(i + 127) * Math.PI * 2;
      figures.push({ x, y: 0.58 * scale, z, scale, facing, phase });
      matrix.makeRotationY(facing);
      matrix.scale(new THREE.Vector3(scale, scale, scale));
      matrix.setPosition(x, 0.58 * scale, z);
      mesh.setMatrixAt(i, matrix);
      // A crowd in one colour reads as scenery; a crowd in a spread of similar
      // dark tones reads as people.
      tint.setHSL(0.58 + rand(i + 151) * 0.14, 0.16 + rand(i + 173) * 0.14, 0.16 + rand(i + 197) * 0.16);
      mesh.setColorAt(i, tint);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    stageSet.scene.add(mesh);
    crowdMeshes.push(mesh);
    crowdScenes.push({ mesh, figures });
  });

  /**
   * Figures breathe and shift weight. Static extras are the single clearest
   * tell that a shot is a render rather than a place, and this costs one matrix
   * write per figure.
   */
  const crowdMatrix = new THREE.Matrix4();
  const crowdQuat = new THREE.Quaternion();
  const crowdEuler = new THREE.Euler();
  const crowdScale = new THREE.Vector3();
  const crowdPosition = new THREE.Vector3();
  const updateCrowd = (timeMs: number) => {
    const t = timeMs / 1000;
    for (const entry of crowdScenes) {
      const { mesh, figures } = entry;
      for (let i = 0; i < figures.length; i += 1) {
        const figure = figures[i];
        const sway = Math.sin(t * 0.9 + figure.phase) * 0.055;
        const bob = Math.sin(t * 1.35 + figure.phase * 1.7) * 0.012;
        crowdEuler.set(0, figure.facing + sway, 0);
        crowdQuat.setFromEuler(crowdEuler);
        crowdScale.setScalar(figure.scale);
        crowdPosition.set(figure.x, figure.y + bob, figure.z);
        crowdMatrix.compose(crowdPosition, crowdQuat, crowdScale);
        mesh.setMatrixAt(i, crowdMatrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
    }
  };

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
  //
  // The canvas is created at the frame size. It previously was not (1024x512
  // against a 9:16 frame), and because the quad is full-screen the type was
  // stretched vertically by more than three — every caption was the wrong
  // shape. Anything that draws into a full-screen quad has to match its aspect.
  const captionCanvas: HTMLCanvasElement | OffscreenCanvas | null =
    typeof document !== 'undefined'
      ? document.createElement('canvas')
      : typeof OffscreenCanvas !== 'undefined'
        ? new OffscreenCanvas(width, height)
        : null;
  if (captionCanvas) {
    captionCanvas.width = width;
    captionCanvas.height = height;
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
  let lastCaptionKey = '\u0000';

  const CAPTION_FAMILY = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  const CAPTION_ACCENT = '#ffd93d';
  const POP_MS = 160;

  /**
   * Draws the current word chunk. Two or three words, the spoken one picked out
   * in accent, everything outlined so it survives a bright sky behind it.
   */
  const drawCaption = (chunk: CaptionChunk | null, timeMs: number) => {
    if (!captionCtx || !captionCanvas || !captionTexture) return;
    const W = captionCanvas.width;
    const H = captionCanvas.height;
    captionCtx.setTransform(1, 0, 0, 1, 0, 0);
    captionCtx.globalAlpha = 1;
    captionCtx.clearRect(0, 0, W, H);
    if (!chunk) {
      captionTexture.needsUpdate = true;
      return;
    }

    const entries = chunk.words
      .map((word, index) => ({ text: word.text.trim(), index }))
      .filter((entry) => entry.text.length > 0);
    if (entries.length === 0) {
      captionTexture.needsUpdate = true;
      return;
    }

    const sizeFraction = entries.length === 1 ? 0.084 : entries.length === 2 ? 0.074 : 0.062;
    const fontSize = Math.round(H * sizeFraction);
    captionCtx.font = `800 ${fontSize}px ${CAPTION_FAMILY}`;
    captionCtx.textAlign = 'left';
    captionCtx.textBaseline = 'middle';

    // Lay the chunk out by measured width, at most two lines.
    const maxWidth = W * 0.88;
    const space = captionCtx.measureText(' ').width;
    const widths = entries.map((entry) => captionCtx.measureText(entry.text).width);
    const rows: Array<Array<{ text: string; index: number; width: number }>> = [[]];
    let rowWidth = 0;
    entries.forEach((entry, i) => {
      const width = widths[i];
      const projected = rowWidth === 0 ? width : rowWidth + space + width;
      if (projected > maxWidth && rowWidth > 0 && rows.length < 2) {
        rows.push([]);
        rowWidth = 0;
      }
      rows[rows.length - 1].push({ text: entry.text, index: entry.index, width });
      rowWidth = rowWidth === 0 ? width : rowWidth + space + width;
    });

    const lineHeight = fontSize * 1.1;
    const blockHeight = rows.length * lineHeight;
    const centreY = H * 0.7;

    // Entrance: a short scale-and-rise so a new chunk lands with intent instead
    // of snapping on.
    const elapsed = Math.max(0, timeMs - chunk.startedAtMs);
    const pop = Math.min(1, elapsed / POP_MS);
    const eased = 1 - Math.pow(1 - pop, 3);
    const scale = 0.9 + 0.1 * eased;

    captionCtx.save();
    captionCtx.translate(W / 2, centreY);
    captionCtx.scale(scale, scale);
    captionCtx.globalAlpha = 0.35 + 0.65 * eased;
    captionCtx.lineJoin = 'round';
    captionCtx.miterLimit = 2;

    rows.forEach((row, rowIndex) => {
      const total = row.reduce((sum, item) => sum + item.width, 0) + space * (row.length - 1);
      let x = -total / 2;
      const y = -blockHeight / 2 + rowIndex * lineHeight + lineHeight / 2;
      for (const item of row) {
        const active = item.index === chunk.active;
        captionCtx.shadowColor = 'rgba(0,0,0,0.55)';
        captionCtx.shadowBlur = fontSize * 0.22;
        captionCtx.shadowOffsetY = fontSize * 0.06;
        captionCtx.lineWidth = fontSize * 0.2;
        captionCtx.strokeStyle = 'rgba(0,0,0,0.92)';
        captionCtx.strokeText(item.text, x, y);
        captionCtx.shadowColor = 'transparent';
        captionCtx.shadowBlur = 0;
        captionCtx.shadowOffsetY = 0;
        captionCtx.fillStyle = active ? CAPTION_ACCENT : '#ffffff';
        captionCtx.fillText(item.text, x, y);
        x += item.width + space;
      }
    });

    captionCtx.restore();
    captionTexture.needsUpdate = true;
  };

  const captionAt = (timeMs: number): CaptionChunk | null => {
    for (const cue of story.captions) {
      if (timeMs >= cue.atMs && timeMs < cue.atMs + cue.durationMs) return captionChunkAt(cue, timeMs);
    }
    return null;
  };

  let visemeOpen = 0;
  let visemeWide = 0;
  let lastFrame: StoryFrame | null = null;

  /** Apply one scene's actor states to its rigs. */
  const applyActors = (
    sceneFrame: StoryFrame['primary'],
    timeMs: number,
    look: { cameraPos: THREE.Vector3; strength: number },
  ) => {
    const rigs = actorsForScene(sceneFrame.sceneId);
    for (const actorFrame of sceneFrame.actors) {
      const entry = rigs.get(actorFrame.actorId);
      if (!entry) continue;
      // Only the actor the shot is framed on makes eye contact; everyone else
      // keeps playing to the scene, or the frame fills with people staring.
      const strength = actorFrame.actorId === sceneFrame.subject ? look.strength : 0;
      applyActor(entry.rig, actorFrame, timeMs, look.cameraPos, strength);
    }
  };

  const applyActor = (
    rig: Rig,
    actorFrame: ActorFrame,
    timeMs: number,
    cameraPos: THREE.Vector3 | null,
    lookStrength: number,
  ) => {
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

    // Eye contact. Yaw is clamped to what a neck can actually do, then split
    // between neck and head so the turn is not a single hinge.
    let localYaw = 0;
    if (cameraPos && lookStrength > 0) {
      const dx = cameraPos.x - actorFrame.position[0];
      const dz = cameraPos.z - actorFrame.position[2];
      let delta = Math.atan2(dx, dz) - actorFrame.facing;
      delta = Math.atan2(Math.sin(delta), Math.cos(delta));
      localYaw = Math.max(-0.62, Math.min(0.62, delta)) * lookStrength;
      rig.joints.head.rotation.y += localYaw * 0.8;
      rig.joints.neck.rotation.y += localYaw * 0.25;
      rig.joints.head.rotation.x -= 0.06 * lookStrength;
    }

    // Blink: derived from time so it is identical on every render of a frame.
    const blinkPhase = ((timeMs / 1000) * 0.37) % 1;
    const blink = blinkPhase > 0.94 ? 0.12 : 1;
    for (const eye of rig.eyes) eye.scale.y = blink;

    // Expression: brows carry most of it, the mouth rest shape carries the rest.
    const expression = EXPRESSIONS[actorFrame.mood] ?? EXPRESSIONS.neutral;
    for (const brow of rig.brows) {
      const side = (brow.userData.side as number) || 1;
      const baseY = (brow.userData.baseY as number) ?? brow.position.y;
      brow.position.y = baseY + rig.headSize * expression.browLift * 0.32;
      brow.rotation.z = side * expression.browTilt;
    }
    for (const pupil of rig.pupils) {
      const baseX = (pupil.userData.baseX as number) ?? pupil.position.x;
      pupil.position.x = baseX + localYaw * rig.headSize * 0.07;
    }

    // Mouth follows the narration for characters who are talking, offset by the
    // expression's rest shape (a fearful mouth is open even in silence).
    const talking = actorFrame.clipId === 'talk' || actorFrame.clipId === 'nod';
    const open = talking ? visemeOpen : 0;
    const wide = talking ? visemeWide : 0;
    rig.mouth.scale.x = expression.mouthX + wide * 1.6;
    rig.mouth.scale.y = expression.mouthY + open * 2.8;
  };

  const renderScene = (sceneFrame: StoryFrame['primary'], target: THREE.WebGLRenderTarget, timeMs: number) => {
    const stageSet = sets.get(sceneFrame.setId);
    if (!stageSet) return;
    camera.fov = sceneFrame.camera.fov;

    // Handheld: a shoulder-held camera is never perfectly still. Two detuned
    // sines give a drift that never obviously repeats, and because it is a pure
    // function of time the same frame renders identically on resume.
    const t = timeMs / 1000;
    const amplitude = sceneFrame.camera.id === 'orbit' ? 0.024 : sceneFrame.camera.id === 'wide' ? 0.02 : 0.012;
    const driftX = Math.sin(t * 1.7 + 0.4) * 0.6 + Math.sin(t * 3.1 + 2.2) * 0.4;
    const driftY = Math.sin(t * 2.3 + 1.1) * 0.6 + Math.sin(t * 4.3 + 0.7) * 0.4;

    camera.position.set(
      sceneFrame.camera.position[0] + driftX * amplitude,
      sceneFrame.camera.position[1] + driftY * amplitude * 0.7,
      sceneFrame.camera.position[2],
    );
    camera.lookAt(
      sceneFrame.camera.target[0] + driftX * amplitude * 0.45,
      sceneFrame.camera.target[1] + driftY * amplitude * 0.45,
      sceneFrame.camera.target[2],
    );
    camera.updateProjectionMatrix();

    applyActors(sceneFrame, timeMs, {
      cameraPos: camera.position,
      strength: LOOK_STRENGTH[sceneFrame.camera.id] ?? 0,
    });

    renderer.setRenderTarget(target);
    renderer.clear();
    renderer.render(stageSet.scene, camera);
  };

  function renderFrame(frame: number): void {
    const loopMs = story.durationMs;
    const timeMs = loopMs > 0 ? ((frame * 1000) / fps) % loopMs : 0;
    const state = evaluateStory(story, timeMs);
    lastFrame = state;

    updateCrowd(timeMs);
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

    const chunk = captionAt(timeMs);
    if (chunk) {
      // Redraw when the chunk or the spoken word changes — and every frame for
      // the first moments of a chunk, while its entrance animates.
      const animating = timeMs - chunk.startedAtMs < POP_MS + 20;
      if (chunk.key !== lastCaptionKey || animating) {
        lastCaptionKey = chunk.key;
        drawCaption(chunk, timeMs);
      }
      if (captionTexture) {
        renderer.autoClear = false;
        renderer.render(captionScene, captionCamera);
        renderer.autoClear = true;
      }
    } else if (lastCaptionKey !== '\u0000') {
      lastCaptionKey = '\u0000';
      drawCaption(null, timeMs);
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

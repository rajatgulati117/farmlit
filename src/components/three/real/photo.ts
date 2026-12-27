/**
 * Takes a photo of the family's plan by following light rays round the balcony,
 * then smooths out the grain. Runs on the person's own device; nothing is sent.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { WebGLPathTracer } from 'three-gpu-pathtracer';
import type { BalconyProfile, CropSpec, FarmletPlan } from '@/types/contracts';
import { createCleaner } from './clean';
import { isTouch } from './device';
import { loadFilm } from './film';
import { MODEL_URLS, type ModelName, type Models } from './equipment-parts';
import { buildFarm } from './farm';
import { getSunPosition, insideView } from './framing';
import { lastView } from './last-view';
import { LIGHTING, OUTDOORS_HDR, OUTDOORS_VIEW, sunlight } from './light';
import { loadSurfaces } from './surfaces';

async function loadModels(): Promise<Models> {
  const loader = new GLTFLoader();
  const pairs = await Promise.all(Object.entries(MODEL_URLS).map(async ([name, url]) => [name as ModelName, (await loader.loadAsync(url)).scene] as const));
  return Object.fromEntries(pairs) as unknown as Models;
}

/**
 * The tracer cannot read instanced meshes, and it needs the same colour layout
 * on every mesh, so this makes a plain copy of everything the camera can see.
 */
function flatten(source: THREE.Object3D): THREE.Group {
  const shells = new Map<THREE.BufferGeometry, THREE.BufferGeometry>();
  const shellOf = (g: THREE.BufferGeometry) => {
    let shell = shells.get(g);
    if (!shell) {
      const count = g.attributes.position.count, from = g.attributes.color, colour = new Float32Array(count * 4).fill(1);
      if (from) for (let i = 0; i < count; i++) colour.set([from.getX(i), from.getY(i), from.getZ(i)], i * 4);
      shell = new THREE.BufferGeometry();
      shell.setIndex(g.index);
      for (const name of ['position', 'normal', 'uv']) if (g.attributes[name]) shell.setAttribute(name, g.attributes[name]);
      shell.setAttribute('color', new THREE.BufferAttribute(colour, 4));
      shells.set(g, shell);
    }
    return shell;
  };
  const out = new THREE.Group(), matrix = new THREE.Matrix4();
  source.updateMatrixWorld(true);
  source.traverseVisible((o) => {
    if (!(o instanceof THREE.Mesh) || o.userData.shadowOnly) return;
    const copies = o instanceof THREE.InstancedMesh ? o.count : 1;
    for (let i = 0; i < copies; i++) {
      const mesh = new THREE.Mesh(shellOf(o.geometry), o.material);
      if (o instanceof THREE.InstancedMesh) { o.getMatrixAt(i, matrix); mesh.matrix.multiplyMatrices(o.matrixWorld, matrix); }
      else mesh.matrix.copy(o.matrixWorld);
      mesh.matrixAutoUpdate = false;
      mesh.castShadow = mesh.receiveShadow = true;
      out.add(mesh);
    }
  });
  return out;
}

export interface PhotoProgress { share: number; seconds: number; done: boolean }
export interface PhotoRequest {
  /** The picture is drawn into a canvas placed in this element, at its shape */
  frame: HTMLElement;
  balcony: BalconyProfile;
  plan: FarmletPlan;
  crops: Record<string, CropSpec>;
  sunHourOfDay: number;
  onProgress: (progress: PhotoProgress) => void;
  signal: AbortSignal;
}

/** Waits for the graphics chip to finish. Work queued faster than it can keep up makes the browser stop the photo. */
async function chipIdle(gl: WebGL2RenderingContext): Promise<void> {
  const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  if (!fence) return;
  gl.flush();
  while (gl.clientWaitSync(fence, 0, 0) === gl.TIMEOUT_EXPIRED) await new Promise((resolve) => setTimeout(resolve, 4));
  gl.deleteSync(fence);
}

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve)));

/** Resolves with the finished canvas. Cleans up after itself when the signal aborts. */
export async function takePhoto({ frame, balcony, plan, crops, sunHourOfDay, onProgress, signal }: PhotoRequest): Promise<HTMLCanvasElement> {
  const touch = isTouch();
  const [models, sky, street] = await Promise.all([loadModels(), new RGBELoader().loadAsync(OUTDOORS_HDR), new THREE.TextureLoader().loadAsync(OUTDOORS_VIEW), loadSurfaces()]);
  signal.throwIfAborted();
  sky.mapping = street.mapping = THREE.EquirectangularReflectionMapping;
  street.colorSpace = THREE.SRGBColorSpace;

  // Same shape as the space on screen, and enough pixels to be worth saving
  const aspect = Math.max(0.4, frame.clientWidth / Math.max(1, frame.clientHeight)), pixels = touch ? 700_000 : 1_400_000;
  const width = Math.round(Math.sqrt(pixels * aspect)), height = Math.round(width / aspect);

  loadFilm();
  const canvas = document.createElement('canvas');
  const renderer = new THREE.WebGLRenderer({ canvas, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
  const discard: (() => void)[] = [() => { sky.dispose(); street.dispose(); }, () => { renderer.dispose(); renderer.forceContextLoss(); canvas.remove(); }];
  signal.addEventListener('abort', () => discard.forEach((run) => run()), { once: true });
  renderer.setSize(width, height, false);
  renderer.toneMapping = THREE.CustomToneMapping;
  renderer.toneMappingExposure = LIGHTING.exposure;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const view = lastView(plan.id) ?? insideView(balcony, plan, aspect);
  const camera = new THREE.PerspectiveCamera(view.fov, aspect, 0.1, 300);
  camera.position.set(...view.position);
  camera.lookAt(...view.target);
  camera.updateMatrixWorld();

  const farm = buildFarm(balcony, plan, models, touch ? 200_000 : 600_000);
  farm.cutAway(camera.position);
  discard.push(farm.dispose);
  const scene = new THREE.Scene();
  scene.background = street;
  scene.backgroundIntensity = LIGHTING.view;
  scene.environment = sky;
  scene.environmentIntensity = LIGHTING.sky;
  scene.add(flatten(farm.group));

  // A sun with a real size gives shadows that soften with distance
  const { length, width: deep } = balcony.dimensionsFt, reach = Math.hypot(length, deep, 7) / 2 + 0.5, away = 30;
  const { colour, strength } = sunlight(sunHourOfDay);
  const sun = new THREE.SpotLight(colour, strength * away * away, 0, Math.min(1.2, Math.atan(reach / away) * 1.25), 0.2, 2);
  sun.target.position.set(length / 2, 2.5, deep / 2);
  sun.position.set(...getSunPosition(sunHourOfDay)).setLength(away).add(sun.target.position);
  Object.assign(sun, { radius: 0.32 });
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.012;
  sun.shadow.camera.near = 8;
  scene.add(sun, sun.target);
  scene.updateMatrixWorld(true);

  // Something to look at while the real picture is worked out
  renderer.render(scene, camera);
  frame.replaceChildren(canvas);
  await nextFrame();
  signal.throwIfAborted();

  const tracer = new WebGLPathTracer(renderer);
  // In this version of the tracer, dispose() always throws. Without the catch, nothing after it would be cleaned up.
  discard.unshift(() => { try { tracer.dispose(); } catch { /* the renderer is thrown away next */ } });
  Object.assign(tracer, {
    bounces: 6, transmissiveBounces: 4, filterGlossyFactor: 0.5, renderDelay: 0, fadeDuration: 0,
    minSamples: 1, dynamicLowRes: false, rasterizeScene: false, renderToCanvas: false, renderScale: 1,
  });
  tracer.tiles.set(touch ? 4 : 3, touch ? 4 : 3);
  tracer.textureSize.set(touch ? 512 : 1024, touch ? 512 : 1024);
  // Plain noise is easier to smooth away than the tracer's default dot pattern
  (tracer as unknown as { _pathTracer: { material: { setDefine: (name: string, value: number) => void } } })._pathTracer.material.setDefine('RANDOM_TYPE', 0);

  // Leaves let some light through for real here, instead of the live view's shortcut
  const leaves = new Set<THREE.MeshPhysicalMaterial>();
  scene.traverse((o) => { if (o instanceof THREE.Mesh && o.material.userData.isLeaf) leaves.add(o.material); });
  leaves.forEach((m) => { Object.assign(m, { transmission: 0.15, thickness: 0, ior: 1.35 }); m.color.setScalar(1.3); });
  try {
    tracer.setScene(scene, camera);
  } finally {
    leaves.forEach((m) => { m.transmission = 0; m.color.setScalar(1); });
  }

  const clean = createCleaner(renderer, scene, camera);
  const wanted = touch ? 40 : 100, enough = 8, longest = touch ? 90 : 150;
  const started = performance.now();
  let shown = 0, lastShown = 0;
  const show = () => {
    clean(tracer.target.texture, tracer.target.width, tracer.target.height, tracer.samples);
    shown = tracer.samples;
    lastShown = performance.now();
  };
  for (;;) {
    await nextFrame();
    signal.throwIfAborted();
    if (renderer.getContext().isContextLost()) throw new Error('The graphics chip stopped the photo');
    tracer.renderSample();
    await chipIdle(renderer.getContext() as WebGL2RenderingContext);
    signal.throwIfAborted();
    const { samples } = tracer, seconds = (performance.now() - started) / 1000;
    // A slow device stops early with a slightly softer picture
    const done = samples >= wanted || (seconds > longest && samples >= enough);
    if (done || (samples >= 2 && samples >= shown * 1.6 && performance.now() - lastShown > 1500)) show();
    onProgress({ share: done ? 1 : Math.min(0.99, Math.max(samples / wanted, Math.min(1, samples / enough) * Math.min(1, seconds / longest))), seconds, done });
    if (done) return canvas;
  }
}

import {
  Mesh, NeutralToneMapping, OrthographicCamera, Quaternion, Raycaster, Scene, Vector3, WebGLRenderer,
} from 'three';
import { createGeometry } from './logo-geometry.js';
import { createAmbientLight, createLogoMaterial, createStudio } from './logo-material.js';
import { convexHull } from './logo-math.js';
import { decodeMesh } from './logo-mesh-codec.js';
import { createPhysics, STEP } from './logo-physics.js';
import shape from './logo-shape.json' with { type: 'json' };

const IMAGE_ASPECT = 686 / 656;
const MAX_PIXEL_RATIO = 2;
const MAX_FRAME_TIME = 0.05;
const RETURN_TIME = 0.65;
const PUSH_SPEED = 0.8;
const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };

const slot = document.querySelector('.logo-slot');
const fallback = slot.querySelector('.logo');
const stage = document.querySelector('.logo-stage');
const handle = stage.querySelector('.logo-handle');
const help = stage.querySelector('.logo-help');
const resetButton = document.querySelector('.logo-reset');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

let renderer;
try {
  renderer = new WebGLRenderer({ alpha: true, antialias: true });
  const response = await fetch(LOGO_MESH_URL);
  if (!response.ok) throw new Error(`Logo mesh request failed (${response.status})`);
  start(createGeometry(await decodeMesh(await response.arrayBuffer())));
} catch (error) {
  renderer?.dispose();
  stage.hidden = true;
  fallback.hidden = false;
  console.warn('Using the static logo:', error);
}

function start(geometry) {
  const canvas = renderer.domElement;
  canvas.className = 'logo-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  stage.prepend(canvas);
  renderer.toneMapping = NeutralToneMapping;
  renderer.toneMappingExposure = 1.6;

  const scene = new Scene();
  const mesh = new Mesh(geometry, createLogoMaterial());
  scene.add(mesh, createAmbientLight());
  let studio = createStudio(renderer);
  scene.environment = studio.texture;

  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
  camera.position.z = 10;
  const raycaster = new Raycaster();
  const towardPage = new Vector3(0, 0, -1);
  const vertex = new Vector3();
  const rotation = new Quaternion(); // Three.js cannot slerp to a Cannon quaternion.

  const physics = createPhysics(8, 6);
  const { body } = physics;
  // The body turns around its origin, so this radius bounds every orientation.
  const radius = Math.max(...physics.vertices.map(v => v.length()));

  let width, height, stageSize, pixelsPerUnit;
  let home = { x: 0, y: 0 };
  let touched = false;
  let activePointer = null, grabDepth = 0;
  let returning = null;
  let frame = 0, lastTime = 0, accumulator = 0;

  const toWorld = (clientX, clientY, z) => new Vector3(
    (clientX - width / 2) / pixelsPerUnit, (height / 2 - clientY) / pixelsPerUnit, z,
  );

  /** Pose the mesh between the last two physics steps; 1 is the current state. */
  function poseMesh(alpha) {
    mesh.position.lerpVectors(body.previousPosition, body.position, alpha);
    mesh.quaternion.copy(body.previousQuaternion).slerp(rotation.copy(body.quaternion), alpha);
    mesh.updateMatrixWorld();
  }

  /**
   * The stage is a square just larger than the logo that follows it. Snapping it to
   * device pixels, and moving the camera to match, keeps the image perfectly sharp.
   */
  function placeStage() {
    const snap = value => Math.round(value * devicePixelRatio) / devicePixelRatio;
    const left = snap(width / 2 + mesh.position.x * pixelsPerUnit - stageSize / 2);
    const top = snap(height / 2 - mesh.position.y * pixelsPerUnit - stageSize / 2);
    camera.position.copy(toWorld(left + stageSize / 2, top + stageSize / 2, camera.position.z));
    stage.style.translate = `${left}px ${top}px`;
    return { left, top };
  }

  /** Clip the hit region to the projected solid so it never covers the page around it. */
  function updateHandle({ left, top }) {
    const hull = convexHull(physics.vertices.map(v => {
      vertex.copy(v).applyMatrix4(mesh.matrixWorld).sub(camera.position);
      return { x: stageSize / 2 + vertex.x * pixelsPerUnit, y: stageSize / 2 - vertex.y * pixelsPerUnit };
    }));
    handle.style.clipPath = `polygon(${hull.map(p => `${p.x.toFixed(1)}px ${p.y.toFixed(1)}px`).join()})`;

    const xs = hull.map(p => p.x), ys = hull.map(p => p.y);
    const center = left + (Math.min(...xs) + Math.max(...xs)) / 2;
    const above = top + Math.min(...ys), below = top + Math.max(...ys);
    const helpTop = above >= 48 ? above - 40 : below + 12;
    help.style.translate = `${clamp(center, 60, width - 60) - left}px ${clamp(helpTop, 8, height - 40) - top}px`;
  }

  function draw(alpha = 1) {
    poseMesh(alpha);
    updateHandle(placeStage());
    renderer.render(scene, camera);
  }

  function layout() {
    release();
    const previousScale = pixelsPerUnit;
    const rect = slot.getBoundingClientRect();
    width = document.documentElement.clientWidth;
    height = innerHeight;
    // The model's outline is approximately one world unit wide.
    pixelsPerUnit = Math.min(rect.width, height / 2.5);

    const pixelRatio = Math.min(devicePixelRatio, MAX_PIXEL_RATIO);
    const resolution = Math.ceil((2 * radius * pixelsPerUnit + 2) * pixelRatio);
    if (canvas.width !== resolution) renderer.setSize(resolution, resolution, false);
    stageSize = resolution / pixelRatio;
    stage.style.width = stage.style.height = `${stageSize}px`;
    camera.right = camera.top = stageSize / pixelsPerUnit / 2;
    camera.left = camera.bottom = -camera.right;
    camera.updateProjectionMatrix();

    // Align the original image rectangle, not the silhouette's bounding box, to
    // preserve the image's transparent margins and exact position.
    home = toWorld(rect.left + rect.width / 2, rect.top + rect.height / 2, 0);
    home.x += shape.center.x - 0.5;
    home.y += shape.center.y + IMAGE_ASPECT / 2;

    if (touched) {
      body.position.scale(previousScale / pixelsPerUnit, body.position);
      body.wakeUp();
    }
    physics.resize(width / pixelsPerUnit, height / pixelsPerUnit);
    if (touched) {
      wake();
      draw();
    } else {
      reset();
    }
  }

  function tick(time) {
    const elapsed = lastTime ? Math.min((time - lastTime) / 1000, MAX_FRAME_TIME) : STEP;
    lastTime = time;
    frame = requestAnimationFrame(tick);
    if (returning) {
      returning.elapsed += elapsed;
      const t = returning.elapsed / RETURN_TIME;
      if (t >= 1) {
        reset();
        return;
      }
      const { from, to } = returning;
      const eased = t * t * (3 - 2 * t);
      physics.setPose(
        mesh.position.lerpVectors(from.position, to.position, eased),
        mesh.quaternion.slerpQuaternions(from.quaternion, to.quaternion, eased),
      );
      draw();
      return;
    }
    for (accumulator += elapsed; accumulator >= STEP; accumulator -= STEP) physics.step();
    if (physics.sleeping && !physics.dragging) {
      stop();
      draw();
    } else {
      draw(accumulator / STEP);
    }
  }

  function wake() {
    if (!frame && !document.hidden) frame = requestAnimationFrame(tick);
  }

  function stop() {
    cancelAnimationFrame(frame);
    frame = lastTime = accumulator = 0;
  }

  const currentPose = () => ({
    position: new Vector3().copy(body.position),
    quaternion: new Quaternion().copy(body.quaternion),
  });

  function reset({ smooth = false } = {}) {
    const from = currentPose();
    release();
    stop();
    physics.reset(home.x, home.y);
    touched = false;
    returning = null;
    resetButton.hidden = true;
    if (smooth && !reducedMotion.matches) {
      returning = { from, to: currentPose(), elapsed: 0 };
      physics.setPose(from.position, from.quaternion);
      wake();
    }
    draw();
  }

  function touch() {
    returning = null;
    touched = true;
    resetButton.hidden = false;
    wake();
  }

  function release() {
    if (activePointer === null) return;
    const id = activePointer;
    activePointer = null;
    physics.release();
    handle.classList.remove('is-dragging');
    if (handle.hasPointerCapture(id)) handle.releasePointerCapture(id);
  }

  handle.addEventListener('pointerdown', event => {
    if (activePointer !== null || !event.isPrimary || event.button !== 0) return;
    poseMesh(1);
    raycaster.set(toWorld(event.clientX, event.clientY, camera.position.z), towardPage);
    const [hit] = raycaster.intersectObject(mesh);
    if (!hit) return;
    event.preventDefault();
    handle.classList.add('pointer-focused', 'is-dragging');
    handle.focus({ preventScroll: true });
    handle.setPointerCapture(event.pointerId);
    activePointer = event.pointerId;
    grabDepth = hit.point.z;
    physics.grab(hit.point);
    touch();
  });
  handle.addEventListener('pointermove', event => {
    if (event.pointerId === activePointer) physics.move(toWorld(event.clientX, event.clientY, grabDepth));
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    handle.addEventListener(type, event => {
      if (event.pointerId === activePointer) release();
    });
  }
  handle.addEventListener('dblclick', () => reset({ smooth: true }));
  handle.addEventListener('blur', () => handle.classList.remove('pointer-focused'));
  handle.addEventListener('keydown', event => {
    handle.classList.remove('pointer-focused');
    if (event.key in ARROWS) {
      const [x, y] = ARROWS[event.key];
      physics.push(x * PUSH_SPEED, y * PUSH_SPEED);
      touch();
    } else if (event.key === 'Enter' || event.key === ' ') {
      reset({ smooth: true });
    } else {
      return;
    }
    event.preventDefault();
  });
  resetButton.addEventListener('click', () => {
    reset({ smooth: true });
    handle.classList.remove('pointer-focused');
    handle.focus({ preventScroll: true });
  });

  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') reset({ smooth: true });
  });
  document.addEventListener('visibilitychange', () => {
    release();
    stop();
    if (returning || !physics.sleeping) wake();
  });
  addEventListener('blur', release);
  addEventListener('resize', layout);
  addEventListener('scroll', () => { if (!touched) layout(); }, { passive: true });

  canvas.addEventListener('webglcontextlost', () => {
    reset();
    studio.dispose();
    stage.hidden = true;
    fallback.hidden = false;
  });
  canvas.addEventListener('webglcontextrestored', () => {
    // Reflections live in a GPU texture that does not survive a lost context.
    studio = createStudio(renderer);
    scene.environment = studio.texture;
    fallback.hidden = true;
    stage.hidden = false;
    layout();
  });

  layout();
  stage.hidden = false;
  document.fonts.ready.then(() => { if (!touched) layout(); });
}

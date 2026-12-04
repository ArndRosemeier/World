/**
 * The page: starts the simulation worker, draws the world from shared memory, and steers time.
 *
 * URL options: ?seed=1&agents=10000&shards=4&speed=1 (speed: 0, 1, 10, 100, 1000)&eye=x,z,distance[,heading,tilt]
 * &storm=H (the testbed's dragon storm, H game hours in).
 */
import { createRenderer, GraphicsUnavailable, Stage } from '@futuremagic/stage';
import { Color, DirectionalLight, HemisphereLight, Scene } from 'three/webgpu';
import { LandWorkers } from '../host/land';
import { startWorld } from '../host/web';
import { DAY, GAME_SECONDS_PER_REAL_SECOND, HOUR, TICK } from '../sim/time';
import { EagleCamera } from './camera';
import { KINDS } from './materials';
import { Terrain } from './terrain';
import { WorldView } from './view';

const SPEEDS = [0, 1, 10, 100, 1000] as const;

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`page: #${id} is missing from index.html`);
  return el as T;
};

/** The page's one error surface: a panel over the view that says what went wrong. */
function showError(what: string, err: unknown): void {
  const panel = $('error');
  const msg = err instanceof GraphicsUnavailable ? err.why : err instanceof Error ? err.message : String(err);
  panel.hidden = false;
  panel.textContent = `${what}\n\n${msg}`;
  console.error(what, err);
}

window.addEventListener('error', (e) => showError('Something went wrong', e.error ?? e.message));
window.addEventListener('unhandledrejection', (e) => showError('Something went wrong', e.reason));

function option(name: string, fallback: number): number {
  const raw = new URLSearchParams(location.search).get(name);
  if (raw === null) return fallback;
  const v = Number(raw);
  if (!Number.isFinite(v) || v < 0) throw new Error(`URL option ${name}=${raw} is not a number >= 0`);
  return v;
}

/** "Day 3, 14:05" for a game time. */
export function clockText(t: number): string {
  const day = Math.floor(t / DAY) + 1, s = t - (day - 1) * DAY;
  const h = Math.floor(s / 3_600), m = Math.floor((s % 3_600) / 60);
  return `Day ${day}, ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

async function main(): Promise<void> {
  if (!crossOriginIsolated) throw new Error('This page must be cross-origin isolated (COOP and COEP headers) to share memory between the simulation threads. Serve it with `npm run dev` or `npm run preview`.');
  const seed = option('seed', 1), agents = option('agents', 10_000);
  const shards = option('shards', Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 4) - 1)));
  let speedIndex = Math.max(0, SPEEDS.indexOf(option('speed', 1) as (typeof SPEEDS)[number]));
  const storm = new URLSearchParams(location.search).has('storm') ? option('storm', 0) : undefined;

  const canvas = $<HTMLCanvasElement>('view');
  const status = $('status');
  status.textContent = 'Starting the world…';
  const [{ renderer }, world] = await Promise.all([
    createRenderer(canvas, { backends: 'webgpu', depth: 'reversed', tone: 'agx' }),
    startWorld({ seed, agents, shards, ...(storm === undefined ? {} : { storm }) }),
  ]);
  world.failed.catch((e) => showError('The simulation stopped', e));

  const scene = new Scene();
  scene.background = new Color('#9db7cf');
  scene.add(new HemisphereLight(new Color('#dfe9f3'), new Color('#4a4636'), 1.6));
  const sun = new DirectionalLight(new Color('#fff4e0'), 2.2);
  sun.position.set(0.4, 1, 0.3);
  scene.add(sun);

  // The ground: built by a few land workers (besides the simulation's threads) into the terrain's tiles.
  let terrain: Terrain | null = null;
  const landThreads = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) - 1));
  const land = new LandWorkers(seed, world.state.size, landThreads, (m) => terrain!.add(m), (e) => showError('The land could not be built', e));
  const eye = new EagleCamera(canvas, (x, z) => terrain?.drawnHeight(x, z) ?? 0);
  // ?eye=x,z,distance[,heading,tilt] puts the eye somewhere (for screenshots and bug reports).
  const at = new URLSearchParams(location.search).get('eye');
  if (at) {
    const v = at.split(',').map(Number);
    if (v.length < 3 || v.some((n) => !Number.isFinite(n))) throw new Error(`URL option eye=${at} is not x,z,distance[,heading,tilt]`);
    eye.target.set(v[0]!, 0, v[1]!); eye.dist = v[2]!; eye.yaw = v[3] ?? eye.yaw; eye.pitch = v[4] ?? eye.pitch;
    eye.update();
  }
  const stage = new Stage(renderer, scene, eye.camera, { kinds: () => KINDS.warm() });
  const ground = new Terrain(stage, land, (e) => showError('The ground could not be drawn', e));
  terrain = ground;
  const view = new WorldView(world.state, world.link, (x, z) => ground.drawnHeight(x, z));
  const resize = (): void => {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    renderer.setSize(w, h, false);
    eye.resize(w, h);
  };
  resize();
  window.addEventListener('resize', resize);
  await stage.warmUp();
  // Added once their shaders are built; the builds take turns under the Stage's cap, which frees a turn each frame,
  // so the loop below must already be running (awaiting the adds here would wait forever).
  Promise.all([ground.group, ground.sea, ...view.meshes()].map((m) => stage.add(m))).catch((e) => showError('The view could not be built', e));

  // Time: the display clock runs at the chosen speed but never ahead of the simulation (when the simulation falls
  // behind, the clock slows rather than the world).
  const buttons = SPEEDS.map((s, i) => {
    const b = document.createElement('button');
    b.textContent = s === 0 ? 'pause' : `${s}x`;
    b.addEventListener('click', () => { speedIndex = i; });
    $('speeds').append(b);
    return b;
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === ' ') { speedIndex = speedIndex === 0 ? 1 : 0; e.preventDefault(); }
    const n = Number(e.key);
    if (Number.isInteger(n) && n >= 0 && n < SPEEDS.length) speedIndex = n;
  });

  let shown = 0, last = performance.now(), fps = 60, actual = 0, torn = 0;
  status.textContent = '';
  renderer.setAnimationLoop(() => {
    const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    fps += (1 / Math.max(dt, 1e-3) - fps) * 0.05;
    const speed = SPEEDS[speedIndex]!, want = shown + speed * GAME_SECONDS_PER_REAL_SECOND * dt;
    const next = Math.min(want, world.link.simT);
    actual += ((next - shown) / Math.max(dt, 1e-3) / GAME_SECONDS_PER_REAL_SECOND - actual) * 0.05;
    shown = next;
    // Ask for a little more than is shown, so the next frames find it ready.
    world.link.setTarget(shown + Math.max(2 * TICK, speed * GAME_SECONDS_PER_REAL_SECOND * 0.25));
    ground.update(eye.camera.position);
    eye.update();
    if (!view.update(shown, eye.height, ground.version)) torn++;
    buttons.forEach((b, i) => b.classList.toggle('on', i === speedIndex));
    const st = world.link.stats, tiles = ground.counts;
    $('hud').textContent =
      `${clockText(shown)}  ·  ${speed === 0 ? 'paused' : `${speed}x`}${speed > 0 && actual < speed * 0.9 ? ` (running at ${actual.toFixed(actual < 10 ? 1 : 0)}x: the simulation is behind)` : ''}\n` +
      `${agents.toLocaleString('en')} agents · ${world.state.placeCount.toLocaleString('en')} places · ${shards} shards · ${fps.toFixed(0)} fps\n` +
      `ticks ${st.ticks.toLocaleString('en')} · think ${(st.thinkMs / Math.max(1, st.ticks) * 1000).toFixed(0)} µs/tick · commit ${(st.commitMs / Math.max(1, st.ticks) * 1000).toFixed(0)} µs/tick${torn ? ` · ${torn} torn reads` : ''}\n` +
      `eye at ${eye.height < 1000 ? `${eye.height.toFixed(0)} m` : `${(eye.height / 1000).toFixed(1)} km`}` +
      ` · ground: ${tiles.drawn} tiles drawn, ${tiles.built} built${tiles.wanted ? `, ${tiles.wanted} to build` : ''} (${land.built ? (land.buildMs / land.built).toFixed(0) : '–'} ms each on ${landThreads} threads)` +
      (storm === undefined ? '' : `\ndragon storm from ${clockText(storm * HOUR)}${view.frightened ? ` · ${view.frightened.toLocaleString('en')} running from it` : ''}`);
    stage.frame();
    renderer.render(scene, eye.camera);
  });
}

main().catch((e) => showError('The world could not start', e));

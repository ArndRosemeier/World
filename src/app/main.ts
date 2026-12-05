/**
 * The page: starts the simulation worker, draws the world from shared memory, and steers time.
 *
 * URL options: ?seed=1&agents=0&shards=4&speed=1 (speed: 0, 1, 10, 100, 1000)&eye=x,z,distance[,heading,tilt]
 * &storm=H (the testbed's dragon storm, H game hours in)&from=Y (start Y years in, page.ts `startTime`). ?map shows the
 * plain 2D map instead (map.ts). The world opens with its peoples, animals and fields and no testbed agents (since M4);
 * ?agents=10000 brings the M0–M1 testbed's minds back.
 */
import { createRenderer, Stage } from '@futuremagic/stage';
import { Color, DirectionalLight, HemisphereLight, Scene } from 'three/webgpu';
import { LandWorkers } from '../host/land';
import { groundLayers } from '../host/textures';
import { startWorld } from '../host/web';
import { GAME_SECONDS_PER_REAL_SECOND, HOUR, TICK, yearText } from '../sim/time';
import { EagleCamera } from './camera';
import { FieldTint } from './fields';
import { FIGURES_BUILD, FolkFigures } from './figures';
import { HutModels } from './huts';
import { mapPage } from './map';
import { GROUND_LAYERS, GROUND_PICTURE, KINDS, showGroundPictures, standInAttribute } from './materials';
import { OverlayView } from './overlay';
import { $, clockText, hasOption, needIsolation, option, runText, showError, speedButtons, startTime, whatsNew } from './page';
import { Terrain } from './terrain';
import { AnimalFigures } from './beasts';
import { CROPS } from './crops';
import { GRASS } from './grass';
import { TreeView } from './trees';
import { WorldView } from './view';
import { StandView } from './stand';

const SPEEDS = [0, 1, 10, 100, 1000] as const;

async function main(): Promise<void> {
  await needIsolation();
  const seed = option('seed', 1), agents = option('agents', 0);
  const shards = option('shards', Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 4) - 1)));
  let speedIndex = Math.max(0, SPEEDS.indexOf(option('speed', 1) as (typeof SPEEDS)[number]));
  const storm = hasOption('storm') ? option('storm', 0) : undefined;
  const start = startTime(agents > 0 || storm !== undefined);

  const canvas = $<HTMLCanvasElement>('view');
  const status = $('status');
  status.textContent = 'Starting the world…';
  const [{ renderer }, world] = await Promise.all([
    createRenderer(canvas, { backends: 'webgpu', depth: 'reversed', tone: 'agx' }),
    startWorld({ seed, agents, shards, map: true, ...(storm === undefined ? {} : { storm }) }),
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
  // The ground's pictures near the eye: made in a worker while the world starts, shown once made.
  groundLayers(GROUND_LAYERS, GROUND_PICTURE).then((layers) => showGroundPictures(layers, GROUND_PICTURE)).catch((e) => showError('The ground\'s pictures could not be made', e));
  const eye = new EagleCamera(canvas, (x, z) => terrain?.drawnHeight(x, z) ?? 0);
  // ?eye=x,z,distance[,heading,tilt] puts the eye somewhere (for screenshots and bug reports).
  const at = new URLSearchParams(location.search).get('eye');
  if (at) {
    const v = at.split(',').map(Number);
    if (v.length < 3 || v.some((n) => !Number.isFinite(n))) throw new Error(`URL option eye=${at} is not x,z,distance[,heading,tilt]`);
    eye.target.set(v[0]!, 0, v[1]!); eye.dist = v[2]!; eye.yaw = v[3] ?? eye.yaw; eye.pitch = v[4] ?? eye.pitch;
    eye.update();
  }
  const stage = new Stage(renderer, scene, eye.camera, { kinds: () => KINDS.warm(), attribute: standInAttribute });
  const ground = new Terrain(stage, land, (e) => showError('The ground could not be drawn', e));
  terrain = ground;
  const overlays = new OverlayView(world.state, world.link, (x, z) => ground.drawnHeight(x, z), agents > 0);
  const view = new WorldView(world.state, world.link, (x, z) => ground.drawnHeight(x, z), overlays);
  if (!world.map) throw new Error('the simulation sent no ground for the fields');
  const fields = new FieldTint(world.state, world.link, world.map.site);
  const trees = new TreeView(seed, world.state, world.link, world.map.site, ground, stage, (e) => showError('The woods could not be drawn', e));
  const grass = new StandView(GRASS, ground, fields, () => trees.camps.trodden), crops = new StandView(CROPS, ground, fields, () => trees.camps.trodden);
  const huts = new HutModels(seed, stage, (e) => showError('The huts could not be built', e));
  view.hutModels = huts;
  const beasts = new AnimalFigures(stage, seed, (e) => showError('The animals could not be drawn', e));
  view.beasts = beasts;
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
  Promise.all([ground.group, ground.sea, huts.group, trees.group, grass.group, crops.group, ...view.meshes(), overlays.mesh].map((m) => stage.add(m))).catch((e) => showError('The view could not be built', e));

  // Time: the display clock runs at the chosen speed but never ahead of the simulation (when the simulation falls
  // behind, the clock slows rather than the world).
  const lightSpeed = speedButtons(SPEEDS.map((s) => (s === 0 ? 'pause' : `${s}x`)), (i) => { speedIndex = i; });
  window.addEventListener('keydown', (e) => {
    if (e.key === ' ') { speedIndex = speedIndex === 0 ? 1 : 0; e.preventDefault(); }
    const n = Number(e.key);
    if (Number.isInteger(n) && n >= 0 && n < SPEEDS.length) speedIndex = n;
  });

  // The people's bodies: built the first time the eye comes near (seconds: Actors' pack loads and the bodies bake).
  let dressing = '';
  const dress = (): void => {
    dressing = 'Dressing the people…';
    FolkFigures.build(renderer, seed, (text) => { dressing = text; })
      .then((f) => stage.add(f.object).then(() => { view.figures = f; dressing = ''; }))
      .catch((e) => showError('The people\'s bodies could not be built', e));
  };

  let shown = start, last = performance.now(), fps = 60, actual = 0, torn = 0;
  status.textContent = '';
  world.link.setTarget(start, SPEEDS[speedIndex]! * GAME_SECONDS_PER_REAL_SECOND);
  renderer.setAnimationLoop(() => {
    const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    fps += (1 / Math.max(dt, 1e-3) - fps) * 0.05;
    const speed = SPEEDS[speedIndex]!, want = shown + speed * GAME_SECONDS_PER_REAL_SECOND * dt;
    if (world.link.simT >= start) {
      const next = Math.min(want, world.link.simT);
      actual += ((next - shown) / Math.max(dt, 1e-3) / GAME_SECONDS_PER_REAL_SECOND - actual) * 0.05;
      shown = next;
      // Ask for a little more than is shown, so the next frames find it ready.
      world.link.setTarget(shown + Math.max(2 * TICK, speed * GAME_SECONDS_PER_REAL_SECOND * 0.25), speed * GAME_SECONDS_PER_REAL_SECOND);
      status.textContent = '';
    } else status.textContent = `Growing the fields to ${yearText(start)}… (${yearText(world.link.simT)})`;
    ground.update(eye.camera.position);
    fields.update(shown);
    eye.update();
    trees.drawFor(shown, eye.camera);
    grass.follow(shown, eye.camera);
    crops.follow(shown, eye.camera);
    if (!dressing && !view.figures && eye.dist <= FIGURES_BUILD) dress();
    if (!view.update(shown, eye.height, ground.version, eye.target.x, eye.target.z, eye.dist)) torn++;
    view.figures?.tick(speed > 0 ? dt : 0);
    beasts.tick(speed > 0 ? dt : 0);
    overlays.show(shown, eye.height, canvas.clientWidth, canvas.clientHeight);
    lightSpeed(speedIndex);
    const st = world.link.stats, tiles = ground.counts;
    $('hud').textContent =
      `${yearText(shown)} · ${clockText(shown)}  ·  ${speed === 0 ? 'paused' : `${speed}x`}${speed > 0 && actual < speed * 0.9 ? ` (running at ${actual.toFixed(actual < 10 ? 1 : 0)}x: the simulation is behind)` : ''}\n` +
      `${agents.toLocaleString('en')} agents · ${world.state.placeCount.toLocaleString('en')} places · ${view.animalsShown.toLocaleString('en')} animals${beasts.count ? ` (${beasts.count} in full${beasts.crowded ? `, ${beasts.crowded} near still blocks` : ''})` : ''} · ${(view.folkShown + (view.figures?.count ?? 0)).toLocaleString('en')} people${view.figures?.count ? ` (${view.figures.count} as bodies${view.figures.crowded ? `, ${view.figures.crowded} near still posts` : ''})` : ''}${view.folkIndoors ? ` · ${view.folkIndoors.toLocaleString('en')} asleep indoors` : ''} · ${view.hutsShown.toLocaleString('en')} huts · ${trees.shown.full.toLocaleString('en')} trees near, ${trees.shown.hull.toLocaleString('en')} far · ${(grass.shown.near + grass.shown.far).toLocaleString('en')} grass patches · ${(crops.shown.near + crops.shown.far).toLocaleString('en')} of crops · ${shards} shards · ${fps.toFixed(0)} fps\n` +
      runText(st) +
      `${torn ? ` · ${torn} torn reads` : ''}\n` +
      `eye at ${eye.height < 1000 ? `${eye.height.toFixed(0)} m` : `${(eye.height / 1000).toFixed(1)} km`}` +
      ` · ground: ${tiles.drawn} tiles drawn, ${tiles.built} built${tiles.wanted ? `, ${tiles.wanted} to build` : ''} (${land.built ? (land.buildMs / land.built).toFixed(0) : '–'} ms each on ${landThreads} threads)` +
      (dressing ? `\n${dressing}` : '') +
      (beasts.note ? `\n${beasts.note}` : '') +
      (storm === undefined ? '' : `\ndragon storm from ${clockText(storm * HOUR)}${view.frightened ? ` · ${view.frightened.toLocaleString('en')} running from it` : ''}`);
    stage.frame();
    renderer.render(scene, eye.camera);
  });
}

window.addEventListener('error', (e) => showError('Something went wrong', e.error ?? e.message));
window.addEventListener('unhandledrejection', (e) => showError('Something went wrong', e.reason));
whatsNew();
(hasOption('map') ? mapPage() : main()).catch((e) => showError('The world could not start', e));

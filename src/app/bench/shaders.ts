/**
 * The shader bench (docs/SHADERS.md, the eight-shader proof): one village (things.ts) drawn two ways, and what each
 * costs in shaders, in their build time and in frame time.
 *
 *   ?mode=surface  every solid thing through the one surface shader (src/app/surface): looks as table rows,
 *                  instances and skeletons as data
 *   ?mode=classic  one material per look, InstancedMesh for copies, a SkinnedMesh per posed copy (today's way)
 *
 * When done it sets `window.__bench` (read by tools/shot/bench.mjs) and shows the numbers in the HUD.
 */
import { createRenderer, Stage, type StageKind } from '@futuremagic/stage';
import { Color, DirectionalLight, HemisphereLight, InstancedMesh, Matrix4, PerspectiveCamera, Scene, SkinnedMesh, Uint16BufferAttribute, type BufferGeometry, type Object3D, type Skeleton } from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { $, showError } from '../page';
import { BoneTable } from '../surface/bones';
import { LookTable } from '../surface/looks';
import { SurfaceDraw } from '../surface/mesh';
import { surfaceMaterial } from '../surface/surface';
import { albedoArray } from '../surface/textures';
import { classicMaterial } from './classic';
import { bindTo, LOOKS, pose, skeleton, village, type Thing } from './things';

/** The bench has no registry kinds: everything it draws is warmed as the warm-up's extras. */
const NO_KINDS: readonly StageKind[] = [];

/** Frames measured after the warm-up, and frames let pass first (the adds settle). */
const FRAMES = Number(new URLSearchParams(location.search).get('frames') ?? 90), SETTLE = 10;

/** A posed copy: its skeleton, what it is, and what to do with its pose each frame. */
interface Posed { skeleton: Skeleton; thing: Thing; phase: number; write: () => void }

/** The village through the surface shader: a draw per thing, every copy an instance, every skeleton rows of the bone table. */
function surfaceVillage(things: readonly Thing[]): { objects: Object3D[]; posed: Posed[]; bones: BoneTable } {
  const looks = new LookTable(), bones = new BoneTable();
  for (const l of LOOKS) looks.add(l);
  const material = surfaceMaterial(looks.texture, bones.texture, albedoArray());
  const objects: Object3D[] = [], posed: Posed[] = [];
  for (const thing of things) {
    const draw = new SurfaceDraw(thing.parts.map((p) => ({ geometry: thing.bones ? bindTo(p.geometry.clone(), p.bone ?? 0) : p.geometry, look: looks.id(p.look) })), thing.at.length, material);
    thing.at.forEach((c, i) => {
      let row = 0;
      if (thing.bones) {
        const s = skeleton(thing.bones), base = bones.alloc(thing.bones.length);
        row = base;
        posed.push({ skeleton: s, thing, phase: c.phase, write: () => { s.update(); for (let k = 0; k < s.bones.length; k++) bones.set(base + k, new Matrix4().fromArray(s.boneMatrices!, k * 16)); } });
      }
      draw.set(i, c.matrix, c.tint, row);
    });
    objects.push(draw.mesh);
  }
  return { objects, posed, bones };
}

/** The village the usual way: a material per look; rigid things as InstancedMesh per look, skinned copies as SkinnedMesh per look. */
function classicVillage(things: readonly Thing[]): { objects: Object3D[]; posed: Posed[] } {
  const albedo = albedoArray(), made = new Map<string, ReturnType<typeof classicMaterial>>();
  const material = (name: string) => {
    let m = made.get(name);
    if (!m) { m = classicMaterial(LOOKS.find((l) => l.name === name)!, albedo); made.set(name, m); }
    return m;
  };
  const objects: Object3D[] = [], posed: Posed[] = [];
  for (const thing of things) {
    // A thing's parts merged by look: one mesh per look, as a game would.
    const byLook = new Map<string, BufferGeometry[]>();
    for (const p of thing.parts) {
      const g = (thing.bones ? bindTo(p.geometry.clone(), p.bone ?? 0) : p.geometry.clone()).toNonIndexed();
      for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'skinIndex', 'skinWeight'].includes(name)) g.deleteAttribute(name);
      byLook.set(p.look, [...(byLook.get(p.look) ?? []), g]);
    }
    for (const [look, list] of byLook) {
      const g = mergeGeometries(list)!;
      if (thing.bones) {
        const idx = g.getAttribute('skinIndex');
        g.setAttribute('skinIndex', new Uint16BufferAttribute(Uint16Array.from(idx.array as Float32Array), 4));
        for (const c of thing.at) {
          const mesh = new SkinnedMesh(g, material(look)), s = skeleton(thing.bones);
          mesh.add(s.bones[0]!);
          mesh.bind(s);
          mesh.applyMatrix4(c.matrix);
          mesh.castShadow = mesh.receiveShadow = true;
          mesh.frustumCulled = false;
          posed.push({ skeleton: s, thing, phase: c.phase, write: () => {} });
          objects.push(mesh);
        }
      } else {
        const mesh = new InstancedMesh(g, material(look), thing.at.length);
        thing.at.forEach((c, i) => {
          mesh.setMatrixAt(i, c.matrix);
          if (c.tint.some((v) => v !== 1)) mesh.setColorAt(i, new Color(...c.tint));
        });
        mesh.castShadow = mesh.receiveShadow = true;
        mesh.frustumCulled = false;
        objects.push(mesh);
      }
    }
  }
  return { objects, posed };
}

async function main(): Promise<void> {
  const mode = new URLSearchParams(location.search).get('mode') ?? 'surface';
  if (mode !== 'surface' && mode !== 'classic') throw new Error(`URL option mode=${mode} is not surface or classic`);
  const canvas = $<HTMLCanvasElement>('view');
  const { renderer } = await createRenderer(canvas, { backends: 'webgpu', depth: 'reversed', tone: 'agx' });
  renderer.shadowMap.enabled = true;
  const scene = new Scene();
  scene.background = new Color('#9db7cf');
  scene.add(new HemisphereLight(new Color('#dfe9f3'), new Color('#4a4636'), 1.4));
  const sun = new DirectionalLight(new Color('#fff4e0'), 2.4);
  sun.position.set(40, 70, 25);
  sun.castShadow = new URLSearchParams(location.search).get('shadows') !== '0';
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.05;
  Object.assign(sun.shadow.camera, { left: -80, right: 80, top: 80, bottom: -80, near: 1, far: 200 });
  scene.add(sun);
  const camera = new PerspectiveCamera(50, 1, 0.5, 600);
  camera.position.set(34, 22, 40);
  camera.lookAt(0, 0, 0);
  const w = canvas.clientWidth, h = canvas.clientHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();

  const things = village(1);
  const built = mode === 'surface' ? surfaceVillage(things) : { ...classicVillage(things), bones: null };
  const posedAt = (t: number) => {
    for (const p of built.posed) { pose(p.skeleton, p.thing.bones!, t, p.phase); p.write(); }
    built.bones?.upload();
  };
  posedAt(0);

  const stage = new Stage(renderer, scene, camera, { kinds: () => NO_KINDS });
  const t0 = performance.now();
  await stage.warmUp(built.objects);
  const warmMs = performance.now() - t0;

  // The adds take turns under the Stage's cap, which frees a turn each frame: the loop runs first, the frames are
  // measured once everything is in.
  const times: number[] = [];
  let frame = 0, last = performance.now(), added = false;
  Promise.all(built.objects.map((o) => stage.add(o))).then(() => { added = true; }, (e) => showError('The bench could not add its things', e));
  const done = new Promise<void>((resolve) => {
    renderer.setAnimationLoop(() => {
      const now = performance.now();
      if (added && frame > SETTLE) times.push(now - last);
      last = now;
      posedAt(now / 1000);
      stage.frame();
      renderer.render(scene, camera);
      if (added && ++frame > SETTLE + FRAMES) resolve();
    });
  });
  await done;
  const events = stage.monitor.events, nodeBuilds = events.filter((e) => e.kind === 'node-sync' || e.kind === 'node-async');
  const codes = new Set(nodeBuilds.map((e) => e.code).filter((c) => c !== undefined));
  times.sort((a, b) => a - b);
  const result = {
    mode,
    looks: LOOKS.length,
    objects: built.objects.length,
    shaders: nodeBuilds.length,
    programs: codes.size,
    materialShaders: nodeBuilds.filter((e) => !/Shadow|RTT|RenderPipeline/.test(e.what)).length,
    shadowShaders: nodeBuilds.filter((e) => /Shadow/.test(e.what)).length,
    warmMs: Math.round(warmMs),
    buildMs: Math.round(nodeBuilds.reduce((n, e) => n + e.ms, 0)),
    worstBuildMs: Math.round(nodeBuilds.reduce((n, e) => Math.max(n, e.ms), 0)),
    frameMs: +times[times.length >> 1]!.toFixed(1),
    drawCalls: renderer.info.render.drawCalls,
    report: stage.monitor.report(),
  };
  (window as unknown as { __bench: typeof result }).__bench = result;
  $('hud').textContent = `${mode}: ${result.shaders} shader builds (${result.materialShaders} material, ${result.shadowShaders} shadow), ${result.programs} programs\n` +
    `warm-up ${result.warmMs} ms · frame ${result.frameMs} ms (median of ${FRAMES}) · ${result.drawCalls} draws · ${result.objects} objects · ${result.looks} looks`;
  renderer.setAnimationLoop(() => { posedAt(performance.now() / 1000); stage.frame(); renderer.render(scene, camera); });
}

main().catch((e) => showError('The shader bench failed', e));

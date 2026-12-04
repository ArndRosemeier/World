/**
 * The plain 2D map (`?map`): the living land from straight above, painted from the fields (src/map/paint.ts, the
 * same picture the observatory draws), with the rivers, the places and the agents on top. Without agents (the
 * default here) the world has no minds and its fields run years in seconds (host/sim.worker.ts), so succession, fires
 * and the grazers' seasons can be watched.
 *
 * URL options: ?map&seed=1&agents=0&shards=4&from=Y (start Y years in: page.ts `startTime`)&speed=X (one of the speeds below, as a multiple of 1x)&layer=grazers.
 * Wheel: zoom · drag: pan · g: plants or grazers · space: pause · 0–4: speed.
 */
import type { MapGround } from '../host/link';
import { startWorld, type World } from '../host/web';
import { FIELD_CELL } from '../land/site';
import { paintMap } from '../map/paint';
import {
  BROADLEAF, CONSUMED, DAY, fieldCensus, FLEE_SECONDS, GAME_SECONDS_PER_REAL_SECOND, GRASS, GUILD_NAMES, GUILDS, HEATH, PINE, positionAt,
  stockAt, TICK, YEAR, yearsAt, yearText,
} from '../sim';
import { FieldCopy } from './fields';
import { $, clockText, hasOption, needIsolation, option, showError, speedButtons, startTime } from './page';
import { PLACE_COLOURS, PLACE_EMPTY_COLOUR } from './view';

/** Pixels a field cell takes in the painted picture (it is scaled to the screen from there). */
const PAINT_SCALE = 3;

interface Speed { readonly label: string; /** Game seconds a real second. */ readonly rate: number }
const X = GAME_SECONDS_PER_REAL_SECOND;
/** With minds the world ticks (up to 1000x, as in the 3D view); without, its fields run up to a year a second. */
const SPEEDS_WITH_MINDS: readonly Speed[] = [0, 1, 10, 100, 1000].map((s) => ({ label: s === 0 ? 'pause' : `${s}x`, rate: s * X }));
const SPEEDS_FIELDS: readonly Speed[] = [
  { label: 'pause', rate: 0 }, { label: '1000x', rate: 1000 * X }, { label: 'a month a second', rate: 30 * DAY },
  { label: 'a season a second', rate: YEAR / 4 }, { label: 'a year a second', rate: YEAR },
];

const RIVER = '#4a83ab', AGENT = '#f3eee2', AGENT_FLEE = '#ff2a1f', EDGE = '#10141a';

export async function mapPage(): Promise<void> {
  needIsolation();
  const seed = option('seed', 1), agents = option('agents', 0), start = startTime(agents > 0);
  const shards = option('shards', Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 4) - 1)));
  const speeds = agents > 0 ? SPEEDS_WITH_MINDS : SPEEDS_FIELDS;
  let speedIndex = agents > 0 ? 1 : 3;
  if (hasOption('speed')) {
    const want = option('speed', 0) * X;
    speedIndex = speeds.findIndex((s) => s.rate === want);
    if (speedIndex < 0) throw new Error(`URL option speed=${option('speed', 0)} is none of this map's speeds (${speeds.map((s) => s.rate / X).join(', ')})`);
  }

  const canvas = $<HTMLCanvasElement>('view'), status = $('status');
  $('help').textContent = 'wheel: zoom · drag: pan · g: plants or grazers · space: pause · 0–4: speed';
  status.textContent = 'Starting the world…';
  const world = await startWorld({ seed, agents, shards, map: true });
  world.failed.catch((e) => showError('The simulation stopped', e));
  if (!world.map) throw new Error('the simulation sent no ground for the map');
  const map = new MapView(canvas, world, world.map);
  if (hasOption('layer')) {
    const layer = new URLSearchParams(location.search).get('layer');
    if (layer !== 'plants' && layer !== 'grazers') throw new Error(`URL option layer=${layer} is not plants or grazers`);
    map.layer = layer;
  }

  const lightSpeed = speedButtons(speeds.map((s) => s.label), (i) => { speedIndex = i; });
  window.addEventListener('keydown', (e) => {
    if (e.key === ' ') { speedIndex = speedIndex === 0 ? 1 : 0; e.preventDefault(); }
    if (e.key === 'g') map.layer = map.layer === 'plants' ? 'grazers' : 'plants';
    const n = Number(e.key);
    if (Number.isInteger(n) && n >= 0 && n < speeds.length) speedIndex = n;
  });

  // The display clock, as in the 3D view: it runs at the chosen speed but never ahead of the simulation.
  let shown = start, last = performance.now();
  world.link.setTarget(shown);
  const frame = (): void => {
    const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (world.link.simT >= start) {
      const rate = speeds[speedIndex]!.rate;
      shown = Math.min(shown + rate * dt, world.link.simT);
      world.link.setTarget(shown + Math.max(2 * TICK, rate * 0.25));
      status.textContent = '';
    } else status.textContent = `Growing the fields to ${yearText(start)}… (${yearText(world.link.simT)})`;
    lightSpeed(speedIndex);
    map.draw(shown);
    const st = world.link.stats;
    $('hud').textContent =
      `${yearText(shown)}${agents > 0 ? ` · ${clockText(shown)}` : ''}  ·  ${speeds[speedIndex]!.label}\n` +
      map.summary() +
      (agents > 0
        ? `\n${agents.toLocaleString('en')} agents · ${world.state.placeCount.toLocaleString('en')} places · ${shards} shards`
        : `\nplant steps ${st.ticks.toLocaleString('en')} · ${(st.commitMs / Math.max(1, st.ticks)).toFixed(1)} ms each`) +
      `\n${map.pointerText()}`;
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

/** The map on the page's canvas: the painted fields, panned and zoomed, with rivers, places and agents on top. */
class MapView {
  layer: 'plants' | 'grazers' = 'plants';
  private readonly ctx: CanvasRenderingContext2D;
  /** The painted fields at their own size, drawn scaled. */
  private readonly picture = document.createElement('canvas');
  private readonly image: ImageData;
  /** The fields the picture shows. */
  private readonly copy: FieldCopy;
  private readonly rivers: { path: Path2D; width: number }[] = [];
  private paintedLayer: 'plants' | 'grazers' | '' = '';
  private census = '';
  private readonly pos = new Float64Array(2);
  // The view: metres a CSS pixel, and the map point at the canvas's middle.
  private mpp = 1;
  private cx = 0;
  private cz = 0;
  private pointer: { x: number; y: number } | null = null;

  constructor(private readonly canvas: HTMLCanvasElement, private readonly world: World, private readonly ground: MapGround) {
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('map: the browser gave no 2D canvas');
    this.ctx = ctx;
    const site = ground.site, W = site.n * PAINT_SCALE;
    if (site.n !== world.state.fieldSide) throw new Error(`map: the ground has ${site.n} cells a side, the fields ${world.state.fieldSide}`);
    this.picture.width = W; this.picture.height = W;
    this.image = new ImageData(W, W);
    this.copy = new FieldCopy(world.state, world.link);
    // Rivers in pieces of a few points, each as wide as it is there.
    for (const r of ground.rivers) {
      for (let q0 = 0; q0 + 1 < r.half.length; q0 += 12) {
        const q1 = Math.min(r.half.length - 1, q0 + 12), path = new Path2D();
        let width = 0;
        path.moveTo(r.xz[2 * q0]!, r.xz[2 * q0 + 1]!);
        for (let q = q0 + 1; q <= q1; q++) { path.lineTo(r.xz[2 * q]!, r.xz[2 * q + 1]!); width += 2 * r.half[q]!; }
        this.rivers.push({ path, width: width / (q1 - q0) });
      }
    }
    this.fit();
    this.listen();
  }

  /** The whole map in view. */
  private fit(): void {
    const size = this.ground.site.size;
    this.mpp = size / Math.min(this.canvas.clientWidth, this.canvas.clientHeight) * 1.02;
    this.cx = 0; this.cz = 0;
  }

  private listen(): void {
    const c = this.canvas;
    let drag: { x: number; y: number } | null = null;
    c.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY }; c.setPointerCapture(e.pointerId); });
    c.addEventListener('pointerup', (e) => { drag = null; c.releasePointerCapture(e.pointerId); });
    c.addEventListener('pointermove', (e) => {
      this.pointer = { x: e.offsetX, y: e.offsetY };
      if (!drag) return;
      this.cx -= (e.clientX - drag.x) * this.mpp; this.cz -= (e.clientY - drag.y) * this.mpp;
      drag = { x: e.clientX, y: e.clientY };
    });
    c.addEventListener('pointerleave', () => { this.pointer = null; });
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      // Zoom about the point under the pointer: it stays where it is.
      const [x, z] = this.toMap(e.offsetX, e.offsetY);
      this.mpp = Math.min(Math.max(this.mpp * Math.exp(e.deltaY * 0.0015), 0.5), this.ground.site.size / 200);
      this.cx = x - (e.offsetX - c.clientWidth / 2) * this.mpp;
      this.cz = z - (e.offsetY - c.clientHeight / 2) * this.mpp;
    }, { passive: false });
  }

  private toMap(px: number, py: number): [number, number] {
    return [this.cx + (px - this.canvas.clientWidth / 2) * this.mpp, this.cz + (py - this.canvas.clientHeight / 2) * this.mpp];
  }

  /** Paints the fields again when a plant step passed (FieldCopy) or the layer changed. */
  private repaint(t: number): void {
    if (!this.copy.refresh(t, this.layer !== this.paintedLayer)) return;
    paintMap(this.copy.fields, this.ground.site, { scale: PAINT_SCALE, t, layer: this.layer }, this.image.data);
    this.picture.getContext('2d')!.putImageData(this.image, 0, 0);
    this.paintedLayer = this.layer;
    const st = this.world.state, c = fieldCensus({ field: this.copy.fields, fieldSide: st.fieldSide, fieldCell: st.fieldCell });
    const share = (ha: number): string => `${Math.round((100 * ha) / c.land)}%`;
    this.census =
      `${(c.land / 100).toFixed(0)} km² of land: ${GUILD_NAMES.map((g, i) => `${g} ${share(c.main[i]!)}`).join(' · ')} · bare ${share(c.bare)}\n` +
      `small grazers: ${(c.grazers / c.land).toFixed(2)} a hectare (most ${c.grazersPeak.toFixed(1)}) · grazing ${c.pressure.toFixed(2)} t/ha a year`;
  }

  draw(t: number): void {
    const c = this.canvas, dpr = window.devicePixelRatio || 1, w = c.clientWidth, h = c.clientHeight;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    this.repaint(t);
    const ctx = this.ctx, site = this.ground.site, k = 1 / this.mpp;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = EDGE;
    ctx.fillRect(0, 0, w, h);
    // Map metres to CSS pixels.
    ctx.setTransform(dpr * k, 0, 0, dpr * k, dpr * (w / 2 - this.cx * k), dpr * (h / 2 - this.cz * k));
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(this.picture, -site.size / 2, -site.size / 2, site.size, site.size);
    ctx.strokeStyle = RIVER; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (const r of this.rivers) { ctx.lineWidth = Math.max(r.width, 1.1 * this.mpp); ctx.stroke(r.path); }
    const st = this.world.state;
    // Places as small squares, agents as dots, a few pixels wide however far out (places only matter to minds: a
    // world without them shows its land bare).
    const ps = Math.max(4 * this.mpp, 12), as = Math.max(2.2 * this.mpp, 3);
    for (let j = 0; j < (st.agentCount > 0 ? st.placeCount : 0); j++) {
      const p = st.places, kind = p.kind[j]!;
      ctx.fillStyle = CONSUMED[kind] && stockAt(p, j, t) < 1 ? PLACE_EMPTY_COLOUR : PLACE_COLOURS[kind]!;
      ctx.fillRect(p.x[j]! - ps / 2, p.z[j]! - ps / 2, ps, ps);
    }
    if (st.agentCount > 0) {
      this.world.link.readConsistent(() => {
        const a = st.agents, alarm = st.minds.alarm;
        ctx.fillStyle = AGENT;
        ctx.beginPath();
        for (let i = 0; i < st.agentCount; i++) {
          if (alarm[i]! <= t && t - alarm[i]! < FLEE_SECONDS) continue;
          positionAt(a, i, t, this.pos);
          ctx.rect(this.pos[0]! - as / 2, this.pos[1]! - as / 2, as, as);
        }
        ctx.fill();
        ctx.fillStyle = AGENT_FLEE;
        ctx.beginPath();
        for (let i = 0; i < st.agentCount; i++) {
          if (!(alarm[i]! <= t && t - alarm[i]! < FLEE_SECONDS)) continue;
          positionAt(a, i, t, this.pos);
          ctx.rect(this.pos[0]! - as / 2, this.pos[1]! - as / 2, as, as);
        }
        ctx.fill();
      });
    }
    this.scaleBar(h, dpr);
  }

  /** A bar of a round length in the lower left. */
  private scaleBar(h: number, dpr: number): void {
    const ctx = this.ctx, want = 140 * this.mpp;
    const m = [100, 200, 500, 1_000, 2_000, 5_000, 10_000].reduce((best, v) => (v <= want ? v : best), 100);
    const px = m / this.mpp, x = 16, y = h - 66;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#0b0e12c8';
    ctx.fillRect(x - 6, y - 18, px + 12, 28);
    ctx.fillStyle = '#e8e4da';
    ctx.fillRect(x, y, px, 3);
    ctx.font = '12px system-ui, sans-serif';
    ctx.fillText(m >= 1_000 ? `${m / 1_000} km` : `${m} m`, x, y - 5);
  }

  summary(): string { return this.census; }

  /** What lives in the hectare under the pointer. */
  pointerText(): string {
    if (!this.pointer) return 'point at the land to see its hectare';
    const site = this.ground.site, [x, z] = this.toMap(this.pointer.x, this.pointer.y);
    const i = Math.floor((x + site.size / 2) / FIELD_CELL), j = Math.floor((z + site.size / 2) / FIELD_CELL);
    if (i < 0 || j < 0 || i >= site.n || j >= site.n) return 'off the map';
    const k = j * site.n + i, f = this.copy.fields, at = `${(x / 1_000).toFixed(1)}, ${(z / 1_000).toFixed(1)} km · ${site.elevation[k]!.toFixed(0)} m`;
    if (site.lake[k]) return `${at} · a lake`;
    if (!f.land[k]) return `${at} · the sea`;
    const cover = (g: number): string => `${GUILD_NAMES[g]} ${Math.round(100 * f.cover[k * GUILDS + g]!)}%`;
    const burnt = yearsAt(this.copy.t) - f.burnt[k]!;
    return `${at} · ${[GRASS, HEATH, BROADLEAF, PINE].map(cover).join(' · ')}\n` +
      `${f.grazers[k]!.toFixed(1)} grazers · grazing ${f.pressure[k]!.toFixed(2)} t/ha a year · wet ${f.wet[k]!.toFixed(2)} · soil ${site.soil[k]!.toFixed(2)}` +
      (burnt >= 0 && burnt < 30 ? ` · burnt ${burnt < 1 ? 'this year' : `${Math.floor(burnt)} years ago`}` : '');
  }
}

/**
 * The plain 2D map (`?map`): the living land from straight above, painted from the fields (src/map/paint.ts, the
 * same picture the observatory draws, tilled fields and all), with the rivers, the peoples' camps and huts, the
 * animals, the people, the places and the agents on top. Without agents (the default here) the world has no minds: its
 * animals and people live tick by tick up to 100x, and faster it runs as history, years in seconds
 * (host/sim.worker.ts), so succession, fires, the herds, the hunts and the villages can be watched.
 *
 * A click on an animal or a person picks it: the panel says who it is and why its group or band is where it is (its
 * plan, what the place offers, how safe it is), live, until it dies or another is picked.
 *
 * URL options: ?map&seed=1&agents=0&shards=4&from=Y (start Y years in: page.ts `startTime`)&speed=X (one of the speeds below, as a multiple of 1x)&layer=grazers.
 * Wheel: zoom · drag: pan · click: an animal or a person · g: plants or grazers · space: pause · 0–7: speed.
 */
import type { MapGround } from '../host/link';
import { startWorld, type World } from '../host/web';
import { FIELD_CELL } from '../land/site';
import { paintMap } from '../map/paint';
import {
  aliveAt, BROADLEAF, CAUSES, CHASE, CONSUMED, DAY, DEATHS, EMPTY, faunaCensus, FEMALE, fieldCensus, FLEE_SECONDS, GAME_SECONDS_PER_REAL_SECOND, GRASS, GUILD_NAMES, GUILDS, HEATH,
  MODES, NONE, peopleCensus, PEOPLES, PINE, PLANS, siteStandsAt, FEED, movingAt, OMNIVORE, positionAt, PURPOSES, SPECIES, stockAt, TICK, WORKING, YEAR, yearsAt, yearText, type SimState,
} from '../sim';
import { FieldCopy } from './fields';
import { $, clockText, hasOption, needIsolation, option, runText, showError, speedButtons, startTime } from './page';
import { PLACE_COLOURS, PLACE_EMPTY_COLOUR } from './view';

/** Pixels a field cell takes in the painted picture (it is scaled to the screen from there). */
const PAINT_SCALE = 3;

interface Speed { readonly label: string; /** Game seconds a real second. */ readonly rate: number }
const X = GAME_SECONDS_PER_REAL_SECOND;
/**
 * With minds the world ticks (up to 1000x, as in the 3D view); without, its animals live up to 100x and history runs
 * on up to a year a second (host/link.ts `LIVING_UP_TO`).
 */
const SPEEDS_WITH_MINDS: readonly Speed[] = [0, 1, 10, 100, 1000].map((s) => ({ label: s === 0 ? 'pause' : `${s}x`, rate: s * X }));
const SPEEDS_WITHOUT_MINDS: readonly Speed[] = [
  ...SPEEDS_WITH_MINDS, { label: 'a month a second', rate: 30 * DAY }, { label: 'a season a second', rate: YEAR / 4 }, { label: 'a year a second', rate: YEAR },
];
/** Without minds the map opens at 1000x: the herds walking their day, a day in about a second and a half. */
const OPEN_WITHOUT_MINDS = 4;

const RIVER = '#4a83ab', AGENT = '#f3eee2', AGENT_FLEE = '#ff2a1f', EDGE = '#10141a';
/** The legend's counts are made again this often, ms. */
const LEGEND_MS = 500;
/** Each kind's dot, in units of the smallest: hunters and bears bigger, so the few of them are seen among the herds. */
const DOT = SPECIES.map((sp) => (sp.hunting ? 1.8 : sp.flies ? 0.9 : 1));

export async function mapPage(): Promise<void> {
  await needIsolation();
  const seed = option('seed', 1), agents = option('agents', 0), start = startTime(agents > 0);
  const shards = option('shards', Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 4) - 1)));
  const speeds = agents > 0 ? SPEEDS_WITH_MINDS : SPEEDS_WITHOUT_MINDS;
  let speedIndex = agents > 0 ? 1 : OPEN_WITHOUT_MINDS;
  if (hasOption('speed')) {
    const want = option('speed', 0) * X;
    speedIndex = speeds.findIndex((s) => s.rate === want);
    if (speedIndex < 0) throw new Error(`URL option speed=${option('speed', 0)} is none of this map's speeds (${speeds.map((s) => s.rate / X).join(', ')})`);
  }

  const canvas = $<HTMLCanvasElement>('view'), status = $('status');
  $('help').textContent = `wheel: zoom · drag: pan · click: an animal or a person · g: plants or grazers · space: pause · 0–${speeds.length - 1}: speed`;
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
    if (e.key === 'Escape') map.pick(-1);
    const n = Number(e.key);
    if (Number.isInteger(n) && n >= 0 && n < speeds.length) speedIndex = n;
  });

  // The display clock, as in the 3D view: it runs at the chosen speed but never ahead of the simulation.
  let shown = start, last = performance.now();
  world.link.setTarget(shown, speeds[speedIndex]!.rate);
  const frame = (): void => {
    const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (world.link.simT >= start) {
      const rate = speeds[speedIndex]!.rate;
      shown = Math.min(shown + rate * dt, world.link.simT);
      world.link.setTarget(shown + Math.max(2 * TICK, rate * 0.25), rate);
      status.textContent = '';
    } else status.textContent = `Growing the fields to ${yearText(start)}… (${yearText(world.link.simT)})`;
    lightSpeed(speedIndex);
    map.draw(shown);
    $('hud').textContent =
      `${yearText(shown)} · ${clockText(shown)}  ·  ${speeds[speedIndex]!.label}\n` +
      map.summary() +
      (agents > 0 ? `\n${agents.toLocaleString('en')} agents · ${world.state.placeCount.toLocaleString('en')} places` : '') +
      `\n${runText(world.link.stats)} · ${shards} shards` +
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
  /** The animal or person picked (its slot and birth, so a slot given to another is seen), or -1. */
  private picked = -1;
  private pickedBorn = 0;
  private pickedPerson = false;
  /** The legend's counts, made again every LEGEND_MS. */
  private readonly counts: HTMLElement[] = [];
  private countedAt = -Infinity;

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
    this.legend();
  }

  /** The peoples and the kinds in their colours, with how many are alive (filled in by `draw`). */
  private legend(): void {
    const legend = $('legend');
    legend.replaceChildren();
    const row = (label: string, colour: string, round: boolean): void => {
      const name = document.createElement('span'), dot = document.createElement('i'), count = document.createElement('span');
      dot.style.background = colour;
      if (round) dot.style.borderRadius = '50%';
      name.append(dot, label);
      legend.append(name, count);
      this.counts.push(count);
    };
    if (this.world.state.personSlots > 0) for (const pe of PEOPLES) row(pe.plural, pe.colour, true);
    for (const sp of SPECIES) row(sp.name, sp.colour, false);
    $('side').hidden = false;
  }

  /** Picks animal `i` (or person `i`, with `person`) for the panel (-1: none). */
  pick(i: number, person = false): void {
    const st = this.world.state;
    this.picked = i;
    this.pickedPerson = person;
    this.pickedBorn = i < 0 ? 0 : person ? st.persons.born[i]! : st.animals.born[i]!;
  }

  /** The whole map in view. */
  private fit(): void {
    const size = this.ground.site.size;
    this.mpp = size / Math.min(this.canvas.clientWidth, this.canvas.clientHeight) * 1.02;
    this.cx = 0; this.cz = 0;
  }

  private listen(): void {
    const c = this.canvas;
    let drag: { x: number; y: number } | null = null, moved = 0;
    c.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY }; moved = 0; c.setPointerCapture(e.pointerId); });
    c.addEventListener('pointerup', (e) => {
      drag = null;
      c.releasePointerCapture(e.pointerId);
      if (moved < 4) { const [i, person] = this.under(e.offsetX, e.offsetY); this.pick(i, person); }
    });
    c.addEventListener('pointermove', (e) => {
      this.pointer = { x: e.offsetX, y: e.offsetY };
      if (!drag) return;
      moved += Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y);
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

  /** The living animal or person nearest the canvas point (px, py), within a few pixels: its slot (or -1), and whether a person. */
  private under(px: number, py: number): [number, boolean] {
    const [x, z] = this.toMap(px, py), st = this.world.state, A = st.animals, P = st.persons, t = this.shownAt;
    let best = -1, person = false, bd = (10 * this.mpp) ** 2;
    const near = (i: number, isPerson: boolean): void => {
      const d = (this.pos[0]! - x) ** 2 + (this.pos[1]! - z) ** 2;
      if (d < bd) { bd = d; best = i; person = isPerson; }
    };
    for (let i = 0; i < st.animalSlots; i++) {
      if (!aliveAt(A.species, A, i, t)) continue;
      positionAt(st.bodies, i, t, this.pos);
      near(i, false);
    }
    for (let i = 0; i < st.clock.folkTop[0]!; i++) {
      if (!aliveAt(P.people, P, i, t)) continue;
      positionAt(st.folk, i, t, this.pos);
      near(i, true);
    }
    return [best, person];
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

  /** The game time last drawn. */
  private shownAt = 0;

  draw(t: number): void {
    this.shownAt = t;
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
    this.drawCamps(t);
    this.drawAnimals(t);
    this.drawFolk(t);
    this.panel(t);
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

  /**
   * A dot per living animal in its kind's colour (a little smaller than an agent's; a hunter's bigger and outlined, a
   * bird's round), the picked one ringed with a line to where its group goes today (and, a hunter's, to its prey); and
   * the panel: the legend's counts, the picked one.
   */
  private drawAnimals(t: number): void {
    const ctx = this.ctx, st = this.world.state, A = st.animals, unit = Math.max(2.2 * this.mpp, 3);
    const paths = SPECIES.map(() => new Path2D());
    this.world.link.readConsistent(() => {
      for (let s = 0; s < paths.length; s++) paths[s] = new Path2D();
      for (let i = 0; i < st.animalSlots; i++) {
        if (!aliveAt(A.species, A, i, t)) continue;
        const s = A.species[i]!;
        positionAt(st.bodies, i, t, this.pos);
        const size = unit * DOT[s]!, x = this.pos[0]!, z = this.pos[1]!;
        if (SPECIES[s]!.flies) { paths[s]!.moveTo(x + size / 2, z); paths[s]!.arc(x, z, size / 2, 0, 2 * Math.PI); }
        else paths[s]!.rect(x - size / 2, z - size / 2, size, size);
      }
    });
    ctx.lineWidth = 0.6 * this.mpp;
    ctx.strokeStyle = EDGE;
    SPECIES.forEach((sp, s) => {
      ctx.fillStyle = sp.colour;
      ctx.fill(paths[s]!);
      if (sp.hunting && sp.diet !== OMNIVORE) ctx.stroke(paths[s]!);
    });
    const i = this.pickedPerson ? -1 : this.picked;
    if (i >= 0 && A.species[i] !== EMPTY && A.born[i] === this.pickedBorn) {
      const g = A.group[i]!, G = st.groups, at = Math.min(t, A.diesAt[i]!);
      positionAt(st.bodies, i, at, this.pos);
      const x = this.pos[0]!, z = this.pos[1]!;
      ctx.lineWidth = 1.5 * this.mpp;
      ctx.strokeStyle = '#ffffff';
      if (g >= 0 && A.diesAt[i]! > t) {
        ctx.setLineDash([4 * this.mpp, 3 * this.mpp]);
        ctx.beginPath(); ctx.moveTo(x, z); ctx.lineTo(G.x1[g]!, G.z1[g]!); ctx.stroke();
        const prey = G.prey[g]!;
        if (prey !== NONE && t < G.attackAt[g]! + CHASE) {
          ctx.strokeStyle = '#ff5a3c';
          positionAt(G, prey, Math.max(t, G.attackAt[g]!), this.pos);
          ctx.beginPath(); ctx.moveTo(x, z); ctx.lineTo(this.pos[0]!, this.pos[1]!); ctx.stroke();
        }
        ctx.setLineDash([]);
      }
      ctx.strokeStyle = '#ffffff';
      ctx.beginPath(); ctx.arc(x, z, 7 * this.mpp, 0, 2 * Math.PI); ctx.stroke();
    }
  }

  /**
   * The peoples' sites: a camp as a small ring, huts as a filled square (bigger with more of them), a village outlined
   * in white; in the people's colour.
   */
  private drawCamps(t: number): void {
    const ctx = this.ctx, st = this.world.state, S = st.sites, unit = Math.max(2.2 * this.mpp, 3);
    ctx.lineWidth = Math.max(0.8 * this.mpp, 1);
    this.world.link.readConsistent(() => {
      for (let s = 0; s < st.siteSlots; s++) {
        if (!siteStandsAt(S, s, t)) continue;
        const p = S.people[s]!, x = S.x[s]!, z = S.z[s]!, huts = S.huts[s]!, colour = PEOPLES[p]!.colour;
        if (huts === 0) {
          if (S.bands[s] === 0) continue;
          ctx.strokeStyle = colour;
          ctx.beginPath(); ctx.arc(x, z, 1.6 * unit, 0, 2 * Math.PI); ctx.stroke();
          continue;
        }
        const size = unit * (1.6 + Math.sqrt(huts));
        ctx.fillStyle = S.bands[s] === 0 ? `${colour}80` : colour;
        ctx.fillRect(x - size / 2, z - size / 2, size, size);
        ctx.strokeStyle = S.village[s] === 1 ? '#ffffff' : EDGE;
        ctx.strokeRect(x - size / 2, z - size / 2, size, size);
      }
    });
  }

  /** A round dot per living person in its people's colour, outlined; the picked one ringed with a line to its band's camp. */
  private drawFolk(t: number): void {
    const ctx = this.ctx, st = this.world.state, P = st.persons, unit = Math.max(2.2 * this.mpp, 3), size = 1.3 * unit;
    if (st.personSlots === 0) return;
    const paths = PEOPLES.map(() => new Path2D());
    this.world.link.readConsistent(() => {
      for (let i = 0; i < st.clock.folkTop[0]!; i++) {
        if (!aliveAt(P.people, P, i, t)) continue;
        positionAt(st.folk, i, t, this.pos);
        const x = this.pos[0]!, z = this.pos[1]!, path = paths[P.people[i]!]!;
        path.moveTo(x + size / 2, z); path.arc(x, z, size / 2, 0, 2 * Math.PI);
      }
    });
    ctx.lineWidth = 0.6 * this.mpp;
    ctx.strokeStyle = EDGE;
    PEOPLES.forEach((pe, p) => { ctx.fillStyle = pe.colour; ctx.fill(paths[p]!); ctx.stroke(paths[p]!); });
    const i = this.pickedPerson ? this.picked : -1;
    if (i < 0 || P.people[i] === EMPTY || P.born[i] !== this.pickedBorn || P.diesAt[i]! <= t) return;
    const g = P.band[i]!, B = st.bands;
    positionAt(st.folk, i, t, this.pos);
    ctx.lineWidth = 1.5 * this.mpp;
    ctx.strokeStyle = '#ffffff';
    ctx.setLineDash([4 * this.mpp, 3 * this.mpp]);
    ctx.beginPath(); ctx.moveTo(this.pos[0]!, this.pos[1]!); ctx.lineTo(B.x1[g]!, B.z1[g]!); ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath(); ctx.arc(this.pos[0]!, this.pos[1]!, 7 * this.mpp, 0, 2 * Math.PI); ctx.stroke();
  }

  /** The side panel: the legend's counts, and the one picked. */
  private panel(t: number): void {
    const st = this.world.state, now = performance.now();
    if (now - this.countedAt > LEGEND_MS) {
      this.countedAt = now;
      const folk = st.personSlots > 0 ? peopleCensus(st, t).alive : [], animals = faunaCensus(st, t).alive;
      [...folk, ...animals].forEach((n, k) => { this.counts[k]!.textContent = n.toLocaleString('en'); });
    }
    const i = this.picked, text = i < 0 ? '' : this.pickedPerson ? personText(st, i, this.pickedBorn, t) : animalText(st, i, this.pickedBorn, t);
    const panel = $('inspect');
    if (panel.textContent !== text) panel.textContent = text;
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
    const burnt = yearsAt(this.copy.t) - f.burnt[k]!, farm = f.farm[k]!, S = this.world.state.sites;
    const tilled = f.tilled[k]! > 0 && farm !== NONE ? `\n${Math.round(100 * f.tilled[k]!)}% tilled: a field of ${S.people[farm] === EMPTY ? 'a camp gone' : `the ${PEOPLES[S.people[farm]!]!.plural}' ${S.village[farm] ? 'village' : 'camp'}`}` : '';
    return `${at} · ${[GRASS, HEATH, BROADLEAF, PINE].map(cover).join(' · ')}${tilled}\n` +
      `${f.grazers[k]!.toFixed(1)} grazers · grazing ${f.pressure[k]!.toFixed(2)} t/ha a year · wet ${f.wet[k]!.toFixed(2)} · soil ${site.soil[k]!.toFixed(2)}` +
      (burnt >= 0 && burnt < 30 ? ` · burnt ${burnt < 1 ? 'this year' : `${Math.floor(burnt)} years ago`}` : '');
  }
}

/** What the panel says of animal `i` (born at `born`) at game time `t`: who it is, and why its group is where it is. */
function animalText(st: SimState, i: number, born: number, t: number): string {
  const A = st.animals, G = st.groups, s = A.species[i]!;
  if (s === EMPTY || A.born[i] !== born) return 'The animal picked is gone (its remains are no longer counted).\nClick another.';
  const sp = SPECIES[s]!, g = A.group[i]!, age = (Math.min(t, A.diesAt[i]!) - A.born[i]!) / YEAR;
  const lines = [`${sp.name[0]!.toUpperCase()}${sp.name.slice(1)}, ${A.sex[i] === FEMALE ? 'female' : 'male'}, ${ageText(age)} · condition ${pct(A.condition[i]!)}`];
  if (A.diesAt[i]! <= t) {
    lines.push(`Died ${clockText(A.diesAt[i]!)}: ${CAUSES[A.cause[i]!]}.`);
    return lines.join('\n');
  }
  if (g < 0) return lines.join('\n');
  const n = G.count[g]!;
  lines.push(`${n === 1 ? 'On its own' : `Its ${sp.groupName}: ${n}`} · ${PURPOSES[G.purpose[g]!]}`);
  if (sp.territory > 0) lines.push(G.settled[g] ? 'It holds its ground.' : 'It has no ground of its own yet: it wanders.');
  const moving = movingAt(G, g, t);
  lines.push(`Why: what it eats there ${pct(G.whyFood[g]!)} of its need · safe ${pct(G.whySafe[g]!)} · ${G.whyMoved[g]! < 50 ? 'it stays today' : `${km(G.whyMoved[g]!)} today${moving ? ', on its way' : t < G.t0[g]! ? `, setting off ${clockText(G.t0[g]!)}` : ''}`}`);
  lines.push(`Fed today ${pct(G.fed[g]!)}${sp.hunting && sp.diet !== OMNIVORE ? ` · meat in store ${G.food[g]!.toFixed(0)} kg` : ''}`);
  const prey = G.prey[g]!, ta = G.attackAt[g]!;
  if (prey !== NONE) {
    const ps = SPECIES[G.species[prey]!], what = ps ? `a ${ps.name} ${ps.groupName}` : 'prey';
    if (sp.scavenges) lines.push(`To the kill of ${what}, for the scraps.`);
    else if (G.victim[g] === NONE) lines.push(`After ${what}.`);
    else if (t < ta) lines.push(`After ${what}: it attacks at ${clockText(ta).replace(/^Day \d+, /, '')}.`);
    else if (t < ta + CHASE) lines.push(`It attacks ${what}…`);
    else if (t < ta + FEED) lines.push(G.kill[g] === 1 ? `It killed one of ${what}: feeding.` : `It attacked ${what}; they got away.`);
  }
  if (G.hunter[g]! !== NONE && t >= G.alarmAt[g]! && t < G.alarmAt[g]! + CHASE) {
    const hs = SPECIES[G.species[G.hunter[g]!]!];
    lines.push(`Attacked${hs ? ` by ${hs.name}` : ''}: running.`);
  }
  return lines.join('\n');
}

/** What the panel says of person `i` (born at `born`) at game time `t`: who they are, and why their band is where it is. */
function personText(st: SimState, i: number, born: number, t: number): string {
  const P = st.persons, B = st.bands, S = st.sites, p = P.people[i]!;
  if (p === EMPTY || P.born[i] !== born) return 'The one picked is gone.\nClick another.';
  const pe = PEOPLES[p]!, g = P.band[i]!, age = (Math.min(t, P.diesAt[i]!) - P.born[i]!) / YEAR, grown = age >= pe.maturity;
  const who = grown ? (P.sex[i] === FEMALE ? 'woman' : 'man') : P.sex[i] === FEMALE ? 'girl' : 'boy';
  const lines = [`${pe.name[0]!.toUpperCase()}${pe.name.slice(1)}, ${who}, ${ageText(age)} · condition ${pct(P.condition[i]!)}`];
  if (P.diesAt[i]! <= t) {
    lines.push(`Died ${clockText(P.diesAt[i]!)}: ${DEATHS[P.cause[i]!]}.`);
    return lines.join('\n');
  }
  const mode = st.folk.mode[i]!;
  lines.push(`Now: ${movingAt(st.folk, i, t) ? 'walking' : mode === WORKING ? (grown ? 'at work' : 'playing') : MODES[mode] ?? ''}`);
  const n = B.count[g]!, s = B.site[g]!, moving = movingAt(B, g, t);
  lines.push(`Its band: ${n} ${pe.plural} · ${PLANS[B.purpose[g]!]}`);
  lines.push(`Why: food in reach ${pct(B.whyFood[g]!)} of its need · the best elsewhere scores ${B.whyElse[g]!.toFixed(2)} · ${B.whyMoved[g]! < 50 ? 'it stays today' : `${km(B.whyMoved[g]!)} today${moving ? ', on its way' : t < B.t0[g]! ? `, setting off ${clockText(B.t0[g]!)}` : ''}`}`);
  lines.push(`Fed today ${pct(B.fed[g]!)} (gathered ${B.gathered[g]!.toFixed(0)}, hunted and trapped ${B.hunted[g]!.toFixed(0)} rations) · in store ${(B.store[g]! / Math.max(1, n)).toFixed(0)} days a head`);
  if (B.game[g] !== EMPTY && SPECIES[B.game[g]!]) lines.push(`Its hunters killed a ${SPECIES[B.game[g]!]!.name} today.`);
  if (s >= 0 && S.people[s] !== EMPTY) {
    const huts = S.huts[s]!, kind = S.village[s] ? 'A village' : huts > 0 ? 'A settlement' : 'A camp';
    lines.push(`${kind}: ${huts} ${pe.hut}${huts === 1 ? '' : 's'} · ${S.dwellers[s]} living there · ${S.fields[s]} hectares in fields · lived in ${pct(S.occupied[s]!)} of the year`);
  }
  return lines.join('\n');
}

const pct = (v: number): string => `${Math.round(100 * v)}%`;
const km = (m: number): string => (m < 1_000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1_000).toFixed(1)} km`);
const ageText = (years: number): string => (years < 1 ? `${Math.max(0, Math.round(years * 12))} months` : `${Math.floor(years)} year${Math.floor(years) === 1 ? '' : 's'}`);

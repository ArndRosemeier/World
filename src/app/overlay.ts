/**
 * The overlays (Arnd, 2026-12-04): from the outer zoom stages every population is a glowing dot of its own colour,
 * one per living person or animal and a bigger one per camp or village, so where they live shows at a glance. Each
 * overlay is picked in the panel (bottom left) and the browser remembers the choice. A camp is a ring of its people's
 * colour, its people's dots inside it. Near the ground the world draws
 * its bodies, huts and markers instead: the dots fade in from 0.75 × OVERLAY_FROM metres up, and from OVERLAY_FROM up
 * the people's and animals' markers give way to them (view.ts).
 *
 * One draw (materials.ts `GLOW`): an instanced quad each, its middle where the thing is, its size in pixels.
 */
import { Color, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, PlaneGeometry } from 'three/webgpu';
import type { Link } from '../host/link';
import { CONSUMED, eachAnimal, eachPerson, heightAt, HERBIVORE, OMNIVORE, PEOPLES, PREDATOR, siteStandsAt, SPECIES, stockAt, type SimState } from '../sim';
import type { Ground } from './camera';
import { GLOW, GLOW_FADE, GLOW_PIXEL } from './materials';
import { $, element, panelButton } from './page';

/** From this eye height (m) up the overlays are full and the people's and animals' markers are gone; they fade in from 0.75 of it. */
export const OVERLAY_FROM = 400;
const FADE_FROM = 0.75 * OVERLAY_FROM;

/** An overlay: what it shows, under which name, in which colour (sRGB, vivid: it glows over the land). */
export interface Overlay {
  readonly key: string;
  readonly name: string;
  readonly colour: string;
}

/** Each people's glow (their own colours are skin tones, too alike to tell apart as lights). */
const PEOPLE_GLOW: Readonly<Record<string, string>> = { human: '#ffd447', dwarf: '#ff8a3d', elf: '#b48cff', halfling: '#ff7fc8', orc: '#9bff4a' };
/** The animals' glow by their way of life, and the birds'. */
const DIET_GLOW = { [HERBIVORE]: '#4ee6d0', [PREDATOR]: '#ff4a3a', [OMNIVORE]: '#f2e86d' } as const, BIRD_GLOW = '#6bc8ff';

const PEOPLE = PEOPLES.map((pe): Overlay => {
  const colour = PEOPLE_GLOW[pe.key];
  if (!colour) throw new Error(`overlay: no glow colour for the people "${pe.key}"`);
  return { key: `people:${pe.key}`, name: pe.plural, colour };
});
const ANIMALS = SPECIES.map((sp): Overlay => ({ key: `animal:${sp.key}`, name: sp.name, colour: sp.flies ? BIRD_GLOW : DIET_GLOW[sp.diet] }));
/** Camps and villages, each a ring of its people's colour (the swatch: the humans'). */
const CAMPS: Overlay = { key: 'camps', name: 'camps and villages', colour: PEOPLE_GLOW.human! };
/** The testbed's food, water and shelter (the M0–M1 agents' places): shown when the testbed runs, and drawn near the ground too. */
export const PLACES: Overlay = { key: 'places', name: 'food, water and shelter', colour: '#5aa8ff' };

/** The panel's groups, in order. */
const GROUPS: readonly (readonly [string, readonly Overlay[]])[] = [
  ['Peoples', PEOPLE],
  ['Grazing animals', ANIMALS.filter((_, s) => !SPECIES[s]!.flies && SPECIES[s]!.diet === HERBIVORE)],
  ['Hunters', ANIMALS.filter((_, s) => !SPECIES[s]!.flies && SPECIES[s]!.diet === PREDATOR)],
  ['Omnivores', ANIMALS.filter((_, s) => !SPECIES[s]!.flies && SPECIES[s]!.diet === OMNIVORE)],
  ['Birds', ANIMALS.filter((_, s) => SPECIES[s]!.flies)],
  ['Settlements', [CAMPS]],
  ['Testbed', [PLACES]],
];

/** Half a dot (pixels, with the eye up to DOTS_FULL) and its strength. */
const DOT = { person: [15, 1], animal: [10, 0.6], camp: [30, 0.9], place: [10, 0.6] } as const;
/**
 * Up to this eye height (m) the dots are their full size; higher, they shrink (to DOTS_LEAST of it), else thousands
 * of them hide the land they are on.
 */
const DOTS_FULL = 1_500, DOTS_LEAST = 0.4;
/** How high over the ground the dots float (m; birds in flight as high again as they fly, `heightAt`). */
const LIFT = 2;
/** Where the browser remembers the viewer's choices (key → shown). */
const CHOSEN = 'world.overlays';
/** How often the panel's counts are refreshed (ms). */
const COUNTS_MS = 500;


export class OverlayView {
  readonly mesh: Mesh;
  private readonly shown = new Map<string, boolean>();
  private readonly chosen: Record<string, boolean> = {};
  /** Each overlay's colour as the glow blends it (three's Color(hex) holds a colour picked by eye linear). */
  private readonly colours = new Map<string, Color>();
  private readonly counts = new Map<string, number>();
  private readonly countCells = new Map<string, HTMLElement>();
  private readonly dot: InstancedBufferAttribute;
  private readonly glow: InstancedBufferAttribute;
  private readonly geometry: InstancedBufferGeometry;
  private readonly list: HTMLElement;
  private readonly peopleColours: readonly Color[];
  private readonly pos = new Float64Array(2);
  private countsAt = -Infinity;

  /** `ground`: the ground's height as drawn; `testbed`: the testbed's agents run (its places are shown unless turned off). */
  constructor(private readonly state: SimState, private readonly link: Link, private readonly ground: Ground, testbed: boolean) {
    const capacity = Math.max(1, state.personSlots + state.animalSlots + state.siteSlots + state.placeCount);
    const quad = new PlaneGeometry(2, 2), g = new InstancedBufferGeometry();
    g.index = quad.index;
    g.setAttribute('position', quad.getAttribute('position'));
    g.setAttribute('uv', quad.getAttribute('uv'));
    this.dot = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    this.glow = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    g.setAttribute('iDot', this.dot);
    g.setAttribute('iGlow', this.glow);
    g.instanceCount = 0;
    this.geometry = g;
    this.mesh = new Mesh(g, GLOW.make());
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 10;
    this.mesh.visible = false;
    try {
      Object.assign(this.chosen, JSON.parse(localStorage.getItem(CHOSEN) ?? '{}') as Record<string, boolean>);
    } catch { /* storage blocked: the defaults, as a first visit */ }
    for (const [, items] of GROUPS) for (const o of items) {
      this.shown.set(o.key, this.chosen[o.key] ?? (o !== PLACES || testbed));
      this.colours.set(o.key, new Color(o.colour));
      this.counts.set(o.key, 0);
    }
    this.peopleColours = PEOPLE.map((o) => new Color(o.colour));
    this.list = $('overlays');
    this.panel();
  }

  /** Whether overlay `key` is shown. */
  isShown(key: string): boolean {
    return this.shown.get(key) === true;
  }

  /** Whether the people's and animals' markers give way to the dots at `eyeHeight`. */
  static covers(eyeHeight: number): boolean {
    return eyeHeight >= OVERLAY_FROM;
  }

  /** The dots at game time `t` for an eye `eyeHeight` metres up over a canvas `width` × `height` CSS pixels. */
  show(t: number, eyeHeight: number, width: number, height: number): void {
    const fade = Math.min(1, Math.max(0, (eyeHeight - FADE_FROM) / (OVERLAY_FROM - FADE_FROM)));
    GLOW_FADE.value = fade;
    const scale = Math.max(DOTS_LEAST, Math.min(1, Math.sqrt(DOTS_FULL / eyeHeight)));
    GLOW_PIXEL.value.set((2 * scale) / Math.max(1, width), (2 * scale) / Math.max(1, height));
    const now = performance.now(), counting = !this.list.hidden && now - this.countsAt > COUNTS_MS;
    if (fade <= 0 && !counting) { this.mesh.visible = false; return; }
    for (const k of this.counts.keys()) this.counts.set(k, 0);
    let n = 0;
    this.link.readConsistent(() => { n = this.read(t); });
    this.geometry.instanceCount = fade > 0 ? n : 0;
    this.mesh.visible = fade > 0 && n > 0;
    for (const a of [this.dot, this.glow]) { a.clearUpdateRanges(); a.addUpdateRange(0, n * 4); a.needsUpdate = true; }
    if (counting) {
      this.countsAt = now;
      for (const [k, cell] of this.countCells) cell.textContent = this.counts.get(k)!.toLocaleString('en');
    }
  }

  /**
   * Writes a dot for everything shown and counts everything, shown or not; returns the dots written. In drawing order:
   * the many animals and the places under the people, the camps' rings last.
   */
  private read(t: number): number {
    const st = this.state;
    let n = 0;
    const light = (key: string, x: number, y: number, z: number, px: number, strength: number, c = this.colours.get(key)!): void => {
      this.counts.set(key, this.counts.get(key)! + 1);
      if (!this.shown.get(key)) return;
      const o = n * 4, d = this.dot.array, g = this.glow.array;
      d[o] = x; d[o + 1] = y; d[o + 2] = z; d[o + 3] = px;
      g[o] = c.r; g[o + 1] = c.g; g[o + 2] = c.b; g[o + 3] = strength;
      n++;
    };
    eachAnimal(st, t, this.pos, (i) => {
      const x = this.pos[0]!, z = this.pos[1]!;
      light(ANIMALS[st.animals.species[i]!]!.key, x, this.ground(x, z) + LIFT + heightAt(st, i, t), z, DOT.animal[0], DOT.animal[1]);
    });
    const p = st.places;
    for (let j = 0; j < st.placeCount; j++) {
      if (CONSUMED[p.kind[j]!] && stockAt(p, j, t) < 1) continue;
      const x = p.x[j]!, z = p.z[j]!;
      light(PLACES.key, x, this.ground(x, z) + LIFT, z, DOT.place[0], DOT.place[1]);
    }
    eachPerson(st, t, this.pos, (i) => {
      const x = this.pos[0]!, z = this.pos[1]!;
      light(PEOPLE[st.persons.people[i]!]!.key, x, this.ground(x, z) + LIFT, z, DOT.person[0], DOT.person[1]);
    });
    const S = st.sites;
    for (let s = 0; s < st.siteSlots; s++) {
      if (!siteStandsAt(S, s, t)) continue;
      const x = S.x[s]!, z = S.z[s]!, size = DOT.camp[0] * Math.min(2, 0.7 + 0.12 * Math.sqrt(S.huts[s]!));
      light(CAMPS.key, x, this.ground(x, z) + LIFT, z, size, -DOT.camp[1], this.peopleColours[S.people[s]!]!);
    }
    return n;
  }

  /** The panel: a button that opens the list of overlays by group, each with a box to show it, its colour and its count. */
  private panel(): void {
    const button = $<HTMLButtonElement>('overlaysButton'), list = this.list;
    panelButton(button, list);
    button.hidden = false;
    for (const [title, items] of GROUPS) {
      if (!items.length) continue;
      const head = element('label'), all = element('input');
      head.className = 'group';
      all.type = 'checkbox';
      head.append(all, element('span', title));
      list.append(head);
      const boxes: HTMLInputElement[] = [];
      const sync = (): void => {
        const on = boxes.filter((b) => b.checked).length;
        all.checked = on === boxes.length;
        all.indeterminate = on > 0 && on < boxes.length;
      };
      for (const o of items) {
        const row = element('label'), box = element('input'), swatch = element('i'), count = element('b', '0');
        box.type = 'checkbox';
        box.checked = this.shown.get(o.key)!;
        box.addEventListener('change', () => { this.choose(o.key, box.checked); sync(); box.blur(); });
        swatch.style.background = o.colour;
        swatch.style.boxShadow = `0 0 6px ${o.colour}`;
        this.countCells.set(o.key, count);
        row.append(box, swatch, element('span', o.name), count);
        list.append(row);
        boxes.push(box);
      }
      all.addEventListener('change', () => {
        for (const [k, b] of boxes.entries()) { b.checked = all.checked; this.choose(items[k]!.key, all.checked); }
        sync(); all.blur();
      });
      sync();
    }
  }

  private choose(key: string, on: boolean): void {
    this.shown.set(key, on);
    this.chosen[key] = on;
    this.countsAt = -Infinity;
    try { localStorage.setItem(CHOSEN, JSON.stringify(this.chosen)); } catch { /* storage blocked: forgotten on reload */ }
  }
}

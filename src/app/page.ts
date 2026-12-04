/**
 * What both pages (the 3D view, main.ts, and the 2D map, map.ts) share: the page's elements, its one error surface,
 * the URL options and the clock's words.
 */
import { GraphicsUnavailable } from '@futuremagic/stage';
import { DAY, YEAR } from '../sim/time';

export const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`page: #${id} is missing from index.html`);
  return el as T;
};

/** The page's one error surface: a panel over the view that says what went wrong. */
export function showError(what: string, err: unknown): void {
  const panel = $('error');
  const msg = err instanceof GraphicsUnavailable ? err.why : err instanceof Error ? err.message : String(err);
  panel.hidden = false;
  panel.textContent = `${what}\n\n${msg}`;
  console.error(what, err);
}

/** The simulation's threads share memory, which the browser allows only to a cross-origin isolated page. */
export function needIsolation(): void {
  if (!crossOriginIsolated) throw new Error('This page must be cross-origin isolated (COOP and COEP headers) to share memory between the simulation threads. Serve it with `npm run dev` or `npm run preview`.');
}

/** Whether the URL has the option `name` (with or without a value). */
export function hasOption(name: string): boolean {
  return new URLSearchParams(location.search).has(name);
}

/** The URL's number option `name`, or `fallback` when it is not given; anything but a number >= 0 is an error. */
export function option(name: string, fallback: number): number {
  const raw = new URLSearchParams(location.search).get(name);
  if (raw === null) return fallback;
  const v = Number(raw);
  if (!Number.isFinite(v) || v < 0) throw new Error(`URL option ${name}=${raw} is not a number >= 0`);
  return v;
}

/**
 * The URL's `from=Y`: start Y years in (a fraction picks the season: 0.3 is midsummer of the first year). Only a
 * world without minds can run there first: its fields grow years in seconds (host/sim.worker.ts).
 */
export function startTime(minds: boolean): number {
  const from = option('from', 0);
  if (from > 0 && minds) throw new Error(`URL option from=${from}: only a world without agents or dragons runs years ahead`);
  return from * YEAR;
}

/** What the simulation's run costs, for the HUD: ticks living (`Link.stats`), or days of history. */
export function runText(st: { thinkMs: number; commitMs: number; ticks: number; living: boolean }): string {
  const n = Math.max(1, st.ticks);
  return st.living
    ? `living: ticks ${st.ticks.toLocaleString('en')} · think ${((st.thinkMs / n) * 1000).toFixed(0)} µs/tick · commit ${((st.commitMs / n) * 1000).toFixed(0)} µs/tick`
    : `history: ${st.ticks.toLocaleString('en')} days · ${(st.commitMs / n).toFixed(1)} ms each`;
}

/** "Day 3, 14:05" for a game time. */
export function clockText(t: number): string {
  const day = Math.floor(t / DAY) + 1, s = t - (day - 1) * DAY;
  const h = Math.floor(s / 3_600), m = Math.floor((s % 3_600) / 60);
  return `Day ${day}, ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** The speed buttons along the bottom: one per label, the chosen one lit; returns the function that lights it. */
export function speedButtons(labels: readonly string[], choose: (i: number) => void): (chosen: number) => void {
  const buttons = labels.map((label, i) => {
    const b = document.createElement('button');
    b.textContent = label;
    b.addEventListener('click', () => choose(i));
    $('speeds').append(b);
    return b;
  });
  return (chosen) => buttons.forEach((b, i) => b.classList.toggle('on', i === chosen));
}

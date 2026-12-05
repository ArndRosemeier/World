/**
 * What both pages (the 3D view, main.ts, and the 2D map, map.ts) share: the page's elements, its one error surface,
 * the URL options, the clock's words and the version with its change history.
 */
import { GraphicsUnavailable } from '@futuremagic/stage';
import { DAY, HOUR, YEAR } from '../sim/time';
import HISTORY from './changes.json';

export const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`page: #${id} is missing from index.html`);
  return el as T;
};

/** A new element of the page, with `text` in it: the one way the page builds its parts. */
export function element<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  return el;
}

/**
 * A button that opens and closes a panel, `opened` run on each opening. It lets go of the focus after a press: the
 * space bar pauses, and must not press the button again.
 */
export function panelButton(button: HTMLButtonElement, panel: HTMLElement, opened?: () => void): void {
  button.addEventListener('click', () => {
    panel.hidden = !panel.hidden;
    button.blur();
    if (!panel.hidden) opened?.();
  });
}

/** The page's one error surface: a panel over the view that says what went wrong. */
export function showError(what: string, err: unknown): void {
  const panel = $('error');
  const msg = err instanceof GraphicsUnavailable ? err.why : err instanceof Error ? err.message : String(err);
  panel.hidden = false;
  panel.textContent = `${what}\n\n${msg}`;
  console.error(what, err);
}

/** How long a first visit to the built site waits for its service worker to reload the page (ms). */
const ISOLATING_MS = 10_000;

/**
 * The simulation's threads share memory, which the browser allows only to a cross-origin isolated page. The dev and
 * preview servers send the headers; the built site (GitHub Pages, which cannot) gets them from a service worker
 * (vite.config.ts `isolate`), which on a first visit reloads the page once it is in place: until then this waits.
 */
export async function needIsolation(): Promise<void> {
  if (crossOriginIsolated) return;
  const worker = navigator.serviceWorker;
  if (worker && !worker.controller && document.querySelector('script[data-isolate]')) {
    $('status').textContent = 'Setting up the page (once)…';
    await new Promise((resolve) => setTimeout(resolve, ISOLATING_MS));
  }
  throw new Error('This page must be cross-origin isolated (COOP and COEP headers) to share memory between the simulation threads. Serve it with `npm run dev` or `npm run preview`; on the built site, reload once (a service worker adds them), in a desktop browser with WebGPU (Chrome or Edge).');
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
 * Where a world without minds is first shown, unless the URL says: its first morning, as the people wake and go out
 * to work (at midnight, where the clock starts, they all sleep). The world runs there before it is shown (seconds).
 */
const FIRST_MORNING = 6.5 * HOUR;

/**
 * The URL's `from=Y`: start Y years in (a fraction picks the season: 0.3 is midsummer of the first year). Only a
 * world without minds can run there first: its fields grow years in seconds (host/sim.worker.ts). Without it, a
 * world without minds is shown from its first morning (`FIRST_MORNING`), one with minds from its start.
 */
export function startTime(minds: boolean): number {
  if (!hasOption('from')) return minds ? 0 : FIRST_MORNING;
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
    const b = element('button', label);
    b.addEventListener('click', () => choose(i));
    $('speeds').append(b);
    return b;
  });
  return (chosen) => buttons.forEach((b, i) => b.classList.toggle('on', i === chosen));
}

/** The world's version: the newest entry of its change history (src/app/changes.json, 0.001 a merge). */
export const VERSION = HISTORY[0]!.version;
/** Where the browser keeps the last version whose changes were seen (a convenience: without it the button just stays lit). */
const SEEN = 'world.seenVersion';
/** The credits for Actors' assets, served beside the page (vite.config.ts `credits`). */
const CREDITS = 'credits.txt';

/**
 * The "What's new" button (bottom right, with the version): opens the change history, newest first, the credits
 * for the people's bodies, hair and clothes, and the licence note for the library animals. Lit while this browser
 * has not seen the newest version's changes.
 */
export function whatsNew(): void {
  const button = $<HTMLButtonElement>('news'), panel = $('history');
  button.textContent = `What's new · v${VERSION}`;
  let seen: string | null = null;
  try { seen = localStorage.getItem(SEEN); } catch { /* storage blocked: the button stays lit */ }
  button.classList.toggle('fresh', seen !== VERSION);
  for (const e of HISTORY) {
    const h = element('h3', `v${e.version} · ${new Date(`${e.date}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}`);
    const list = element('ul');
    for (const c of e.changes) list.append(element('li', c));
    panel.append(h, list);
  }
  const credits = element('p'), link = element('a', CREDITS);
  link.href = `${import.meta.env.BASE_URL}${CREDITS}`; link.target = '_blank'; link.rel = 'noopener';
  credits.append('The people\'s bodies, hair, clothes and motions come from free assets; their makers are credited in ', link, '.');
  // The library animals' note (ledger row 10): licensed models, shipped inside the built world only.
  const animals = element('p', 'The animals seen up close are WildMesh3D\'s models, licensed to Arnd Rosemeier for his projects. They come with this built world only: they are not free assets, and may not be taken from it or used elsewhere.');
  panel.append(credits, animals);
  panelButton(button, panel, () => {
    button.classList.remove('fresh');
    try { localStorage.setItem(SEEN, VERSION); } catch { /* storage blocked */ }
  });
}

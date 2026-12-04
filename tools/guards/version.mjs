/**
 * The world's version and its change history (src/app/changes.json, Arnd 2026-12-04): versions start at 0.001 and
 * every merge to main adds one entry at the top, 0.001 higher, dated, with what changed in plain words (the page's
 * "What's new" shows them).
 *
 *   node tools/guards/version.mjs <base ref>   (CI on a pull request: the PR adds exactly one entry over the base)
 *
 * The history's own shape is checked by npm test (version.test.mjs).
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const CHANGES = 'src/app/changes.json';
const VERSION = /^(\d+)\.(\d{3})$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A version ("0.012") in thousandths (12), or NaN when it is not one. */
export function thousandths(version) {
  const m = VERSION.exec(version);
  return m ? Number(m[1]) * 1000 + Number(m[2]) : NaN;
}

/** Thousandths (12) as a version ("0.012"). */
export function versionText(n) {
  return `${Math.floor(n / 1000)}.${String(n % 1000).padStart(3, '0')}`;
}

/** What is wrong with a history (newest first): every entry dated, with changes, each 0.001 above the next, the last 0.001. */
export function historyProblems(history) {
  if (!Array.isArray(history) || history.length === 0) return ['the history is empty: it starts at 0.001'];
  const problems = [];
  history.forEach((e, i) => {
    const at = `entry ${i} (${e?.version})`;
    const v = thousandths(e?.version);
    if (Number.isNaN(v)) problems.push(`${at}: the version is not like 0.001`);
    else if (v !== history.length - i) problems.push(`${at}: should be ${versionText(history.length - i)} (newest first, 0.001 a merge, from 0.001)`);
    if (!DATE.test(e?.date ?? '')) problems.push(`${at}: the date is not like 2026-12-04`);
    if (!Array.isArray(e?.changes) || e.changes.length === 0 || e.changes.some((c) => typeof c !== 'string' || c.trim() === '')) problems.push(`${at}: needs one or more changes in words`);
  });
  for (let i = 1; i < history.length; i++) if (history[i - 1].date < history[i].date) problems.push(`entry ${i - 1} (${history[i - 1].version}) is dated before the one under it`);
  return problems;
}

/** What is wrong with a merge from `base` (the main it goes into; null when main has no history yet) to `head`. */
export function bumpProblems(base, head) {
  const problems = historyProblems(head);
  if (problems.length) return problems;
  const before = base ?? [];
  if (head.length !== before.length + 1) {
    return [`a merge adds exactly one entry at the top of ${CHANGES} (main has ${before.length}, this has ${head.length}): the next version, ${versionText(before.length + 1)}, today's date and what changed`];
  }
  if (JSON.stringify(head.slice(1)) !== JSON.stringify(before)) return [`the entries already on main changed: only add one at the top of ${CHANGES}`];
  return [];
}

function readAt(ref) {
  try {
    return JSON.parse(execFileSync('git', ['show', `${ref}:${CHANGES}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
  } catch (e) {
    if (/does not exist|exists on disk, but not in/.test(String(e.stderr ?? e.message))) return null;
    throw e;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const base = process.argv[2];
  if (!base) throw new Error('usage: node tools/guards/version.mjs <base ref>');
  const head = JSON.parse(readFileSync(CHANGES, 'utf8'));
  const problems = bumpProblems(readAt(base), head);
  if (problems.length) {
    console.error(`Version check (${CHANGES}):\n` + problems.map((p) => `  ${p}`).join('\n'));
    process.exit(1);
  }
  console.log(`version ${head[0].version}: one new entry over ${base}`);
}

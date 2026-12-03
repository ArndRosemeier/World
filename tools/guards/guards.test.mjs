import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { REPO, listFiles, codeOnly, checkBanned, checkLayers, checkDuplication, duplicationFindings, readBaseline } from './guards.mjs';

function fixture(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'guards-fx-'));
  for (const [f, src] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), src);
  }
  return root;
}

// ---- the guards themselves -------------------------------------------------------------------

test('codeOnly ignores comments and strings', () => {
  const c = codeOnly("// Math.random()\nconst s = 'Math.random()'; /* Math.random() */ x();");
  assert.ok(!c.includes('Math.random'));
  assert.ok(c.includes('x();'));
});

test('banned: a pattern outside its owner is reported with file and line', () => {
  const root = fixture({ 'src/a.ts': 'const a = 1;\nconst r = Math.random();\n', 'src/persist/s.ts': 'localStorage.x = 1;' });
  const p = checkBanned(root, listFiles(root, 'src'), [
    { id: 'Math.random', pattern: '\\bMath\\.random\\s*\\(', only: [], why: 'seeded' },
    { id: 'localStorage', pattern: '\\blocalStorage\\b', only: ['src/persist/'], why: 'persist' },
  ]);
  assert.deepEqual(p.length, 1);
  assert.match(p[0], /^src\/a\.ts:2 {2}Math\.random/);
});

test('layers: a denied scheme (node:) is reported for every module under it', () => {
  const root = fixture({ 'src/sim/a.ts': "import { Worker } from 'node:worker_threads';\nimport os from 'node:os';\n" });
  const p = checkLayers(root, listFiles(root, 'src'), [{ from: 'src/sim', deny: ['node:'], why: 'pure' }]);
  assert.equal(p.length, 2);
});

test('layers: a denied import (relative or package) is reported, an allowed one is not', () => {
  const root = fixture({
    'src/world/a.ts': "import * as THREE from 'three';\nimport { b } from '../render/b';\nimport { c } from './c';\n",
    'src/world/c.ts': 'export const c = 1;',
    'src/render/b.ts': "import { c } from '../world/c';\nexport const b = c;",
  });
  const p = checkLayers(root, listFiles(root, 'src'), [{ from: 'src/world', deny: ['three', 'src/render'], why: 'pure' }]);
  assert.equal(p.length, 2);
  assert.ok(p.some((x) => x.includes('imports three')));
  assert.ok(p.some((x) => x.includes('imports src/render/b')));
});

test('duplication ratchet: new, stale and unexplained entries go red', () => {
  assert.deepEqual(checkDuplication(['a'], [{ key: 'a', reason: 'ok' }]), []);
  assert.match(checkDuplication(['a', 'b'], [{ key: 'a', reason: 'ok' }])[0], /^NEW b/);
  assert.match(checkDuplication([], [{ key: 'a', reason: 'ok' }])[0], /^STALE a/);
  assert.match(checkDuplication(['a'], [{ key: 'a', reason: '' }])[0], /^UNEXPLAINED a/);
});

test('duplication finder sees a body copied under another name across roots', () => {
  const body = (name) => `export function ${name}(pts: number[], k: number): number {\n  let best = Infinity, at = -1;\n  for (let i = 0; i < pts.length; i += 2) {\n    const dx = pts[i] - k, dz = pts[i + 1] + k;\n    const d = dx * dx + dz * dz;\n    if (d < best) { best = d; at = i; }\n  }\n  return at < 0 ? -1 : at / 2 + best * 0;\n}\n`;
  const root = fixture({ 'src/a.ts': body('nearestIndex'), 'pkg/src/b.ts': body('closestPoint') });
  const f = duplicationFindings(root, { game: 'src', pkg: 'pkg/src' });
  assert.ok(f.some((k) => k.startsWith('clone:') && k.includes('game/a.ts#nearestIndex') && k.includes('pkg/b.ts#closestPoint')), f.join('\n'));
});

// ---- this repository -------------------------------------------------------------------------

const files = listFiles(REPO, 'src');

test('repo: no banned pattern outside its owner', () => {
  assert.deepEqual(checkBanned(REPO, files), []);
});

test('repo: layer boundaries hold', () => {
  assert.deepEqual(checkLayers(REPO, files), []);
});

// The ratchet in two tests (each half of the finder takes a few seconds; a test may take 5): copies and idioms, then same names.
const isName = (key) => key.startsWith('same name:');
test('repo: copied bodies and idioms match the baseline exactly (ratchet)', () => {
  const problems = checkDuplication(duplicationFindings(REPO, undefined, ['copies']), readBaseline().filter((b) => !isName(b.key)));
  assert.equal(problems.length, 0, '\n' + problems.join('\n'));
});

test('repo: same-name functions match the baseline exactly (ratchet)', () => {
  const problems = checkDuplication(duplicationFindings(REPO, undefined, ['names']), readBaseline().filter((b) => isName(b.key)));
  assert.equal(problems.length, 0, '\n' + problems.join('\n'));
});

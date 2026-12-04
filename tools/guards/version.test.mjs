import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { bumpProblems, CHANGES, historyProblems, thousandths, versionText } from './version.mjs';

const entry = (version, date = '2026-12-04') => ({ version, date, changes: ['something'] });

test('versions read and write in thousandths', () => {
  assert.equal(thousandths('0.001'), 1);
  assert.equal(thousandths('1.020'), 1020);
  assert.ok(Number.isNaN(thousandths('0.01')));
  assert.equal(versionText(12), '0.012');
  assert.equal(versionText(1000), '1.000');
});

test('a history goes up 0.001 a merge from 0.001, newest first, dated, in words', () => {
  assert.deepEqual(historyProblems([entry('0.002', '2026-12-05'), entry('0.001')]), []);
  assert.match(historyProblems([entry('0.001'), entry('0.002')])[0], /should be 0.002/);
  assert.match(historyProblems([entry('0.003'), entry('0.001')])[0], /should be 0.002/);
  assert.match(historyProblems([{ version: '0.001', date: 'today', changes: [] }]).join('\n'), /date[\s\S]*changes in words/);
  assert.match(historyProblems([entry('0.002', '2026-12-03'), entry('0.001')]).join('\n'), /dated before/);
});

test('a merge adds exactly one entry on top of main\'s', () => {
  const main = [entry('0.002'), entry('0.001')];
  assert.deepEqual(bumpProblems(main, [entry('0.003'), ...main]), []);
  assert.deepEqual(bumpProblems(null, [entry('0.001')]), []);
  assert.match(bumpProblems(main, main)[0], /exactly one entry[\s\S]*0.003/);
  assert.match(bumpProblems(main, [entry('0.003'), { ...main[0], changes: ['rewritten'] }, main[1]])[0], /already on main changed/);
});

test('repo: the change history is well formed', () => {
  assert.deepEqual(historyProblems(JSON.parse(readFileSync(CHANGES, 'utf8'))), []);
});

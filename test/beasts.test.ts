/** The animals near the eye (src/app/beasts.ts): which library animal draws which, and its clips named. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CLIPS, libraryId } from '../src/app/beasts';
import { FEMALE, headingOf, legSpeed, MALE, SPECIES } from '../src/sim';

test('beasts: every kind is drawn by a library animal with its clips named, the male by the first, the female by the last', () => {
  for (const [s, sp] of SPECIES.entries()) {
    assert.equal(libraryId(s, MALE), sp.library[0], `${sp.key}: the male's`);
    assert.equal(libraryId(s, FEMALE), sp.library[sp.library.length - 1], `${sp.key}: the female's`);
    for (const id of sp.library) {
      const clips = CLIPS[id];
      assert.ok(clips, `${sp.key}: no clips named for ${id} (beasts.ts CLIPS)`);
      for (const d of ['idle', 'graze', 'walk', 'run'] as const) assert.ok(clips[d]?.length, `${id}: no ${d} clip`);
      assert.equal(!!clips.fly?.length, sp.flies, `${id}: a bird has a flight, a beast none`);
    }
  }
});

test('legs: which way a leg heads and how fast (the way a body is turned, the pace its clip plays at)', () => {
  const legs = { x0: [0, 5], z0: [0, 5], t0: [10, 0], x1: [3, 5], z1: [4, 5], t1: [12, 0] };
  assert.equal(headingOf(legs, 0, 9), Math.atan2(3, 4));
  assert.equal(legSpeed(legs, 0), 2.5);
  // A leg that goes nowhere keeps the way it faced and has no pace.
  assert.equal(headingOf(legs, 1, 9), 9);
  assert.equal(legSpeed(legs, 1), 0);
});

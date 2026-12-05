// The library animals' pack (library.mjs): it copies every id species.ts names, and only names.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { libraryIds } from './library.mjs';

test('library pack: the ids are every species\' library ids', () => {
  const ids = libraryIds();
  for (const id of ['red-deer-male', 'female-deer', 'wolf-1', 'goose']) assert.ok(ids.includes(id), id);
  assert.ok(ids.every((id) => /^[a-z0-9-]+$/.test(id)));
  assert.deepEqual(libraryIds("{ library: ['a', 'b'] }, { library: ['b'] }"), ['a', 'b']);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { ADES, adeBySlug } from '../src/lib/ades.ts';

test('Orca is live while T3 Code and Herdr remain soon', () => {
  assert.equal(adeBySlug('orca')?.status, 'live');
  assert.equal(adeBySlug('orca')?.href, '/ade/orca');
  assert.equal(adeBySlug('t3')?.status, 'soon');
  assert.equal(adeBySlug('herdr')?.status, 'soon');
  assert.deepEqual(ADES.filter((ade) => ade.status === 'live').map((ade) => ade.slug), ['rex', 'orca']);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildHomeStats, yearRanges } from '../src/lib/home-stats.ts';

test('yearRanges splits by calendar year so no npm point query passes 18 months', () => {
  assert.deepEqual(yearRanges('2025-01-01', '2026-11-29'), [['2025-01-01', '2025-12-31'], ['2026-01-01', '2026-11-29']]);
  assert.deepEqual(yearRanges('2025-03-10', '2025-06-01'), [['2025-03-10', '2025-06-01']]);
  assert.deepEqual(yearRanges('2026-01-01', '2025-12-31'), []);
});

test('buildHomeStats keeps measured values only, in order', () => {
  assert.deepEqual(buildHomeStats({ downloads: 1745652, mergedPrs: null, npmInstalls: 295147 }).map((s) => [s.key, s.value]),
    [['downloads', 1745652], ['npmInstalls', 295147]]);
  assert.deepEqual(buildHomeStats({ downloads: 0, mergedPrs: null, npmInstalls: null }), []);
});

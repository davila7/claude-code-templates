import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildIndex, topByType, risingShelf, newShelf, collectionCards, shortDescription, weekChange, isRisingFor,
  COLLECTIONS, type IndexEntry,
} from '../src/lib/home-shelves.ts';

const entry = (name: string, extra: Partial<IndexEntry> = {}): IndexEntry => ({ name, description: `${name} does a thing.`, ...extra });

const index = buildIndex({
  skills: [
    { ...entry('a'), path: 'cat/a' },
    { ...entry('b'), path: 'cat/b' },
    { ...entry('c'), path: 'cat/c' },
    { ...entry('gone-from-trending'), path: 'cat/d' },
  ],
  agents: [{ ...entry('x'), path: 'team/x.md' }],
  hooks: [{ ...entry('h1'), path: 'sec/h1.json' }, { ...entry('h2'), path: 'sec/h2.json' }, { ...entry('h3'), path: 'sec/h3.json' }],
});

test('buildIndex keys by type and path without extension', () => {
  assert.ok(index.has('agents/team/x'));
  assert.ok(index.has('hooks/sec/h1'));
});

test('topByType orders by weekly installers, drops removed components and zero weeks', () => {
  const cards = topByType({
    skills: [
      { path: 'cat/b', installersWeek: 10, installersPrevWeek: 5 },
      { path: 'cat/a', installersWeek: 30, installersPrevWeek: 40 },
      { path: 'cat/removed', installersWeek: 99 },
      { path: 'cat/c', installersWeek: 0 },
    ],
  }, 'skills', index);
  assert.deepEqual(cards.map((c) => c.name), ['a', 'b']);
  assert.equal(cards[0].href, '/component/skills/cat/a');
  assert.equal(cards[1].prev, 5);
});

test('topByType rejects unsafe paths', () => {
  const bad = buildIndex({ skills: [{ ...entry('evil'), path: '../evil' }] });
  assert.deepEqual(topByType({ skills: [{ path: '../evil', installersWeek: 5 }] }, 'skills', bad), []);
});

test('isRisingFor uses a per-type minimum and needs 25% growth', () => {
  assert.equal(isRisingFor('skills', 24, 0), false);
  assert.equal(isRisingFor('skills', 25, 0), true);
  assert.equal(isRisingFor('hooks', 8, 0), true);
  assert.equal(isRisingFor('hooks', 10, 9), false);
  assert.equal(isRisingFor('hooks', 10, 8), true);
  assert.equal(isRisingFor('hooks', 10, null), false);
});

test('risingShelf sorts by installers gained, caps two per type, hides below three', () => {
  const trending = {
    all: [{ path: 'cat/a', installersWeek: 999, installersPrevWeek: 0 }],
    skills: [
      { path: 'cat/a', installersWeek: 100, installersPrevWeek: 20 },
      { path: 'cat/b', installersWeek: 60, installersPrevWeek: 10 },
      { path: 'cat/c', installersWeek: 50, installersPrevWeek: 0 },
    ],
    hooks: [{ path: 'sec/h1', installersWeek: 12, installersPrevWeek: 0 }],
  };
  const cards = risingShelf(trending, index);
  assert.deepEqual(cards.map((c) => `${c.type}/${c.path}`), ['skills/cat/a', 'skills/cat/b', 'hooks/sec/h1']);
  assert.deepEqual(risingShelf({ hooks: [{ path: 'sec/h1', installersWeek: 12, installersPrevWeek: 0 }] }, index), []);
});

test('newShelf keeps the window, needs an install and groups by author or same-day batch', () => {
  const idx = buildIndex({
    skills: [
      { ...entry('v1', { author: 'Vendor', downloads: 3 }), path: 'tools/v1' },
      { ...entry('v2', { author: 'vendor', downloads: 7 }), path: 'tools/v2' },
      { ...entry('b1', { downloads: 2 }), path: 'travel/b1' },
      { ...entry('b2', { downloads: 0 }), path: 'travel/b2' },
      { ...entry('zero', { downloads: 0 }), path: 'misc/zero' },
      { ...entry('old', { downloads: 50 }), path: 'misc/old' },
      { name: 'nodesc', path: 'misc/nodesc', downloads: 9 },
    ],
  });
  const now = new Date('2026-11-29T12:00:00Z');
  const cards = newShelf([
    { type: 'skills', path: 'tools/v1', addedAt: '2026-11-20T10:00:00+01:00' },
    { type: 'skills', path: 'tools/v2', addedAt: '2026-11-21' },
    { type: 'skills', path: 'travel/b1', addedAt: '2026-11-28' },
    { type: 'skills', path: 'travel/b2', addedAt: '2026-11-28' },
    { type: 'skills', path: 'misc/zero', addedAt: '2026-11-28' },
    { type: 'skills', path: 'misc/old', addedAt: '2026-10-01' },
    { type: 'skills', path: 'misc/nodesc', addedAt: '2026-11-28' },
  ], idx, now);
  assert.deepEqual(cards.map((c) => [c.name, c.more, c.installs]), [['v2', 1, 7], ['b1', 1, 2]]);
});

test('collectionCards drop missing components and build a /s/ link and one command', () => {
  const cards = collectionCards([
    { title: 'T', blurb: 'B', items: [{ type: 'skills', path: 'cat/a' }, { type: 'agents', path: 'team/x' }, { type: 'skills', path: 'cat/missing' }] },
    { title: 'Too small', blurb: 'B', items: [{ type: 'skills', path: 'cat/a' }, { type: 'skills', path: 'cat/missing' }] },
  ], index, new Date('2026-11-29T00:00:00Z'));
  assert.equal(cards.length, 1);
  assert.equal(cards[0].items.length, 2);
  assert.match(cards[0].href, /^\/s\/[A-Za-z0-9_-]+$/);
  assert.equal(cards[0].command, 'npx claude-code-templates@latest --skill cat/a --agent team/x');
});

test('every default collection has at least two components and no sponsored or retired types', () => {
  for (const c of COLLECTIONS) {
    assert.ok(c.items.length >= 2, c.title);
    for (const i of c.items) assert.ok(!['templates', 'sandbox'].includes(i.type), i.path);
  }
});

test('shortDescription collapses whitespace and cuts at a word', () => {
  assert.equal(shortDescription('  one\n two  '), 'one two');
  const long = 'word '.repeat(60);
  const cut = shortDescription(long, 50);
  assert.ok(cut.length <= 51 && cut.endsWith('…'));
});

test('weekChange', () => {
  assert.deepEqual(weekChange(10, 0), { kind: 'new' });
  assert.deepEqual(weekChange(15, 10), { kind: 'pct', pct: 50 });
  assert.deepEqual(weekChange(5, 10), { kind: 'pct', pct: -50 });
  assert.equal(weekChange(5, null), null);
  assert.equal(weekChange(0, 0), null);
});

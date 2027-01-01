import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import {
  parseCompanies, membersByType, officialSet, signalLabel, companyMeta, companyJsonLd, compactNumber, accentOf,
  companyPath, OFFICIAL_SET_MAX, type CompanyMember, type CompanyDetail,
} from '../src/lib/companies.ts';

const member = (name: string, type: string, installs: number, official = false, extra: Partial<CompanyMember> = {}): CompanyMember => ({
  type, path: `cat/${name}`, name, description: `${name} does a thing.`, installs, official,
  signal: official ? 'author Acme' : null, addedAt: null, ...extra,
});

const detail: CompanyDetail = {
  slug: 'acme', name: 'Acme', description: 'Components for Acme.', website: 'https://acme.dev', github: 'acme',
  accent: '#123456', logo: null, relationship: null, components: 4, official: 2, installs: 1600,
  counts: { skills: 2, mcps: 1, commands: 1 }, lastAdded: '2026-11-18',
  members: [member('a', 'mcps', 900, true), member('b', 'skills', 400, true), member('c', 'skills', 200), member('d', 'commands', 100)],
};

test('parseCompanies keeps only well-formed entries', () => {
  assert.deepEqual(parseCompanies(null), []);
  const out = parseCompanies({ companies: [{ slug: 'ok', name: 'Ok', components: 5 }, { slug: 'Bad Slug', name: 'x', components: 5 }, { name: 'no slug' }] });
  assert.deepEqual(out.map((c) => c.slug), ['ok']);
});

test('membersByType groups by type, biggest group first, unknown types dropped', () => {
  const groups = membersByType([...detail.members, member('t', 'templates', 9999)]);
  assert.deepEqual(groups.map((g) => g.type), ['skills', 'commands', 'mcps']);
  assert.equal(groups[0].label, 'Skills');
});

test('officialSet installs the most installed official components with one flag per type', () => {
  assert.equal(officialSet(detail.members)?.command, 'npx claude-code-templates@latest --mcp cat/a --skill cat/b');
  assert.equal(officialSet([member('x', 'skills', 1, true)]), null);
  const many = Array.from({ length: 10 }, (_, i) => member(`s${i}`, 'skills', i, true));
  const set = officialSet(many)!;
  assert.equal(set.count, OFFICIAL_SET_MAX);
  assert.equal(set.total, 10);
  assert.ok(set.command.startsWith('npx claude-code-templates@latest --skill cat/s9,cat/s8'));
});

test('officialSet leaves out members whose path is not safe to paste in a shell', () => {
  const set = officialSet([...detail.members, member('kit', 'plugins', 9999, true, { path: 'kit;id;/kit' })]);
  assert.equal(set?.command, 'npx claude-code-templates@latest --mcp cat/a --skill cat/b');
});

test('signal labels', () => {
  assert.equal(signalLabel('upstream https://github.com/getsentry/skills'), 'github.com/getsentry/skills');
  assert.equal(signalLabel('author supabase'), 'author: supabase');
  assert.equal(signalLabel('package @supabase/mcp-server-supabase'), '@supabase/mcp-server-supabase');
  assert.equal(signalLabel(null), null);
});

test('meta, JSON-LD and URLs', () => {
  const meta = companyMeta(detail);
  assert.match(meta.title, /^Acme components for Claude Code: Skills, MCPs, Commands/);
  assert.match(meta.description, /4 Claude Code components for Acme, 2 published by Acme, with 1,600 installs/);
  const ld = companyJsonLd(detail, 'https://www.aitmpl.com') as any;
  assert.equal(ld.url, 'https://www.aitmpl.com/companies/acme/');
  assert.equal(ld.mainEntity.itemListElement[0].url, 'https://www.aitmpl.com/component/mcps/cat/a');
  assert.equal(companyPath('bright-data'), '/companies/bright-data/');
  assert.equal(accentOf({ accent: 'red' }), '#d57455');
  assert.equal(compactNumber(35539), '36K');
  assert.equal(compactNumber(5709), '5.7K');
  assert.equal(compactNumber(866), '866');
});

test('generated companies.json is listed by installs and every page file exists', () => {
  const file = new URL('../public/companies.json', import.meta.url);
  if (!existsSync(file)) return;
  const list = parseCompanies(JSON.parse(readFileSync(file, 'utf-8')));
  for (let i = 1; i < list.length; i++) assert.ok(list[i - 1].installs >= list[i].installs);
  for (const c of list) {
    assert.ok(existsSync(new URL(`../public/companies/${c.slug}.json`, import.meta.url)), c.slug);
    assert.ok(c.listedBy || (c.official >= 1 && c.components >= 5 && c.installs >= 1000), c.slug);
  }
});

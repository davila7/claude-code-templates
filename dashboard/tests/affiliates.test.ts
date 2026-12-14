import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { AFFILIATE_LINKS, affiliateForCompany, affiliateForComponent, affiliateNote, type AffiliateLink } from '../src/lib/affiliates.ts';

const link: AffiliateLink = { company: 'acme', name: 'Acme', url: 'https://acme.link/x', label: 'Get Acme', components: ['mcps/devtools/acme'] };

test('affiliateForComponent matches the catalog id with or without extension', () => {
  assert.equal(affiliateForComponent('mcps', 'devtools/acme.json', [link])?.company, 'acme');
  assert.equal(affiliateForComponent('mcps', 'devtools/acme', [link])?.company, 'acme');
  assert.equal(affiliateForComponent('skills', 'devtools/acme', [link]), null);
  assert.equal(affiliateForComponent('mcps', 'devtools/acme-other.json', [link]), null);
});

test('affiliateForCompany finds by slug', () => {
  assert.equal(affiliateForCompany('acme', [link])?.url, 'https://acme.link/x');
  assert.equal(affiliateForCompany('other', [link]), null);
});

test('links that are not https are dropped', () => {
  const bad = { ...link, url: 'http://acme.link/x' };
  assert.equal(affiliateForCompany('acme', [bad]), null);
  assert.equal(affiliateForComponent('mcps', 'devtools/acme', [{ ...link, url: 'javascript:alert(1)' }]), null);
});

test('the note discloses the commission and the ranking rule', () => {
  const note = affiliateNote('Acme');
  assert.match(note, /commission/);
  assert.match(note, /does not change/);
});

test('every listed component and company exists in the catalog', () => {
  for (const l of AFFILIATE_LINKS) {
    assert.ok(existsSync(new URL(`../../scripts/companies/${l.company}.json`, import.meta.url)), `no company manifest for ${l.company}`);
    for (const id of l.components) {
      const [type, ...rest] = id.split('/');
      const base = new URL(`../../cli-tool/components/${type}/${rest.join('/')}`, import.meta.url);
      const found = ['.json', '.md', '/SKILL.md', '/source.json'].some((ext) => existsSync(new URL(base.href + ext)));
      assert.ok(found, `${id} is not in cli-tool/components`);
    }
  }
});

test('affiliate links are never part of the catalog data or the API', () => {
  const api = new URL('../public/api/v1/catalog.json', import.meta.url);
  if (!existsSync(api)) return;
  const text = readFileSync(api, 'utf-8');
  for (const l of AFFILIATE_LINKS) assert.equal(text.includes(l.url), false);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AFFILIATE_LINKS, isValidAffiliate, affiliateForCompany, affiliateForComponent, affiliateNote, type AffiliateLink } from '../src/lib/affiliates.ts';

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

test('every configured affiliate link is valid (an invalid one would hide the link and its disclosure)', () => {
  for (const l of AFFILIATE_LINKS) assert.ok(isValidAffiliate(l), `${l.company}: invalid affiliate entry`);
});

test('affiliate links are never part of Catalog API v1', () => {
  const root = fileURLToPath(new URL('../public/api/v1/', import.meta.url));
  assert.ok(existsSync(join(root, 'catalog.json')), 'public/api/v1/catalog.json is missing');
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.endsWith('.json')) files.push(p);
    }
  };
  walk(root);
  assert.ok(files.length > 1);
  for (const f of files) {
    const text = readFileSync(f, 'utf-8');
    for (const l of AFFILIATE_LINKS) assert.equal(text.includes(l.url), false, `${l.url} found in ${f}`);
  }
});

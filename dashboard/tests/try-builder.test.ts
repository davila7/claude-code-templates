import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  MAX_SKILLS,
  PREBUILT_SKILLS,
  agentPreview,
  exportCommands,
  parseSkillsParam,
  searchSkills,
  webCommand,
} from '../src/lib/try-builder.ts';

test('parseSkillsParam keeps catalog-looking paths, once each, at most MAX_SKILLS', () => {
  assert.deepEqual(parseSkillsParam('writing/report-style, document-processing/xlsx,writing/report-style'), ['writing/report-style', 'document-processing/xlsx']);
  assert.deepEqual(parseSkillsParam('nope,../etc/passwd,a/b;rm -rf,$(x)/y'), []);
  assert.deepEqual(parseSkillsParam(null), []);
  const many = Array.from({ length: 30 }, (_, i) => `cat/skill-${i}`).join(',');
  assert.equal(parseSkillsParam(many).length, MAX_SKILLS);
});

test('the two commands carry the skills as one comma list', () => {
  const paths = ['writing/report-style', 'document-processing/xlsx'];
  assert.equal(webCommand(paths), 'npx claude-code-templates@latest --try --web --skill writing/report-style,document-processing/xlsx');
  assert.equal(exportCommands(paths), 'npx claude-code-templates@latest --try --export ./aitmpl-agent --skill writing/report-style,document-processing/xlsx\ncd aitmpl-agent && ant apply .');
});

test('agentPreview lists custom skills by folder and pre-built ones once by id', () => {
  const text = agentPreview(['writing/report-style', 'document-processing/xlsx', 'document-processing/xlsx-official']);
  assert.match(text, /- \.\.\/skills\/report-style/);
  assert.equal(text.match(/skill_id: xlsx/g)?.length, 1);
  assert.doesNotMatch(agentPreview([]), /skills:/);
});

test('searchSkills needs every word and ranks name matches first', () => {
  const skills = [
    { path: 'a/report-style', name: 'report-style', description: 'House style', category: 'a' },
    { path: 'b/writer', name: 'writer', description: 'Writes a report in house style', category: 'b' },
    { path: 'c/other', name: 'other', description: 'Nothing', category: 'c' },
  ];
  assert.deepEqual(searchSkills(skills, 'report').map((s) => s.name), ['report-style', 'writer']);
  assert.deepEqual(searchSkills(skills, 'report house style').map((s) => s.name), ['report-style', 'writer']);
  assert.deepEqual(searchSkills(skills, '   '), []);
});

test('PREBUILT_SKILLS matches the CLI copy', () => {
  const cli = readFileSync(new URL('../../cli-tool/src/managed-agents-try.js', import.meta.url), 'utf8');
  const block = cli.match(/const PREBUILT_SKILLS = \{([\s\S]*?)\};/)?.[1] ?? '';
  const fromCli = Object.fromEntries([...block.matchAll(/'([^']+)': '([^']+)'/g)].map((m) => [m[1], m[2]]));
  assert.deepEqual(fromCli, PREBUILT_SKILLS);
  const max = cli.match(/const MAX_SKILLS = (\d+);/)?.[1];
  assert.equal(Number(max), MAX_SKILLS);
});

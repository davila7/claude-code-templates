import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import {
  commitTitle,
  harnessAgentLogo,
  scanCategories,
  scanCategoryName,
  harnessAgentName,
  HARNESS_AGENT_LOGOS,
  HARNESS_AGENT_NAMES,
  NVIDIA_LOGO,
  harnessStatusText,
  harnessSummary,
  formatBytes,
  formatDate,
  initials,
  languageShares,
  pluginContentsSummary,
  topLevelEntries,
  totals,
} from '../src/lib/component-page.ts';

test('pluginContentsSummary counts each kind in a fixed order, singular for one', () => {
  assert.equal(pluginContentsSummary({ agents: ['repo-scout'], skills: ['climb', 'faq'] }), '2 skills, 1 agent');
  assert.equal(pluginContentsSummary({ mcpServers: ['db'], hooks: ['PostToolUse', 'Stop'], skills: [] }), '2 hook events, 1 MCP server');
  assert.equal(pluginContentsSummary(undefined), '');
});

const REX = [
  { path: 'SKILL.md', bytes: 8491, lines: 84 },
  { path: 'scripts/rex-claude.sh', bytes: 8630, lines: 238 },
];

test('formatBytes', () => {
  assert.equal(formatBytes(900), '900 B');
  assert.equal(formatBytes(17121), '16.7 KB');
  assert.equal(formatBytes(3 * 1024 * 1024), '3.0 MB');
});

test('formatDate keeps the commit author day', () => {
  assert.equal(formatDate('2026-10-30T23:21:18-04:00'), 'Oct 30, 2026');
  assert.equal(formatDate(undefined), '');
  assert.equal(formatDate('garbage'), '');
});

test('initials', () => {
  assert.equal(initials('Daniel Avila'), 'DA');
  assert.equal(initials('Dani'), 'D');
  assert.equal(initials('claude[bot]'), 'C');
  assert.equal(initials(''), '?');
});

test('commitTitle drops the squash PR number', () => {
  assert.equal(commitTitle('feat(skills): add rex-claude skill (#1321)'), 'feat(skills): add rex-claude skill');
  assert.equal(commitTitle('fix typo'), 'fix typo');
});

test('totals', () => {
  assert.deepEqual(totals(REX), { files: 2, lines: 322, bytes: 17121 });
  assert.deepEqual(totals([{ path: 'a.png', bytes: 10, lines: null }]), { files: 1, lines: 0, bytes: 10 });
});

test('topLevelEntries lists folders first, then files', () => {
  const rows = topLevelEntries([
    { path: 'README.md', bytes: 10, lines: 1 },
    { path: 'hooks/b.ts', bytes: 5, lines: 2 },
    { path: 'hooks/a.ts', bytes: 5, lines: 3 },
    { path: '.claude-plugin/plugin.json', bytes: 7, lines: 4 },
  ]);
  assert.deepEqual(rows.map((r) => [r.name, r.kind, r.files, r.lines]), [
    ['.claude-plugin', 'dir', 1, 4],
    ['hooks', 'dir', 2, 5],
    ['README.md', 'file', 1, 1],
  ]);
  assert.equal(rows[1]!.firstFile, 'hooks/a.ts');
});

test('languageShares', () => {
  assert.deepEqual(languageShares([{ name: 'Markdown', bytes: 8491 }, { name: 'Shell', bytes: 8630 }]), [
    { name: 'Shell', pct: 50.4 },
    { name: 'Markdown', pct: 49.6 },
  ]);
  assert.deepEqual(languageShares([]), []);
  const many = languageShares(
    [{ name: 'A', bytes: 50 }, { name: 'B', bytes: 20 }, { name: 'C', bytes: 15 }, { name: 'D', bytes: 10 }, { name: 'E', bytes: 5 }],
    3,
  );
  assert.deepEqual(many.map((l) => l.name), ['A', 'B', 'C', 'Other']);
  assert.equal(many[3]!.pct, 15);
});

test('displayName title-cases a slug and spells acronyms', async () => {
  const { displayName } = await import('../src/lib/component-page.ts');
  assert.equal(displayName('react-best-practices'), 'React Best Practices');
  assert.equal(displayName('mcp-builder'), 'MCP Builder');
  assert.equal(displayName('github_actions-ci.md'), 'GitHub Actions CI');
  assert.equal(displayName('angular-app'), 'Angular App');
  assert.equal(displayName(''), '');
});

test('nextStepItems: loops first, then the category alphabetically from the current one, never itself', async () => {
  const { nextStepItems } = await import('../src/lib/component-page.ts');
  const c = (name: string, category = 'dev', downloads = 0) => ({ name, path: `${category}/${name}.md`, category, downloads });
  const siblings = [c('zeta', 'dev', 999), c('alpha'), c('mid'), c('beta'), c('other', 'ops', 5000), c('gamma')];
  const items = nextStepItems(c('delta'), siblings, [c('fix-loop', 'engineering')], 4);
  assert.deepEqual(items.map((i) => [i.block, i.component.name]), [
    ['loop', 'fix-loop'], ['same_category', 'gamma'], ['same_category', 'mid'], ['same_category', 'zeta'],
  ]);
  // Wraps around to the start of the alphabet; downloads never change the order.
  const all = nextStepItems(c('mid'), siblings, [], 6).map((i) => i.component.name);
  assert.deepEqual(all, ['zeta', 'alpha', 'beta', 'gamma']);
  assert.equal(nextStepItems(c('zeta'), siblings, [], 6)[0].component.name, 'alpha');
});

test('harnessSummary counts agents that load the skill and their notes', () => {
  const note = { id: 'CC-DOLLAR-N', effect: 'degraded', message: '', fix: '' };
  const all = [
    { status: 'loads', notes: [] },
    { status: 'degraded', notes: [note] },
    { status: 'loads', notes: [] },
  ];
  assert.deepEqual(harnessSummary(all), { label: 'Loads in 3 agents', loads: 3, total: 3, notes: 1 });
  const dropped = [{ status: 'not_loaded', notes: [note] }, { status: 'loads', notes: [] }];
  assert.equal(harnessSummary(dropped).label, 'Loads in 1 of 2 agents');
  assert.equal(harnessSummary(undefined).label, '');
});

test('harnessStatusText and harnessAgentName', () => {
  assert.equal(harnessStatusText('loads', 0), 'loads');
  assert.equal(harnessStatusText('degraded', 2), 'loads · 2 notes');
  assert.equal(harnessStatusText('not_loaded', 1), 'not loaded');
  assert.equal(harnessAgentName('copilot-cli'), 'Copilot CLI');
  assert.equal(harnessAgentName('new-agent'), 'new-agent');
});

test('every agent has a logo file, and the NVIDIA mark exists', () => {
  assert.deepEqual(Object.keys(HARNESS_AGENT_LOGOS).sort(), Object.keys(HARNESS_AGENT_NAMES).sort());
  for (const id of Object.keys(HARNESS_AGENT_NAMES)) {
    const logo = harnessAgentLogo(id);
    assert.ok(logo && existsSync(new URL(`../public${logo.src}`, import.meta.url)), `missing logo for ${id}`);
  }
  assert.equal(harnessAgentLogo('unknown-agent'), null);
  assert.ok(existsSync(new URL(`../public${NVIDIA_LOGO}`, import.meta.url)));
});

test('scanCategories uses full counts when present, else the stored findings', () => {
  const full = scanCategories({ categories: { 'MCP Rug Pull': 35, 'Agent Snooping': 1, Zero: 0 }, findings: [] });
  assert.deepEqual(full, { entries: [['MCP Rug Pull', 35], ['Agent Snooping', 1]], complete: true });
  const partial = scanCategories({
    findings: [
      { category: 'Excessive Agency', count: 2 },
      { category: 'Agent Snooping', count: 2 },
      { category: 'Excessive Agency', count: 1 },
    ],
  });
  assert.deepEqual(partial, { entries: [['Excessive Agency', 3], ['Agent Snooping', 2]], complete: false });
  assert.equal(scanCategoryName('analysis-evasion'), 'Analysis evasion');
});

test('plainDescription flattens escaped newlines and <example> tags', async () => {
  const { plainDescription } = await import('../src/lib/component-page.ts');
  assert.equal(plainDescription('Use when planning.\\n\\n<example>\\nContext: a team'), 'Use when planning. Context: a team');
  assert.equal(plainDescription('Debugging specialist for errors, test failures, and unexpected\nbehavior.'), 'Debugging specialist for errors, test failures, and unexpected behavior.');
  assert.equal(plainDescription(undefined), '');
});

test('metaDescription keeps short text and cuts long text at a word with an ellipsis', async () => {
  const { metaDescription } = await import('../src/lib/component-page.ts');
  assert.equal(metaDescription('Short and complete.'), 'Short and complete.');
  const long = 'Use this agent when conducting comprehensive accessibility audits, ensuring WCAG compliance, or improving inclusive design for barrier-free digital experiences.';
  const meta = metaDescription(long, 120);
  assert.ok(meta.length <= 120);
  assert.ok(meta.endsWith('\u2026'));
  assert.ok(long.startsWith(meta.slice(0, -1)));
  assert.equal(metaDescription('one two three, four', 16), 'one two three\u2026');
});

test('metaDescription cuts at a character when the last word break is far from the limit', async () => {
  const { metaDescription } = await import('../src/lib/component-page.ts');
  const cjk = '中文产品决策 Agent。用于中国大陆互联网产品、运营、增长、商业化、数据、项目推进和组织协作场景：产品规划、需求分析、PRD、需求优先级、排期、版本规划、Roadmap、MVP、灰度、上线、迭代、增长停滞、拉新、投放、渠道、裂变、CAC、LTV、ROI、留存、转化、DAU/MAU、GMV、漏斗、社区运营、内容供给、创作者、用户运营、活动运营、私域、会员、定价、指标异常、数据口径、埋点';
  const meta = metaDescription(cjk, 80);
  assert.ok(meta.length > 60, meta);
  assert.ok(meta.length <= 80);
  assert.ok(cjk.startsWith(meta.slice(0, -1)));
  assert.ok(meta.endsWith('\u2026'));
  const long = `Run ${'x'.repeat(200)}`;
  assert.equal(metaDescription(long, 50), `Run ${'x'.repeat(45)}\u2026`);
});

test('metaDescription never splits an emoji or other surrogate pair', async () => {
  const { metaDescription } = await import('../src/lib/component-page.ts');
  const meta = metaDescription('🚀'.repeat(30), 10);
  assert.equal(meta, `${'🚀'.repeat(9)}\u2026`);
  assert.doesNotMatch(meta, /[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
});

// Run with: claude plugin test ui/console-viewer
import { describe, expect, test } from 'claude-code/testing'
import { SECTIONS, ago, antVersion, bytes, classify, compact, countLabel, isAnthropicAnt, listArgv, parseJsonl, profileName, reason } from '../hooks/console.ts'

const NOW = Date.parse('2026-12-13T15:40:00Z')
const section = (id: string) => SECTIONS.find(s => s.id === id)!

describe('ant', () => {
  test('tells Anthropic ant from Apache Ant', () => {
    expect(isAnthropicAnt('ant version 1.44.0')).toBe(true)
    expect(isAnthropicAnt('Apache Ant(TM) version 1.10.14 compiled on August 16 2023')).toBe(false)
    expect(antVersion('ant version 1.44.0')).toBe('1.44.0')
  })

  test('lists every section as jsonl with a cap, no shell', () => {
    expect(listArgv(section('sessions'))).toEqual(['ant', 'beta:sessions', 'list', '--max-items', '500', '--format', 'jsonl'])
    expect(SECTIONS.map(s => s.id)).toEqual(['agents', 'sessions', 'deployments', 'environments', 'memory', 'vaults', 'files', 'skills'])
  })

  test('marks a section that hit the cap', () => {
    expect(countLabel(50)).toBe('50')
    expect(countLabel(500)).toBe('500+')
  })

  test('reads the active profile from auth status', () => {
    expect(profileName('Active profile:  default (fallback — no active_config set)\nConfig dir: x')).toBe('default')
    expect(profileName('nothing')).toBe('')
  })

  test('parses jsonl and skips errors and noise', () => {
    const out = parseJsonl('{"id":"a"}\nnot json\n{"type":"error","error":{}}\n{bad\n{"id":"b"}\n')
    expect(out.map(o => o.id)).toEqual(['a', 'b'])
  })
})

describe('failures', () => {
  test('a signed-out ant and a 401 read as signed out', () => {
    expect(classify('not logged in (profile "default"): failed to read config file')).toBe('signed-out')
    expect(classify('GET "https://api.anthropic.com/v1/agents?beta=true": 401 Unauthorized\n{"type":"error","error":{"type":"authentication_error"}}')).toBe('signed-out')
    expect(classify('403 Forbidden {"type":"permission_error"}')).toBe('forbidden')
    expect(classify('dial tcp: lookup api.anthropic.com: no such host')).toBe('other')
  })

  test('shows the API message when there is one', () => {
    expect(reason('GET x: 401\n{\n  "type": "error",\n  "error": { "type": "authentication_error", "message": "invalid x-api-key" }\n}')).toBe('invalid x-api-key')
    expect(reason('\n  boom\nmore')).toBe('boom')
  })
})

describe('rows', () => {
  test('a session shows cost, tokens and agent', () => {
    const row = section('sessions').toRow(
      {
        id: 'sesn_1',
        title: 'Triage #1',
        status: 'running',
        agent: { name: 'triage', model: { id: 'claude-sonnet-5-5' } },
        usage: { input_tokens: 48200, output_tokens: 3100, cache_read_input_tokens: 212000, list_cost: { amount: '0.41', currency: 'USD' } },
        stats: { active_seconds: 412 },
        vault_ids: [],
        updated_at: '2026-12-13T15:37:00Z',
      },
      NOW,
    )
    expect(row.name).toBe('Triage #1')
    expect(row.status).toBe('running')
    expect(row.detail).toBe('USD 0.41 · 263k tok · triage')
    expect(row.when).toBe('3m')
    expect(row.leaves.find(l => l.label === 'active')!.value).toBe('6m 52s')
  })

  test('a deployment shows its schedule and why it is paused', () => {
    const row = section('deployments').toRow(
      { id: 'depl_1', name: 'notes', status: 'paused', agent: { id: 'agent_1', version: 3 }, schedule: { expression: '0 17 * * FRI', timezone: 'UTC' }, paused_reason: { type: 'agent_archived' } },
      NOW,
    )
    expect(row.detail).toBe('0 17 * * FRI UTC')
    expect(row.leaves.find(l => l.label === 'paused')!.value).toBe('agent_archived')
    expect(row.leaves.find(l => l.label === 'agent')!.value).toBe('agent_1 v3')
  })

  test('skills mark only non-custom sources; missing fields do not throw', () => {
    expect(section('skills').toRow({ id: 's', display_name: 'pdf', source: { type: 'anthropic' } }, NOW).status).toBe('anthropic')
    expect(section('skills').toRow({ id: 's', display_name: 'mine', source: 'custom' }, NOW).status).toBeUndefined()
    for (const s of SECTIONS) expect(s.toRow({ id: 'x' }, NOW).name).toBe('x')
  })
})

describe('formatting', () => {
  test('ages, counts and sizes', () => {
    expect(ago('2026-12-13T15:39:30Z', NOW)).toBe('now')
    expect(ago('2026-12-11T15:40:00Z', NOW)).toBe('2d')
    expect(ago(undefined, NOW)).toBe('')
    expect(compact(950)).toBe('950')
    expect(compact(1500000)).toBe('1.5M')
    expect(bytes(482113)).toBe('471 KB')
    expect(bytes(0)).toBe('')
  })
})

describe('safety', () => {
  test('API text cannot carry escapes or newlines into the pane', () => {
    const row = SECTIONS[0]!.toRow({ id: 'a', name: 'evil\u001b[31mred\nline' }, NOW)
    expect(row.name).toBe('evilred line')
    // every field of every section, nested lists and object keys included
    const bad = 'x\u001b[31my\n\u0007z'
    const evil = {
      id: bad, name: bad, title: bad, display_name: bad, filename: bad, description: bad, status: bad, mime_type: bad,
      model: { id: bad }, agent: { id: bad, name: bad, model: { id: bad } }, environment_id: bad, vault_ids: [bad],
      tools: [{ type: bad, mcp_server_name: bad }], skills: [{ skill_id: bad }], mcp_servers: [{ name: bad }],
      schedule: { expression: bad, timezone: bad, last_run_at: bad + bad, upcoming_runs_at: [bad + bad] },
      paused_reason: { type: bad }, config: { type: bad, networking: { type: bad, allowed_hosts: [bad] }, packages: { [bad]: [bad] } },
      scope: { id: bad, type: bad }, source: { type: bad }, latest_version_id: bad, created_at: bad + bad, updated_at: bad,
    }
    for (const s of SECTIONS) {
      const r = s.toRow(evil, NOW)
      const texts = [r.id, r.name, r.status ?? '', r.detail, r.when, ...r.leaves.flatMap(l => [l.label, l.value])]
      for (const t of texts) expect(/[\u0000-\u001f\u007f-\u009f]/.test(t)).toBe(false)
    }
    expect(reason('\u001b[2Kboom\u001b]8;;http://x\u0007 here')).toBe('boom here')
    expect(reason('{"message": "a\u001b[31mb"}')).toBe('ab')
  })
})

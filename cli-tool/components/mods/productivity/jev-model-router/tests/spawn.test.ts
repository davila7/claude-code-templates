import type { AgentSpawnInput, Hook, On, SessionVersion } from 'claude-code'
import { expect, test } from 'claude-code/testing'
import { register } from '../hooks/jev-model-router'

type SpawnHook = Hook<'agent.spawn'>

const setup = (release?: SessionVersion) => {
  const spawns: SpawnHook[] = []
  let classificationCalls = 0
  let versionReads = 0
  const logs: string[] = []
  const forwarded: AgentSpawnInput[] = []

  register(((event: string, callback: SpawnHook) => {
    if (event === 'agent.spawn') spawns.push(callback)
  }) as On, { provider: 'builtin' })
  const [hook] = spawns
  if (!hook) throw new Error('agent.spawn hook was not registered')

  const host = {
    model: {
      classify: async () => {
        classificationCalls++
        return 'deep'
      },
    },
    session: release ? {
      version: async () => {
        versionReads++
        return release
      },
    } : {},
    clock: { now: async () => 0 },
    ui: { log: (message: string) => logs.push(message) },
  } as unknown as Parameters<SpawnHook>[0]
  const next = (async (event: AgentSpawnInput) => {
    forwarded.push(event)
    return { agentId: 'agent-test' }
  }) as Parameters<SpawnHook>[2]

  return {
    logs,
    forwarded,
    get classificationCalls() { return classificationCalls },
    get versionReads() { return versionReads },
    spawn: (overrides: Partial<AgentSpawnInput>) => hook(host, {
      subagentType: 'workflow-subagent',
      prompt: 'Read a local example.',
      parentModel: 'haiku',
      ...overrides,
    } as AgentSpawnInput, next),
  }
}

test('does not classify a workflow agent on the reported legacy release', async () => {
  const run = setup({ version: '2.1.294', base: '2.1.294' })
  await run.spawn({})
  expect(run.classificationCalls).toBe(0)
  expect(run.forwarded.map(event => event.model)).toEqual([undefined])
  expect(run.logs.some(message => message.includes('2.1.300 or later'))).toBe(true)
})

test('routes workflow agents once the host can apply the rewrite', async () => {
  const run = setup({ version: '2.1.300', base: '2.1.300' })
  const workflow = { runId: 'wf_test', agentIndex: 1 }
  await Promise.all([run.spawn({ workflow }), run.spawn({ workflow, subagentType: 'other' })])
  expect(run.classificationCalls).toBe(2)
  expect(run.versionReads).toBe(1)
  expect(run.forwarded.map(event => event.model)).toEqual(['opus', 'opus'])
})

test('continues routing Agent-tool spawns on the older host', async () => {
  const run = setup({ version: '2.1.294', base: '2.1.294' })
  await run.spawn({ subagentType: 'Explore' })
  expect(run.classificationCalls).toBe(1)
  expect(run.versionReads).toBe(0)
  expect(run.forwarded.map(event => event.model)).toEqual(['opus'])
})

test('passes through a workflow spawn when the host exposes no version', async () => {
  const run = setup()
  await run.spawn({})
  expect(run.classificationCalls).toBe(0)
  expect(run.forwarded.map(event => event.model)).toEqual([undefined])
})

test('passes through a workflow spawn on a prerelease of the first supported version', async () => {
  const run = setup({ version: '2.1.300-dev.20261014', base: '2.1.300-dev' })
  await run.spawn({})
  expect(run.classificationCalls).toBe(0)
  expect(run.forwarded.map(event => event.model)).toEqual([undefined])
})

test('reads the full version when the release base is absent', async () => {
  const run = setup({ version: '2.1.301+build.1' })
  await run.spawn({})
  expect(run.classificationCalls).toBe(1)
  expect(run.forwarded.map(event => event.model)).toEqual(['opus'])
})

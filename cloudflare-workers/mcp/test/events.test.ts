import { describe, expect, it, beforeEach } from 'vitest';
import { createMcpHandler } from 'agents/mcp/server';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { z } from 'zod';
import { buildCatalog, resetCache } from '../src/catalog';
import { EVENTS_EXTENSION_ID, NEXT_POLL_MS, poll, resetChangesCache, type ChangesFeed } from '../src/events';
import { createServer } from '../src/server';

const v1 = (type: string, category: string, name: string) => ({
  id: `${type}/${category}/${name}`, type, name, category, path: `${category}/${name}`,
  description: `${name} helper`, author: null, license: null, keywords: [], downloads: 0,
  install: { command: '', args: ['--x', `${category}/${name}`] },
  urls: { page: `https://www.aitmpl.com/component/${type}/${category}/${name}`, source: null, content: '' },
  scan: null, source: null,
});

const components = [v1('hooks', 'git', 'prevent-force-push'), v1('agents', 'dev', 'reviewer')];
const catalog = buildCatalog('a'.repeat(64), null, components as never, []);

const feed: ChangesFeed = {
  latestSeq: 6,
  oldestSeq: 3,
  changes: [
    { seq: 3, at: '2026-11-20T00:00:00Z', kind: 'updated', id: 'hooks/git/prevent-force-push', type: 'hooks', contentHash: 'h1' },
    { seq: 4, at: '2026-11-25T00:00:00Z', kind: 'updated', id: 'agents/dev/other', type: 'agents', contentHash: 'x' },
    { seq: 5, at: '2026-11-30T00:00:00Z', kind: 'removed', id: 'skills/dev/gone', type: 'skills', contentHash: null },
    { seq: 6, at: '2026-12-01T00:00:00Z', kind: 'updated', id: 'hooks/git/prevent-force-push', type: 'hooks', contentHash: 'h2' },
  ],
};
const NOW = Date.parse('2026-12-01T12:00:00Z');
const watch = { ids: ['hooks/git/prevent-force-push', 'skills/dev/gone'] };

describe('poll', () => {
  it('null cursor starts from now with no events', () => {
    expect(poll({ name: 'component.updated', arguments: watch, cursor: null }, feed, catalog, NOW))
      .toEqual({ events: [], cursor: 'seq:6', truncated: false, hasMore: false, nextPollMs: NEXT_POLL_MS });
  });

  it('returns only the watched ids and the asked kind, after the cursor', () => {
    const r = poll({ name: 'component.updated', arguments: watch, cursor: 'seq:2' }, feed, catalog, NOW);
    expect(r.events.map((e) => [e.eventId, e.data.contentHash])).toEqual([['aitmpl-change-3', 'h1'], ['aitmpl-change-6', 'h2']]);
    expect(r.events[1].data).toMatchObject({ name: 'prevent-force-push', page: 'https://www.aitmpl.com/component/hooks/git/prevent-force-push' });
    expect(r.events[1].data.installCommand).toContain('--hook git/prevent-force-push');
    expect(r).toMatchObject({ cursor: 'seq:6', truncated: false, hasMore: false });
    const removed = poll({ name: 'component.removed', arguments: watch, cursor: 'seq:4' }, feed, catalog, NOW);
    expect(removed.events).toEqual([{ eventId: 'aitmpl-change-5', name: 'component.removed', timestamp: '2026-11-30T00:00:00Z', data: { id: 'skills/dev/gone', type: 'skills' } }]);
  });

  it('pages with maxEvents and hasMore', () => {
    const first = poll({ name: 'component.updated', arguments: watch, cursor: 'seq:2', maxEvents: 1 }, feed, catalog, NOW);
    expect(first).toMatchObject({ cursor: 'seq:3', hasMore: true });
    expect(first.events).toHaveLength(1);
    const second = poll({ name: 'component.updated', arguments: watch, cursor: first.cursor, maxEvents: 1 }, feed, catalog, NOW);
    expect(second).toMatchObject({ cursor: 'seq:6', hasMore: false });
    expect(second.events[0].eventId).toBe('aitmpl-change-6');
  });

  it('flags gaps: cursor before the window, maxAgeMs floor, foreign or future cursor', () => {
    expect(poll({ name: 'component.updated', arguments: watch, cursor: 'seq:0' }, feed, catalog, NOW).truncated).toBe(true);
    const aged = poll({ name: 'component.updated', arguments: watch, cursor: 'seq:2', maxAgeMs: 86_400_000 }, feed, catalog, NOW);
    expect(aged.truncated).toBe(true);
    expect(aged.events.map((e) => e.eventId)).toEqual(['aitmpl-change-6']);
    expect(poll({ name: 'component.updated', arguments: watch, cursor: 'nope' }, feed, catalog, NOW)).toMatchObject({ events: [], cursor: 'seq:6', truncated: true });
    expect(poll({ name: 'component.updated', arguments: watch, cursor: 'seq:99' }, feed, catalog, NOW)).toMatchObject({ cursor: 'seq:6', truncated: true });
  });

  it('rejects unknown events and bad arguments with the extension error codes', () => {
    expect(() => poll({ name: 'component.published', arguments: watch }, feed, catalog, NOW)).toThrow(expect.objectContaining({ code: -32023 }));
    expect(() => poll({ name: 'component.updated', arguments: {} }, feed, catalog, NOW)).toThrow(expect.objectContaining({ code: -32602 }));
    expect(() => poll({ name: 'component.updated', arguments: { ids: ['x'] } }, feed, catalog, NOW)).toThrow(expect.objectContaining({ code: -32602 }));
  });
});

describe('events over MCP (2026-07-28 client)', () => {
  beforeEach(() => {
    resetCache();
    resetChangesCache();
  });

  const fetcher = async (url: string) => {
    const body = url.includes('version.json') ? { sha256: 'a'.repeat(64) }
      : url.includes('catalog.json') ? { generatedAt: '2026-12-01T00:00:00Z', components }
        : url.includes('plugins.json') ? []
          : url.includes('changes.json') ? feed : null;
    return body === null ? new Response('not found', { status: 404 }) : Response.json(body);
  };

  it('declares the extension, lists both event types and answers events/poll', async () => {
    // The Worker's own handler, called in-process: same stateless lane as production.
    const handler = createMcpHandler(() => createServer(fetcher), { route: '/mcp' });
    const wire: string[] = [];
    const transport = new StreamableHTTPClientTransport(new URL('https://mcp.test/mcp'), {
      fetch: async (input, init) => {
        const res = await handler(new Request(input, init), {} as never, { waitUntil() {}, passThroughOnException() {} } as never);
        wire.push(await res.clone().text());
        return res;
      },
    });
    const client = new Client({ name: 't', version: '1' }, { versionNegotiation: { mode: { pin: '2026-07-28' } } });
    await client.connect(transport);
    expect(client.getServerCapabilities()?.extensions?.[EVENTS_EXTENSION_ID]).toEqual({});

    const list = await client.request({ method: 'events/list', params: {} }, z.object({ events: z.array(z.object({ name: z.string(), delivery: z.array(z.string()) })) }).passthrough());
    expect(list.events.map((e) => [e.name, e.delivery])).toEqual([['component.updated', ['poll']], ['component.removed', ['poll']]]);

    const r = await client.request(
      { method: 'events/poll', params: { name: 'component.updated', arguments: watch, cursor: 'seq:5' } },
      z.object({ events: z.array(z.object({ eventId: z.string() }).passthrough()), cursor: z.string(), nextPollMs: z.number() }).passthrough(),
    );
    expect(r).toMatchObject({ cursor: 'seq:6', nextPollMs: NEXT_POLL_MS });
    // The client SDK consumes resultType; check it was on the wire, as the extension requires.
    expect(wire.at(-1)).toContain('"resultType":"complete"');
    expect(r.events.map((e) => e.eventId)).toEqual(['aitmpl-change-6']);
    await client.close();
  });
});

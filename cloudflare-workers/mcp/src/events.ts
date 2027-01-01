// MCP Events (extension io.modelcontextprotocol/events, SEP-3415, protocol revision 2026-07-28).
//
// Two event types about components a client already has installed:
//   component.updated  the component's files changed (its contentHash moved)
//   component.removed  the component left the catalog (deleted or renamed)
//
// Poll delivery only. The server is stateless and has no sign-in: webhook needs an
// authenticated principal (the spec's MUST), and push would hold a stream open for a
// catalog that changes a few times a day. Each events/poll is answered from
// /api/v1/changes.json, which the catalog generator writes (scripts/catalog_api_v1.py);
// the cursor is a position in that feed, so the server keeps nothing per client.
//
// No ranking, downloads or sponsored data is read here: a subscriber hears only about
// the ids it passed in.
//
// SDK 2.4.0 has no events helper (it lives on the TS SDK branch feature/ext-events-sep-3415),
// so the two methods are registered by hand, the way SkillsExtension.attach() wires skills.
import { ProtocolError, type McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { SITE, installCommand, loadCatalog, type Catalog } from './catalog';

export const EVENTS_EXTENSION_ID = 'io.modelcontextprotocol/events';
export const EVENT_NAMES = ['component.updated', 'component.removed'] as const;
export type EventName = (typeof EVENT_NAMES)[number];

/** The catalog changes a few times a day and the Worker re-reads it at most once a minute. */
export const NEXT_POLL_MS = 15 * 60_000;
export const DEFAULT_MAX_EVENTS = 50;
export const MAX_EVENTS = 100;
export const MAX_IDS = 200;

// Error codes from the extension (named there; numbers in its Error Handling table).
const NOT_FOUND = -32023;
const INVALID_PARAMS = -32602;

const KIND: Record<EventName, 'updated' | 'removed'> = {
  'component.updated': 'updated',
  'component.removed': 'removed',
};

export interface ChangeEntry {
  seq: number;
  at: string;
  kind: 'updated' | 'removed';
  id: string;
  type: string;
  contentHash: string | null;
}

export interface ChangesFeed {
  latestSeq: number;
  oldestSeq: number | null;
  changes: ChangeEntry[];
}

// ---------- event types (events/list) ----------

const idsSchema = {
  type: 'array',
  minItems: 1,
  maxItems: MAX_IDS,
  uniqueItems: true,
  items: { type: 'string', pattern: '^[a-z]+/[^\\s]+$' },
  description: 'Catalog ids to watch, {type}/{category}/{name} (as returned by search_components and get_component). Usually the components installed in a project.',
};

export const EVENT_TYPES = [
  {
    name: 'component.updated',
    title: 'Component updated',
    description: 'A watched component\'s files changed in the aitmpl.com catalog. Re-running its install command brings the new version.',
    delivery: ['poll'],
    inputSchema: { type: 'object', required: ['ids'], additionalProperties: false, properties: { ids: idsSchema } },
    payloadSchema: {
      type: 'object',
      required: ['id', 'type', 'contentHash', 'page', 'installCommand'],
      properties: {
        id: { type: 'string' },
        type: { type: 'string' },
        name: { type: ['string', 'null'] },
        contentHash: { type: ['string', 'null'], description: 'Short hash of the new files; same value as contentHash in the Catalog API.' },
        page: { type: 'string', format: 'uri' },
        installCommand: { type: ['string', 'null'], description: 'The claude-code-templates command that installs the current version; null if the component has since left the catalog.' },
      },
    },
  },
  {
    name: 'component.removed',
    title: 'Component removed',
    description: 'A watched component is no longer in the aitmpl.com catalog (deleted or renamed). Installed copies keep working but receive no more updates.',
    delivery: ['poll'],
    inputSchema: { type: 'object', required: ['ids'], additionalProperties: false, properties: { ids: idsSchema } },
    payloadSchema: {
      type: 'object',
      required: ['id', 'type'],
      properties: {
        id: { type: 'string' },
        type: { type: 'string' },
      },
    },
  },
] as const;

// ---------- the feed ----------

type Fetcher = (url: string) => Promise<Response>;

let cachedFeed: { version: string; feed: ChangesFeed } | null = null;

/** changes.json for the catalog version the Worker has loaded (both ship in the same deploy). */
export async function loadChanges(fetcher: Fetcher, catalog: Catalog): Promise<ChangesFeed> {
  if (cachedFeed?.version === catalog.version) return cachedFeed.feed;
  const res = await fetcher(`${SITE}/api/v1/changes.json?v=${catalog.version.slice(0, 12)}`);
  if (!res.ok) throw new Error(`${SITE}/api/v1/changes.json answered ${res.status}`);
  const raw = (await res.json()) as Partial<ChangesFeed>;
  const feed: ChangesFeed = {
    latestSeq: Number(raw.latestSeq) || 0,
    oldestSeq: typeof raw.oldestSeq === 'number' ? raw.oldestSeq : null,
    changes: Array.isArray(raw.changes) ? raw.changes.filter((c) => c && typeof c.seq === 'number').sort((a, b) => a.seq - b.seq) : [],
  };
  cachedFeed = { version: catalog.version, feed };
  return feed;
}

export function resetChangesCache() {
  cachedFeed = null;
}

// ---------- events/poll ----------

const pollParamsSchema = z.object({
  name: z.string(),
  arguments: z.record(z.string(), z.unknown()).optional(),
  cursor: z.string().nullable().optional(),
  maxAgeMs: z.number().int().nonnegative().optional(),
  maxEvents: z.number().int().positive().optional(),
}).passthrough();

export type PollParams = z.infer<typeof pollParamsSchema>;

const argsSchema = z.object({
  ids: z.array(z.string().regex(/^[a-z]+\/\S+$/)).min(1).max(MAX_IDS),
}).strict();

const CURSOR_PREFIX = 'seq:';
const cursorFor = (seq: number) => `${CURSOR_PREFIX}${seq}`;

function parseCursor(cursor: string | null | undefined): number | null | 'invalid' {
  if (cursor === null || cursor === undefined) return null;
  if (!cursor.startsWith(CURSOR_PREFIX)) return 'invalid';
  const n = Number(cursor.slice(CURSOR_PREFIX.length));
  return Number.isInteger(n) && n >= 0 ? n : 'invalid';
}

export interface PollResult {
  [key: string]: unknown;
  events: Array<{ eventId: string; name: EventName; timestamp: string; data: Record<string, unknown> }>;
  cursor: string;
  truncated: boolean;
  hasMore: boolean;
  nextPollMs: number;
}

/** Answers one events/poll from the feed. Pure: everything it needs is in its arguments. */
export function poll(params: PollParams, feed: ChangesFeed, catalog: Catalog, now = Date.now()): PollResult {
  if (!(EVENT_NAMES as readonly string[]).includes(params.name)) {
    throw new ProtocolError(NOT_FOUND, `Unknown event: ${params.name}. This server offers ${EVENT_NAMES.join(' and ')}.`, { kind: 'event' });
  }
  const name = params.name as EventName;
  const args = argsSchema.safeParse(params.arguments ?? {});
  if (!args.success) {
    throw new ProtocolError(INVALID_PARAMS, `Invalid arguments for ${name}: pass ids, 1 to ${MAX_IDS} catalog ids such as "hooks/git/prevent-force-push".`);
  }
  const ids = new Set(args.data.ids);
  const fresh = (truncated: boolean): PollResult => ({ events: [], cursor: cursorFor(feed.latestSeq), truncated, hasMore: false, nextPollMs: NEXT_POLL_MS });

  const from = parseCursor(params.cursor);
  // null: start from now. A cursor this server never minted, or one ahead of the feed
  // (the feed was rebuilt), resets to now and reports the possible gap.
  if (from === null) return fresh(false);
  if (from === 'invalid' || from > feed.latestSeq) return fresh(true);

  // Entries older than the feed's window were dropped: some may have been about these ids.
  let truncated = feed.oldestSeq !== null && from < feed.oldestSeq - 1;
  const floor = params.maxAgeMs === undefined ? null : now - params.maxAgeMs;
  const max = Math.min(params.maxEvents ?? DEFAULT_MAX_EVENTS, MAX_EVENTS);
  const kind = KIND[name];

  const events: PollResult['events'] = [];
  let cursor = feed.latestSeq;
  let lastSeq = from;
  let hasMore = false;
  for (const entry of feed.changes) {
    if (entry.seq <= from) continue;
    if (floor !== null && Date.parse(entry.at) < floor) {
      truncated = true;
      continue;
    }
    if (entry.kind !== kind || !ids.has(entry.id)) continue;
    if (events.length === max) {
      // Stop after the last returned event so the next poll picks up from there.
      hasMore = true;
      cursor = lastSeq;
      break;
    }
    events.push({ eventId: `aitmpl-change-${entry.seq}`, name, timestamp: entry.at, data: payload(entry, catalog) });
    lastSeq = entry.seq;
  }
  return { events, cursor: cursorFor(cursor), truncated, hasMore, nextPollMs: NEXT_POLL_MS };
}

function payload(entry: ChangeEntry, catalog: Catalog): Record<string, unknown> {
  if (entry.kind === 'removed') return { id: entry.id, type: entry.type };
  const c = catalog.byId.get(entry.id);
  return {
    id: entry.id,
    type: entry.type,
    name: c?.name ?? null,
    contentHash: entry.contentHash,
    page: c?.page ?? `${SITE}/component/${entry.id}`,
    installCommand: c ? installCommand([c]) : null,
  };
}

// ---------- wiring ----------

const listParamsSchema = z.object({ cursor: z.string().optional() }).passthrough();

/** Registers events/list and events/poll and declares the extension. Call before connecting. */
export function attachEvents(mcp: McpServer, fetcher: Fetcher) {
  const server = mcp.server;
  server.setRequestHandler('events/list', { params: listParamsSchema }, () => ({ events: EVENT_TYPES.map((e) => ({ ...e })) }));
  server.setRequestHandler('events/poll', { params: pollParamsSchema }, async (params) => {
    const catalog = await loadCatalog(fetcher);
    const feed = await loadChanges(fetcher, catalog);
    return poll(params, feed, catalog);
  });
  server.registerCapabilities({ extensions: { [EVENTS_EXTENSION_ID]: {} } });
}

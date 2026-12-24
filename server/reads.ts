// Orchestrates one baked read: registry lookup -> cache (hit | miss) -> athenaQuery -> rows.
// Resilient by construction: a null client (secrets missing) yields an empty, configured:false
// result, and a failed read surfaces an error field — neither path 500s.

import { type AthenaQueryClient, type AthenaRows, runAthenaQuery } from './athena.js';
import { type Metric, metricsFor } from './metrics.js';
import {
  type MetricsHubLookup,
  matchMarks,
  metricsHub,
  NO_MARKS,
  type VerifiedColumn,
} from './metricsHub.js';
import { getBakedQuery } from './queries/index.js';
import { createQueryCache, type QueryCache } from './query-cache.js';

export interface ReadResult {
  name: string;
  title: string;
  description: string;
  sql: string;
  registryVersion: string;
  skillVersion: string;
  // Resolved definitions for whatever this read declared (server/metrics.ts). Travels WITH the
  // rows so a page can show what its number means without a second request — a number and its
  // definition arriving separately is how they drift apart.
  metrics: Metric[];
  columns: string[];
  rows: Record<string, unknown>[];
  truncated: boolean; // rows capped at the framework MAX_ROWS backstop
  dataAsOf: string | null; // ISO time the rows were fetched from the lake; null if not fetched
  cached: boolean;
  configured: boolean;
  error: string | null;
  // The read's columns verified in Citadel's Metrics Hub (server/metricsHub.ts), named as this
  // read spells them. Empty when none are, when Citadel is not configured, or the read failed.
  verified: VerifiedColumn[];
  // The read's columns that an analyst told this app's owner are not aligned with the verified
  // metric, and the ones nobody has verified yet. Both empty whenever Citadel has not said so.
  notAligned: VerifiedColumn[];
  notVerified: string[];
}

// Module-level cache so hits survive across requests for the life of the process.
const defaultCache = createQueryCache<AthenaRows>();

// The purpose label Citadel records for every page of this read (athena_read_log.read_context,
// via the SDK's context arg → x-synapse-read-context header). "name: title" when it fits the
// header budget, else the name alone — the name is the stable identifier, the title is garnish.
const READ_CONTEXT_MAX = 120;
export function readContext(query: { name: string; title: string }): string {
  const labeled = `${query.name}: ${query.title}`;
  return labeled.length <= READ_CONTEXT_MAX ? labeled : query.name;
}

// How long a read waits for the Metrics Hub list after its rows are ready. The list is fetched
// alongside the rows and cached for 10 minutes, so this only matters on a cold list with cached
// rows: then the read answers with the last known list (or none) and the next read has it.
const MARKS_GRACE_MS = 150;

function settleWithin<T>(promise: Promise<T>, ms: number, fallback: () => T): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback()), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(fallback());
      },
    );
  });
}

// Returns null when `name` is unknown (route answers 404); otherwise always a ReadResult.
export async function runRead(
  client: AthenaQueryClient | null,
  name: string,
  deps: { cache?: QueryCache<AthenaRows>; verified?: MetricsHubLookup } = {},
): Promise<ReadResult | null> {
  const query = getBakedQuery(name);
  if (!query) return null;

  const base = {
    name: query.name,
    title: query.title,
    description: query.description,
    sql: query.sql,
    registryVersion: query.registryVersion,
    skillVersion: query.skillVersion,
    metrics: metricsFor(query.metrics),
  };

  if (!client) {
    return {
      ...base,
      columns: [],
      rows: [],
      truncated: false,
      dataAsOf: null,
      cached: false,
      configured: false,
      error: null,
      ...matchMarks(NO_MARKS, []),
    };
  }

  const cache = deps.cache ?? defaultCache;
  // Started before the rows so the two run side by side. Never rejects, even if the lookup throws.
  const hub = deps.verified ?? metricsHub();
  const pendingMarks = Promise.resolve()
    .then(() => hub.forRead(query.name))
    .catch(() => NO_MARKS);
  try {
    const { value, fetchedAt, cached } = await cache.get(query.name, () =>
      runAthenaQuery(client, query.sql, query.maxRows, readContext(query)),
    );
    // The lookup is only a signal that a fresh list may have arrived. The marks come from the
    // list as it is now, so one that expired or was cleared while the rows ran is dropped.
    await settleWithin(
      pendingMarks.then(() => undefined),
      MARKS_GRACE_MS,
      () => undefined,
    );
    let marks = NO_MARKS;
    try {
      marks = hub.known(query.name);
    } catch {
      // No marks: a chart without one is safe, a wrong one is not.
    }
    return {
      ...base,
      columns: value.columns,
      rows: value.rows,
      truncated: value.truncated,
      dataAsOf: new Date(fetchedAt).toISOString(),
      cached,
      configured: true,
      error: null,
      ...matchMarks(marks, value.columns),
    };
  } catch (err) {
    return {
      ...base,
      columns: [],
      rows: [],
      truncated: false,
      dataAsOf: null,
      cached: false,
      configured: true,
      error: err instanceof Error ? err.message : 'read failed',
      ...matchMarks(NO_MARKS, []),
    };
  }
}

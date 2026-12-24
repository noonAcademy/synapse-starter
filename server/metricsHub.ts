// What Citadel's Metrics Hub says about the columns of this app's reads. Citadel serves it at
// GET /api/metrics-hub/verified (signed with the app credentials, exactly like /api/registry):
//   columns    — the column's metric card is verified AND the baked query still matches it
//   notAligned — a verified metric exists and an analyst sent this app's owner the difference
//   pending    — a verified metric may match and nobody has decided yet: show nothing
//   reads      — the reads Citadel knows this app runs now. Any other column of these is not
//                verified yet; Citadel says nothing about a read that is not listed.
// ChartBlock draws a small mark for the first two and for "not verified yet". Citadel decides;
// the app only displays it.
//
// Fail closed, quietly: any non-200, network error, timeout or malformed body means "nothing new"
// (the last good answer is kept, for at most an hour, then no marks). An older Citadel without
// `reads` gives verified marks only, and one without the endpoint answers 404, which clears
// everything; that is normal and logs at most one info line per cache period. "Not verified yet" is
// only ever said from a good answer that lists the read. Nothing here ever throws into the read
// path (server/reads.ts).

import { type RegistryCreds, signedGet } from './registry.js';
import { synapseAppId, synapseAppSecret, synapseBaseUrl, synapseConfigError } from './synapse.js';

export const METRICS_HUB_VERIFIED_PATH = '/api/metrics-hub/verified';
const TTL_MS = 10 * 60 * 1000;
// A mark must not outlive Citadel's word for long: after this long without a good answer the list
// is dropped and charts show no marks until Citadel answers again.
const MAX_STALE_MS = 60 * 60 * 1000;

export interface VerifiedColumn {
  column: string;
  metric: string;
  url: string; // the card in the Metrics Hub
}

type Entry = VerifiedColumn & { read: string }; // the baked read name (before ": " in the context)

export interface MarkList {
  verified: Entry[];
  notAligned: Entry[];
  pending: { read: string; column: string }[];
  reads: string[];
}

/** What the Metrics Hub says about one read. */
export interface ReadMarks {
  verified: VerifiedColumn[];
  notAligned: VerifiedColumn[];
  pending: string[];
  /** Citadel lists this read, so a column in none of the above is not verified yet. */
  listed: boolean;
}

export const NO_MARKS: ReadMarks = { verified: [], notAligned: [], pending: [], listed: false };
const EMPTY_LIST: MarkList = { verified: [], notAligned: [], pending: [], reads: [] };

export interface MetricsHubLookup {
  /** The read's marks, refreshing the list when it is older than the TTL. Never rejects. */
  forRead(read: string): Promise<ReadMarks>;
  /** The read's marks from the last good list, without touching the network. */
  known(read: string): ReadMarks;
}

// The card url becomes an href in the page, so only http(s) gets through.
function isWebUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value);
    return protocol === 'https:' || protocol === 'http:';
  } catch {
    return false;
  }
}

const isText = (value: unknown): value is string => typeof value === 'string' && value !== '';

// Returns null when the body is not the documented shape (so the caller keeps its last good
// list). Individual malformed entries are dropped rather than failing the whole list, but then
// `reads` is dropped too: a column whose entry was unreadable must not pass for "not verified yet".
export function parseMarkList(body: unknown): MarkList | null {
  if (typeof body !== 'object' || body === null) return null;
  const { columns, notAligned, pending, reads } = body as Record<string, unknown>;
  if (!Array.isArray(columns)) return null;
  let complete =
    Array.isArray(notAligned) &&
    Array.isArray(pending) &&
    Array.isArray(reads) &&
    reads.every(isText);

  const parse = <T>(items: unknown, one: (item: Record<string, unknown>) => T | null): T[] => {
    const out: T[] = [];
    for (const item of Array.isArray(items) ? items : []) {
      const parsed = typeof item === 'object' && item !== null ? one(item) : null;
      if (parsed === null) complete = false;
      else out.push(parsed);
    }
    return out;
  };
  const entry = ({ read, column, metric, url }: Record<string, unknown>): Entry | null =>
    isText(read) && isText(column) && isText(metric) && isText(url) && isWebUrl(url)
      ? { read, column, metric, url }
      : null;

  const list = {
    verified: parse(columns, entry),
    notAligned: parse(notAligned, entry),
    pending: parse(pending, ({ read, column }) =>
      isText(read) && isText(column) ? { read, column } : null,
    ),
  };
  return { ...list, reads: complete ? (reads as string[]) : [] };
}

export interface ColumnMarks {
  verified: VerifiedColumn[];
  notAligned: VerifiedColumn[];
  /** Columns the read returns that no analyst has verified yet. */
  notVerified: string[];
}

// Athena returns output columns lowercase while Citadel keeps the alias's case, so columns match
// case-insensitively. Returns the marks of the columns the read actually has, renamed to the
// read's own spelling so the page can compare exactly. A column has one state: verified wins, then
// not aligned.
export function matchMarks(marks: ReadMarks, columns: string[]): ColumnMarks {
  const byLower = new Map(columns.map((c) => [c.toLowerCase(), c]));
  const match = (entries: VerifiedColumn[]): VerifiedColumn[] => {
    const out: VerifiedColumn[] = [];
    const seen = new Set<string>();
    for (const e of entries) {
      const column = byLower.get(e.column.toLowerCase());
      if (column === undefined) continue;
      const key = `${column}\n${e.url}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ column, metric: e.metric, url: e.url });
    }
    return out;
  };
  const verified = match(marks.verified);
  const isVerified = new Set(verified.map((v) => v.column));
  const notAligned = match(marks.notAligned).filter((n) => !isVerified.has(n.column));
  const decided = new Set([
    ...[...verified, ...notAligned].map((v) => v.column.toLowerCase()),
    ...marks.pending.map((c) => c.toLowerCase()),
  ]);
  const notVerified = marks.listed ? columns.filter((c) => !decided.has(c.toLowerCase())) : [];
  return { verified, notAligned, notVerified };
}

export function createMetricsHubLookup(deps: {
  creds: RegistryCreds | null;
  fetchImpl?: typeof fetch;
  now?: () => number;
  ttlMs?: number;
  maxStaleMs?: number;
  log?: (message: string) => void;
}): MetricsHubLookup {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const now = deps.now ?? Date.now;
  const ttlMs = deps.ttlMs ?? TTL_MS;
  const maxStaleMs = deps.maxStaleMs ?? MAX_STALE_MS;
  const log = deps.log ?? ((message: string) => console.info(message));

  let list = EMPTY_LIST;
  let goodAt: number | null = null; // last good answer
  let checkedAt: number | null = null; // last attempt, success or not: failures wait the TTL too
  let inflight: Promise<void> | null = null;

  const refresh = async (creds: RegistryCreds): Promise<void> => {
    try {
      const res = await signedGet(creds, METRICS_HUB_VERIFIED_PATH, fetchImpl);
      if (res.status === 404) {
        list = EMPTY_LIST;
        log('[synapse] Metrics Hub list is not on this Citadel yet; charts show no marks.');
        return;
      }
      if (!res.ok) {
        log(`[synapse] Metrics Hub list unavailable (${res.status}); keeping the last one.`);
        return;
      }
      const parsed = parseMarkList(await res.json());
      if (parsed === null) {
        log('[synapse] Metrics Hub list was malformed; keeping the last one.');
        return;
      }
      list = parsed;
      goodAt = now();
    } catch {
      log('[synapse] Metrics Hub list unreachable; keeping the last one.');
    }
  };

  const ensureFresh = (): Promise<void> => {
    const creds = deps.creds;
    if (!creds) return Promise.resolve();
    if (inflight) return inflight;
    if (checkedAt !== null && now() - checkedAt < ttlMs) return Promise.resolve();
    checkedAt = now();
    inflight = refresh(creds).finally(() => {
      inflight = null;
    });
    return inflight;
  };

  const known = (read: string): ReadMarks => {
    if (goodAt === null || now() - goodAt > maxStaleMs) return NO_MARKS;
    const ofRead = (entries: Entry[]): VerifiedColumn[] =>
      entries
        .filter((e) => e.read === read)
        .map(({ column, metric, url }) => ({ column, metric, url }));
    return {
      verified: ofRead(list.verified),
      notAligned: ofRead(list.notAligned),
      pending: list.pending.filter((e) => e.read === read).map((e) => e.column),
      listed: list.reads.includes(read),
    };
  };

  return {
    forRead: async (read) => {
      await ensureFresh();
      return known(read);
    },
    known,
  };
}

// One lookup for the process, built from the same secrets the SDK client uses (see how
// server/index.ts builds the registry creds). No creds under test, so a test run never calls
// Citadel even when real secrets are in the environment.
let processLookup: MetricsHubLookup | null = null;
export function metricsHub(): MetricsHubLookup {
  if (!processLookup) {
    const creds =
      synapseConfigError || process.env.VITEST
        ? null
        : { baseUrl: synapseBaseUrl, appId: synapseAppId ?? '', appSecret: synapseAppSecret ?? '' };
    processLookup = createMetricsHubLookup({ creds });
  }
  return processLookup;
}

// Which read columns are verified in Citadel's Metrics Hub. Citadel serves the list at
// GET /api/metrics-hub/verified (signed with the app credentials, exactly like /api/registry):
// one entry per (read, column) whose metric card is verified AND whose baked query still matches
// the verified definition. ChartBlock draws a small "Verified" mark next to a chart whose y column
// is on this list. Citadel decides what is verified; the app only displays it.
//
// Fail closed, quietly: any non-200, network error, timeout or malformed body means "nothing new
// is verified" (the last good list is kept, for at most an hour, then no marks). Citadel deploys
// without the endpoint answer 404, which clears the list; that is normal and logs at most one info
// line per cache period. Nothing here ever throws into
// the read path (server/reads.ts).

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

interface VerifiedEntry extends VerifiedColumn {
  read: string; // the baked read name (the part before ": " in the read context)
}

export interface MetricsHubLookup {
  /** The read's verified columns, refreshing the list when it is older than the TTL. Never rejects. */
  forRead(read: string): Promise<VerifiedColumn[]>;
  /** The read's verified columns from the last good list, without touching the network. */
  known(read: string): VerifiedColumn[];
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

// Returns null when the body is not the documented shape (so the caller keeps its last good
// list). Individual malformed entries are dropped rather than failing the whole list.
export function parseVerifiedList(body: unknown): VerifiedEntry[] | null {
  if (typeof body !== 'object' || body === null) return null;
  const columns = (body as { columns?: unknown }).columns;
  if (!Array.isArray(columns)) return null;
  const out: VerifiedEntry[] = [];
  for (const item of columns) {
    if (typeof item !== 'object' || item === null) continue;
    const { read, column, metric, url } = item as Record<string, unknown>;
    if (typeof read !== 'string' || read === '') continue;
    if (typeof column !== 'string' || column === '') continue;
    if (typeof metric !== 'string' || typeof url !== 'string' || !isWebUrl(url)) continue;
    out.push({ read, column, metric, url });
  }
  return out;
}

// Athena returns output columns lowercase while Citadel keeps the alias's case, so columns match
// case-insensitively. Returns the entries for columns the read actually has, renamed to the read's
// own spelling so the page can compare exactly.
export function matchVerified(verified: VerifiedColumn[], columns: string[]): VerifiedColumn[] {
  const byLower = new Map(columns.map((c) => [c.toLowerCase(), c]));
  const out: VerifiedColumn[] = [];
  const seen = new Set<string>();
  for (const v of verified) {
    const column = byLower.get(v.column.toLowerCase());
    if (column === undefined) continue;
    const key = `${column}\n${v.url}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ column, metric: v.metric, url: v.url });
  }
  return out;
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

  let list: VerifiedEntry[] = [];
  let goodAt: number | null = null; // last good answer
  let checkedAt: number | null = null; // last attempt, success or not: failures wait the TTL too
  let inflight: Promise<void> | null = null;

  const refresh = async (creds: RegistryCreds): Promise<void> => {
    try {
      const res = await signedGet(creds, METRICS_HUB_VERIFIED_PATH, fetchImpl);
      if (res.status === 404) {
        list = [];
        log(
          '[synapse] Metrics Hub verified list is not on this Citadel yet; charts show no marks.',
        );
        return;
      }
      if (!res.ok) {
        log(
          `[synapse] Metrics Hub verified list unavailable (${res.status}); keeping the last one.`,
        );
        return;
      }
      const parsed = parseVerifiedList(await res.json());
      if (parsed === null) {
        log('[synapse] Metrics Hub verified list was malformed; keeping the last one.');
        return;
      }
      list = parsed;
      goodAt = now();
    } catch {
      log('[synapse] Metrics Hub verified list unreachable; keeping the last one.');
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

  const known = (read: string): VerifiedColumn[] => {
    if (goodAt === null || now() - goodAt > maxStaleMs) return [];
    return list
      .filter((e) => e.read === read)
      .map(({ column, metric, url }) => ({ column, metric, url }));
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

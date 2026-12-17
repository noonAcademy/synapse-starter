import { readFileSync } from 'node:fs';

// Kit-update discovery for the console Home tab (workspace-only, like every /__synapse route):
// compares this clone's TEMPLATE_VERSION with immutable releases of the template.
// A newer template is a QUIET notice, never a red check — and every failure mode here (no
// network, GitHub down, malformed metadata) degrades to "no notice", never to an error the
// builder has to deal with.

export interface KitProjection {
  local: string | null;
  latest: string | null;
  updateAvailable: boolean;
}

// Discovery reads metadata only. The upgrade verifies the selected tag before using its files.
export const TEMPLATE_RELEASES_URL =
  'https://api.github.com/repos/noonAcademy/synapse-starter/releases?per_page=100';
const KIT_TAG = /^kit-(\d{4}\.\d{2}\.\d{2}(?:\.\d+)?)$/;

// Versions are YYYY.MM.DD with an optional .N suffix for a second bump in one day (see
// UPGRADES.md). Compared numerically part by part — string compare would sort .10 before .2.
export function parseVersion(text: string): number[] | null {
  const parts = text.trim().split('.');
  if (parts.length < 3 || parts.length > 4) return null;
  const nums = parts.map((p) => (/^\d+$/.test(p) ? Number(p) : Number.NaN));
  return nums.some((number) => !Number.isSafeInteger(number)) ? null : nums;
}

export function isNewer(candidate: string, current: string): boolean {
  const a = parseVersion(candidate);
  const b = parseVersion(current);
  if (!a || !b) return false;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff > 0;
  }
  return false;
}

export function buildKit(input: { local: string | null; latest: string | null }): KitProjection {
  const local = input.local?.trim() || null;
  const latest = input.latest?.trim() || null;
  // No local version file = a pre-versioning clone: anything the template publishes is newer.
  // No (or unparseable) latest = we couldn't check: stay quiet.
  const updateAvailable =
    latest !== null &&
    parseVersion(latest) !== null &&
    (local === null || parseVersion(local) === null || isNewer(latest, local));
  return { local, latest, updateAvailable };
}

function newestReleasedVersion(releases: unknown): string | null {
  if (!Array.isArray(releases)) return null;
  let latest: string | null = null;
  for (const release of releases) {
    if (release?.immutable !== true || release.draft !== false || release.prerelease !== false) {
      continue;
    }
    if (typeof release.tag_name !== 'string') continue;
    const version = KIT_TAG.exec(release.tag_name)?.[1];
    if (version && parseVersion(version) && (!latest || isNewer(version, latest))) latest = version;
  }
  return latest;
}

// Missing file -> null (a clone that predates TEMPLATE_VERSION is a normal state, not a crash).
export function readTemplateVersion(path: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

// Keep failed discovery out of the UI. Cache results and share concurrent lookups to limit
// GitHub API requests, and log only an HTTP status when GitHub returns a failure response.
const CACHE_TTL_MS = 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 3_000;

export function latestVersionFetcher(
  fetchImpl: typeof fetch = fetch,
  url: string = TEMPLATE_RELEASES_URL,
): () => Promise<string | null> {
  let cached: { value: string | null; at: number } | null = null;
  let inFlight: Promise<string | null> | null = null;

  async function fetchVersion(): Promise<string | null> {
    let value: string | null = null;
    try {
      const res = await fetchImpl(url, {
        redirect: 'error',
        headers: { Accept: 'application/vnd.github+json' },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (res.ok) {
        value = newestReleasedVersion(await res.json());
      } else {
        console.warn(`[synapse] kit release discovery returned HTTP ${res.status}`);
      }
    } catch {
      value = null; // offline / GitHub down / timeout — the notice just doesn't show
    }
    cached = { value, at: Date.now() };
    return value;
  }

  return async () => {
    if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.value;
    inFlight ??= fetchVersion().finally(() => {
      inFlight = null;
    });
    return inFlight;
  };
}

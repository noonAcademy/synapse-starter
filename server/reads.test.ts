import { describe, expect, it } from 'vitest';
import type { AthenaQueryClient, AthenaRows } from './athena.js';
import { type MetricsHubLookup, NO_MARKS, type ReadMarks } from './metricsHub.js';
import { createQueryCache } from './query-cache.js';
import { readContext, runRead } from './reads.js';

const EXAMPLE = 'courses-by-type';

function mockClient(rows: Record<string, unknown>[]) {
  let calls = 0;
  const client: AthenaQueryClient = {
    athenaQuery: async () => {
      calls += 1;
      return { columns: Object.keys(rows[0] ?? {}), rows };
    },
  };
  return { client, calls: () => calls };
}

describe('runRead', () => {
  it('returns null for an unknown read name (route answers 404)', async () => {
    expect(await runRead(mockClient([]).client, 'does-not-exist')).toBeNull();
  });

  it('returns an empty, configured:false result when the client is null (never throws)', async () => {
    const result = await runRead(null, EXAMPLE);
    expect(result).not.toBeNull();
    expect(result?.configured).toBe(false);
    expect(result?.rows).toEqual([]);
    expect(result?.dataAsOf).toBeNull();
    expect(result?.error).toBeNull();
    // baked metadata still surfaces so the UI can show the SQL
    expect(result?.sql).toContain('FROM noon2_datamart.d_course');
  });

  it('runs the baked SQL via the SDK and returns rows with a freshness stamp', async () => {
    const { client, calls } = mockClient([
      { course_type: 'SCHOOL', course_count: 12 },
      { course_type: 'O2O', course_count: 5 },
    ]);
    const cache = createQueryCache<AthenaRows>({
      now: () => 1_700_000_000_000,
    });

    const result = await runRead(client, EXAMPLE, { cache });
    expect(calls()).toBe(1);
    expect(result?.configured).toBe(true);
    expect(result?.cached).toBe(false);
    expect(result?.columns).toEqual(['course_type', 'course_count']);
    expect(result?.rows).toHaveLength(2);
    expect(result?.dataAsOf).toBe(new Date(1_700_000_000_000).toISOString());
  });

  it('serves the second call from cache (the SDK is hit once)', async () => {
    const { client, calls } = mockClient([{ course_type: 'SCHOOL', course_count: 1 }]);
    const cache = createQueryCache<AthenaRows>({
      now: () => 0,
    });

    const first = await runRead(client, EXAMPLE, { cache });
    const second = await runRead(client, EXAMPLE, { cache });
    expect(calls()).toBe(1);
    expect(first?.cached).toBe(false);
    expect(second?.cached).toBe(true);
  });

  it('passes the read context to athenaQuery for a registered read', async () => {
    const seen: Array<{ context?: string }> = [];
    const client: AthenaQueryClient = {
      athenaQuery: async (opts) => {
        seen.push(opts);
        return { columns: [], rows: [] };
      },
    };
    await runRead(client, EXAMPLE, { cache: createQueryCache() });
    expect(seen).toHaveLength(1);
    // The ledger label: "name: title" (fits the 120-char budget for the shipped example).
    expect(seen[0]?.context).toBe('courses-by-type: Active courses by type');
  });

  it('surfaces a read failure as an error field, not a throw/500', async () => {
    const failing: AthenaQueryClient = {
      athenaQuery: async () => {
        throw new Error('staging unreachable');
      },
    };
    const result = await runRead(failing, EXAMPLE, { cache: createQueryCache() });
    expect(result?.configured).toBe(true);
    expect(result?.error).toBe('staging unreachable');
    expect(result?.rows).toEqual([]);
  });
});

describe('runRead — Metrics Hub marks', () => {
  const CARD = 'https://citadel.test/dashboard/athena?tab=metrics-hub&card=12';
  const rows = [{ course_type: 'SCHOOL', course_count: 12 }];
  const marks = (over: Partial<ReadMarks>): ReadMarks => ({ ...NO_MARKS, ...over });
  const VERIFIED = marks({
    verified: [{ column: 'course_count', metric: 'Active courses', url: CARD }],
    listed: true,
  });

  function hubOf(
    forRead: MetricsHubLookup['forRead'],
    known: ReadMarks = NO_MARKS,
  ): MetricsHubLookup & { reads: string[] } {
    // Like the real lookup: a good answer becomes the list known() serves.
    const reads: string[] = [];
    let current = known;
    return {
      reads,
      forRead: async (read) => {
        reads.push(read);
        current = await forRead(read);
        return current;
      },
      known: () => current,
    };
  }

  it('attaches the verified columns that the read has, in the read’s spelling', async () => {
    const hub = hubOf(async () =>
      marks({
        verified: [
          { column: 'COURSE_COUNT', metric: 'Active courses', url: CARD },
          { column: 'gone_column', metric: 'Old', url: CARD },
        ],
      }),
    );
    const result = await runRead(mockClient(rows).client, EXAMPLE, {
      cache: createQueryCache(),
      verified: hub,
    });
    expect(hub.reads).toEqual([EXAMPLE]);
    expect(result?.rows).toHaveLength(1);
    expect(result?.verified).toEqual([
      { column: 'course_count', metric: 'Active courses', url: CARD },
    ]);
  });

  it('attaches the columns that are not aligned and the ones not verified yet', async () => {
    const hub = hubOf(async () =>
      marks({
        notAligned: [{ column: 'Course_Count', metric: 'Active courses', url: CARD }],
        listed: true,
      }),
    );
    const result = await runRead(mockClient(rows).client, EXAMPLE, {
      cache: createQueryCache(),
      verified: hub,
    });
    expect(result?.verified).toEqual([]);
    expect(result?.notAligned).toEqual([
      { column: 'course_count', metric: 'Active courses', url: CARD },
    ]);
    expect(result?.notVerified).toEqual(['course_type']);
  });

  it('a failing lookup never breaks the read', async () => {
    const rejecting = hubOf(async () => {
      throw new Error('citadel down');
    });
    const throwing: MetricsHubLookup = {
      forRead: () => {
        throw new Error('sync boom');
      },
      known: () => {
        throw new Error('sync boom');
      },
    };
    for (const hub of [rejecting, throwing]) {
      const result = await runRead(mockClient(rows).client, EXAMPLE, {
        cache: createQueryCache(),
        verified: hub,
      });
      expect(result?.error).toBeNull();
      expect(result?.rows).toHaveLength(1);
      expect(result).toMatchObject({ verified: [], notAligned: [], notVerified: [] });
    }
  });

  it('does not wait on a slow lookup: answers with the last known list', async () => {
    const hub = hubOf(() => new Promise<ReadMarks>(() => {}), VERIFIED);
    const started = Date.now();
    const result = await runRead(mockClient(rows).client, EXAMPLE, {
      cache: createQueryCache(),
      verified: hub,
    });
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(result?.verified).toHaveLength(1);
  });

  it('drops a mark that expired or was cleared while the rows ran', async () => {
    let list = VERIFIED;
    const hub: MetricsHubLookup = {
      forRead: async () => list,
      known: () => list,
    };
    const client: AthenaQueryClient = {
      athenaQuery: async () => {
        // Let the lookup resolve with the mark first, so the test tells the array it
        // returned apart from the list as it is once the rows are ready.
        await new Promise((resolve) => setTimeout(resolve, 0));
        list = NO_MARKS; // the list went stale while Athena answered
        return { columns: Object.keys(rows[0] ?? {}), rows };
      },
    };
    const result = await runRead(client, EXAMPLE, { cache: createQueryCache(), verified: hub });
    expect(result?.rows).toHaveLength(1);
    expect(result).toMatchObject({ verified: [], notVerified: [] });
  });

  it('is empty when Citadel is not configured or the read failed', async () => {
    const hub = hubOf(async () => VERIFIED);
    const offline = await runRead(null, EXAMPLE, { verified: hub });
    expect(offline).toMatchObject({ verified: [], notAligned: [], notVerified: [] });
    expect(hub.reads).toEqual([]);

    const failing: AthenaQueryClient = {
      athenaQuery: async () => {
        throw new Error('staging unreachable');
      },
    };
    const failed = await runRead(failing, EXAMPLE, { cache: createQueryCache(), verified: hub });
    expect(failed?.error).toBe('staging unreachable');
    expect(failed).toMatchObject({ verified: [], notAligned: [], notVerified: [] });
  });
});

describe('readContext', () => {
  it('labels with "name: title" while it fits, falling back to the stable name', () => {
    expect(readContext({ name: 'my-read', title: 'A short title' })).toBe('my-read: A short title');
    expect(readContext({ name: 'my-read', title: 'x'.repeat(200) })).toBe('my-read');
  });
});

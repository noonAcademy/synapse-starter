import { describe, expect, it, vi } from 'vitest';
import {
  createMetricsHubLookup,
  METRICS_HUB_VERIFIED_PATH,
  matchVerified,
  parseVerifiedList,
} from './metricsHub.js';

const CREDS = { baseUrl: 'https://citadel.test', appId: 'app_x', appSecret: 'rpl_test_secret' };
const CARD = 'https://citadel.test/dashboard/athena?tab=metrics-hub&card=12';

const LIST = {
  generatedAt: '2026-12-16T10:00:00.000Z',
  columns: [
    {
      read: 'courses-by-type',
      column: 'Course_Count',
      cardId: 'mc_abc',
      metric: 'Active courses',
      url: CARD,
    },
    { read: 'other-read', column: 'x', cardId: 'mc_def', metric: 'Other', url: CARD },
  ],
};

type Reply = { status: number; json?: unknown; badJson?: boolean } | Error;

// A signed-endpoint double: one reply per call (the last one repeats), every request recorded.
function fakeFetch(...replies: Reply[]) {
  const calls: Array<{ url: string; headers: Record<string, string> }> = [];
  const impl = vi.fn(async (url: string, init?: { headers?: Record<string, string> }) => {
    calls.push({ url, headers: init?.headers ?? {} });
    const r = replies[Math.min(calls.length - 1, replies.length - 1)];
    if (!r || r instanceof Error) throw r ?? new Error('no reply');
    return {
      ok: r.status >= 200 && r.status < 300,
      status: r.status,
      json: async () => {
        if (r.badJson) throw new SyntaxError('Unexpected token <');
        return r.json;
      },
    };
  });
  return { impl: impl as unknown as typeof fetch, calls };
}

function lookupWith(replies: Reply[], opts: { now?: () => number } = {}) {
  const { impl, calls } = fakeFetch(...replies);
  const log = vi.fn();
  const hub = createMetricsHubLookup({ creds: CREDS, fetchImpl: impl, log, now: opts.now });
  return { hub, calls, log };
}

describe('createMetricsHubLookup', () => {
  it('fetches the signed list and returns the read’s verified columns', async () => {
    const { hub, calls } = lookupWith([{ status: 200, json: LIST }]);
    expect(await hub.forRead('courses-by-type')).toEqual([
      { column: 'Course_Count', metric: 'Active courses', url: CARD },
    ]);
    expect(calls[0]?.url).toBe(`https://citadel.test${METRICS_HUB_VERIFIED_PATH}`);
    // Same HMAC app headers as /api/registry.
    expect(calls[0]?.headers['x-replit-app-id']).toBe('app_x');
    expect(calls[0]?.headers['x-citadel-signature']).toMatch(/t=\d+, v1=/);
  });

  it('matches the read name exactly', async () => {
    const { hub } = lookupWith([{ status: 200, json: LIST }]);
    expect(await hub.forRead('Courses-By-Type')).toEqual([]);
    expect(await hub.forRead('courses-by')).toEqual([]);
    expect(await hub.forRead('other-read')).toHaveLength(1);
  });

  it('caches the list for 10 minutes, then refreshes', async () => {
    let t = 0;
    const { hub, calls } = lookupWith([{ status: 200, json: LIST }], { now: () => t });
    await hub.forRead('courses-by-type');
    t = 9 * 60 * 1000;
    await hub.forRead('courses-by-type');
    await hub.forRead('other-read');
    expect(calls).toHaveLength(1);
    t = 10 * 60 * 1000;
    await hub.forRead('courses-by-type');
    expect(calls).toHaveLength(2);
  });

  it('shares one in-flight request between concurrent reads', async () => {
    const { hub, calls } = lookupWith([{ status: 200, json: LIST }]);
    await Promise.all([hub.forRead('courses-by-type'), hub.forRead('other-read')]);
    expect(calls).toHaveLength(1);
  });

  it('treats a 404 (older Citadel) as nothing verified, with one quiet log per period', async () => {
    let t = 0;
    const { hub, calls, log } = lookupWith([{ status: 404 }], { now: () => t });
    expect(await hub.forRead('courses-by-type')).toEqual([]);
    expect(await hub.forRead('courses-by-type')).toEqual([]);
    expect(calls).toHaveLength(1);
    expect(log).toHaveBeenCalledTimes(1);
    t = 10 * 60 * 1000;
    await hub.forRead('courses-by-type');
    expect(log).toHaveBeenCalledTimes(2);
  });

  it('treats malformed JSON, a wrong shape, a 5xx and a network error as nothing verified', async () => {
    for (const reply of [
      { status: 200, badJson: true },
      { status: 200, json: { columns: 'nope' } },
      { status: 200, json: null },
      { status: 503 },
      new Error('ECONNRESET'),
    ] satisfies Reply[]) {
      const { hub } = lookupWith([reply]);
      await expect(hub.forRead('courses-by-type')).resolves.toEqual([]);
    }
  });

  it('keeps the last good list when a refresh fails', async () => {
    let t = 0;
    const { hub, calls } = lookupWith([{ status: 200, json: LIST }, { status: 500 }], {
      now: () => t,
    });
    expect(await hub.forRead('courses-by-type')).toHaveLength(1);
    t = 11 * 60 * 1000;
    expect(await hub.forRead('courses-by-type')).toHaveLength(1);
    expect(calls).toHaveLength(2);
    expect(hub.known('courses-by-type')).toHaveLength(1);
  });

  it('drops the last good list after an hour without a good answer', async () => {
    let t = 0;
    const { hub } = lookupWith([{ status: 200, json: LIST }, { status: 500 }], { now: () => t });
    expect(await hub.forRead('courses-by-type')).toHaveLength(1);
    t = 59 * 60 * 1000;
    expect(await hub.forRead('courses-by-type')).toHaveLength(1);
    t = 61 * 60 * 1000;
    expect(await hub.forRead('courses-by-type')).toEqual([]);
  });

  it('clears the list when Citadel stops serving the endpoint (404)', async () => {
    let t = 0;
    const { hub } = lookupWith([{ status: 200, json: LIST }, { status: 404 }], { now: () => t });
    expect(await hub.forRead('courses-by-type')).toHaveLength(1);
    t = 11 * 60 * 1000;
    expect(await hub.forRead('courses-by-type')).toEqual([]);
  });

  it('never calls Citadel without credentials', async () => {
    const { impl, calls } = fakeFetch({ status: 200, json: LIST });
    const hub = createMetricsHubLookup({ creds: null, fetchImpl: impl });
    expect(await hub.forRead('courses-by-type')).toEqual([]);
    expect(calls).toHaveLength(0);
  });
});

describe('parseVerifiedList', () => {
  it('drops entries with missing fields or a non-web url (it becomes an href)', () => {
    const parsed = parseVerifiedList({
      columns: [
        { read: 'r', column: 'c', metric: 'M', url: CARD },
        { read: 'r', column: 'c', metric: 'M', url: 'javascript:alert(1)' },
        { read: 'r', column: '', metric: 'M', url: CARD },
        { read: 'r', metric: 'M', url: CARD },
        'junk',
      ],
    });
    expect(parsed).toEqual([{ read: 'r', column: 'c', metric: 'M', url: CARD }]);
  });
});

describe('matchVerified', () => {
  it('matches columns case-insensitively and returns the read’s own spelling', () => {
    const verified = [
      { column: 'Course_Count', metric: 'Active courses', url: CARD },
      { column: 'not_in_read', metric: 'Other', url: CARD },
    ];
    expect(matchVerified(verified, ['course_type', 'course_count'])).toEqual([
      { column: 'course_count', metric: 'Active courses', url: CARD },
    ]);
  });

  it('collapses duplicates of the same column and card', () => {
    const v = { column: 'a', metric: 'A', url: CARD };
    expect(matchVerified([v, { ...v, column: 'A' }], ['a'])).toHaveLength(1);
  });
});

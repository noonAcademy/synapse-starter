import { describe, expect, it, vi } from 'vitest';
import { buildKit, isNewer, latestVersionFetcher, parseVersion } from './kit.js';

describe('parseVersion', () => {
  it('parses date versions with and without the same-day suffix', () => {
    expect(parseVersion('2026.07.16')).toEqual([2026, 7, 16]);
    expect(parseVersion('2026.07.16.2')).toEqual([2026, 7, 16, 2]);
    expect(parseVersion(' 2026.07.16\n')).toEqual([2026, 7, 16]);
  });

  it('rejects anything that is not 3-4 numeric parts', () => {
    expect(parseVersion('')).toBeNull();
    expect(parseVersion('v7')).toBeNull();
    expect(parseVersion('2026.07')).toBeNull();
    expect(parseVersion('2026.07.16.2.1')).toBeNull();
    expect(parseVersion('2026.07.aa')).toBeNull();
  });
});

describe('isNewer', () => {
  it('compares numerically part by part, not as strings', () => {
    expect(isNewer('2026.07.22', '2026.07.16')).toBe(true);
    expect(isNewer('2026.07.16', '2026.07.22')).toBe(false);
    expect(isNewer('2026.07.16', '2026.07.16')).toBe(false);
    // the .10 vs .2 trap: string compare gets this backwards
    expect(isNewer('2026.07.16.10', '2026.07.16.2')).toBe(true);
    // a suffixed bump is newer than the bare same-day version (missing part = 0)
    expect(isNewer('2026.07.16.2', '2026.07.16')).toBe(true);
  });
});

describe('buildKit', () => {
  it('flags an update when the template is ahead', () => {
    expect(buildKit({ local: '2026.07.16', latest: '2026.07.22' })).toEqual({
      local: '2026.07.16',
      latest: '2026.07.22',
      updateAvailable: true,
    });
  });

  it('stays quiet when up to date or ahead of the template', () => {
    expect(buildKit({ local: '2026.07.22', latest: '2026.07.22' }).updateAvailable).toBe(false);
    expect(buildKit({ local: '2026.07.23', latest: '2026.07.22' }).updateAvailable).toBe(false);
  });

  it('treats a missing local version as a pre-versioning clone (update available)', () => {
    expect(buildKit({ local: null, latest: '2026.07.22' }).updateAvailable).toBe(true);
  });

  it('never flags when the latest version is unknown or malformed — fail silent', () => {
    expect(buildKit({ local: null, latest: null }).updateAvailable).toBe(false);
    expect(buildKit({ local: '2026.07.16', latest: null }).updateAvailable).toBe(false);
    expect(buildKit({ local: '2026.07.16', latest: '<html>rate limited</html>' })).toEqual({
      local: '2026.07.16',
      latest: '<html>rate limited</html>',
      updateAvailable: false,
    });
  });
});

describe('latestVersionFetcher', () => {
  it('returns and caches the highest immutable stable version', async () => {
    const stable = { immutable: true, draft: false, prerelease: false };
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      json: async () => [
        { ...stable, tag_name: `kit-2026.07.22.${Number.MAX_SAFE_INTEGER + 1}` },
        { ...stable, tag_name: 'kit-2026.07.22.2' },
        { ...stable, tag_name: 'kit-2026.07.22.10' },
        { ...stable, tag_name: 'kit-2026.08.01', draft: true },
        { ...stable, tag_name: 'kit-2026.08.02', prerelease: true },
        { ...stable, tag_name: 'kit-2026.08.03', immutable: false },
        { ...stable, tag_name: 'other-release' },
      ],
    }));
    const latest = latestVersionFetcher(fetchImpl as unknown as typeof fetch, 'https://x/');
    expect(await latest()).toBe('2026.07.22.10');
    expect(await latest()).toBe('2026.07.22.10');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('shares concurrent lookups and logs only one HTTP status during the cache window', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('upstream detail', { status: 403 }))
      .mockResolvedValueOnce(
        Response.json([
          { tag_name: 'kit-2026.12.16.2', immutable: true, draft: false, prerelease: false },
        ]),
      );
    const clock = vi.spyOn(Date, 'now').mockReturnValue(0);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const latest = latestVersionFetcher(fetchImpl);
      expect(await Promise.all([latest(), latest(), latest()])).toEqual([null, null, null]);
      expect(await latest()).toBeNull();
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledExactlyOnceWith(
        '[synapse] kit release discovery returned HTTP 403',
      );
      clock.mockReturnValue(60 * 60 * 1000);
      expect(await latest()).toBe('2026.12.16.2');
      expect(fetchImpl).toHaveBeenCalledTimes(2);
      expect(warn).toHaveBeenCalledOnce();
    } finally {
      warn.mockRestore();
      clock.mockRestore();
    }
  });

  it('returns null on network failure or a non-version body', async () => {
    for (const impl of [
      async () => {
        throw new Error('offline');
      },
      async () => ({ ok: true, json: async () => 'Not Found' }),
      async () => ({ ok: true, json: async () => [] }),
    ]) {
      const latest = latestVersionFetcher(impl as unknown as typeof fetch, 'https://x/');
      expect(await latest()).toBeNull();
    }
  });
});

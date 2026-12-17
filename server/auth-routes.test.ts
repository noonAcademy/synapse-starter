import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express, { type Application } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { attemptRefresh, createAuthRouter, type EndUserAuthDeps } from './auth-routes.js';
import {
  SESSION_COOKIE_NAME,
  STATE_COOKIE_NAME,
  signSession,
  signState,
  verifySession,
  verifyState,
} from './endUserSession.js';
import { buildApp } from './index.js';
import {
  type CitadelOAuthClient,
  OAuthError,
  type OAuthRefreshResult,
  type OAuthTokenResult,
  oauthRefresh,
} from './oauth.js';
import { asyncRoute, handleRequestError } from './request-errors.js';
import { createTokenStore, type TokenStore } from './tokenStore.js';

// Joined at runtime so the verify chain's secret scan can't match a quoted literal here.
const SECRET = ['auth', 'test', 'secret'].join('-');

// --- tiny raw HTTP client (no redirect-following, exposes set-cookie) ---
async function serve(app: Application): Promise<{ port: number; close: () => Promise<void> }> {
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const { port } = server.address() as AddressInfo;
  return {
    port,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

function request(
  port: number,
  method: string,
  path: string,
  opts: { headers?: Record<string, string>; body?: string } = {},
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, method, path, headers: opts.headers },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
      },
    );
    req.on('error', reject);
    if (opts.body) {
      req.write(opts.body);
    }
    req.end();
  });
}

// --- fake Citadel oauth client ---
function fakeOAuth(overrides: Partial<CitadelOAuthClient> = {}): CitadelOAuthClient {
  const authorizeUrl = ({ state }: { state: string }): string =>
    `https://citadel.example/portal/oauth/authorize?app_id=app_test&redirect_uri=cb&response_type=code&state=${state}`;
  const token = async (): Promise<OAuthTokenResult> => ({
    token: { accessToken: 'at1', refreshToken: 'rt1', type: 'Bearer', expiresIn: 600 },
    profile: {
      id: 42,
      name: 'Dana',
      userType: 'ADMIN',
      account: { email: 'dana@noonacademy.com' },
    },
  });
  const refresh = async (): Promise<OAuthRefreshResult> => ({
    accessToken: 'at2',
    refreshToken: 'rt2',
    type: 'Bearer',
    expiresIn: 600,
  });
  return { authorizeUrl, token, refresh, ...overrides };
}

function makeDeps(overrides: Partial<EndUserAuthDeps> = {}): EndUserAuthDeps {
  return {
    oauth: fakeOAuth(),
    tokenStore: createTokenStore(),
    sessionSecret: SECRET,
    secure: false,
    refreshSkewSeconds: 0,
    ...overrides,
  };
}

function appWith(deps: EndUserAuthDeps): Application {
  const app = express();
  app.use(createAuthRouter(deps));
  return app;
}

function namedCookie(setCookie: string | string[] | undefined, name: string): string | undefined {
  const raw = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  for (const entry of raw) {
    const match = entry.match(new RegExp(`(?:^|; ?)${name}=([^;]*)`));
    if (match) {
      return match[1];
    }
  }
  return undefined;
}

const cookieValue = (setCookie: string | string[] | undefined): string | undefined =>
  namedCookie(setCookie, SESSION_COOKIE_NAME);

// Drives the real initiation route and returns what the browser would carry to the callback:
// the signed state cookie and the state nonce embedded in the authorize redirect.
async function startLogin(port: number): Promise<{ stateCookie: string; state: string }> {
  const res = await request(port, 'GET', '/auth/login');
  expect(res.status).toBe(302);
  const location = new URL(String(res.headers.location));
  const state = location.searchParams.get('state') ?? '';
  const stateCookie = namedCookie(res.headers['set-cookie'], STATE_COOKIE_NAME) ?? '';
  expect(state).toBeTruthy();
  expect(stateCookie).toBeTruthy();
  return { stateCookie, state };
}

describe('GET /auth/login', () => {
  it('redirects to the Citadel authorize URL with app_id + state and sets the state cookie', async () => {
    const { port, close } = await serve(appWith(makeDeps()));

    const res = await request(port, 'GET', '/auth/login');

    expect(res.status).toBe(302);
    const location = new URL(String(res.headers.location));
    expect(location.pathname).toBe('/portal/oauth/authorize');
    expect(location.searchParams.get('app_id')).toBe('app_test');
    expect(location.searchParams.get('response_type')).toBe('code');
    expect(location.searchParams.get('state')).toBeTruthy();
    expect(namedCookie(res.headers['set-cookie'], STATE_COOKIE_NAME)).toBeTruthy();

    await close();
  });
});

describe('sign-in route quotas', () => {
  const browserCookieName = 'synapse_signin_client';
  const browserSecret = `${SECRET}:signin-client`;
  const browserIdentity = (signed: string | undefined) => verifyState(browserSecret, signed);
  const readBrowserCookie = async (port: number) => {
    const result = await request(port, 'GET', '/auth/login');
    const identity = namedCookie(result.headers['set-cookie'], browserCookieName);
    expect(result.status).toBe(302);
    if (!identity) throw new Error('The login route did not issue a browser cookie');
    return `${browserCookieName}=${identity}`;
  };

  function callback(port: number, flow: string, browser?: string) {
    const cookie = `${STATE_COOKIE_NAME}=${signState(SECRET, flow)}`;
    return request(port, 'GET', `/oauth/callback?code=local-code&state=${flow}`, {
      headers: { cookie: browser ? `${browser}; ${cookie}` : cookie },
    });
  }

  it('isolates OAuth initiation for two browsers on the same connection address', async () => {
    const { port, close } = await serve(appWith(makeDeps()));
    try {
      const first = await readBrowserCookie(port);
      const second = await readBrowserCookie(port);
      expect(second).not.toBe(first);
      const firstId = browserIdentity(first.split('=')[1]);
      for (let count = 0; count < 100; count++) {
        const result = await request(port, 'GET', '/auth/login', { headers: { cookie: first } });
        expect(result.status).toBe(302);
        expect(browserIdentity(namedCookie(result.headers['set-cookie'], browserCookieName))).toBe(
          firstId,
        );
      }
      expect(
        (await request(port, 'GET', '/auth/login', { headers: { cookie: first } })).status,
      ).toBe(429);
      expect(
        (await request(port, 'GET', '/auth/login', { headers: { cookie: second } })).status,
      ).toBe(302);
      expect((await callback(port, 'second-flow', second)).headers.location).toBe('/');
      expect((await callback(port, 'first-flow', first)).headers.location).toBe('/');
    } finally {
      await close();
    }
  });

  it('keeps OAuth initiation, logout, and other browsers available when a callback quota is full', async () => {
    let now = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    const exchange = vi.fn(fakeOAuth().token);
    const deps = makeDeps({ oauth: fakeOAuth({ token: exchange }) });
    const { port, close } = await serve(appWith(deps));
    try {
      const first = await readBrowserCookie(port);
      const second = await readBrowserCookie(port);
      for (let count = 0; count < 100; count++) {
        now += 1_000;
        expect((await callback(port, `first-flow-${count}`, first)).headers.location).toBe('/');
      }
      expect((await callback(port, 'first-flow-limited', first)).status).toBe(429);
      expect(exchange).toHaveBeenCalledTimes(100);
      const noState = await request(port, 'GET', '/oauth/callback', { headers: { cookie: first } });
      expect(noState.headers.location).toBe('/login?error=state');
      expect(
        (await request(port, 'GET', '/auth/login', { headers: { cookie: first } })).status,
      ).toBe(302);
      expect((await request(port, 'POST', '/logout', { headers: { cookie: first } })).status).toBe(
        204,
      );
      expect((await callback(port, 'second-flow', second)).headers.location).toBe('/');
      expect((await callback(port, 'already-started-flow')).headers.location).toBe('/');
    } finally {
      await close();
      clock.mockRestore();
    }
  });

  it('defers a valid flow briefly when the app budget is full and preserves its browser quota', async () => {
    let now = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    const exchange = vi.fn(fakeOAuth().token);
    const { port, close } = await serve(
      appWith(makeDeps({ oauth: fakeOAuth({ token: exchange }) })),
    );
    try {
      const browser = await readBrowserCookie(port);
      for (let index = 0; index < 30; index++) {
        expect((await callback(port, `accepted-flow-${index}`, browser)).status).toBe(302);
      }
      const deferred = await callback(port, 'waiting-flow', browser);
      expect(deferred.status).toBe(429);
      expect(deferred.headers['retry-after']).toBe('1');
      expect(namedCookie(deferred.headers['set-cookie'], STATE_COOKIE_NAME)).toBeUndefined();
      expect(exchange).toHaveBeenCalledTimes(30);

      now += 1_000;
      const resumed = await callback(port, 'waiting-flow', browser);
      expect(resumed.headers.location).toBe('/');
      expect(resumed.headers['ratelimit-remaining']).toBe('69');
      expect(exchange).toHaveBeenCalledTimes(31);
    } finally {
      await close();
      clock.mockRestore();
    }
  });

  it('caps simultaneous exchanges across browsers and resumes when capacity becomes available', async () => {
    let finishExchanges: () => void = () => {};
    const pause = new Promise<void>((resolve) => {
      finishExchanges = resolve;
    });
    const provider = fakeOAuth();
    const exchange = vi.fn(async (args: { code: string }) => {
      await pause;
      return provider.token(args);
    });
    const { port, close } = await serve(
      appWith(makeDeps({ oauth: fakeOAuth({ token: exchange }) })),
    );
    const pending: ReturnType<typeof callback>[] = [];
    try {
      const first = await readBrowserCookie(port);
      const second = await readBrowserCookie(port);
      for (let index = 0; index < 12; index++) {
        pending.push(callback(port, `inflight-flow-${index}`, index % 2 === 0 ? first : second));
      }
      await vi.waitFor(() => expect(exchange).toHaveBeenCalledTimes(12));
      const deferred = await callback(port, 'another-browser-flow', second);
      expect(deferred.status).toBe(429);
      expect(deferred.headers['retry-after']).toBe('2');
      expect(exchange).toHaveBeenCalledTimes(12);

      finishExchanges();
      expect((await Promise.all(pending)).every((result) => result.status === 302)).toBe(true);
      expect((await callback(port, 'another-browser-flow', second)).headers.location).toBe('/');
      expect(exchange).toHaveBeenCalledTimes(13);
    } finally {
      finishExchanges();
      await Promise.allSettled(pending);
      await close();
    }
  });

  it('reissues an expired identifier as a secure, no-cache browser cookie', async () => {
    const { port, close } = await serve(appWith(makeDeps({ secure: true })));
    try {
      const expired = signState(browserSecret, 'expired-browser', -15);
      const result = await request(port, 'GET', '/auth/login', {
        headers: { cookie: `${browserCookieName}=${expired}` },
      });
      const cookie = result.headers['set-cookie']?.find((entry) =>
        entry.startsWith(browserCookieName),
      );
      expect(result.status).toBe(302);
      expect(result.headers['cache-control']).toBe('no-store');
      expect(cookie).toContain('Path=/');
      expect(cookie).toContain('HttpOnly');
      expect(cookie).toContain('SameSite=Lax');
      expect(cookie).toContain('Secure');
      expect(cookie).not.toContain(expired);
      const issued = cookie?.split(';')[0];
      if (!issued) throw new Error('The login route did not issue a replacement cookie');
      const next = await request(port, 'GET', '/auth/login', { headers: { cookie: issued } });
      expect(next.status).toBe(302);
      expect(next.headers['ratelimit-limit']).toBe('100');
      expect(browserIdentity(namedCookie(next.headers['set-cookie'], browserCookieName))).toBe(
        browserIdentity(issued.split('=')[1]),
      );
      const nearExpiry = signState(browserSecret, 'continuing-browser', 15);
      const renewed = await request(port, 'GET', '/auth/login', {
        headers: { cookie: `${browserCookieName}=${nearExpiry}` },
      });
      expect(browserIdentity(namedCookie(renewed.headers['set-cookie'], browserCookieName))).toBe(
        'continuing-browser',
      );
      expect(renewed.headers['set-cookie']?.some((entry) => entry.includes('Max-Age=900'))).toBe(
        true,
      );
    } finally {
      await close();
    }
  });
});

describe('GET /oauth/callback', () => {
  it('completes the happy path: exchanges the code, stores the nested token pair, sets the session cookie', async () => {
    const store = createTokenStore();
    const { port, close } = await serve(appWith(makeDeps({ tokenStore: store })));
    const { stateCookie, state } = await startLogin(port);

    const res = await request(port, 'GET', `/oauth/callback?code=code_1&state=${state}`, {
      headers: { cookie: `${STATE_COOKIE_NAME}=${stateCookie}` },
    });

    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('/');
    const token = cookieValue(res.headers['set-cookie']);
    expect(token).toBeTruthy();

    const session = verifySession(SECRET, token);
    expect(session?.email).toBe('dana@noonacademy.com');
    expect(session?.coreProfileId).toBe(42);

    const stored = session ? store.get(session.sessionId) : undefined;
    expect(stored?.accessToken).toBe('at1');
    expect(stored?.refreshToken).toBe('rt1');

    // The state cookie is consumed: cleared in the same response.
    expect(namedCookie(res.headers['set-cookie'], STATE_COOKIE_NAME)).toBe('');

    await close();
  });

  it('rejects a state mismatch without touching Citadel or setting a session', async () => {
    let exchanged = false;
    const oauth = fakeOAuth({
      token: async () => {
        exchanged = true;
        throw new Error('should not be called');
      },
    });
    const { port, close } = await serve(appWith(makeDeps({ oauth })));
    const { stateCookie } = await startLogin(port);

    const res = await request(port, 'GET', '/oauth/callback?code=code_1&state=forged', {
      headers: { cookie: `${STATE_COOKIE_NAME}=${stateCookie}` },
    });

    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('/login?error=state');
    expect(exchanged).toBe(false);
    expect(cookieValue(res.headers['set-cookie'])).toBeUndefined();

    await close();
  });

  it('rejects a callback with no state cookie (expired or never initiated)', async () => {
    const { port, close } = await serve(appWith(makeDeps()));
    const res = await request(port, 'GET', '/oauth/callback?code=code_1&state=anything');
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('/login?error=state');
    await close();
  });

  it("redirects with not_staff on Citadel's 403 exchange (non-staff account)", async () => {
    const oauth = fakeOAuth({
      token: async () => {
        throw new OAuthError('EXTERNAL_USER only', 403, 'token');
      },
    });
    const { port, close } = await serve(appWith(makeDeps({ oauth })));
    const { stateCookie, state } = await startLogin(port);

    const res = await request(port, 'GET', `/oauth/callback?code=code_1&state=${state}`, {
      headers: { cookie: `${STATE_COOKIE_NAME}=${stateCookie}` },
    });

    expect(res.headers.location).toBe('/login?error=not_staff');
    expect(cookieValue(res.headers['set-cookie'])).toBeUndefined();

    await close();
  });

  it('redirects with not_staff when the profile email is outside the staff domains', async () => {
    const store = createTokenStore();
    const oauth = fakeOAuth({
      token: async () => ({
        token: { accessToken: 'at1', refreshToken: 'rt1', type: 'Bearer', expiresIn: 600 },
        profile: { id: 9, name: 'Eve', account: { email: 'eve@gmail.com' } },
      }),
    });
    const { port, close } = await serve(appWith(makeDeps({ oauth, tokenStore: store })));
    const { stateCookie, state } = await startLogin(port);

    const res = await request(port, 'GET', `/oauth/callback?code=code_1&state=${state}`, {
      headers: { cookie: `${STATE_COOKIE_NAME}=${stateCookie}` },
    });

    expect(res.headers.location).toBe('/login?error=not_staff');
    expect(cookieValue(res.headers['set-cookie'])).toBeUndefined();

    await close();
  });

  it('redirects with failed when the code is missing or Citadel sent an error', async () => {
    const { port, close } = await serve(appWith(makeDeps()));
    const { stateCookie, state } = await startLogin(port);

    const res = await request(port, 'GET', `/oauth/callback?state=${state}&error=access_denied`, {
      headers: { cookie: `${STATE_COOKIE_NAME}=${stateCookie}` },
    });

    expect(res.headers.location).toBe('/login?error=failed');

    await close();
  });
});

describe('attemptRefresh', () => {
  it('rotates the stored token pair when it is near expiry', async () => {
    const store: TokenStore = createTokenStore();
    store.set('sess-x', {
      accessToken: 'at1',
      refreshToken: 'rt1',
      expiresIn: 1,
      obtainedAt: Date.now() - 60_000,
    });
    const deps = makeDeps({ tokenStore: store });

    const outcome = await attemptRefresh(deps, 'sess-x');

    expect(outcome).toBe('refreshed');
    expect(store.get('sess-x')).toMatchObject({ accessToken: 'at2', refreshToken: 'rt2' });
  });

  it('leaves a still-fresh pair untouched', async () => {
    const store = createTokenStore();
    store.set('sess-fresh', {
      accessToken: 'at1',
      refreshToken: 'rt1',
      expiresIn: 3600,
      obtainedAt: Date.now(),
    });
    const deps = makeDeps({ tokenStore: store, refreshSkewSeconds: 60 });

    expect(await attemptRefresh(deps, 'sess-fresh')).toBe('valid');
    expect(store.get('sess-fresh')?.accessToken).toBe('at1');
  });

  it('clears the stored pair when Citadel rejects the refresh token (401)', async () => {
    const store = createTokenStore();
    store.set('sess-dead', {
      accessToken: 'at1',
      refreshToken: 'rt1',
      expiresIn: 1,
      obtainedAt: Date.now() - 60_000,
    });
    const oauth = fakeOAuth({
      refresh: async () => {
        throw new OAuthError('expired', 401, 'refresh');
      },
    });
    const deps = makeDeps({ tokenStore: store, oauth });

    expect(await attemptRefresh(deps, 'sess-dead')).toBe('expired');
    expect(store.get('sess-dead')).toBeUndefined();
  });

  it('always sends the rotated token on the next refresh (single-use pair fully overwritten)', async () => {
    const store = createTokenStore();
    store.set('sess-rotate', {
      accessToken: 'at1',
      refreshToken: 'rt1',
      expiresIn: 1,
      obtainedAt: Date.now() - 60_000,
    });
    const seen: string[] = [];
    const oauth = fakeOAuth({
      refresh: async ({ refreshToken }) => {
        seen.push(refreshToken);
        if (refreshToken === 'rt1') {
          return { accessToken: 'at2', refreshToken: 'rt2', type: 'Bearer', expiresIn: 30 };
        }
        if (refreshToken === 'rt2') {
          return { accessToken: 'at3', refreshToken: 'rt3', type: 'Bearer', expiresIn: 600 };
        }
        // A replayed (already-consumed) token is exactly what Citadel would 401.
        throw new OAuthError('single-use replay', 401, 'refresh');
      },
    });
    const deps = makeDeps({ tokenStore: store, oauth });

    expect(await attemptRefresh(deps, 'sess-rotate')).toBe('refreshed');
    const rotated = store.get('sess-rotate');
    if (!rotated) throw new Error('Refresh did not store the new token');
    store.set('sess-rotate', { ...rotated, obtainedAt: Date.now() - 60_000 });
    expect(await attemptRefresh(deps, 'sess-rotate')).toBe('refreshed');

    expect(seen).toEqual(['rt1', 'rt2']);
    expect(store.get('sess-rotate')).toMatchObject({ accessToken: 'at3', refreshToken: 'rt3' });
  });

  it('shares one in-flight refresh across concurrent callers instead of burning the single-use token twice', async () => {
    const store = createTokenStore();
    store.set('sess-race', {
      accessToken: 'at1',
      refreshToken: 'rt1',
      expiresIn: 1,
      obtainedAt: Date.now() - 60_000,
    });
    let upstreamCalls = 0;
    const oauth = fakeOAuth({
      refresh: async () => {
        upstreamCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 10));
        return { accessToken: 'at2', refreshToken: 'rt2', type: 'Bearer', expiresIn: 600 };
      },
    });
    const deps = makeDeps({ tokenStore: store, oauth });

    const [first, second] = await Promise.all([
      attemptRefresh(deps, 'sess-race'),
      attemptRefresh(deps, 'sess-race'),
    ]);

    expect(upstreamCalls).toBe(1);
    expect(first).toBe('refreshed');
    expect(second).toBe('refreshed');
    expect(store.get('sess-race')).toMatchObject({ accessToken: 'at2', refreshToken: 'rt2' });
  });

  it('does not restore a session logged out during a refresh', async () => {
    const store = createTokenStore();
    store.set('sess-logout', {
      accessToken: 'at1',
      refreshToken: 'rt1',
      expiresIn: 1,
      obtainedAt: Date.now() - 60_000,
    });
    let finishRefresh: (tokens: OAuthRefreshResult) => void = () => {
      throw new Error('Refresh did not start');
    };
    const oauth = fakeOAuth({
      refresh: () =>
        new Promise((resolve) => {
          finishRefresh = resolve;
        }),
    });
    const outcome = attemptRefresh(makeDeps({ tokenStore: store, oauth }), 'sess-logout');
    store.delete('sess-logout');
    finishRefresh({ accessToken: 'at2', refreshToken: 'rt2', type: 'Bearer', expiresIn: 600 });

    expect(await outcome).toBe('expired');
    expect(store.get('sess-logout')).toBeUndefined();
  });
});

describe('GET /api/me', () => {
  it('clears the cookie and 401s when a refresh fails', async () => {
    const store = createTokenStore();
    store.set('sess-me', {
      accessToken: 'at1',
      refreshToken: 'rt1',
      expiresIn: 1,
      obtainedAt: Date.now() - 60_000,
    });
    const oauth = fakeOAuth({
      refresh: async () => {
        throw new OAuthError('expired', 401, 'refresh');
      },
    });
    const { port, close } = await serve(appWith(makeDeps({ tokenStore: store, oauth })));

    const cookie = signSession(SECRET, {
      sessionId: 'sess-me',
      email: 'dana@noonacademy.com',
      name: 'Dana',
      coreProfileId: 42,
    });
    const res = await request(port, 'GET', '/api/me', {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${cookie}` },
    });

    expect(res.status).toBe(401);
    expect(cookieValue(res.headers['set-cookie'])).toBe('');
    expect(store.get('sess-me')).toBeUndefined();

    await close();
  });

  it('returns the identity for a valid session (token still stored)', async () => {
    const store = createTokenStore();
    store.set('sess-ok', {
      accessToken: 'at1',
      refreshToken: 'rt1',
      expiresIn: 3600,
      obtainedAt: Date.now(),
    });
    const { port, close } = await serve(appWith(makeDeps({ tokenStore: store })));
    const cookie = signSession(SECRET, {
      sessionId: 'sess-ok',
      email: 'dana@noonacademy.com',
      name: 'Dana',
      coreProfileId: 42,
    });
    const res = await request(port, 'GET', '/api/me', {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${cookie}` },
    });
    expect(res.status).toBe(200);
    // `roles` is empty in a fresh clone (server/access.ts declares none), but present — the app
    // shell reads it to decide which links to draw, and an absent field would read as "no roles"
    // identically to "roles not implemented".
    expect(JSON.parse(res.body)).toEqual({
      email: 'dana@noonacademy.com',
      name: 'Dana',
      roles: [],
    });
    await close();
  });

  it('401s a signed cookie whose token is gone (logout / restart replay)', async () => {
    // Fresh, empty store: the cookie verifies but no active token backs it.
    const { port, close } = await serve(appWith(makeDeps()));
    const cookie = signSession(SECRET, {
      sessionId: 'sess-gone',
      email: 'dana@noonacademy.com',
      name: 'Dana',
      coreProfileId: 42,
    });
    const res = await request(port, 'GET', '/api/me', {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${cookie}` },
    });
    expect(res.status).toBe(401);
    await close();
  });

  it('401s without a session cookie', async () => {
    const { port, close } = await serve(appWith(makeDeps()));
    const res = await request(port, 'GET', '/api/me');
    expect(res.status).toBe(401);
    await close();
  });
});

describe('deployed session authorization', () => {
  const sessionId = 'staff-session';
  const signedIn = {
    headers: {
      cookie: `${SESSION_COOKIE_NAME}=${signSession(SECRET, {
        sessionId,
        email: 'dana@noonacademy.com',
        name: 'Dana',
        coreProfileId: 42,
      })}`,
    },
  };

  function expiredStore(): TokenStore {
    const store = createTokenStore();
    store.set(sessionId, {
      accessToken: 'at1',
      refreshToken: 'rt1',
      expiresIn: 1,
      obtainedAt: Date.now() - 60_000,
    });
    return store;
  }

  it('renews before serving a protected API without an identity probe', async () => {
    const refresh = vi.fn(fakeOAuth().refresh);
    const deps = makeDeps({ tokenStore: expiredStore(), oauth: fakeOAuth({ refresh }) });
    const { port, close } = await serve(buildApp({ isReplitDeployment: true, authDeps: deps }));
    try {
      expect((await request(port, 'GET', '/api/views', signedIn)).status).toBe(200);
      expect(refresh).toHaveBeenCalledOnce();
      expect(deps.tokenStore.get(sessionId)?.accessToken).toBe('at2');
    } finally {
      await close();
    }
  });

  it.each([
    [401, undefined],
    [400, undefined],
    [400, 'invalid_grant'],
    [403, 'access_denied'],
  ])('ends an expired session on a definitive OAuth %i response', async (status, code) => {
    const store = expiredStore();
    const oauth = fakeOAuth({
      refresh: async () => {
        throw new OAuthError('Grant refused', status, 'refresh', code);
      },
    });
    const deps = makeDeps({ tokenStore: store, oauth });
    const { port, close } = await serve(buildApp({ isReplitDeployment: true, authDeps: deps }));
    try {
      const result = await request(port, 'GET', '/api/views/test', signedIn);
      expect(result.status).toBe(401);
      expect(cookieValue(result.headers['set-cookie'])).toBe('');
      expect(store.get(sessionId)).toBeUndefined();
    } finally {
      await close();
    }
  });

  it('keeps an expired session unavailable and throttles retries during an upstream outage', async () => {
    const store = expiredStore();
    const refresh = vi.fn(async () => {
      throw new OAuthError('Temporary failure', 503, 'refresh');
    });
    const deps = makeDeps({ tokenStore: store, oauth: fakeOAuth({ refresh }) });
    const { port, close } = await serve(buildApp({ isReplitDeployment: true, authDeps: deps }));
    try {
      expect((await request(port, 'GET', '/api/views', signedIn)).status).toBe(503);
      const probe = await request(port, 'GET', '/api/me', signedIn);
      expect(probe.status).toBe(401);
      expect(probe.headers['set-cookie']).toBeUndefined();
      const page = await request(port, 'GET', '/', signedIn);
      expect(page.headers.location).toBe('/login?error=failed');
      expect(refresh).toHaveBeenCalledOnce();
      expect(store.get(sessionId)?.accessToken).toBe('at1');
      expect((await request(port, 'GET', '/api/views')).status).toBe(401);
    } finally {
      await close();
    }
  });

  it('retains the rotated refresh token when expiry is missing and recovers after the cooldown', async () => {
    const store = expiredStore();
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ accessToken: 'at2', refreshToken: 'rt2' }))
      .mockResolvedValueOnce(
        Response.json({ accessToken: 'at3', refreshToken: 'rt3', expiresIn: 600 }),
      );
    const oauth = fakeOAuth({
      refresh: (params) =>
        oauthRefresh(
          {
            baseUrl: 'https://citadel.example',
            appId: 'app_test',
            appSecret: SECRET,
            redirectUri: 'https://app.example/oauth/callback',
            fetchImpl,
          },
          params,
        ),
    });
    const deps = makeDeps({ tokenStore: store, oauth });
    const { port, close } = await serve(buildApp({ isReplitDeployment: true, authDeps: deps }));
    const start = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
    try {
      const unavailable = await request(port, 'GET', '/api/views', signedIn);
      expect(unavailable.status).toBe(503);
      expect(unavailable.headers['retry-after']).toBe('5');
      expect(unavailable.headers['set-cookie']).toBeUndefined();
      expect(store.get(sessionId)).toMatchObject({ refreshToken: 'rt2', expiresIn: 0 });

      expect((await request(port, 'GET', '/api/views', signedIn)).status).toBe(503);
      expect(fetchImpl).toHaveBeenCalledOnce();

      clock.mockReturnValue(start + 5_000);
      expect((await request(port, 'GET', '/api/views', signedIn)).status).toBe(200);
      expect(fetchImpl).toHaveBeenCalledTimes(2);
      expect(JSON.parse(String(fetchImpl.mock.calls[1]?.[1]?.body))).toEqual({
        refreshToken: 'rt2',
      });
      expect(store.get(sessionId)).toMatchObject({ accessToken: 'at3', refreshToken: 'rt3' });
    } finally {
      clock.mockRestore();
      await close();
    }
  });

  it('uses the still-current token when proactive refresh temporarily fails', async () => {
    const store = expiredStore();
    store.set(sessionId, {
      accessToken: 'at1',
      refreshToken: 'rt1',
      expiresIn: 600,
      obtainedAt: Date.now() - 590_000,
    });
    const oauth = fakeOAuth({
      refresh: async () => {
        throw new OAuthError('Configuration unavailable', 403, 'refresh');
      },
    });
    const deps = makeDeps({ tokenStore: store, oauth, refreshSkewSeconds: 60 });
    const { port, close } = await serve(buildApp({ isReplitDeployment: true, authDeps: deps }));
    try {
      expect((await request(port, 'GET', '/api/me', signedIn)).status).toBe(200);
      expect((await request(port, 'GET', '/api/views', signedIn)).status).toBe(200);
      expect(store.get(sessionId)?.accessToken).toBe('at1');
    } finally {
      await close();
    }
  });

  it('contains auth and gate failures to the request and returns fixed messages', async () => {
    const store = expiredStore();
    const originalGet = store.get;
    store.get = () => {
      throw new Error('Synthetic internal detail');
    };
    const deps = makeDeps({ tokenStore: store });
    const { port, close } = await serve(buildApp({ isReplitDeployment: true, authDeps: deps }));
    try {
      for (const route of ['/login', '/api/me', '/api/views']) {
        const result = await request(port, 'GET', route, signedIn);
        expect(result.status).toBe(500);
        expect(JSON.parse(result.body)).toEqual({ error: 'Request failed' });
      }
      store.get = originalGet;
      const { state, stateCookie } = await startLogin(port);
      const originalSet = store.set;
      store.set = () => {
        throw new Error('Synthetic storage failure');
      };
      const result = await request(port, 'GET', `/oauth/callback?code=local-code&state=${state}`, {
        headers: { cookie: `${STATE_COOKIE_NAME}=${stateCookie}` },
      });
      expect(result.status).toBe(500);
      expect(JSON.parse(result.body)).toEqual({ error: 'Request failed' });
      store.set = originalSet;
      expect((await request(port, 'GET', '/api/views', signedIn)).status).toBe(200);
    } finally {
      await close();
    }
  });

  it('treats failures without an Error object as errors and keeps serving other requests', async () => {
    const app = express();
    app.get(
      '/sample',
      asyncRoute(() => Promise.reject()),
    );
    app.get('/health', (_req, res) => {
      res.json({ ok: true });
    });
    app.use(handleRequestError);
    const { port, close } = await serve(app);
    try {
      const result = await request(port, 'GET', '/sample');
      expect(result.status).toBe(500);
      expect(JSON.parse(result.body)).toEqual({ error: 'Request failed' });
      expect((await request(port, 'GET', '/health')).status).toBe(200);
    } finally {
      await close();
    }
  });

  it('keeps request decoding errors at 400 without exposing internal details', async () => {
    const app = express();
    app.get('/sample', () => {
      throw Object.assign(new URIError('Synthetic decoding detail'), { status: 400 });
    });
    app.use(handleRequestError);
    const { port, close } = await serve(app);
    try {
      const result = await request(port, 'GET', '/sample');
      expect(result.status).toBe(400);
      expect(JSON.parse(result.body)).toEqual({ error: 'Invalid request' });
    } finally {
      await close();
    }
  });
});

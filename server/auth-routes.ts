import { createHash, randomUUID } from 'node:crypto';
import express, { type Application, type Request, type RequestHandler, type Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { rolesFor } from './access.js';
import {
  type EndUserSession,
  readCookie,
  SESSION_COOKIE_NAME,
  STATE_COOKIE_NAME,
  STATE_TTL_SECONDS,
  sessionCookieOptions,
  signSession,
  signState,
  verifySession,
  verifyState,
} from './endUserSession.js';
import {
  type CitadelOAuthClient,
  type CitadelProfile,
  createCitadelOAuthClient,
  OAuthError,
} from './oauth.js';
import { asyncRoute } from './request-errors.js';
import { type StoredTokens, type TokenStore, tokenStore } from './tokenStore.js';

// Attaches the verified session to the request for downstream handlers. The Express namespace is
// how @types/express expects Request to be augmented.
declare global {
  namespace Express {
    interface Request {
      noonUser?: EndUserSession;
    }
  }
}

const DEFAULT_REFRESH_SKEW_SECONDS = 60;
const REFRESH_RETRY_DELAY_MS = 5_000;
const SIGN_IN_WINDOW_SECONDS = 15 * 60;
const SIGN_IN_CLIENT_COOKIE = 'synapse_signin_client';
const TOKEN_EXCHANGE_CAPACITY = 30;
const TOKEN_EXCHANGE_REFILL_MS = 1_000;
const TOKEN_EXCHANGE_CONCURRENCY = 12;

type TokenExchangeReservation = { release: () => void } | { retryAfterSeconds: number };

function createTokenExchangeBudget(): () => TokenExchangeReservation {
  let available = TOKEN_EXCHANGE_CAPACITY;
  let active = 0;
  let lastRefillAt = performance.now();

  return () => {
    const now = performance.now();
    available = Math.min(
      TOKEN_EXCHANGE_CAPACITY,
      available + (now - lastRefillAt) / TOKEN_EXCHANGE_REFILL_MS,
    );
    lastRefillAt = now;
    if (active >= TOKEN_EXCHANGE_CONCURRENCY) return { retryAfterSeconds: 2 };
    if (available < 1) return { retryAfterSeconds: 1 };
    available -= 1;
    active += 1;
    return {
      release: () => {
        active -= 1;
      },
    };
  };
}

// Login-failure codes the callback redirects to /login with. LoginScreen owns the user-facing
// copy; only these fixed codes ever appear in the query string (nothing user-controlled).
export type LoginErrorCode = 'not_staff' | 'state' | 'failed';

// App-side defense-in-depth on top of Citadel's own staff filter (which is by userType, not
// domain — see filterStaffPortalProfiles in noon-citadel). Per INTEGRATE.md §5.5. `non.sa` is a
// real Noon domain, not a typo.
const STAFF_EMAIL_DOMAINS = ['noonacademy.com', 'noon.edu.sa', 'non.sa'];

export function isStaffEmail(email: string): boolean {
  const lower = email.toLowerCase();
  return STAFF_EMAIL_DOMAINS.some((domain) => lower.endsWith(`@${domain}`));
}

export interface EndUserAuthDeps {
  oauth: CitadelOAuthClient;
  tokenStore: TokenStore;
  sessionSecret: string;
  // Set the cookie's Secure flag (true only over HTTPS / in a deployment).
  secure: boolean;
  // Refresh the Citadel token this many seconds before it actually expires.
  refreshSkewSeconds?: number;
}

// Identity for the cookie, from the token exchange's single profile object — Citadel resolves the
// staff profile server-side, so there's no profile picking left to do here. Null (no usable email)
// is treated as not-staff by the callback.
function deriveIdentity(profile: CitadelProfile | null): {
  email: string;
  name: string;
  coreProfileId: number | null;
} | null {
  const email = profile?.email ?? profile?.account?.email;
  if (!profile || !email) {
    return null;
  }
  return {
    email,
    name: profile.name ?? email,
    coreProfileId: profile.id ?? null,
  };
}

export type RefreshOutcome = 'valid' | 'refreshed' | 'expired' | 'error';

// Citadel refresh tokens are single-use, so two concurrent refreshes for the same session are not
// just wasteful — the loser's 401 would wrongly kill the session. Concurrent callers share one
// in-flight refresh per (store, session) instead. Keyed weakly by store so test stores don't leak.
const inflightRefreshes = new WeakMap<TokenStore, Map<string, Promise<RefreshOutcome>>>();
const retryAfter = new WeakMap<StoredTokens, number>();

function tokenExpiresAt(tokens: StoredTokens | undefined): number {
  if (!tokens || !Number.isFinite(tokens.expiresIn) || tokens.expiresIn <= 0) return 0;
  const expiry = tokens.obtainedAt + tokens.expiresIn * 1000;
  return Number.isSafeInteger(expiry) ? expiry : 0;
}

// Rotates the stored Citadel token pair when it's within the skew window of expiry. Returns:
//   'valid'     — still fresh, no call made
//   'refreshed' — rotated successfully, tokenStore updated
//   'expired'   — Citadel refused the grant or the session was ended; re-auth needed
//   'error'     — retry later; an unusable rotation retains its new refresh token
export function attemptRefresh(
  deps: Pick<EndUserAuthDeps, 'oauth' | 'tokenStore' | 'refreshSkewSeconds'>,
  sessionId: string,
): Promise<RefreshOutcome> {
  let perStore = inflightRefreshes.get(deps.tokenStore);
  if (!perStore) {
    perStore = new Map();
    inflightRefreshes.set(deps.tokenStore, perStore);
  }
  const inflight = perStore.get(sessionId);
  if (inflight) {
    return inflight;
  }
  const run = doAttemptRefresh(deps, sessionId).finally(() => perStore.delete(sessionId));
  perStore.set(sessionId, run);
  return run;
}

async function doAttemptRefresh(
  deps: Pick<EndUserAuthDeps, 'oauth' | 'tokenStore' | 'refreshSkewSeconds'>,
  sessionId: string,
): Promise<RefreshOutcome> {
  const stored = deps.tokenStore.get(sessionId);
  if (!stored) {
    // No stored token means the session is no longer active (logged out, or dropped on restart).
    return 'expired';
  }
  const skewSeconds = Math.min(
    deps.refreshSkewSeconds ?? DEFAULT_REFRESH_SKEW_SECONDS,
    stored.expiresIn / 2,
  );
  if (Date.now() < tokenExpiresAt(stored) - skewSeconds * 1000) {
    return 'valid';
  }
  if (Date.now() < (retryAfter.get(stored) ?? 0)) return 'error';
  try {
    const next = await deps.oauth.refresh({ refreshToken: stored.refreshToken });
    // Logout can run while OAuth is in flight. Do not restore a deleted session.
    if (deps.tokenStore.get(sessionId) !== stored) return 'expired';
    const rotated = {
      accessToken: next.accessToken,
      refreshToken: next.refreshToken,
      expiresIn: next.expiresIn,
      obtainedAt: Date.now(),
    };
    if (tokenExpiresAt(rotated) === 0) {
      // A successful rotation consumed the previous refresh token even when the new access
      // lifetime is unusable. Keep the successor for retry while denying session access.
      rotated.expiresIn = 0;
      deps.tokenStore.set(sessionId, rotated);
      retryAfter.set(rotated, rotated.obtainedAt + REFRESH_RETRY_DELAY_MS);
      console.warn('[synapse] session refresh response missing usable expiry');
      return 'error';
    }
    deps.tokenStore.set(sessionId, rotated);
    return 'refreshed';
  } catch (err) {
    if (deps.tokenStore.get(sessionId) !== stored) return 'expired';
    if (
      err instanceof OAuthError &&
      (err.status === 400 ||
        err.status === 401 ||
        err.code === 'invalid_grant' ||
        err.code === 'access_denied')
    ) {
      deps.tokenStore.delete(sessionId);
      return 'expired';
    }
    console.warn('[synapse] session refresh unavailable', {
      status: err instanceof OAuthError ? err.status : undefined,
    });
    retryAfter.set(stored, Date.now() + REFRESH_RETRY_DELAY_MS);
    return 'error';
  }
}

function clearSessionCookie(res: express.Response, secure: boolean): void {
  res.clearCookie(SESSION_COOKIE_NAME, { path: '/', httpOnly: true, secure, sameSite: 'lax' });
}

function sessionFromRequest(req: Request, secret: string): EndUserSession | null {
  return verifySession(secret, readCookie(req.headers.cookie, SESSION_COOKIE_NAME));
}

// A session only counts as active while its Citadel tokens are still in the store. Logout deletes
// them, and the in-memory store is empty after a restart — so a signed cookie alone no longer
// authorises, which closes the logout / restart replay window.
type SessionCheck =
  | { status: 'active'; session: EndUserSession }
  | { status: 'signed-out' | 'expired' | 'unavailable' };

async function activeSessionFromRequest(
  req: Request,
  deps: EndUserAuthDeps,
  refreshEarly = false,
): Promise<SessionCheck> {
  const session = sessionFromRequest(req, deps.sessionSecret);
  if (!session) return { status: 'signed-out' };
  const stored = deps.tokenStore.get(session.sessionId);
  if (!stored) return { status: 'signed-out' };
  if (!refreshEarly && Date.now() < tokenExpiresAt(stored)) return { status: 'active', session };

  const outcome = await attemptRefresh(deps, session.sessionId);
  const current = deps.tokenStore.get(session.sessionId);
  if (outcome === 'expired' || !current || !sessionFromRequest(req, deps.sessionSecret)) {
    return { status: 'expired' };
  }
  return Date.now() < tokenExpiresAt(current)
    ? { status: 'active', session }
    : { status: 'unavailable' };
}

export function createAuthRouter(deps: EndUserAuthDeps): Router {
  const router = express.Router();
  const reserveTokenExchange = createTokenExchangeBudget();

  const browserKey = `${deps.sessionSecret}:signin-client`;
  const browserId = (req: Request) =>
    verifyState(browserKey, readCookie(req.headers.cookie, SIGN_IN_CLIENT_COOKIE));
  const callbackState = (req: Request) => {
    const expected = verifyState(
      deps.sessionSecret,
      readCookie(req.headers.cookie, STATE_COOKIE_NAME),
    );
    return expected && req.query.state === expected ? expected : null;
  };
  const callbackHasCode = (req: Request) =>
    typeof req.query.code === 'string' &&
    req.query.code !== '' &&
    typeof req.query.error !== 'string';
  const limitOptions = {
    windowMs: SIGN_IN_WINDOW_SECONDS * 1000,
    limit: 100,
    standardHeaders: true as const,
    legacyHeaders: false,
  };
  // Replit's proxy address is shared. Charge only this browser's signed identifier or a verified
  // in-progress OAuth flow, never an untrusted forwarded address or someone else's budget.
  const loginLimiter = rateLimit({
    ...limitOptions,
    skip: (req) => !browserId(req),
    keyGenerator: (req) => `browser:${browserId(req)}`,
  });
  const callbackLimiter = rateLimit({
    ...limitOptions,
    skip: (req) => !callbackState(req) || !callbackHasCode(req),
    skipFailedRequests: true,
    requestWasSuccessful: (_req, res) => res.locals.oauthExchangeDeferred !== true,
    keyGenerator: (req) => {
      const client = browserId(req);
      if (client) return `browser:${client}`;
      const flow = createHash('sha256')
        .update(callbackState(req) ?? '')
        .digest('hex');
      return `flow:${flow}`;
    },
  });
  const noCache: RequestHandler = (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  };

  // The login screen is part of the SPA. If the visitor is already signed in there's nothing to
  // show, so bounce to the app; otherwise fall through to the SPA catch-all (the gate allowlists
  // /login so this doesn't loop).
  router.get(
    '/login',
    asyncRoute(async (req, res, next) => {
      const auth = await activeSessionFromRequest(req, deps);
      if (auth.status === 'active') {
        res.redirect(302, '/');
        return;
      }
      if (auth.status === 'expired') clearSessionCookie(res, deps.secure);
      next();
    }),
  );

  // Starts the authorization-code flow: mint a CSRF state nonce, park it in a short-lived signed
  // cookie, and send the browser to Citadel's authorize page. Plain navigation — no XHR, no script.
  router.get('/auth/login', noCache, loginLimiter, (req, res) => {
    const state = randomUUID();
    const cookieOptions = {
      httpOnly: true,
      secure: deps.secure,
      sameSite: 'lax' as const,
      path: '/',
    };
    // Keep the same browser budget when extending its identity through this new flow.
    res.cookie(
      SIGN_IN_CLIENT_COOKIE,
      signState(browserKey, browserId(req) ?? randomUUID(), SIGN_IN_WINDOW_SECONDS),
      {
        ...cookieOptions,
        maxAge: SIGN_IN_WINDOW_SECONDS * 1000,
      },
    );
    res.cookie(STATE_COOKIE_NAME, signState(deps.sessionSecret, state), {
      ...cookieOptions,
      maxAge: STATE_TTL_SECONDS * 1000,
    });
    res.redirect(302, deps.oauth.authorizeUrl({ state }));
  });

  // The app shell probes proactively. The access gate also checks expiry on protected requests.
  router.get(
    '/api/me',
    asyncRoute(async (req, res) => {
      const auth = await activeSessionFromRequest(req, deps, true);
      if (auth.status === 'signed-out') {
        res.status(401).json({ error: 'Not signed in' });
        return;
      }
      if (auth.status === 'expired') {
        clearSessionCookie(res, deps.secure);
        res.status(401).json({ error: 'Session expired' });
        return;
      }
      if (auth.status !== 'active') {
        // Existing app shells use 401 to show sign-in. Keep the cookie so a later request can retry.
        res.setHeader('Retry-After', String(REFRESH_RETRY_DELAY_MS / 1000));
        res.status(401).json({ error: 'Could not verify session' });
        return;
      }
      // Roles ride along so the app shell can hide links the viewer can't use. Presentation only —
      // every actual data load is re-checked server-side in /api/views/:name (see server/access.ts).
      const { session } = auth;
      res.json({ email: session.email, name: session.name, roles: rolesFor(session.email) });
    }),
  );

  // Citadel sends the browser back here with ?code=&state=. This is a top-level GET navigation,
  // so success lands on the app and a failed login redirects to a fixed error screen.
  // A temporarily deferred exchange can retry while the same state is valid. The code is exchanged server-to-server (HMAC),
  // tokens go in the tokenStore, and the identity cookie carries no Citadel token — same split as
  // before the migration.
  router.get(
    '/oauth/callback',
    noCache,
    callbackLimiter,
    asyncRoute(async (req, res) => {
      const fail = (code: LoginErrorCode): void => {
        res.redirect(302, `/login?error=${code}`);
      };
      const state = callbackState(req);
      const clearStateCookie = () =>
        res.clearCookie(STATE_COOKIE_NAME, {
          path: '/',
          httpOnly: true,
          secure: deps.secure,
          sameSite: 'lax',
        });
      if (!state || !callbackHasCode(req)) {
        clearStateCookie();
        fail(state ? 'failed' : 'state');
        return;
      }
      const reservation = reserveTokenExchange();
      if ('retryAfterSeconds' in reservation) {
        res.locals.oauthExchangeDeferred = true;
        res.setHeader('Retry-After', String(reservation.retryAfterSeconds));
        res.status(429).send('Sign-in is busy. Try again shortly.');
        return;
      }
      clearStateCookie();
      const code = typeof req.query.code === 'string' ? req.query.code : '';

      let tokenResult: Awaited<ReturnType<CitadelOAuthClient['token']>>;
      try {
        tokenResult = await deps.oauth.token({ code });
      } catch (err) {
        // Citadel 403s the exchange for non-staff accounts; everything else is a generic failure.
        fail(err instanceof OAuthError && err.status === 403 ? 'not_staff' : 'failed');
        return;
      } finally {
        reservation.release();
      }

      const identity = deriveIdentity(tokenResult.profile);
      if (!identity || !isStaffEmail(identity.email)) {
        fail('not_staff');
        return;
      }
      const { accessToken, refreshToken, expiresIn } = tokenResult.token;
      const tokens = { accessToken, refreshToken, expiresIn, obtainedAt: Date.now() };
      if (tokenExpiresAt(tokens) === 0) {
        fail('failed');
        return;
      }

      const sessionId = randomUUID();
      deps.tokenStore.set(sessionId, tokens);
      const token = signSession(deps.sessionSecret, { sessionId, ...identity });
      res.cookie(SESSION_COOKIE_NAME, token, sessionCookieOptions(deps.secure));
      res.redirect(302, '/');
    }),
  );

  router.post('/logout', (req, res) => {
    const session = sessionFromRequest(req, deps.sessionSecret);
    if (session) {
      deps.tokenStore.delete(session.sessionId);
    }
    clearSessionCookie(res, deps.secure);
    res.status(204).end();
  });

  return router;
}

const STATIC_ASSET =
  /\.(?:js|mjs|css|map|svg|png|jpe?g|gif|ico|webp|woff2?|ttf|eot|json|txt|wasm)$/i;

// Requests that must reach through the gate unauthenticated so the login screen can load and sign in.
function isAllowlisted(req: Request): boolean {
  // Lower case, because Express routes match without regard to case: `/API/x.json` reaches the
  // same handler as `/api/x.json` and must not pass as a static asset.
  const path = req.path.toLowerCase();
  if (req.method === 'GET' && path === '/login') {
    return true;
  }
  // Kept open for uptime checks that predate PUBLIC_ROUTES; it is not an /api path.
  if ((req.method === 'GET' || req.method === 'HEAD') && path === '/health') {
    return true;
  }
  // The SPA bundle (login + app share one build) and other static assets. Exclude API paths so a
  // future protected route ending in .json/.txt/.map can't slip through the gate unauthenticated.
  if (
    req.method === 'GET' &&
    path !== '/api' &&
    !path.startsWith('/api/') &&
    !path.startsWith('/__synapse') &&
    STATIC_ASSET.test(path)
  ) {
    return true;
  }
  return false;
}

// The gate. A valid cookie attaches req.noonUser and continues; otherwise a page navigation is
// redirected to /login and an API/XHR call gets a 401 JSON. Auth-router paths (/auth/login,
// /oauth/callback, /logout, /api/me) are handled before this runs, so they never reach it.
export function createRequireEndUser(deps: EndUserAuthDeps): RequestHandler {
  return asyncRoute(async (req, res, next) => {
    if (isAllowlisted(req)) {
      next();
      return;
    }
    const auth = await activeSessionFromRequest(req, deps);
    if (auth.status === 'active') {
      req.noonUser = auth.session;
      next();
      return;
    }
    if (auth.status === 'expired') clearSessionCookie(res, deps.secure);
    const path = req.path.toLowerCase();
    if (path === '/api' || path.startsWith('/api/') || req.method !== 'GET') {
      res.setHeader('x-synapse-gate', 'denied');
      if (auth.status === 'unavailable') {
        res.setHeader('Retry-After', String(REFRESH_RETRY_DELAY_MS / 1000));
        res.status(503).json({ error: 'Could not verify session' });
        return;
      }
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    res.redirect(302, auth.status === 'unavailable' ? '/login?error=failed' : '/login');
  });
}

// Mounts the whole end-user auth surface on the app: the auth router first (so its routes are
// handled unauthenticated), then the gate (which guards everything registered after this call —
// /api/views and the SPA catch-all).
export function installEndUserAuth(app: Application, deps: EndUserAuthDeps): void {
  app.use(createAuthRouter(deps));
  app.use(createRequireEndUser(deps));
}

export interface EndUserAuthConfig {
  baseUrl: string;
  appId: string | null;
  appSecret: string | null;
  redirectUri: string | null;
  sessionSecret: string | null;
  secure: boolean;
}

// Builds the deps from resolved config, using the process-wide tokenStore. Returns null when any
// required secret is missing so the caller can leave auth unmounted and surface the config error
// (matching synapse.ts's "surface, don't throw" pattern).
export function buildEndUserAuthDeps(config: EndUserAuthConfig): EndUserAuthDeps | null {
  if (!config.appId || !config.appSecret || !config.redirectUri || !config.sessionSecret) {
    return null;
  }
  return {
    oauth: createCitadelOAuthClient({
      baseUrl: config.baseUrl,
      appId: config.appId,
      appSecret: config.appSecret,
      redirectUri: config.redirectUri,
    }),
    tokenStore,
    sessionSecret: config.sessionSecret,
    secure: config.secure,
  };
}

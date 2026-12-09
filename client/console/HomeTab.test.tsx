// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildKickoffPrompt,
  buildKitUpdateMessage,
  buildStaleReadsMessage,
  HomeTab,
} from './HomeTab';
import type { VerifyState } from './useVerify';

const READY_OVERVIEW = {
  appId: 'app_demo',
  baseUrl: 'https://citadel.example',
  configured: true,
  configError: null,
  connection: { ok: true, detail: 'Last publish accepted — citadel.example is reachable.' },
};

const ALL_SET_SETUP = {
  secrets: [
    { name: 'SYNAPSE_APP_ID', set: true, required: true, scope: 'run' },
    { name: 'SYNAPSE_APP_SECRET', set: true, required: true, scope: 'run' },
    { name: 'SYNAPSE_BASE_URL', set: false, required: false, scope: 'run' },
    { name: 'APP_OAUTH_REDIRECT_URI', set: true, required: true, scope: 'deploy' },
    { name: 'APP_SESSION_SECRET', set: true, required: true, scope: 'deploy' },
  ],
  spec: { exists: true, filled: true },
  deploy: { ready: true, missing: [] },
};

// The common real-world state: connected and building, nothing deployed yet.
const DEPLOY_NOT_READY_SETUP = {
  ...ALL_SET_SETUP,
  secrets: ALL_SET_SETUP.secrets.map((s) => (s.scope === 'deploy' ? { ...s, set: false } : s)),
  deploy: { ready: false, missing: ['APP_OAUTH_REDIRECT_URI', 'APP_SESSION_SECRET'] },
};

const GREEN_VERIFY: VerifyState = {
  status: 'ready',
  data: { ok: true, steps: [{ name: 'typecheck', status: 'pass', durationMs: 900, output: '' }] },
};

// Up to date is the default — the kit notice only appears when a test opts in via overrides.
const UP_TO_DATE_KIT = { local: '2026.07.16', latest: '2026.07.16', updateAvailable: false };

function stubFetch(
  overrides: { overview?: unknown; setup?: unknown; kit?: unknown; registry?: unknown } = {},
): void {
  const payload = (url: string): unknown => {
    if (url.endsWith('/__synapse/overview')) return overrides.overview ?? READY_OVERVIEW;
    if (url.endsWith('/__synapse/setup')) return overrides.setup ?? ALL_SET_SETUP;
    if (url.endsWith('/__synapse/kit')) return overrides.kit ?? UP_TO_DATE_KIT;
    if (url.endsWith('/__synapse/registry/status')) return overrides.registry ?? {};
    if (url.endsWith('/__synapse/reads')) {
      return [{ name: 'courses-by-type', title: 'Active courses by type', description: 'd' }];
    }
    if (url.endsWith('/__synapse/catalog')) return { total: 5 };
    return {};
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => ({
      ok: true,
      headers: { get: () => 'application/json' },
      json: async () => payload(url),
    })),
  );
}

describe('<HomeTab />', () => {
  beforeEach(() => stubFetch());
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('leads with the question and a single obvious primary action', async () => {
    const onNavigate = vi.fn();
    render(<HomeTab onNavigate={onNavigate} verify={GREEN_VERIFY} />);

    expect(screen.getByText('What do you want to build?')).toBeTruthy();
    fireEvent.click(screen.getByText('Get Noon data into my app'));
    expect(onNavigate).toHaveBeenCalledWith('get-data');
  });

  it('shows four Done checks when everything is green', async () => {
    render(<HomeTab onNavigate={vi.fn()} verify={GREEN_VERIFY} />);
    await waitFor(() => expect(screen.getAllByText('Done')).toHaveLength(4));
    expect(
      screen.getByText('Secret scan, typecheck, lint, tests, and theme tokens are all green.'),
    ).toBeTruthy();
  });

  it('goes red on a missing required secret, by NAME only, with the Secrets-pane fix', async () => {
    stubFetch({
      setup: {
        ...ALL_SET_SETUP,
        secrets: ALL_SET_SETUP.secrets.map((s) =>
          s.name === 'SYNAPSE_APP_SECRET' ? { ...s, set: false } : s,
        ),
      },
    });
    render(<HomeTab onNavigate={vi.fn()} verify={GREEN_VERIFY} />);

    expect(await screen.findByText('SYNAPSE_APP_SECRET — missing')).toBeTruthy();
    expect(screen.getByText(/Add the missing key/)).toBeTruthy();
    // The portal pointer comes from the overview's base URL.
    expect(screen.getByText('https://citadel.example/portal/replit-apps').className).toContain(
      'break-all',
    );
  });

  it('marks the optional base URL as default, not missing', async () => {
    render(<HomeTab onNavigate={vi.fn()} verify={GREEN_VERIFY} />);
    expect(await screen.findByText('SYNAPSE_BASE_URL — default')).toBeTruthy();
    expect(screen.queryByText('SYNAPSE_BASE_URL — missing')).toBeNull();
  });

  it('names the deploy-only values, and does NOT turn the run checklist red', async () => {
    stubFetch({ setup: DEPLOY_NOT_READY_SETUP });
    render(<HomeTab onNavigate={vi.fn()} verify={GREEN_VERIFY} />);

    // The notice says what's missing, by name, and what happens if you deploy without it.
    expect(await screen.findByText("Before you deploy: sign-in isn't configured yet")).toBeTruthy();
    expect(screen.getByText('APP_OAUTH_REDIRECT_URI — not set')).toBeTruthy();
    expect(screen.getByText('APP_SESSION_SECRET — not set')).toBeTruthy();
    expect(screen.getByText('openssl rand -hex 32')).toBeTruthy();
    expect(screen.getByText('https://<your-app>.replit.app/oauth/callback').className).toContain(
      'break-all',
    );
    // The portal step, pointed at the Citadel this app is actually connected to.
    expect(screen.getByText('https://citadel.example/portal/replit-apps').className).toContain(
      'break-all',
    );

    // ...and the four checks stay green: a workspace that hasn't deployed isn't broken.
    await waitFor(() => expect(screen.getAllByText('Done')).toHaveLength(4));
    expect(screen.queryByText('APP_SESSION_SECRET — missing')).toBeNull();
  });

  it('points at check 1 for the shared keys instead of pilling them twice', async () => {
    stubFetch({
      setup: {
        ...DEPLOY_NOT_READY_SETUP,
        secrets: DEPLOY_NOT_READY_SETUP.secrets.map((s) =>
          s.name === 'SYNAPSE_APP_SECRET' ? { ...s, set: false } : s,
        ),
        deploy: {
          ready: false,
          missing: ['SYNAPSE_APP_SECRET', 'APP_OAUTH_REDIRECT_URI', 'APP_SESSION_SECRET'],
        },
      },
    });
    render(<HomeTab onNavigate={vi.fn()} verify={GREEN_VERIFY} />);

    // Check 1 owns the SYNAPSE_* pair, so the notice mentions it in prose and pills only its own.
    expect(await screen.findByText(/signs its Citadel calls with the same keys/)).toBeTruthy();
    expect(screen.queryByText('SYNAPSE_APP_SECRET — not set')).toBeNull();
    expect(screen.getByText('APP_SESSION_SECRET — not set')).toBeTruthy();
    // ...and check 1 is red on its own account.
    expect(screen.getByText('SYNAPSE_APP_SECRET — missing')).toBeTruthy();
  });

  it('drops the deploy notice once sign-in is configured', async () => {
    render(<HomeTab onNavigate={vi.fn()} verify={GREEN_VERIFY} />);
    await waitFor(() => expect(screen.getAllByText('Done')).toHaveLength(4));
    expect(screen.queryByText("Before you deploy: sign-in isn't configured yet")).toBeNull();
  });

  it('renders no deploy notice for an older server that reports no deploy state', async () => {
    const { deploy: _omitted, ...withoutDeploy } = ALL_SET_SETUP;
    stubFetch({ setup: withoutDeploy });
    render(<HomeTab onNavigate={vi.fn()} verify={GREEN_VERIFY} />);
    await waitFor(() => expect(screen.getAllByText('Done')).toHaveLength(4));
    expect(screen.queryByText("Before you deploy: sign-in isn't configured yet")).toBeNull();
  });

  it('treats a scope-less secret (older server) as a run secret, not an unknown one', async () => {
    stubFetch({
      setup: {
        spec: { exists: true, filled: true },
        secrets: [
          { name: 'SYNAPSE_APP_ID', set: true, required: true },
          { name: 'SYNAPSE_APP_SECRET', set: false, required: true },
          { name: 'SYNAPSE_BASE_URL', set: false, required: false },
        ],
      },
    });
    render(<HomeTab onNavigate={vi.fn()} verify={GREEN_VERIFY} />);

    // Check 1 still pills every secret and still goes red — a payload predating `scope` must not
    // quietly empty the checklist row it feeds.
    expect(await screen.findByText('SYNAPSE_APP_SECRET — missing')).toBeTruthy();
    expect(screen.getByText('SYNAPSE_BASE_URL — default')).toBeTruthy();
    expect(screen.getByText('1 key missing.')).toBeTruthy();
  });

  it('goes red when not connected, with the press-Run / error-report fix', async () => {
    stubFetch({
      overview: {
        ...READY_OVERVIEW,
        connection: { ok: false, detail: 'Last publish failed: 401.' },
      },
    });
    render(<HomeTab onNavigate={vi.fn()} verify={GREEN_VERIFY} />);

    expect(await screen.findByText('Last publish failed: 401.')).toBeTruthy();
    expect(screen.getByText(/synapse-error-report/)).toBeTruthy();
  });

  it('on rejected keys, points at the portal instead of telling the builder to re-run', async () => {
    stubFetch({
      overview: {
        ...READY_OVERVIEW,
        connection: {
          ok: false,
          detail: "citadel.example didn't accept this app's keys (publishEvent failed: 401).",
          reason: 'credentials',
        },
      },
    });
    const { container } = render(<HomeTab onNavigate={vi.fn()} verify={GREEN_VERIFY} />);

    expect(await screen.findByText(/didn't accept this app's keys/)).toBeTruthy();
    expect(screen.getByText(/re-running won't change that/)).toBeTruthy();
    expect(screen.getByText(`${READY_OVERVIEW.baseUrl}/portal/replit-apps`).className).toContain(
      'break-all',
    );
    expect(screen.getByText(READY_OVERVIEW.appId).className).toContain('break-all');
    // The retry advice is split across nodes (`Press <strong>Run</strong> again…`), which
    // getByText/queryByText never match as one string — so check the whole rendered text.
    expect(container.textContent).not.toMatch(/Run again to retry/);
  });

  it('keeps the press-Run fix when the failure has no reason (transient, or an older server)', async () => {
    stubFetch({
      overview: { ...READY_OVERVIEW, connection: { ok: false, detail: 'Last publish failed.' } },
    });
    const { container } = render(<HomeTab onNavigate={vi.fn()} verify={GREEN_VERIFY} />);

    expect(await screen.findByText('Last publish failed.')).toBeTruthy();
    // Proves the negative assertion above can actually see this sentence.
    expect(container.textContent).toMatch(/Run again to retry/);
  });

  it('goes red on an unfilled SPEC.md and points at the kickoff prompt', async () => {
    stubFetch({ setup: { ...ALL_SET_SETUP, spec: { exists: true, filled: false } } });
    render(<HomeTab onNavigate={vi.fn()} verify={GREEN_VERIFY} />);

    expect(await screen.findByText('SPEC.md is still the empty template.')).toBeTruthy();
    expect(
      screen.getByText('Ask your agent to interview you — copy the kickoff prompt below.'),
    ).toBeTruthy();
  });

  it('reflects a failing verify run by step name', async () => {
    render(
      <HomeTab
        onNavigate={vi.fn()}
        verify={{
          status: 'ready',
          data: {
            ok: false,
            steps: [
              { name: 'typecheck', status: 'pass', durationMs: 900, output: '' },
              { name: 'lint', status: 'fail', durationMs: 100, output: 'boom' },
            ],
          },
        }}
      />,
    );
    expect(await screen.findByText('lint failing.')).toBeTruthy();
  });

  // The regression this guards: a Replit workspace installs with `--omit=dev`, so the verify
  // tools aren't there. Check 4 used to read "Needs you: typecheck failing" on a clean clone.
  it('shows a missing toolchain as not-run rather than as a failing check', async () => {
    render(
      <HomeTab
        onNavigate={vi.fn()}
        verify={{
          status: 'ready',
          data: {
            ok: false,
            steps: [
              { name: 'secrets', status: 'pass', durationMs: 40, output: '' },
              { name: 'typecheck', status: 'unavailable', durationMs: 120, output: 'exit 127' },
              { name: 'lint', status: 'unavailable', durationMs: 90, output: 'exit 127' },
            ],
          },
        }}
      />,
    );
    expect(
      await screen.findByText(
        /typecheck, lint couldn't run in this workspace — the tools they need aren't installed here\./,
      ),
    ).toBeTruthy();
    expect(screen.getByText('Not run here')).toBeTruthy();
    expect(screen.queryByText(/failing/)).toBeNull();
    expect(screen.getByText(/Nothing to fix/)).toBeTruthy();
  });

  it('shows pending states while checks are loading or running', async () => {
    render(<HomeTab onNavigate={vi.fn()} verify={{ status: 'running' }} />);
    expect(
      screen.getByText('Running the secret scan, typecheck, lint, tests, and theme check…'),
    ).toBeTruthy();
    expect(screen.getAllByText('Checking…').length).toBeGreaterThan(0);
  });
});

describe('kit update notice', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('shows a quiet notice with the paste-to-agent message when the template is ahead', async () => {
    stubFetch({ kit: { local: '2026.07.16', latest: '2026.07.22', updateAvailable: true } });
    render(<HomeTab onNavigate={vi.fn()} verify={GREEN_VERIFY} />);

    expect(await screen.findByText('Kit update available (2026.07.22)')).toBeTruthy();
    expect(screen.getByText(buildKitUpdateMessage('2026.07.22'), { exact: false })).toBeTruthy();
  });

  it('renders nothing when up to date', async () => {
    stubFetch();
    render(<HomeTab onNavigate={vi.fn()} verify={GREEN_VERIFY} />);

    await screen.findByText('All keys are set.'); // wait for data so absence is meaningful
    expect(screen.queryByText(/Kit update available/)).toBeNull();
  });

  it('renders nothing when the check fails — never a red state', async () => {
    stubFetch();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('offline');
      }),
    );
    render(<HomeTab onNavigate={vi.fn()} verify={GREEN_VERIFY} />);
    expect(screen.queryByText(/Kit update available/)).toBeNull();
  });
});

describe('stale reads notice', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  const STAMP = 'a1b2c3d4e5f6@2026-08-01';
  const readRow = (verdict: string, name = 'old-read', title = 'Old read') => ({
    name,
    title,
    registryVersion: 'ffffffffffff@2026-07-01',
    verdict,
  });

  it('shows a quiet notice with the paste-to-agent message for stale reads only', async () => {
    stubFetch({
      registry: { stamp: STAMP, reads: [readRow('stale'), readRow('ok', 'fresh-read', 'Fresh')] },
    });
    render(<HomeTab onNavigate={vi.fn()} verify={GREEN_VERIFY} />);

    expect(await screen.findByText('1 read predates the current data registry')).toBeTruthy();
    expect(
      screen.getByText(buildStaleReadsMessage(['old-read'], STAMP), { exact: false }),
    ).toBeTruthy();
    expect(screen.queryByText(/Fresh/)).toBeNull();
  });

  it("renders nothing for 'ok' and 'unknown' verdicts (pre-stamp formats stay silent)", async () => {
    stubFetch({
      registry: {
        stamp: STAMP,
        reads: [readRow('ok'), { ...readRow('unknown'), registryVersion: 'v2.21' }],
      },
    });
    render(<HomeTab onNavigate={vi.fn()} verify={GREEN_VERIFY} />);

    await screen.findByText('All keys are set.'); // wait for data so absence is meaningful
    expect(screen.queryByText(/predates? the current data registry/)).toBeNull();
  });

  it('renders nothing when the status check fails — never a red state', async () => {
    stubFetch();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('offline');
      }),
    );
    render(<HomeTab onNavigate={vi.fn()} verify={GREEN_VERIFY} />);
    expect(screen.queryByText(/predates? the current data registry/)).toBeNull();
  });
});

describe('buildStaleReadsMessage', () => {
  it('names the reads, the SQL skill, and the current stamp to re-stamp with', () => {
    const msg = buildStaleReadsMessage(['old-read', 'other-read'], 'a1b2c3d4e5f6@2026-08-01');
    expect(msg).toContain('old-read, other-read');
    expect(msg).toContain('noon-sql-analyst');
    expect(msg).toContain('a1b2c3d4e5f6@2026-08-01');
    expect(msg).toContain('/__synapse/registry/status');
  });
});

describe('buildKitUpdateMessage', () => {
  it('carries the version and the synapse-upgrade skill trigger phrase', () => {
    const msg = buildKitUpdateMessage('2026.07.22');
    expect(msg).toBe(
      'Kit update available (2026.07.22): tell your agent to upgrade the synapse kit',
    );
  });
});

describe('buildKickoffPrompt', () => {
  it('routes the agent through the whole first-build contract', () => {
    const prompt = buildKickoffPrompt();
    expect(prompt).toContain('<describe what you want in plain English>');
    expect(prompt).toContain('read AGENTS.md in full');
    expect(prompt).toContain('.agents/skills/synapse-plan-first/SKILL.md');
    expect(prompt).toContain('write SPEC.md');
    expect(prompt).toContain('noon-sql-analyst');
    expect(prompt).toContain('server/queries/<name>.sql.ts');
    expect(prompt).toContain('never a raw fetch');
    expect(prompt).toContain('npm run verify');
  });
});

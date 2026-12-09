import { ChevronRight, Database } from 'lucide-react';
import type { ReactNode } from 'react';
import { Card, CopyBox, ErrorState, Pill } from '../ui';
import { type LoadState, useJson } from '../useJson';
import type { TabId } from './ConsoleApp';
import type { VerifyState } from './useVerify';

// Mirrors server/overview.ts OverviewProjection (served by /__synapse/overview).
interface Overview {
  appId: string | null;
  baseUrl: string;
  configured: boolean;
  configError: string | null;
  // `reason` is optional so an older server (which never sends it) falls back to the generic fix.
  connection: { ok: boolean; detail: string; reason?: 'credentials' | 'rejected' };
}
// Mirrors server/setup.ts SetupProjection (served by /__synapse/setup). Secret PRESENCE only —
// the server never sends values. `scope` and `deploy` are optional so a clone running an older
// server (whose payload has neither) still renders the checklist instead of breaking on it:
// a secret with no scope is treated as 'run', and a missing `deploy` renders no notice.
interface Setup {
  secrets: Array<{ name: string; set: boolean; required: boolean; scope?: 'run' | 'deploy' }>;
  spec: { exists: boolean; filled: boolean };
  deploy?: { ready: boolean; missing: string[] };
}
// Mirrors server/kit.ts KitProjection (served by /__synapse/kit). updateAvailable is already
// fail-silent server-side: any fetch/parse problem arrives here as false.
interface Kit {
  local: string | null;
  latest: string | null;
  updateAvailable: boolean;
}
interface ReadListItem {
  name: string;
  title: string;
  description: string;
}
// Mirrors what /__synapse/registry/status serves: server/registry.ts RegistryStatus plus the
// per-read staleness verdicts (readsFreshness). Only `stamp` and `reads` matter here; both are
// optional so an older or partial payload renders nothing rather than breaking the tab.
interface RegistryFreshnessPayload {
  stamp?: string;
  reads?: Array<{ name: string; title: string; registryVersion: string; verdict: string }>;
}
interface EventCatalog {
  total: number;
}

// The message a builder pastes to their coding agent to start the first build. Mirrors the
// AGENTS.md rules on purpose — read first, plan first, registry-checked reads, verify before
// done. Exported for unit testing (same pattern as GetDataTab's prompt builders).
export function buildKickoffPrompt(): string {
  return [
    'I want to build: <describe what you want in plain English>',
    '',
    'Before doing anything else, read AGENTS.md in full and follow it.',
    'Then run the plan-first interview (.agents/skills/synapse-plan-first/SKILL.md): interview ' +
      'me one question at a time, write SPEC.md, and get my approval before writing any code.',
    'For any Noon data, use the data registry with the noon-sql-analyst skill (skill/SKILL.md): ' +
      'bake reads as server/queries/<name>.sql.ts run through synapse.athenaQuery — never a raw ' +
      'fetch, never an invented table name.',
    'When you are done, run `npm run verify` and make it green before reporting back.',
  ].join('\n');
}

export function HomeTab({
  onNavigate,
  verify,
}: {
  onNavigate: (tab: TabId) => void;
  verify: VerifyState;
}) {
  const overview = useJson<Overview>('/__synapse/overview');
  const setup = useJson<Setup>('/__synapse/setup');
  const reads = useJson<ReadListItem[]>('/__synapse/reads');
  const catalog = useJson<EventCatalog>('/__synapse/catalog');
  const kit = useJson<Kit>('/__synapse/kit');
  const registry = useJson<RegistryFreshnessPayload>('/__synapse/registry/status');

  const readCount = reads.status === 'ready' ? reads.data.length : null;
  const firstView = reads.status === 'ready' ? reads.data[0]?.title : undefined;
  const eventKinds = catalog.status === 'ready' ? catalog.data.total : null;
  const failed = [overview, setup, reads, catalog].filter((state) => state.status === 'error');

  return (
    <section className="space-y-8">
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">
          What do you want to build?
        </h1>
        <p className="text-sm leading-relaxed text-ink-muted">
          This app pulls live Noon data into your pages, and tells Noon when things happen in your
          app. Four checks tell you it's ready.
        </p>
      </div>

      <SetupChecklist overview={overview} setup={setup} verify={verify} />

      {failed.length > 0 && (
        <ErrorState
          message="Couldn't load part of your workspace overview."
          onRetry={() =>
            failed.forEach((state) => {
              state.retry();
            })
          }
        />
      )}

      <KitUpdateNotice kit={kit} />

      <DeployReadinessNotice setup={setup} overview={overview} />

      <StaleReadsNotice registry={registry} />

      <KickoffCard />

      {/* The one primary action — the buried "get data" flow, promoted to the hero slot. */}
      <button
        type="button"
        onClick={() => onNavigate('get-data')}
        className="block w-full rounded-card border border-primary bg-primary p-5 text-left text-on-primary shadow-card transition-colors hover:bg-primary-strong focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ink"
      >
        <span className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-2 text-base font-semibold">
            <Database className="size-5" aria-hidden="true" />
            Get Noon data into my app
          </span>
          <ChevronRight className="size-5" aria-hidden="true" />
        </span>
        <span className="mt-1 block text-sm">
          Describe it in plain English. We turn it into a one-paste instruction for the Replit
          agent, which builds the page for you.
        </span>
      </button>

      <div className="grid gap-3 sm:grid-cols-2">
        <SecondaryCard
          onClick={() => onNavigate('views')}
          title={readCount === null ? 'Your views' : `Your views (${readCount})`}
        >
          {readCount === null
            ? 'See the live data pages in your app.'
            : readCount === 0
              ? 'No views yet — make your first one above.'
              : `${readCount} live view${readCount > 1 ? 's' : ''}${firstView ? `, including “${firstView}”` : ''}.`}
        </SecondaryCard>

        <SecondaryCard onClick={() => onNavigate('events')} title="What your app sends to Noon">
          {eventKinds === null
            ? 'The events your app can report, and the log of what it has sent.'
            : `${eventKinds} kinds of event your app can report — and the log of what it has sent.`}
        </SecondaryCard>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// First-run checklist
// ---------------------------------------------------------------------------

// 'skipped' is neither done nor broken: the check couldn't run in this environment. Keeping it
// distinct from 'bad' is the point — a red row sends the builder after a bug that isn't there.
type CheckStatus = 'pending' | 'good' | 'bad' | 'skipped';
interface Check {
  title: string;
  status: CheckStatus;
  summary: string;
  /** ONE plain-language instruction, shown when red or skipped. */
  fix?: ReactNode;
  /** Optional extra detail (e.g. per-secret pills), shown in any state once loaded. */
  extra?: ReactNode;
}

const DEFAULT_PORTAL_BASE = 'https://citadel.staging.noonedu.io';

function SetupChecklist({
  overview,
  setup,
  verify,
}: {
  overview: LoadState<Overview>;
  setup: LoadState<Setup>;
  verify: VerifyState;
}) {
  const portalBase = overview.status === 'ready' ? overview.data.baseUrl : DEFAULT_PORTAL_BASE;
  const checks: Check[] = [
    secretsCheck(setup, portalBase),
    connectionCheck(overview),
    planCheck(setup),
    verifyCheck(verify),
  ];

  return (
    <Card>
      <h2 className="text-sm font-semibold text-ink">Is your app ready?</h2>
      <ol className="mt-4 space-y-4">
        {checks.map((check, i) => (
          <ChecklistRow key={check.title} n={i + 1} check={check} />
        ))}
      </ol>
    </Card>
  );
}

function secretsCheck(setup: LoadState<Setup>, portalBase: string): Check {
  if (setup.status !== 'ready') {
    return {
      title: 'Secrets present',
      status: 'pending',
      summary:
        setup.status === 'error' ? `Couldn't check: ${setup.message}` : 'Checking your keys…',
    };
  }

  // Run-scope only. The deploy-only pair ('Sign in with Noon') has its own notice below: it is
  // not missing until the builder deploys, and a red row here would say otherwise.
  const secrets = setup.data.secrets.filter((s) => (s.scope ?? 'run') === 'run');
  const missing = secrets.filter((s) => s.required && !s.set);
  const extra = (
    <span className="flex flex-wrap gap-1">
      {secrets.map((s) => (
        <Pill
          key={s.name}
          tone={s.set ? 'good' : s.required ? 'error' : 'neutral'}
          title={
            s.required || s.set ? undefined : 'Optional — the default staging Citadel is used.'
          }
        >
          {s.name}
          {s.set ? '' : s.required ? ' — missing' : ' — default'}
        </Pill>
      ))}
    </span>
  );

  if (missing.length > 0) {
    return {
      title: 'Secrets present',
      status: 'bad',
      summary: `${missing.length} key${missing.length > 1 ? 's' : ''} missing.`,
      extra,
      fix: (
        <>
          Add the missing key{missing.length > 1 ? 's' : ''} in Replit's <strong>Secrets</strong>{' '}
          pane (the 🔒 icon). Your app credentials come from the Citadel portal:{' '}
          <code className="break-all font-mono text-xs">{portalBase}/portal/replit-apps</code> →
          Create app.
        </>
      ),
    };
  }
  return { title: 'Secrets present', status: 'good', summary: 'All keys are set.', extra };
}

function connectionCheck(overview: LoadState<Overview>): Check {
  if (overview.status !== 'ready') {
    return {
      title: 'Connected to Noon',
      status: 'pending',
      summary:
        overview.status === 'error'
          ? `Couldn't check: ${overview.message}`
          : 'Checking your connection…',
    };
  }
  if (overview.data.connection.ok) {
    return {
      title: 'Connected to Noon',
      status: 'good',
      summary: overview.data.connection.detail,
    };
  }
  return {
    title: 'Connected to Noon',
    status: 'bad',
    summary: overview.data.connection.detail,
    fix: connectionFix(overview.data),
  };
}

// "Press Run again" is only honest for a failure a retry can clear. A permanent one comes back
// identical on every run, so telling the builder to retry sends them round a loop.
function connectionFix(o: Overview): ReactNode {
  const errorReport = (
    <>
      ask your agent to use the <strong>synapse-error-report</strong> skill and share the report in
      the Synapse channel.
    </>
  );
  if (o.connection.reason === 'credentials') {
    return (
      <>
        Your keys don't belong to this Citadel — re-running won't change that. Open{' '}
        <code className="break-all font-mono text-xs">{o.baseUrl}/portal/replit-apps</code> and
        check your app is listed there
        {o.appId ? (
          <>
            {' '}
            as <code className="break-all font-mono text-xs">{o.appId}</code>
          </>
        ) : null}
        . Keys made on the other Citadel (staging vs production) won't work: either change{' '}
        <code className="font-mono text-xs">SYNAPSE_BASE_URL</code> or create the app here. Then
        copy its secret into <code className="font-mono text-xs">SYNAPSE_APP_SECRET</code> again (no
        spaces or quotes) and press <strong>Run</strong>. If it's still red, {errorReport}
      </>
    );
  }
  if (o.connection.reason === 'rejected') {
    return <>Noon turned this request down, so re-running won't help — {errorReport}</>;
  }
  return (
    <>
      Press <strong>Run</strong> again to retry. If it stays red, {errorReport}
    </>
  );
}

function planCheck(setup: LoadState<Setup>): Check {
  if (setup.status !== 'ready') {
    return {
      title: 'Plan written',
      status: 'pending',
      summary: setup.status === 'error' ? `Couldn't check: ${setup.message}` : 'Checking SPEC.md…',
    };
  }
  if (setup.data.spec.filled) {
    return {
      title: 'Plan written',
      status: 'good',
      summary: 'SPEC.md is filled in — your app has a plan.',
    };
  }
  return {
    title: 'Plan written',
    status: 'bad',
    summary: setup.data.spec.exists
      ? 'SPEC.md is still the empty template.'
      : 'SPEC.md is missing.',
    fix: <>Ask your agent to interview you — copy the kickoff prompt below.</>,
  };
}

function verifyCheck(verify: VerifyState): Check {
  if (verify.status === 'ready') {
    if (verify.data.ok) {
      return {
        title: 'All checks pass',
        status: 'good',
        summary: 'Secret scan, typecheck, lint, tests, and theme tokens are all green.',
      };
    }
    const failing = verify.data.steps.filter((s) => s.status === 'fail');
    if (failing.length > 0) {
      return {
        title: 'All checks pass',
        status: 'bad',
        summary: `${failing.map((s) => s.name).join(', ')} failing.`,
        fix: (
          <>
            Ask your agent to fix the failing check — the chip in the header shows exactly what
            failed.
          </>
        ),
      };
    }
    // Nothing failed; something just couldn't run. Replit's workspace Run installs with
    // `--omit=dev`, so tsc/biome/vitest aren't here — which is a fact about the environment, not
    // a verdict on the code. Saying "failing" would send the builder after a bug that isn't there.
    const skipped = verify.data.steps.filter((s) => s.status === 'unavailable');
    return {
      title: 'All checks pass',
      status: 'skipped',
      summary: `${skipped.map((s) => s.name).join(', ')} couldn't run in this workspace — the tools they need aren't installed here.`,
      fix: (
        <>
          Nothing to fix: your <strong>Deploy</strong> build installs the full toolchain and runs
          these checks before shipping. To run them here now, type{' '}
          <code className="font-mono text-xs">npm run verify</code> in the Shell.
        </>
      ),
    };
  }
  return {
    title: 'All checks pass',
    status: 'pending',
    summary:
      verify.status === 'error'
        ? `Couldn't check: ${verify.message}`
        : 'Running the secret scan, typecheck, lint, tests, and theme check…',
  };
}

const CHECK_PILL: Record<CheckStatus, { tone: 'good' | 'error' | 'neutral'; label: string }> = {
  good: { tone: 'good', label: 'Done' },
  bad: { tone: 'error', label: 'Needs you' },
  skipped: { tone: 'neutral', label: 'Not run here' },
  pending: { tone: 'neutral', label: 'Checking…' },
};

function ChecklistRow({ n, check }: { n: number; check: Check }) {
  const pill = CHECK_PILL[check.status];
  return (
    <li className="flex gap-3">
      <span
        aria-hidden
        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-medium ${
          check.status === 'good'
            ? 'bg-success-surface text-success-ink'
            : check.status === 'bad'
              ? 'bg-danger-surface text-danger-ink'
              : 'bg-muted text-ink-muted'
        }`}
      >
        {n}
      </span>
      <div className="min-w-0 space-y-1">
        <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink">
          {check.title}
          <Pill tone={pill.tone}>{pill.label}</Pill>
        </p>
        <p className="text-sm text-ink-muted">{check.summary}</p>
        {check.extra}
        {check.fix && (check.status === 'bad' || check.status === 'skipped') && (
          // Rose only when something is actually wrong — a skipped check reads as information.
          <p
            className={
              check.status === 'bad'
                ? 'rounded-tile border border-danger/30 bg-danger-surface px-3 py-2 text-sm text-danger-ink'
                : 'rounded-tile border border-line bg-muted px-3 py-2 text-sm text-ink-muted'
            }
          >
            {check.fix}
          </p>
        )}
      </div>
    </li>
  );
}

// ---------------------------------------------------------------------------
// Deploy readiness (Sign in with Noon)
// ---------------------------------------------------------------------------

// The command that mints APP_SESSION_SECRET. Shown rather than generated: the console must not
// hand out a secret it has seen, and the builder pastes this into the Shell themselves.
export const SESSION_SECRET_COMMAND = 'openssl rand -hex 32';

// The redirect URI's required shape. The deployment's real hostname isn't knowable from the
// workspace, so this is a template the builder fills in — the path is what matters, and it must
// match server/auth-routes.ts' /oauth/callback route and the portal registration exactly.
export const REDIRECT_URI_SHAPE = 'https://<your-app>.replit.app/oauth/callback';

// A QUIET notice in the KitUpdateNotice pattern, and deliberately NOT a fifth checklist row:
// nothing is wrong with a workspace that hasn't been deployed, so this never turns anything red.
// It renders only while the published app's login gate would be misconfigured — which is worth
// saying out loud, because that gate fails CLOSED: a deployment missing any of these serves a 503
// to every request instead of a login screen, and the only trace is a line in the deployment log.
// Disappears once all four values are set.
function DeployReadinessNotice({
  setup,
  overview,
}: {
  setup: LoadState<Setup>;
  overview: LoadState<Overview>;
}) {
  if (setup.status !== 'ready' || !setup.data.deploy || setup.data.deploy.ready) return null;
  const portalBase = overview.status === 'ready' ? overview.data.baseUrl : DEFAULT_PORTAL_BASE;

  // The gate needs four values, but two of them (the SYNAPSE_* pair, which signs its Citadel
  // calls) are already check #1's job. Pilling them again here would read as a second, separate
  // problem — so they get a sentence that points back up, and the pills stay deploy-only. The
  // fallback keeps the card from being pill-less when ONLY a shared key is missing.
  const deployNames = new Set(
    setup.data.secrets.filter((s) => s.scope === 'deploy').map((s) => s.name),
  );
  const missingDeployOnly = setup.data.deploy.missing.filter((n) => deployNames.has(n));
  const missingShared = setup.data.deploy.missing.filter((n) => !deployNames.has(n));
  const missing = missingDeployOnly.length > 0 ? missingDeployOnly : missingShared;

  return (
    <Card className="bg-muted">
      <h3 className="text-sm font-semibold text-ink">
        Before you deploy: sign-in isn't configured yet
      </h3>
      <p className="mt-1 text-sm text-ink-muted">
        Your workspace is fine — this is only about the published app. Replit deployments put your
        app behind <strong>Sign in with Noon</strong>, and that gate needs{' '}
        {missing.length === 1 ? 'one more value' : `${missing.length} more values`}. Until{' '}
        {missing.length === 1 ? 'it is' : 'they are'} set, a deployment answers every request with{' '}
        <strong>503</strong> rather than showing anyone Noon data — your workspace keeps working
        either way.
      </p>
      <p className="mt-2 flex flex-wrap gap-1">
        {missing.map((name) => (
          <Pill key={name} tone="warn">
            {name} — not set
          </Pill>
        ))}
      </p>
      {missingDeployOnly.length > 0 && missingShared.length > 0 && (
        <p className="mt-2 text-sm text-ink-muted">
          Sign-in also needs {missingShared.join(' and ')} from check 1 above — the login flow signs
          its Citadel calls with the same keys.
        </p>
      )}
      <ol className="mt-3 space-y-2 text-sm text-ink-muted">
        <li>
          <strong>1.</strong> In Replit's <strong>Secrets</strong> pane (the 🔒 icon), set{' '}
          <code className="font-mono text-xs">APP_OAUTH_REDIRECT_URI</code> to your deployment's
          callback URL — <code className="break-all font-mono text-xs">{REDIRECT_URI_SHAPE}</code> —
          and <code className="font-mono text-xs">APP_SESSION_SECRET</code> to a random value you
          mint yourself in the Shell:
          <span className="mt-1 block">
            <CopyBox text={SESSION_SECRET_COMMAND} />
          </span>
        </li>
        <li>
          <strong>2.</strong> Register that same callback URL in the Citadel portal:{' '}
          <code className="break-all font-mono text-xs">{portalBase}/portal/replit-apps</code> →
          your app → redirect URI. The match is exact and{' '}
          <code className="font-mono text-xs">https://</code> is required — sign-in fails while the
          two differ by even a trailing slash.
        </li>
      </ol>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Kit update notice
// ---------------------------------------------------------------------------

// The paste-to-agent message the copy button carries — it names the synapse-upgrade skill's
// trigger phrase, so pasting it into the Replit Agent chat starts the guided upgrade.
// Exported for unit testing (same pattern as buildKickoffPrompt).
export function buildKitUpdateMessage(latest: string): string {
  return `Kit update available (${latest}): tell your agent to upgrade the synapse kit`;
}

// The paste-to-agent message for reads baked against an older registry. Names the SQL skill so
// pasting it starts the re-check with the right tool. Exported for unit testing.
export function buildStaleReadsMessage(names: string[], stamp: string): string {
  return (
    `These baked reads were written against an older data registry: ${names.join(', ')}. ` +
    `Re-check each against the current registry with the noon-sql-analyst skill (skill/SKILL.md) ` +
    `and re-stamp it with the current registry stamp (${stamp}) from /__synapse/registry/status.`
  );
}

// A QUIET notice in the KitUpdateNotice pattern: renders only when at least one read's stamp is
// verifiably older than the registry being served ('stale'); 'ok' and 'unknown' (unstamped or
// pre-stamp formats like "v2.21") render nothing, as does any fetch failure. Never a red check.
function StaleReadsNotice({ registry }: { registry: LoadState<RegistryFreshnessPayload> }) {
  if (registry.status !== 'ready' || !registry.data.stamp) return null;
  const stale = (registry.data.reads ?? []).filter((r) => r.verdict === 'stale');
  if (stale.length === 0) return null;
  return (
    <Card className="bg-muted">
      <h3 className="text-sm font-semibold text-ink">
        {stale.length === 1
          ? '1 read predates the current data registry'
          : `${stale.length} reads predate the current data registry`}
      </h3>
      <p className="mt-1 text-sm text-ink-muted">
        The registry has changed since {stale.length === 1 ? 'this read was' : 'these reads were'}{' '}
        baked ({stale.map((r) => r.title).join(', ')}). Nothing is necessarily broken — when you're
        ready, paste this to your agent to re-check {stale.length === 1 ? 'it' : 'them'}:
      </p>
      <div className="mt-2">
        <CopyBox
          text={buildStaleReadsMessage(
            stale.map((r) => r.name),
            registry.data.stamp,
          )}
          wrap
        />
      </div>
    </Card>
  );
}

// A QUIET notice, deliberately not a checklist row: an available update never turns anything
// red, and any failure to check (offline, GitHub down) means this renders nothing at all.
function KitUpdateNotice({ kit }: { kit: LoadState<Kit> }) {
  if (kit.status !== 'ready' || !kit.data.updateAvailable || !kit.data.latest) return null;
  return (
    <Card className="bg-muted">
      <h3 className="text-sm font-semibold text-ink">Kit update available ({kit.data.latest})</h3>
      <p className="mt-1 text-sm text-ink-muted">
        The starter kit this app was built from has improved
        {kit.data.local ? ` since version ${kit.data.local}` : ''}. Nothing is broken — when you're
        ready, paste this to your agent and it upgrades the kit without touching your app's pages:
      </p>
      <div className="mt-2">
        <CopyBox text={buildKitUpdateMessage(kit.data.latest)} wrap />
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Kickoff prompt
// ---------------------------------------------------------------------------

function KickoffCard() {
  return (
    <Card className="border-next-mark/30 bg-next-surface">
      <h3 className="text-sm font-semibold text-next-ink">
        Kickoff prompt — start your first build
      </h3>
      <p className="mt-1 text-sm text-next-ink">
        Replace the first line with what you want, then paste it into the Agent chat in Replit — the
        panel where you typed to build this app.
      </p>
      <div className="mt-2">
        <CopyBox text={buildKickoffPrompt()} wrap />
      </div>
    </Card>
  );
}

function SecondaryCard({
  onClick,
  title,
  children,
}: {
  onClick: () => void;
  title: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group rounded-card border border-line bg-card p-5 text-left shadow-card transition-colors hover:border-primary focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ink"
    >
      <span className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold text-ink">{title}</span>
        <ChevronRight
          className="size-4 text-ink-faint group-hover:text-primary-ink"
          aria-hidden="true"
        />
      </span>
      <span className="mt-1 block text-sm text-ink-muted">{children}</span>
    </button>
  );
}

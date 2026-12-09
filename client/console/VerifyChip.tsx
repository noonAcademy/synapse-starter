import { RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { IconButton, Pill } from '../ui';
import type { VerifyState, VerifyStep } from './useVerify';

// The console header's persistent "do the checks pass?" chip. Presentational: the verify state
// lives in ConsoleApp (via useVerify) so the Home tab's checklist shares the same run instead
// of kicking off its own. The ↻ button re-runs on demand; when there's something to explain —
// a red step, or a step whose tool isn't installed here — clicking the chip opens the detail.

function formatDuration(ms: number): string {
  return ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`;
}

const STEP_PILL: Record<
  VerifyStep['status'],
  { tone: 'good' | 'error' | 'neutral'; label: string }
> = {
  pass: { tone: 'good', label: 'pass' },
  fail: { tone: 'error', label: 'fail' },
  unavailable: { tone: 'neutral', label: 'not run' },
};

export function VerifyChip({ state, onRerun }: { state: VerifyState; onRerun: () => void }) {
  const [open, setOpen] = useState(false);

  const running = state.status === 'running' || state.status === 'idle';
  const steps = state.status === 'ready' ? state.data.steps : [];
  const failing = steps.filter((s) => s.status === 'fail');
  // Not red: the tool behind these steps isn't installed in this environment. Saying "failing"
  // would send the builder hunting for a bug in code that is fine.
  const unavailable = steps.filter((s) => s.status === 'unavailable');

  return (
    <div className="static flex shrink-0 items-center gap-1.5 sm:relative">
      {running && <Pill tone="neutral">Checking…</Pill>}
      {state.status === 'error' && (
        <Pill tone="warn" title={state.message}>
          Couldn't check
        </Pill>
      )}
      {state.status === 'ready' &&
        (state.data.ok ? (
          <Pill tone="good">All checks pass</Pill>
        ) : failing.length > 0 ? (
          // Red is a button: clicking reveals which step failed and its output.
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            className="inline-flex items-center gap-1 rounded-tag border border-danger/30 bg-danger-surface px-2 py-0.5 text-xs font-medium text-danger-ink hover:border-danger focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ink"
          >
            {failing.length} failing
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            className="inline-flex items-center gap-1 rounded-tag border border-line bg-muted px-2 py-0.5 text-xs font-medium text-ink-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ink"
          >
            {unavailable.length} not run here
          </button>
        ))}
      <IconButton
        label="Re-run checks"
        onClick={() => {
          setOpen(false);
          onRerun();
        }}
        disabled={running}
        className="size-8"
      >
        <RefreshCw className={`size-4 ${running ? 'animate-spin' : ''}`} aria-hidden="true" />
      </IconButton>

      {open && state.status === 'ready' && !state.data.ok && (
        <section
          aria-label="Verification details"
          className="absolute inset-x-4 top-full z-30 mt-2 rounded-card border border-line bg-card p-4 text-left shadow-overlay sm:start-auto sm:end-0 sm:w-[28rem] sm:max-w-[calc(100vw-3rem)]"
        >
          <ul className="space-y-2">
            {steps.map((step) => {
              const pill = STEP_PILL[step.status];
              return (
                <li key={step.name} className="min-w-0 space-y-2">
                  <span className="flex items-center gap-2 text-sm text-ink">
                    <Pill tone={pill.tone}>{pill.label}</Pill>
                    <span className="font-medium">{step.name}</span>
                    <span className="text-xs text-ink-muted">
                      {formatDuration(step.durationMs)}
                    </span>
                  </span>
                  {step.status !== 'pass' && (
                    <pre className="max-h-64 min-w-0 overflow-auto whitespace-pre-wrap break-words rounded-tile border border-line bg-muted px-3 py-2 font-mono text-xs text-ink">
                      {step.output || '(no output)'}
                    </pre>
                  )}
                </li>
              );
            })}
          </ul>
          <p className="mt-3 text-xs text-ink-muted">
            {failing.length > 0
              ? "Later steps don't run after a failure — fix the red step and re-run."
              : 'These run on the deployment build, where the full toolchain is installed. Run `npm run verify` in the Shell to run them here.'}
          </p>
        </section>
      )}
    </div>
  );
}

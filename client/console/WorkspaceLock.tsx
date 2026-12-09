import { type FormEvent, useEffect, useState } from 'react';
import {
  forgetWorkspaceKey,
  notifyUnlocked,
  saveWorkspaceKey,
  storedWorkspaceKey,
} from '../workspaceKey';

// Shown in the Replit workspace when this browser has no workspace key yet. The server refuses
// every /api and /__synapse request without it, so that nobody else can read Noon data through
// this Repl's preview link (server/access-gate.ts).
// `refusedKey`: the key the refused probe sent, or null when it sent none.
export function WorkspaceLock({ refusedKey }: { refusedKey: string | null }) {
  const [key, setKey] = useState('');
  // A key was sent and refused: it is old (rotated) or mistyped. Say so, and drop it.
  const rejected = refusedKey !== null;
  useEffect(() => {
    if (refusedKey !== null) forgetWorkspaceKey(refusedKey);
    // Another tab saved a key while the probe was in flight: try it before asking the builder.
    const newer = storedWorkspaceKey();
    if (newer && newer !== refusedKey) notifyUnlocked();
  }, [refusedKey]);

  const unlock = (event: FormEvent) => {
    event.preventDefault();
    if (!key.trim()) return;
    saveWorkspaceKey(key);
    notifyUnlocked();
  };

  return (
    <div
      dir="ltr"
      lang="en"
      className="synapse-console flex min-h-screen items-center justify-center bg-surface px-4 font-app text-ink [color-scheme:light]"
    >
      <div className="w-full max-w-md rounded-card border border-line bg-card p-6 shadow-card">
        <LockKeyhole className="mb-4 size-8 text-primary-ink" aria-hidden="true" />
        <h1 className="text-lg font-semibold text-ink">This workspace is locked to you</h1>
        <p className="mt-2 text-sm text-ink-muted">
          Your app can read Noon data, so the console and the app preview need your workspace key.
          This stops anyone else who has your preview link from reading that data.
        </p>
        <ol className="mt-4 list-decimal space-y-1 ps-5 text-sm text-ink">
          <li>
            In the Replit Shell, run{' '}
            <code className="rounded-tag bg-muted px-1">npm run workspace-key</code>.
          </li>
          <li>Paste the key it prints below. (Its link unlocks the tab it opens in.)</li>
        </ol>
        <p className="mt-2 text-sm text-ink-muted">
          Each browser unlocks once: the Replit webview and a separate tab are separate. Keep the
          key private, like a password.
        </p>
        {rejected && (
          <p
            role="alert"
            className="mt-4 rounded-tile border border-danger/30 bg-danger-surface px-3 py-2 text-sm text-danger-ink"
          >
            That key did not work. Run <code>npm run workspace-key</code> again and paste the key it
            prints now.
          </p>
        )}
        <form onSubmit={unlock} className="mt-4 flex flex-col gap-2 sm:flex-row">
          <input
            type="password"
            value={key}
            onChange={(e) => setKey(e.target.value)}
            placeholder="Workspace key"
            aria-label="Workspace key"
            autoComplete="off"
            className="min-w-0 flex-1 rounded-input border border-line bg-card px-3 py-2 text-sm text-ink shadow-raised outline-none placeholder:text-ink-muted focus:border-primary focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ink"
          />
          <button
            type="submit"
            className="inline-flex h-10 items-center justify-center gap-2 rounded-button bg-primary px-4 text-sm font-semibold text-on-primary hover:bg-primary-strong focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ink"
          >
            <KeyRound className="size-4" aria-hidden="true" />
            Unlock
          </button>
        </form>
      </div>
    </div>
  );
}

import { KeyRound, LockKeyhole } from 'lucide-react';

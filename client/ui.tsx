import { Check, ChevronRight, CircleAlert, Copy, Inbox, RefreshCw } from 'lucide-react';
import { type ComponentProps, type ReactNode, useState } from 'react';

// Shared Proven Routes primitives for the builder console. The console root carries
// `.synapse-console`, which pins these semantic utilities to the base palette even when the app
// overrides its own tokens.
//
// ANTI-OVERFLOW: grid/flex children that can hold long content need min-w-0; every pre/table
// wrapper owns its overflow. Keep that contract when extending these primitives.

export const INPUT_CLASS =
  'min-w-0 rounded-input border border-line bg-card px-3 py-2 text-sm text-ink shadow-raised outline-none placeholder:text-ink-muted focus:border-primary focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ink disabled:cursor-not-allowed disabled:bg-disabled disabled:text-ink-faint';
export const SELECT_CLASS = INPUT_CLASS;
export const CODE_CLASS =
  'min-w-0 overflow-x-auto rounded-tile border border-line bg-muted px-3 py-2 font-mono text-xs text-ink';

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <div className={`rounded-card border border-line bg-card p-5 shadow-card ${className}`}>
      {children}
    </div>
  );
}

export function SectionHeading({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="space-y-1">
      <h2 className="text-lg font-semibold text-ink">{title}</h2>
      {children && <p className="text-sm leading-relaxed text-ink-muted">{children}</p>}
    </div>
  );
}

export function Button({ className = '', ...props }: Omit<ComponentProps<'button'>, 'type'>) {
  return (
    <button
      type="button"
      className={`inline-flex h-10 items-center justify-center gap-2 rounded-button bg-primary px-4 text-sm font-semibold text-on-primary transition-colors hover:bg-primary-strong focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ink disabled:cursor-not-allowed disabled:bg-disabled disabled:text-ink-faint ${className}`}
      {...props}
    />
  );
}

export function IconButton({
  label,
  className = '',
  children,
  ...props
}: Omit<ComponentProps<'button'>, 'type' | 'aria-label' | 'title'> & {
  label: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={`inline-flex size-10 items-center justify-center rounded-button border border-line bg-card text-ink-muted shadow-raised transition-colors hover:border-primary hover:text-primary-ink focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ink disabled:cursor-not-allowed disabled:opacity-40 ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}

type PillTone = 'good' | 'warn' | 'error' | 'neutral';
const PILL_TONES: Record<PillTone, string> = {
  good: 'border-success/30 bg-success-surface text-success-ink',
  warn: 'border-warning/30 bg-warning-surface text-warning-ink',
  error: 'border-danger/30 bg-danger-surface text-danger-ink',
  neutral: 'border-line bg-muted text-ink-muted',
};

export function Pill({
  tone = 'neutral',
  children,
  title,
}: {
  tone?: PillTone;
  children: ReactNode;
  title?: string;
}) {
  return (
    <span
      title={title}
      className={`inline-flex items-center gap-1 rounded-tag border px-2 py-0.5 text-xs font-medium ${PILL_TONES[tone]}`}
    >
      {children}
    </span>
  );
}

export function Skeleton({ lines = 3, label = 'Loading' }: { lines?: number; label?: string }) {
  return (
    <div role="status" aria-label={label} className="space-y-3 py-1">
      {Array.from({ length: lines }, (_, index) => (
        <div
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed decorative skeleton lines
          key={index}
          className={`h-3 animate-pulse rounded-tag bg-muted ${index === lines - 1 ? 'w-2/3' : 'w-full'}`}
        />
      ))}
    </div>
  );
}

export function EmptyState({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-card border border-line bg-muted px-4 py-8 text-center text-sm text-ink-muted">
      <Inbox className="mx-auto mb-3 size-5 text-primary-ink" aria-hidden="true" />
      {children}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div
      role="alert"
      className="rounded-card border border-danger/30 bg-danger-surface px-4 py-6 text-center"
    >
      <CircleAlert className="mx-auto mb-3 size-5 text-danger" aria-hidden="true" />
      <p className="text-sm text-danger-ink">{message}</p>
      <Button onClick={onRetry} className="mt-4">
        <RefreshCw className="size-4" aria-hidden="true" />
        Retry
      </Button>
    </div>
  );
}

export function Disclosure({ summary, children }: { summary: string; children: ReactNode }) {
  return (
    <details className="group">
      <summary className="flex cursor-pointer list-none items-center gap-1.5 rounded-tag text-sm font-medium text-ink-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ink [&::-webkit-details-marker]:hidden">
        <ChevronRight
          className="size-4 transition-transform group-open:rotate-90"
          aria-hidden="true"
        />
        {summary}
      </summary>
      <div className="mt-3">{children}</div>
    </details>
  );
}

export function CopyBox({ text, wrap = false }: { text: string; wrap?: boolean }) {
  const [copied, setCopied] = useState(false);

  const copy = () => {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <div className="relative min-w-0 rounded-tile border border-line bg-muted">
      <button
        type="button"
        onClick={copy}
        aria-label={copied ? 'Copied' : 'Copy'}
        className="absolute end-2 top-2 inline-flex h-8 items-center gap-1 rounded-button border border-line bg-card px-2 text-xs text-ink-muted shadow-raised hover:text-ink focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ink"
      >
        {copied ? (
          <Check className="size-3.5" aria-hidden="true" />
        ) : (
          <Copy className="size-3.5" aria-hidden="true" />
        )}
        {copied ? 'copied' : 'copy'}
      </button>
      <pre
        className={`min-w-0 overflow-x-auto px-3 py-2 pe-20 font-mono text-xs text-ink ${wrap ? 'whitespace-pre-wrap break-words' : ''}`}
      >
        {text}
      </pre>
    </div>
  );
}

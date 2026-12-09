import { CircleAlert, RefreshCw } from 'lucide-react';

export function AppSkeleton({ label }: { label: string }) {
  return (
    <div role="status" aria-label={label} className="space-y-3 py-1">
      <div className="h-3 w-full animate-pulse rounded-tag bg-muted" />
      <div className="h-3 w-full animate-pulse rounded-tag bg-muted" />
      <div className="h-3 w-2/3 animate-pulse rounded-tag bg-muted" />
    </div>
  );
}

export function AppErrorState({
  message,
  retryLabel,
  onRetry,
}: {
  message: string;
  retryLabel: string;
  onRetry: () => void;
}) {
  return (
    <div
      role="alert"
      className="rounded-card border border-danger/30 bg-danger-surface px-4 py-8 text-center"
    >
      <CircleAlert className="mx-auto mb-3 size-5 text-danger" aria-hidden="true" />
      <p className="text-body text-danger-ink">{message}</p>
      <button
        type="button"
        onClick={onRetry}
        className="mt-4 inline-flex h-button-m items-center justify-center gap-2 rounded-button bg-primary px-4 text-body font-semibold text-on-primary transition-colors hover:bg-primary-strong focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ink"
      >
        <RefreshCw className="size-4" aria-hidden="true" />
        {retryLabel}
      </button>
    </div>
  );
}

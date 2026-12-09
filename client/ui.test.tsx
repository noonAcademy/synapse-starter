// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ErrorState, IconButton, Skeleton } from './ui';

describe('console state primitives', () => {
  afterEach(cleanup);

  it('announces skeletons and makes errors retryable', () => {
    const retry = vi.fn();
    const { rerender } = render(<Skeleton label="Loading workspace" />);
    expect(screen.getByRole('status', { name: 'Loading workspace' })).toBeTruthy();

    rerender(<ErrorState message="Couldn't load" onRetry={retry} />);
    const button = screen.getByRole('button', { name: 'Retry' });
    expect(button.className).toContain('focus-visible:outline-ink');
    expect(button.className).not.toContain('ring-primary');
    fireEvent.click(button);
    expect(retry).toHaveBeenCalledOnce();
  });

  it('requires a visible accessible name for icon-only controls', () => {
    render(
      <IconButton label="Refresh" onClick={() => undefined}>
        <span aria-hidden="true">↻</span>
      </IconButton>,
    );
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeTruthy();
  });
});

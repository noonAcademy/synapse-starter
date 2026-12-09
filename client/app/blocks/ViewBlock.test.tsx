// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ViewBlock } from './ViewBlock';

function response(body: unknown) {
  return {
    ok: true,
    headers: { get: () => 'application/json' },
    json: async () => body,
  };
}

function view(overrides: Record<string, unknown> = {}) {
  return {
    name: 'courses-by-type',
    title: 'Active courses by type',
    description: 'How many courses exist of each type.',
    columns: ['course_type', 'course_count'],
    rows: [{ course_type: 'SCHOOL', course_count: 200 }],
    truncated: false,
    dataAsOf: null,
    configured: true,
    error: null,
    ...overrides,
  };
}

describe('<ViewBlock />', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('retries a payload-level read failure without treating it as empty', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(response(view({ rows: [], error: 'QUERY_FAILED' })))
      .mockResolvedValueOnce(response(view()));
    vi.stubGlobal('fetch', fetch);

    render(<ViewBlock name="courses-by-type" />);
    expect(await screen.findByText(/couldn't load just now/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByText('200')).toBeTruthy();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('keeps not-connected and genuinely empty responses non-retry states', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response(view({ configured: false }))));
    const { rerender } = render(<ViewBlock name="not-connected" />);
    expect(await screen.findByText(/isn't connected to Noon data yet/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response(view({ rows: [] }))));
    rerender(<ViewBlock name="empty" />);
    expect(await screen.findByText(/No data for this period yet/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });
});

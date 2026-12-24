// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChartBlock } from './ChartBlock';

// jsdom has no layout, so Recharts' ResponsiveContainer renders at 0×0 and draws nothing. These
// tests therefore assert what actually matters and IS observable here: that the block explains
// itself correctly in each state, and that the rows stay available as text. The chart's visual
// correctness is a job for `npm run visual` (the synapse-visual-check skill), not jsdom.

function viewPayload(over: Record<string, unknown> = {}) {
  return {
    name: 'courses-by-type',
    title: 'Active courses by type',
    description: 'How many non-deleted courses exist of each type.',
    columns: ['course_type', 'course_count'],
    rows: [
      { course_type: 'O2O', course_count: 610 },
      { course_type: 'SCHOOL', course_count: 200 },
    ],
    truncated: false,
    dataAsOf: null,
    configured: true,
    error: null,
    ...over,
  };
}

function stubFetch(payload: unknown) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: true,
      headers: { get: () => 'application/json' },
      json: async () => payload,
    })),
  );
}

describe('<ChartBlock />', () => {
  beforeEach(() => {
    stubFetch(viewPayload());
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('carries the reads own title and description, so a chart states its provenance', async () => {
    render(<ChartBlock name="courses-by-type" type="bar" x="course_type" y="course_count" />);
    expect(await screen.findByText('Active courses by type')).toBeTruthy();
    expect(screen.getByText(/non-deleted courses/)).toBeTruthy();
  });

  it('keeps the underlying rows available as a table for readers a chart excludes', async () => {
    render(<ChartBlock name="courses-by-type" type="bar" x="course_type" y="course_count" />);
    expect(await screen.findByText('Show the numbers')).toBeTruthy();
    expect(screen.getByText('610')).toBeTruthy();
  });

  it('can suppress the table when a page already shows the figures elsewhere', async () => {
    render(
      <ChartBlock
        name="courses-by-type"
        type="bar"
        x="course_type"
        y="course_count"
        showTable={false}
      />,
    );
    await screen.findByText('Active courses by type');
    expect(screen.queryByText('Show the numbers')).toBeNull();
  });

  it('says a genuinely empty period is empty, not broken', async () => {
    stubFetch(viewPayload({ rows: [] }));
    render(<ChartBlock name="courses-by-type" type="bar" x="course_type" y="course_count" />);
    expect(await screen.findByText(/No data for this period yet/)).toBeTruthy();
  });

  it('distinguishes "not connected" from "empty"', async () => {
    stubFetch(viewPayload({ rows: [], configured: false }));
    render(<ChartBlock name="courses-by-type" type="bar" x="course_type" y="course_count" />);
    expect(await screen.findByText(/isn't connected to Noon data yet/)).toBeTruthy();
  });

  it('distinguishes a failed read from an empty one', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        headers: { get: () => 'application/json' },
        json: async () => viewPayload({ rows: [], error: 'SYNTAX_ERROR' }),
      })
      .mockResolvedValueOnce({
        ok: true,
        headers: { get: () => 'application/json' },
        json: async () => viewPayload(),
      });
    vi.stubGlobal('fetch', fetch);
    render(<ChartBlock name="courses-by-type" type="bar" x="course_type" y="course_count" />);
    expect(await screen.findByText(/couldn't load just now/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('610')).toBeTruthy();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('names a mis-wired column instead of rendering a blank card', async () => {
    render(<ChartBlock name="courses-by-type" type="bar" x="course_type" y="enrolments" />);
    expect(await screen.findByText(/enrolments, which this data doesn't have/)).toBeTruthy();
  });

  it('shows a skeleton while loading and retries a failed network request', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 503,
        headers: { get: () => 'application/json' },
        json: async () => ({}),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: { get: () => 'application/json' },
        json: async () => viewPayload(),
      });
    vi.stubGlobal('fetch', fetch);

    render(<ChartBlock name="courses-by-type" type="bar" x="course_type" y="course_count" />);
    expect(screen.getByRole('status', { name: 'Loading…' })).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));

    expect(await screen.findByText('Active courses by type')).toBeTruthy();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  describe('Metrics Hub mark', () => {
    const CARD = 'https://citadel.test/dashboard/athena?tab=metrics-hub&card=12';

    it('links a chart whose y column is verified to its Metrics Hub card', async () => {
      stubFetch(
        viewPayload({
          verified: [{ column: 'course_count', metric: 'Active courses', url: CARD }],
        }),
      );
      render(<ChartBlock name="courses-by-type" type="bar" x="course_type" y="course_count" />);
      const mark = await screen.findByRole('link', { name: /Verified by the data team/ });
      expect(mark.textContent).toBe('Verified');
      expect(mark.getAttribute('href')).toBe(CARD);
      expect(mark.getAttribute('target')).toBe('_blank');
      expect(mark.getAttribute('rel')).toContain('noopener');
      expect(mark.getAttribute('title')).toContain('Active courses');
      // The heading itself is unchanged.
      expect(screen.getByRole('heading', { name: 'Active courses by type' })).toBeTruthy();
    });

    it('matches y case-insensitively and shows one mark listing every verified metric', async () => {
      stubFetch(
        viewPayload({
          columns: ['course_type', 'course_count', 'teacher_count'],
          rows: [{ course_type: 'O2O', course_count: 610, teacher_count: 20 }],
          verified: [
            { column: 'Course_Count', metric: 'Active courses', url: CARD },
            { column: 'teacher_count', metric: 'Active teachers', url: `${CARD}3` },
          ],
        }),
      );
      render(
        <ChartBlock
          name="courses-by-type"
          type="bar"
          x="course_type"
          y={['course_count', 'teacher_count']}
        />,
      );
      await screen.findByText('Active courses by type');
      const marks = screen.getAllByRole('link', { name: /Verified by the data team/ });
      expect(marks).toHaveLength(1);
      expect(marks[0]?.getAttribute('title')).toMatch(/Active courses.*Active teachers/);
    });

    it('does not mark a donut for a y column it does not draw', async () => {
      stubFetch(
        viewPayload({
          columns: ['course_type', 'course_count', 'teacher_count'],
          rows: [{ course_type: 'O2O', course_count: 610, teacher_count: 20 }],
          verified: [{ column: 'teacher_count', metric: 'Active teachers', url: CARD }],
        }),
      );
      render(
        <ChartBlock
          name="courses-by-type"
          type="donut"
          x="course_type"
          y={['course_count', 'teacher_count']}
        />,
      );
      await screen.findByText('Active courses by type');
      expect(screen.queryByText('Verified')).toBeNull();
    });

    it('shows nothing when no plotted column is verified', async () => {
      stubFetch(
        viewPayload({
          verified: [{ column: 'course_type', metric: 'Course types', url: CARD }],
        }),
      );
      render(<ChartBlock name="courses-by-type" type="bar" x="course_type" y="course_count" />);
      await screen.findByText('Active courses by type');
      expect(screen.queryByRole('link')).toBeNull();
      expect(screen.queryByText('Verified')).toBeNull();
    });

    it('shows nothing against an older server that sends no marks', async () => {
      render(<ChartBlock name="courses-by-type" type="bar" x="course_type" y="course_count" />);
      await screen.findByText('Active courses by type');
      expect(screen.queryByText(/verified|not aligned/i)).toBeNull();
    });

    it('links a chart that is not aligned to the verified metric, and says who to ask', async () => {
      stubFetch(
        viewPayload({
          notAligned: [{ column: 'Course_Count', metric: 'Active courses', url: CARD }],
        }),
      );
      render(<ChartBlock name="courses-by-type" type="bar" x="course_type" y="course_count" />);
      const mark = await screen.findByRole('link', {
        name: /Not aligned.*Check with the data team/,
      });
      expect(mark.textContent).toBe('Not aligned');
      expect(mark.getAttribute('href')).toBe(CARD);
      expect(mark.getAttribute('title')).toContain('Active courses');
      expect(screen.queryByText('Verified')).toBeNull();
    });

    it('says a chart is not verified yet, with who to ask and no link', async () => {
      stubFetch(viewPayload({ notVerified: ['course_type', 'course_count'] }));
      render(<ChartBlock name="courses-by-type" type="bar" x="course_type" y="course_count" />);
      const mark = await screen.findByText('Not verified yet');
      expect(mark.title).toMatch(/Ask the data team to verify it/);
      // A tap or the keyboard opens the same advice: nobody can hover on a phone.
      expect(mark.tagName).toBe('SUMMARY');
      expect(mark.closest('details')?.querySelector('p')?.textContent).toBe(mark.title);
      expect(screen.queryByRole('link')).toBeNull();
    });

    it('says not verified yet only when every plotted column is', async () => {
      const both = {
        columns: ['course_type', 'course_count', 'teacher_count'],
        rows: [{ course_type: 'O2O', course_count: 610, teacher_count: 20 }],
      };
      stubFetch(
        viewPayload({
          ...both,
          verified: [{ column: 'course_count', metric: 'Active courses', url: CARD }],
          notVerified: ['course_type', 'teacher_count'],
        }),
      );
      render(
        <ChartBlock
          name="courses-by-type"
          type="bar"
          x="course_type"
          y={['course_count', 'teacher_count']}
        />,
      );
      expect(await screen.findByText('Verified')).toBeTruthy();
      expect(screen.queryByText('Not verified yet')).toBeNull();
    });

    it('shows a verified and a not aligned line of one chart side by side', async () => {
      stubFetch(
        viewPayload({
          columns: ['course_type', 'course_count', 'teacher_count'],
          rows: [{ course_type: 'O2O', course_count: 610, teacher_count: 20 }],
          verified: [{ column: 'course_count', metric: 'Active courses', url: CARD }],
          notAligned: [{ column: 'teacher_count', metric: 'Active teachers', url: `${CARD}3` }],
        }),
      );
      render(
        <ChartBlock
          name="courses-by-type"
          type="line"
          x="course_type"
          y={['course_count', 'teacher_count']}
        />,
      );
      expect(await screen.findByText('Verified')).toBeTruthy();
      expect(screen.getByText('Not aligned').closest('a')?.title).toContain('Active teachers');
    });

    it('only marks a drawn chart, not an empty or failed one', async () => {
      stubFetch(
        viewPayload({
          rows: [],
          verified: [{ column: 'course_count', metric: 'Active courses', url: CARD }],
        }),
      );
      render(<ChartBlock name="courses-by-type" type="bar" x="course_type" y="course_count" />);
      await screen.findByText(/No data for this period yet/);
      expect(screen.queryByText('Verified')).toBeNull();
    });
  });
});

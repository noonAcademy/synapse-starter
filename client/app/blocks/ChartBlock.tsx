import { BadgeCheck, CircleDashed, type LucideIcon, TriangleAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AppErrorState, AppSkeleton } from '../../brand/AsyncState';
import { localeOf, useI18n } from '../../brand/i18n';
import { useView, type VerifiedColumn, type ViewData } from '../../useView';
import { AppCard, AppEmptyState, DataTable } from '../ui';

// A registered view (baked read) rendered as a chart — ViewBlock's sibling for when a shape is
// easier to read than a table. Same data-in primitive (useView), same three states, same rule
// that ALL styling comes from theme.css tokens.
//
// Why this exists rather than "let the agent write Recharts directly": charts are where an app
// stops looking like one app. Left free, each page picks its own palette, its own axis
// formatting, its own idea of what an empty result looks like. Binding the chart to the theme
// here makes consistency structural instead of a thing someone has to remember.
//
// Recipes, chart-type choice, and the accessibility rules: the synapse-chart skill.

export type ChartType = 'bar' | 'stacked-bar' | 'line' | 'area' | 'donut';

const SERIES_TOKENS = [
  '--color-chart-1',
  '--color-chart-2',
  '--color-chart-3',
  '--color-chart-4',
  '--color-chart-5',
  '--color-chart-6',
];

// Fallbacks used only until the CSS variables resolve (and in jsdom, where they don't). They
// match the Noon light palette (client/brand/noon.css), so a first frame is still on brand.
//
// These are the ONE place in client/app that may hold raw color values, because Recharts writes
// colors into SVG attributes and cannot accept a class — so there has to be something to fall
// back to when getComputedStyle has nothing yet. Each line carries `theme-tokens-ignore` so
// scripts/check-theme-tokens.ts allows it and the exception stays visible in review. Do NOT copy
// this pattern into a page: pages use token utilities.
const FALLBACK_SERIES = ['#2d6ac1', '#a54f10', '#96486f', '#6d58bb', '#60722d', '#17754e']; // theme-tokens-ignore

interface Palette {
  series: string[];
  ink: string;
  inkMuted: string;
  line: string;
  card: string;
}

const FALLBACK_PALETTE: Palette = {
  series: FALLBACK_SERIES,
  ink: '#26282e', // theme-tokens-ignore
  inkMuted: 'rgba(38,40,46,0.66)', // theme-tokens-ignore
  line: 'rgba(38,40,46,0.18)', // theme-tokens-ignore
  card: '#ffffff', // theme-tokens-ignore
};

// Recharts needs real color VALUES (it writes them into SVG fill/stroke), not Tailwind classes.
// Reading them back off the document keeps the design tokens (client/brand/noon.css) the single
// source of truth: change a token there and every chart follows, like every other app component.
function readPalette(): Palette {
  if (typeof window === 'undefined' || typeof document === 'undefined') return FALLBACK_PALETTE;
  const styles = window.getComputedStyle(document.documentElement);
  const read = (token: string, fallback: string): string => {
    const value = styles.getPropertyValue(token).trim();
    return value === '' ? fallback : value;
  };
  return {
    series: SERIES_TOKENS.map((token, i) => read(token, FALLBACK_SERIES[i] ?? '#179467')), // theme-tokens-ignore
    ink: read('--color-ink', FALLBACK_PALETTE.ink),
    inkMuted: read('--color-ink-muted', FALLBACK_PALETTE.inkMuted),
    line: read('--color-line', FALLBACK_PALETTE.line),
    card: read('--color-card', FALLBACK_PALETTE.card),
  };
}

// Re-reads when the theme changes (<html data-theme>, or the system colour scheme), so a chart
// follows light and dark mode like the rest of the app.
function usePalette(): Palette {
  const [palette, setPalette] = useState<Palette>(FALLBACK_PALETTE);
  useEffect(() => {
    // After mount, when the stylesheet has actually applied.
    setPalette(readPalette());
    const refresh = () => setPalette(readPalette());
    const observer = typeof MutationObserver === 'undefined' ? null : new MutationObserver(refresh);
    observer?.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });
    const media =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-color-scheme: dark)')
        : null;
    media?.addEventListener('change', refresh);
    return () => {
      observer?.disconnect();
      media?.removeEventListener('change', refresh);
    };
  }, []);
  return palette;
}

function isRtl(): boolean {
  if (typeof document === 'undefined') return false;
  return document.documentElement.dir === 'rtl';
}

// Axis labels get compacted (12.4k), tooltips get the exact figure. A reader scanning an axis
// wants magnitude; a reader who hovered wants the number.
// The locale is the app's chosen language (Western digits in Arabic), not the browser's.
function compactNumber(value: number, locale: string): string {
  return new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(
    value,
  );
}

function exactNumber(value: unknown, locale: string): string {
  if (typeof value !== 'number' || Number.isNaN(value)) return String(value ?? '—');
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(value);
}

function toNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  // Athena hands back BIGINT/DECIMAL as strings often enough that silently dropping them would
  // produce an empty chart over a perfectly good read.
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

interface ChartMarks {
  verified: VerifiedColumn[];
  notAligned: VerifiedColumn[];
  notVerified: boolean;
}

// What Citadel's Metrics Hub says about the plotted columns. Matched case-insensitively: the
// server already renames them to the read's spelling, but a page may spell a y column differently
// from the SQL alias. "Not verified yet" is about the whole chart, so it needs every plotted
// column to be: a chart with one verified line, or one an analyst is still looking at, never says it.
function marksOf(view: ViewData, plotted: string[]): ChartMarks {
  const wanted = new Set(plotted.map((s) => s.toLowerCase()));
  const ofChart = (list: VerifiedColumn[] = []) =>
    list.filter((v) => wanted.has(v.column.toLowerCase()));
  const notVerified = new Set((view.notVerified ?? []).map((c) => c.toLowerCase()));
  return {
    verified: ofChart(view.verified),
    notAligned: ofChart(view.notAligned),
    notVerified: wanted.size > 0 && [...wanted].every((c) => notVerified.has(c)),
  };
}

export interface ChartBlockProps {
  /** Name of a baked read, as registered in server/queries/index.ts. */
  name: string;
  type: ChartType;
  /** Column holding the category or time bucket (the x axis / the pie's slices). */
  x: string;
  /** Numeric column(s) to plot. Several columns = several series. */
  y: string | string[];
  /** Overrides the read's own title. Prefer leaving it — the read's title is already reviewed. */
  title?: string;
  height?: number;
  /**
   * Renders the underlying rows as a table beneath the chart. Default true: a chart alone is
   * unreadable to a screen-reader user and un-checkable by a builder who wants the actual figure.
   */
  showTable?: boolean;
}

export function ChartBlock(props: ChartBlockProps) {
  const state = useView(props.name);
  const { t } = useI18n();

  return (
    <AppCard>
      {state.status === 'loading' && <AppSkeleton label={t('loading')} />}
      {state.status === 'error' && (
        <AppErrorState
          message={t('chartUnavailable')}
          retryLabel={t('retry')}
          onRetry={state.retry}
        />
      )}
      {state.status === 'ready' && (
        <ChartBlockBody view={state.data} onRetry={state.retry} {...props} />
      )}
    </AppCard>
  );
}

function ChartBlockBody({
  view,
  type,
  x,
  y,
  title,
  height = 280,
  showTable = true,
  onRetry,
}: ChartBlockProps & { view: ViewData; onRetry: () => void }) {
  const palette = usePalette();
  // Subscribing re-renders the chart when the language (and so the direction) changes.
  const { t, lang } = useI18n();
  const series = Array.isArray(y) ? y : [y];
  const rtl = lang === 'ar' || isRtl();
  const locale = localeOf(lang);

  // Coerce once: every series column to a real number, rows missing the category dropped. A row
  // whose measure won't parse becomes 0 rather than breaking the axis scale.
  const data = view.rows
    .filter((row) => row[x] !== null && row[x] !== undefined)
    .map((row) => {
      const point: Record<string, unknown> = { [x]: String(row[x]) };
      for (const key of series) point[key] = toNumber(row[key]) ?? 0;
      return point;
    });

  // Distinguish the reasons there's nothing to draw — "we can't reach the data" and "there
  // genuinely wasn't any this week" call for different reactions from the builder.
  if (!view.configured) {
    return (
      <ChartFrame view={view} title={title}>
        <AppEmptyState>{t('chartNotConnected')}</AppEmptyState>
      </ChartFrame>
    );
  }
  if (view.error !== null) {
    return (
      <ChartFrame view={view} title={title}>
        <AppErrorState message={t('chartLoadFailed')} retryLabel={t('retry')} onRetry={onRetry} />
      </ChartFrame>
    );
  }
  if (data.length === 0) {
    return (
      <ChartFrame view={view} title={title}>
        <AppEmptyState>{t('noDataYet')}</AppEmptyState>
      </ChartFrame>
    );
  }
  // A missing column is an authoring mistake (renamed column, typo), not an empty result. Say
  // which column, so the fix is obvious instead of a blank card to debug.
  const missing = [x, ...series].filter((col) => !view.columns.includes(col));
  if (missing.length > 0) {
    return (
      <ChartFrame view={view} title={title}>
        <AppEmptyState>{t('chartMissingColumns', { columns: missing.join(', ') })}</AppEmptyState>
      </ChartFrame>
    );
  }

  const axis = { stroke: palette.inkMuted, fontSize: 12 };
  const tooltip = {
    contentStyle: {
      background: palette.card,
      border: `1px solid ${palette.line}`,
      borderRadius: 8,
      color: palette.ink,
      fontSize: 12,
    },
    formatter: (value: unknown) => exactNumber(value, locale),
  };
  const grid = <CartesianGrid stroke={palette.line} vertical={false} />;
  // RTL charts read right-to-left: the earliest category belongs on the right.
  const xAxis = (
    <XAxis
      dataKey={x}
      reversed={rtl}
      tick={axis}
      tickLine={false}
      axisLine={{ stroke: palette.line }}
    />
  );
  const yAxis = (
    <YAxis
      orientation={rtl ? 'right' : 'left'}
      tick={axis}
      tickLine={false}
      axisLine={false}
      tickFormatter={(value: number) => compactNumber(value, locale)}
      width={48}
    />
  );
  // Recharts' Legend exposes no className, so wrapperStyle is the only way to size it.
  const legend = series.length > 1 ? <Legend wrapperStyle={{ fontSize: 12 }} /> : null; // theme-tokens-ignore
  const color = (i: number) => palette.series[i % palette.series.length] ?? FALLBACK_SERIES[0];
  // A donut draws only the first y column, so the Metrics Hub mark is about that one only.
  const plotted = type === 'donut' ? series.slice(0, 1) : series;

  return (
    <ChartFrame view={view} title={title} marks={marksOf(view, plotted)}>
      {/* aria-hidden: the SVG is decorative because the same rows are published as a real table
          below. A screen-reader user gets the data, not a shrug. */}
      <div aria-hidden="true">
        <ResponsiveContainer width="100%" height={height}>
          {type === 'line' ? (
            <LineChart data={data}>
              {grid}
              {xAxis}
              {yAxis}
              <Tooltip {...tooltip} />
              {legend}
              {series.map((key, i) => (
                <Line
                  key={key}
                  type="monotone"
                  dataKey={key}
                  stroke={color(i)}
                  strokeWidth={2}
                  dot={false}
                />
              ))}
            </LineChart>
          ) : type === 'area' ? (
            <AreaChart data={data}>
              {grid}
              {xAxis}
              {yAxis}
              <Tooltip {...tooltip} />
              {legend}
              {series.map((key, i) => (
                <Area
                  key={key}
                  type="monotone"
                  dataKey={key}
                  stroke={color(i)}
                  fill={color(i)}
                  fillOpacity={0.15}
                  strokeWidth={2}
                />
              ))}
            </AreaChart>
          ) : type === 'donut' ? (
            <PieChart>
              <Tooltip {...tooltip} />
              <Pie
                data={data}
                dataKey={series[0] ?? ''}
                nameKey={x}
                innerRadius="55%"
                outerRadius="80%"
                paddingAngle={2}
              >
                {data.map((row, i) => (
                  <Cell key={String(row[x])} fill={color(i)} />
                ))}
              </Pie>
              <Legend wrapperStyle={{ fontSize: 12 }} /> {/* theme-tokens-ignore */}
            </PieChart>
          ) : (
            <BarChart data={data}>
              {grid}
              {xAxis}
              {yAxis}
              <Tooltip {...tooltip} cursor={{ fill: palette.line, fillOpacity: 0.35 }} />
              {legend}
              {series.map((key, i) => (
                <Bar
                  key={key}
                  dataKey={key}
                  fill={color(i)}
                  radius={[4, 4, 0, 0]}
                  stackId={type === 'stacked-bar' ? 'stack' : undefined}
                />
              ))}
            </BarChart>
          )}
        </ResponsiveContainer>
      </div>

      {showTable && (
        <details className="mt-3">
          <summary className="cursor-pointer rounded-tag text-caption text-ink-muted focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ink">
            {t('showNumbers')}
          </summary>
          <div className="mt-2">
            <DataTable columns={view.columns} rows={view.rows} />
          </div>
        </details>
      )}
    </ChartFrame>
  );
}

// The Metrics Hub marks: verified, not aligned with the verified metric, or not verified yet. The
// tooltip says what to do about it. Nothing at all when Citadel has not said, or when a match is
// waiting for an analyst. Driven by Citadel (server/metricsHub.ts); don't remove them or fake one
// from the page.
function HubMarks({ marks }: { marks: ChartMarks }) {
  const { t } = useI18n();
  return (
    <>
      <CardMark
        columns={marks.verified}
        Icon={BadgeCheck}
        tone="text-success-ink"
        label={t('verified')}
        titleOf={(metrics) => t('verifiedTitle', { metrics })}
      />
      <CardMark
        columns={marks.notAligned}
        Icon={TriangleAlert}
        tone="text-warning-ink"
        label={t('notAligned')}
        titleOf={(metrics) => t('notAlignedTitle', { metrics })}
      />
      {marks.notVerified && (
        // There is no metric to link to, so it opens the advice instead: a title alone never
        // reaches a phone or a keyboard.
        <details className="text-caption text-ink-muted">
          <summary
            title={t('notVerifiedTitle')}
            className="inline-flex cursor-pointer list-none items-center gap-1 rounded-tag hover:underline focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ink [&::-webkit-details-marker]:hidden"
          >
            <CircleDashed className="size-4" aria-hidden="true" />
            {t('notVerified')}
          </summary>
          <p className="mt-1">{t('notVerifiedTitle')}</p>
        </details>
      )}
    </>
  );
}

function CardMark({
  columns,
  Icon,
  tone,
  label,
  titleOf,
}: {
  columns: VerifiedColumn[];
  Icon: LucideIcon;
  tone: string;
  label: string;
  titleOf: (metrics: string) => string;
}) {
  const first = columns[0];
  if (!first) return null;
  // Metric names are usually Latin; the isolates keep them whole inside an Arabic sentence
  // (a title attribute can't hold a <bdi>).
  const metrics = [...new Set(columns.map((v) => v.metric))]
    .map((m) => `\u2068${m}\u2069`)
    .join(', ');
  const title = titleOf(metrics);
  return (
    <a
      href={first.url}
      target="_blank"
      rel="noopener noreferrer"
      title={title}
      aria-label={title}
      className={`inline-flex shrink-0 items-center gap-1 rounded-tag text-caption font-semibold ${tone} hover:underline focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ink`}
    >
      <Icon className="size-4" aria-hidden="true" />
      {label}
    </a>
  );
}

// Heading, description and freshness — identical to ViewBlock's, because a chart is a view and
// should carry the same provenance. An unlabelled chart implies live data; this one never does.
function ChartFrame({
  view,
  title,
  marks,
  children,
}: {
  view: ViewData;
  title?: string;
  marks?: ChartMarks;
  children: React.ReactNode;
}) {
  const { t, formatRelative } = useI18n();
  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <h3 className="text-body font-semibold text-ink">{title ?? view.title}</h3>
        {marks && <HubMarks marks={marks} />}
      </div>
      <p className="text-body text-ink-muted">{view.description}</p>
      {view.configured && view.dataAsOf !== null && (
        <p className="mt-1 text-caption text-ink-muted">
          {t('updated', { time: formatRelative(view.dataAsOf) })}
        </p>
      )}
      <div className="mt-4">{children}</div>
    </div>
  );
}

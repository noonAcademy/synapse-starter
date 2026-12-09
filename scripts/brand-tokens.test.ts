import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync('client/brand/noon.css', 'utf8');

function block(selector: string, from = 0): Record<string, string> {
  const start = css.indexOf(`${selector} {`, from);
  expect(start, selector).toBeGreaterThanOrEqual(0);
  const body = css.slice(start, css.indexOf('}', start));
  return Object.fromEntries(
    [...body.matchAll(/--noon-([\w-]+):\s*([^;]+);/g)].map((match) => [
      match[1],
      match[2]
        ?.replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\s+/g, ' ')
        .trim(),
    ]),
  ) as Record<string, string>;
}

type Rgba = [number, number, number, number];

function parseColor(value: string): Rgba {
  const hex = value.match(/^#([0-9a-f]{6})$/i)?.[1];
  if (hex) {
    return [0, 2, 4]
      .map((index) => Number.parseInt(hex.slice(index, index + 2), 16))
      .concat(1) as Rgba;
  }
  const rgba = value.match(/^rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)$/i);
  if (!rgba) throw new Error(`Unsupported colour: ${value}`);
  return [Number(rgba[1]), Number(rgba[2]), Number(rgba[3]), Number(rgba[4])];
}

function composite(foreground: Rgba, background: Rgba): Rgba {
  const alpha = foreground[3] + background[3] * (1 - foreground[3]);
  return [
    ...[0, 1, 2].map(
      (index) =>
        ((foreground[index] ?? 0) * foreground[3] +
          (background[index] ?? 0) * background[3] * (1 - foreground[3])) /
        alpha,
    ),
    alpha,
  ] as Rgba;
}

function luminance(color: Rgba): number {
  const channels = color.slice(0, 3).map((value) => {
    const channel = value / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (channels[0] ?? 0) + 0.7152 * (channels[1] ?? 0) + 0.0722 * (channels[2] ?? 0);
}

function contrast(foreground: string, background: string, ground?: string): number {
  const base = parseColor(ground ?? background);
  const bg = ground ? composite(parseColor(background), base) : parseColor(background);
  const fg = composite(parseColor(foreground), bg);
  const [high, low] = [luminance(fg), luminance(bg)].sort((a, b) => b - a);
  return ((high ?? 0) + 0.05) / ((low ?? 0) + 0.05);
}

const light = block(':root');
const dark = block(':root[data-theme="dark"]');
const systemDark = block(':root:not([data-theme="light"])');
const CHARTS = ['chart-1', 'chart-2', 'chart-3', 'chart-4', 'chart-5', 'chart-6'];

describe.each([
  ['light', light],
  ['dark', dark],
] as const)('%s Proven Routes palette', (_name, palette) => {
  it.each(['ink', 'ink-muted', 'primary-ink', 'link', 'next-ink'])(
    '%s is AA text on page and card',
    (token) => {
      for (const background of ['surface', 'card']) {
        expect(
          contrast(palette[token] as string, palette[background] as string),
          `${token} on ${background}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    },
  );

  it.each(CHARTS)('%s reaches 3:1 on a card', (token) => {
    expect(contrast(palette[token] as string, palette.card as string)).toBeGreaterThanOrEqual(3);
  });

  it('uses readable labels on primary actions', () => {
    expect(
      contrast(palette['on-primary'] as string, palette.primary as string),
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrast(palette['on-primary'] as string, palette['primary-strong'] as string),
    ).toBeGreaterThanOrEqual(4.5);
  });

  it.each(['success', 'warning', 'danger'] as const)(
    '%s keeps hue for indicators and AA ink on tint',
    (state) => {
      expect(
        contrast(palette[state] as string, palette.card as string),
        `${state} indicator`,
      ).toBeGreaterThanOrEqual(3);
      expect(
        contrast(
          palette[`${state}-ink`] as string,
          palette[`${state}-surface`] as string,
          palette.surface as string,
        ),
        `${state} ink on tint`,
      ).toBeGreaterThanOrEqual(4.5);
    },
  );

  it('keeps the Next mark and text independently readable on the Next tint', () => {
    expect(
      contrast(palette['next-mark'] as string, palette['next-surface'] as string),
    ).toBeGreaterThanOrEqual(3);
    expect(
      contrast(palette['next-ink'] as string, palette['next-surface'] as string),
    ).toBeGreaterThanOrEqual(4.5);
  });
});

it('uses exactly the same roles for explicit and system dark mode', () => {
  expect(systemDark).toEqual(dark);
  expect(Object.keys(dark).sort()).toEqual(Object.keys(light).sort());
});

it('keeps intent-specific shapes, source button heights and layered shadows', () => {
  expect(css).toContain('--radius-card: 1.375rem');
  expect(css).toContain('--radius-sheet: 1.5rem');
  expect(css).toContain('--radius-tile: 0.75rem');
  expect(css).toContain('--radius-input: 0.5rem');
  expect(css).toContain('--radius-button: 9999px');
  expect(css).toContain('--height-button-l: 2.5rem');
  expect(css).toContain('--height-button-m: 2.5rem');
  expect(css).toContain('--height-button-s: 2rem');
  expect(css).toContain('--height-button-xs: 2rem');
  expect(light['shadow-card']).toContain('0 8px 20px -16px');
  expect(dark['shadow-card']).toContain('rgba(241, 235, 221, 0.07)');
});

it('rebinds public semantic variables in the console scope, isolating both app override styles', () => {
  const start = css.indexOf('.synapse-console {');
  const consoleBlock = css.slice(start, css.indexOf('\n}', start));
  for (const role of [
    '--noon-primary: #5fd3a8',
    '--noon-next-surface: #f4e4da',
    '--noon-disabled: #ededeb',
    '--noon-facet-a: #f7f5f2',
    '--color-primary: var(--noon-primary)',
    '--color-surface: var(--noon-surface)',
    '--color-ink: var(--noon-ink)',
    '--color-link: var(--noon-link)',
    '--color-next-surface: var(--noon-next-surface)',
    '--color-disabled: var(--noon-disabled)',
    '--color-facet-a: var(--noon-facet-a)',
    '--shadow-card: var(--noon-shadow-card)',
    '--radius-card: 1.375rem',
    '--font-app:',
  ]) {
    expect(consoleBlock, role).toContain(role);
  }
});

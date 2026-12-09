// @vitest-environment jsdom
import { render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { facetPolygonPoints, HeaderFacets } from './HeaderFacets';
import { forgetPreferenceMemory, setLanguage } from './preferences';

afterEach(() => {
  setLanguage('en');
  forgetPreferenceMemory();
});

describe('<HeaderFacets />', () => {
  it('mirrors the geometry without changing its tones', () => {
    const ltr = facetPolygonPoints(false);
    const rtl = facetPolygonPoints(true);
    expect(ltr.map((plane) => plane.tone)).toEqual(rtl.map((plane) => plane.tone));
    expect(ltr[0]?.points).toBe('0,0 700,0 0,100');
    expect(rtl[0]?.points).toBe('1000,0 300,0 1000,100');
  });

  it('is decorative and uses only semantic facet tokens', () => {
    const { container } = render(<HeaderFacets />);
    const svg = container.querySelector('svg');
    expect(svg?.getAttribute('aria-hidden')).toBe('true');
    expect(
      [...container.querySelectorAll('polygon')].map((node) => node.getAttribute('fill')),
    ).toEqual(['var(--color-facet-c)', 'var(--color-facet-b)', 'var(--color-facet-a)']);
  });

  it('can pin direction for a fixed-LTR surface independently of saved language', () => {
    setLanguage('ar');
    const { container } = render(<HeaderFacets direction="ltr" />);
    expect(container.querySelector('polygon')?.getAttribute('points')).toBe('0,0 700,0 0,100');
  });
});

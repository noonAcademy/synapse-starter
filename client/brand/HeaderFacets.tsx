import { useI18n } from './i18n';

export const FACETS_VIEWBOX_WIDTH = 1000;
export const FACETS_VIEWBOX_HEIGHT = 240;

type FacetTone = 'a' | 'b' | 'c';

const FACET_PLANES: { points: [number, number][]; tone: FacetTone }[] = [
  {
    points: [
      [0, 0],
      [700, 0],
      [0, 100],
    ],
    tone: 'c',
  },
  {
    points: [
      [700, 0],
      [1000, 0],
      [1000, 18],
      [0, 116],
      [0, 100],
    ],
    tone: 'b',
  },
  {
    points: [
      [0, 116],
      [1000, 18],
      [1000, 42],
      [0, 138],
    ],
    tone: 'a',
  },
];

export function facetPolygonPoints(isRtl: boolean) {
  return FACET_PLANES.map(({ points, tone }) => ({
    tone,
    points: points.map(([x, y]) => `${isRtl ? FACETS_VIEWBOX_WIDTH - x : x},${y}`).join(' '),
  }));
}

export function HeaderFacets({
  className = '',
  direction,
}: {
  className?: string;
  direction?: 'ltr' | 'rtl';
}) {
  const { dir: languageDirection } = useI18n();
  const polygons = facetPolygonPoints((direction ?? languageDirection) === 'rtl');

  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox={`0 0 ${FACETS_VIEWBOX_WIDTH} ${FACETS_VIEWBOX_HEIGHT}`}
      preserveAspectRatio="none"
      className={`pointer-events-none absolute inset-x-0 top-0 h-24 w-full overflow-hidden ${className}`}
    >
      {polygons.map(({ tone, points }) => (
        <polygon key={tone} points={points} fill={`var(--color-facet-${tone})`} />
      ))}
    </svg>
  );
}

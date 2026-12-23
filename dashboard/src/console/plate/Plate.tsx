import { memo, useMemo } from 'react';
import { Level, Plate as PlateData } from '../api/types';
import { CONTOUR_FRACTIONS, contourPath, densityGrid } from './contours';

export const SHAPES = ['circle', 'square', 'triangle', 'diamond', 'plus'] as const;
export type Shape = (typeof SHAPES)[number];

/** Solid marks are the two highest classifications; the rest are hollow. Read from the data, not a score cut. */
export const SOLID_LEVELS: ReadonlySet<Level> = new Set<Level>(['CRITICAL', 'HIGH']);

const M = { left: 52, right: 18, top: 30, bottom: 56 };
const BONE = '#E9DFC8';
const AMBER = '#FFB000';

export function plateHeight(width: number): number {
  return Math.round(Math.min(700, Math.max(380, width * 0.72)));
}

export function markPath(shape: Shape, x: number, y: number, r: number): string {
  switch (shape) {
    case 'circle':
      return `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;
    case 'square':
      return `M${x - r} ${y - r}h${2 * r}v${2 * r}h${-2 * r}Z`;
    case 'triangle':
      return `M${x} ${y - r * 1.25}L${x + r * 1.15} ${y + r * 0.85}L${x - r * 1.15} ${y + r * 0.85}Z`;
    case 'diamond':
      return `M${x} ${y - r * 1.3}L${x + r * 1.1} ${y}L${x} ${y + r * 1.3}L${x - r * 1.1} ${y}Z`;
    case 'plus':
      return `M${x - r} ${y}h${2 * r}M${x} ${y - r}v${2 * r}`;
  }
}

export type PlateProps = {
  plate: PlateData;
  width: number;
  selectedId: number | null;
  /** Sources whose latest scan failed; their label is drawn in the failure colour. */
  failingSources: ReadonlySet<string>;
  onSelect: (id: number) => void;
};

type Placed = { id: number; x: number; y: number; src: number; solid: boolean; r: number };

function PlateImpl({ plate, width, selectedId, failingSources, onSelect }: PlateProps) {
  const height = plateHeight(width);
  const x0 = M.left;
  const x1 = width - M.right;
  const y0 = M.top;
  const y1 = height - M.bottom;
  const px = (v: number) => x0 + (v / 10) * (x1 - x0);
  const py = (v: number) => y1 - (v / 10) * (y1 - y0);

  const placed = useMemo<Placed[]>(
    () =>
      plate.points.map(([id, src, lvl, threat, opp]) => {
        const level = plate.levels[lvl];
        return { id, x: px(threat), y: py(opp), src, solid: SOLID_LEVELS.has(level), r: 2.4 + (threat + opp) / 20 * 1.6 };
      }),
    // px and py are pure functions of width and height
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [plate, width, height]
  );

  const contours = useMemo(() => {
    if (plate.points.length < 3) return [];
    const grid = densityGrid(
      plate.points.map((p) => [p[3], p[4]] as const),
      96,
      72,
      0.5
    );
    const project = (col: number, row: number) => [px(col * (10 / grid.cols)), py(10 - row * (10 / grid.rows))] as const;
    return CONTOUR_FRACTIONS.map((f, i) => ({
      d: contourPath(grid, f * grid.max, project),
      opacity: 0.16 + i * 0.1,
      width: i > 5 ? 1.6 : 1.1,
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plate, width, height]);

  const labels = useMemo(() => {
    return plate.sources.map((name, src) => {
      const pts = plate.points.filter((p) => p[1] === src);
      if (pts.length === 0) return null;
      const xs = pts.map((p) => p[3]).sort((a, b) => a - b);
      const ys = pts.map((p) => p[4]).sort((a, b) => a - b);
      const mid = Math.floor(pts.length / 2);
      return { name, count: pts.length, x: px(xs[mid]), y: py(ys[mid]) };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plate, width, height]);

  const handleClick = (event: React.MouseEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const mx = event.clientX - box.left;
    const my = event.clientY - box.top;
    let best: Placed | null = null;
    let bestD = 18 * 18;
    for (const p of placed) {
      const d = (p.x - mx) ** 2 + (p.y - my) ** 2;
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    if (best) onSelect(best.id);
  };

  const shapes = useMemo(() => shapeAssignment(plate.sources), [plate.sources]);
  const selected = placed.find((p) => p.id === selectedId) ?? null;

  return (
    <svg
      className="plate"
      width={width}
      height={height}
      role="img"
      aria-label={`${plate.count} scored discoveries by threat score across and opportunity score up. Select a mark for detail, or use the ranked list.`}
      onClick={handleClick}
    >
      {contours.map((c, i) => (
        <path key={i} d={c.d} fill="none" stroke={AMBER} strokeOpacity={c.opacity} strokeWidth={c.width} strokeLinecap="round" />
      ))}
      <line x1={px(5)} x2={px(5)} y1={y0} y2={y1} className="plate-grid" />
      <line x1={x0} x2={x1} y1={py(5)} y2={py(5)} className="plate-grid" />
      <line x1={x0} x2={x1} y1={y1} y2={y1} className="plate-axis" />
      <line x1={x0} x2={x0} y1={y0} y2={y1} className="plate-axis" />
      {[0, 5, 10].map((v) => (
        <g key={v}>
          <line x1={px(v)} x2={px(v)} y1={y1} y2={y1 + 7} className="plate-axis" />
          <text x={px(v)} y={y1 + 24} textAnchor="middle" className="plate-tick">{v}</text>
          <line x1={x0 - 7} x2={x0} y1={py(v)} y2={py(v)} className="plate-axis" />
          <text x={x0 - 14} y={py(v) + 4} textAnchor="end" className="plate-tick">{v}</text>
        </g>
      ))}
      <text x={(x0 + x1) / 2} y={y1 + 46} textAnchor="middle" className="plate-axis-title">Threat score</text>
      <text x={x0} y={y0 - 12} className="plate-axis-title">Opportunity score</text>
      {placed.map((p) => {
        const shape = shapes[p.src];
        return (
          <path
            key={p.id}
            d={markPath(shape, p.x, p.y, p.r)}
            fill={p.solid && shape !== 'plus' ? BONE : 'none'}
            stroke={BONE}
            strokeWidth={1.2}
          />
        );
      })}
      {labels.map((l) =>
        l ? (
          <text
            key={l.name}
            x={l.x}
            y={l.y - 22}
            textAnchor="middle"
            className={failingSources.has(l.name) ? 'plate-label plate-label-fail' : 'plate-label'}
          >
            {l.name}, {l.count}
            {failingSources.has(l.name) ? ', scan failing' : ''}
          </text>
        ) : null
      )}
      {selected ? <circle cx={selected.x} cy={selected.y} r={13} fill="none" stroke={AMBER} strokeWidth={2} /> : null}
    </svg>
  );
}

export const PlateView = memo(PlateImpl);

/**
 * One shape per source, assigned in alphabetical order of source name so a
 * source keeps its shape when the window or the newest rows change.
 */
export function shapeAssignment(sources: readonly string[]): Shape[] {
  const order = [...sources].sort();
  return sources.map((name) => SHAPES[order.indexOf(name) % SHAPES.length]);
}

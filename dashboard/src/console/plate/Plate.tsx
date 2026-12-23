import { memo, useMemo, useRef, useState } from 'react';
import { Level, Plate as PlateData } from '../api/types';
import { Box, boxFromDrag } from './brush';
import { CHANGE_FRACTIONS, changeGrid, extent, negated, splitByTime } from './change';
import { CONTOUR_FRACTIONS, contourPath, densityGrid } from './contours';

export const SHAPES = ['circle', 'square', 'triangle', 'diamond', 'plus'] as const;
export type Shape = (typeof SHAPES)[number];

/** Solid marks are the two highest classifications; the rest are hollow. Read from the data, not a score cut. */
export const SOLID_LEVELS: ReadonlySet<Level> = new Set<Level>(['CRITICAL', 'HIGH']);

const M = { left: 52, right: 18, top: 30, bottom: 56 };
const BONE = '#E9DFC8';
const AMBER = '#FFB000';
const MUTED = '#9A917A';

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
  /** `density` draws where marks pile up. `change` draws last 24 h against the previous days. */
  mode?: 'density' | 'change';
  /** Required in `change` mode: the epoch second that splits recent from baseline, and the baseline length in days. */
  change?: { cutoffEpoch: number; baselineDays: number };
  /** The brushed box in score space, and a way to set or clear it. Brushing is mouse and pen only. */
  brush?: Box | null;
  onBrush?: (box: Box | null) => void;
  /** Discoveries the operator marked for review: drawn with a bracket. */
  marked?: ReadonlySet<number>;
};

type Placed = { id: number; x: number; y: number; src: number; solid: boolean; r: number; recent: boolean };

function PlateImpl({ plate, width, selectedId, failingSources, onSelect, mode = 'density', change, brush = null, onBrush, marked }: PlateProps) {
  const height = plateHeight(width);
  const x0 = M.left;
  const x1 = width - M.right;
  const y0 = M.top;
  const y1 = height - M.bottom;
  const px = (v: number) => x0 + (v / 10) * (x1 - x0);
  const py = (v: number) => y1 - (v / 10) * (y1 - y0);

  const placed = useMemo<Placed[]>(
    () =>
      plate.points.map(([id, src, lvl, threat, opp, epoch]) => {
        const level = plate.levels[lvl];
        return {
          id, x: px(threat), y: py(opp), src, solid: SOLID_LEVELS.has(level), r: 2.4 + (threat + opp) / 20 * 1.6,
          recent: mode !== 'change' || !change || epoch >= change.cutoffEpoch,
        };
      }),
    // px and py are pure functions of width and height
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [plate, width, height, mode, change]
  );

  const contours = useMemo(() => {
    if (plate.points.length < 3) return [];
    const cols = 96;
    const rows = 72;
    const project = (col: number, row: number) => [px(col * (10 / cols)), py(10 - row * (10 / rows))] as const;
    if (mode === 'change') {
      if (!change || change.baselineDays <= 0) return [];
      const { recent, baseline } = splitByTime(plate.points, change.cutoffEpoch);
      const grid = changeGrid(recent, baseline, change.baselineDays, cols, rows, 0.5);
      if (grid.max === 0) return [];
      const down = negated(grid);
      // Rises and falls are each scaled to their own largest value, so a quiet area still shows its shape.
      const { rise, fall } = extent(grid);
      const up = rise > 0 ? CHANGE_FRACTIONS.map((f, i) => ({
        d: contourPath(grid, f * rise, project), opacity: 0.35 + i * 0.2, width: i > 1 ? 1.8 : 1.2, dashed: false,
      })) : [];
      const less = fall > 0 ? CHANGE_FRACTIONS.map((f, i) => ({
        d: contourPath(down, f * fall, project), opacity: 0.45 + i * 0.12, width: 1.1, dashed: true,
      })) : [];
      return [...less, ...up];
    }
    const grid = densityGrid(
      plate.points.map((p) => [p[3], p[4]] as const),
      cols,
      rows,
      0.5
    );
    return CONTOUR_FRACTIONS.map((f, i) => ({
      d: contourPath(grid, f * grid.max, project),
      opacity: 0.16 + i * 0.1,
      width: i > 5 ? 1.6 : 1.1,
      dashed: false,
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plate, width, height, mode, change]);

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

  const frame = { x0, x1, y0, y1 };
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);
  const [live, setLive] = useState<Box | null>(null);

  const local = (event: React.PointerEvent<SVGSVGElement> | React.MouseEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };

  const onPointerDown = (event: React.PointerEvent<SVGSVGElement>) => {
    // Touch keeps scrolling the page; a tap still selects through click.
    if (!onBrush || event.pointerType === 'touch' || event.button !== 0) return;
    const at = local(event);
    drag.current = { x: at.x, y: at.y, moved: false };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };
  const onPointerMove = (event: React.PointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (!d) return;
    const at = local(event);
    const next = boxFromDrag(frame, d.x, d.y, at.x, at.y);
    if (next) {
      d.moved = true;
      setLive(next);
    }
  };
  const onPointerUp = (event: React.PointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    if (d.moved) {
      const at = local(event);
      const box = boxFromDrag(frame, d.x, d.y, at.x, at.y);
      suppressClick.current = true;
      setLive(null);
      if (box) onBrush?.(box);
    }
  };

  const handleClick = (event: React.MouseEvent<SVGSVGElement>) => {
    if (suppressClick.current) {
      suppressClick.current = false;
      return;
    }
    const at = local(event);
    let best: Placed | null = null;
    let bestD = 18 * 18;
    for (const p of placed) {
      const d = (p.x - at.x) ** 2 + (p.y - at.y) ** 2;
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    if (best) onSelect(best.id);
    else if (brush) onBrush?.(null);
  };

  const shownBox = live ?? brush;
  const boxRect = shownBox
    ? { x: px(shownBox.t0), y: py(shownBox.o1), w: px(shownBox.t1) - px(shownBox.t0), h: py(shownBox.o0) - py(shownBox.o1) }
    : null;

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
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
    >
      {contours.map((c, i) => (
        <path key={i} d={c.d} fill="none" stroke={c.dashed ? MUTED : AMBER} strokeOpacity={c.opacity} strokeWidth={c.width} strokeLinecap="round" strokeDasharray={c.dashed ? '4 5' : undefined} />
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
            opacity={p.recent ? 1 : 0.32}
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
      {marked
        ? placed.filter((p) => marked.has(p.id)).map((p) => (
            <rect key={`m${p.id}`} x={p.x - p.r - 4} y={p.y - p.r - 4} width={2 * p.r + 8} height={2 * p.r + 8} fill="none" stroke={AMBER} strokeWidth={1.4} strokeDasharray="3 2" />
          ))
        : null}
      {boxRect ? (
        <rect x={boxRect.x} y={boxRect.y} width={boxRect.w} height={boxRect.h} className="plate-brush" />
      ) : null}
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

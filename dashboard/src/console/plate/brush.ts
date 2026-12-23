import { PlatePoint } from './change';

/** A box in score space. Threat runs across, opportunity up, both 0 to 10. */
export type Box = { t0: number; t1: number; o0: number; o1: number };

export const BULK_ARCHIVE_MAX = 200;
const MIN_DRAG_PX = 4;

export type Frame = { x0: number; x1: number; y0: number; y1: number };

export function scoreAt(frame: Frame, px: number, py: number): { threat: number; opportunity: number } {
  const clamp = (v: number) => Math.min(10, Math.max(0, v));
  return {
    threat: clamp(((px - frame.x0) / (frame.x1 - frame.x0)) * 10),
    opportunity: clamp(((frame.y1 - py) / (frame.y1 - frame.y0)) * 10),
  };
}

export function boxFromDrag(frame: Frame, ax: number, ay: number, bx: number, by: number): Box | null {
  if (Math.hypot(bx - ax, by - ay) < MIN_DRAG_PX) return null;
  const a = scoreAt(frame, ax, ay);
  const b = scoreAt(frame, bx, by);
  return {
    t0: Math.min(a.threat, b.threat),
    t1: Math.max(a.threat, b.threat),
    o0: Math.min(a.opportunity, b.opportunity),
    o1: Math.max(a.opportunity, b.opportunity),
  };
}

export function pointsInBox(points: ReadonlyArray<PlatePoint>, box: Box): PlatePoint[] {
  return points.filter((p) => p[3] >= box.t0 && p[3] <= box.t1 && p[4] >= box.o0 && p[4] <= box.o1);
}

export type Composition = {
  bySource: Array<{ source: string; count: number }>;
  byLevel: Array<{ level: string; count: number }>;
  threatMin: number;
  threatMax: number;
};

export function compose(picked: ReadonlyArray<PlatePoint>, sources: readonly string[], levels: readonly string[]): Composition {
  const s = new Map<string, number>();
  const l = new Map<string, number>();
  let lo = Infinity;
  let hi = -Infinity;
  for (const p of picked) {
    s.set(sources[p[1]], (s.get(sources[p[1]]) ?? 0) + 1);
    l.set(levels[p[2]], (l.get(levels[p[2]]) ?? 0) + 1);
    lo = Math.min(lo, p[3]);
    hi = Math.max(hi, p[3]);
  }
  const rank = (m: Map<string, number>, key: 'source' | 'level') =>
    [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([name, count]) => ({ [key]: name, count }));
  return {
    bySource: rank(s, 'source') as Composition['bySource'],
    byLevel: levels
      .filter((lv) => l.has(lv))
      .map((lv) => ({ level: lv, count: l.get(lv) as number })),
    threatMin: lo,
    threatMax: hi,
  };
}

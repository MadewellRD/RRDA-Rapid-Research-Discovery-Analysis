import { describe, expect, it } from 'vitest';
import { Frame, boxFromDrag, compose, pointsInBox, scoreAt } from '../../console/plate/brush';
import { PlatePoint } from '../../console/plate/change';

const frame: Frame = { x0: 100, x1: 600, y0: 20, y1: 420 };
const pt = (id: number, src: number, lvl: number, t: number, o: number): PlatePoint => [id, src, lvl, t, o, 0];

describe('scoreAt', () => {
  it('maps pixels to scores with the origin bottom left and clamps outside the frame', () => {
    expect(scoreAt(frame, 100, 420)).toEqual({ threat: 0, opportunity: 0 });
    expect(scoreAt(frame, 600, 20)).toEqual({ threat: 10, opportunity: 10 });
    expect(scoreAt(frame, 350, 220)).toEqual({ threat: 5, opportunity: 5 });
    expect(scoreAt(frame, 0, 999)).toEqual({ threat: 0, opportunity: 0 });
    expect(scoreAt(frame, 9999, -5)).toEqual({ threat: 10, opportunity: 10 });
  });
});

describe('boxFromDrag', () => {
  it('ignores a drag shorter than 4 px so a click stays a click', () => {
    expect(boxFromDrag(frame, 200, 200, 202, 201)).toBeNull();
  });
  it('orders the corners whichever way the drag went', () => {
    const a = boxFromDrag(frame, 350, 220, 600, 20)!;
    const b = boxFromDrag(frame, 600, 20, 350, 220)!;
    expect(a).toEqual(b);
    expect(a).toEqual({ t0: 5, t1: 10, o0: 5, o1: 10 });
  });
});

describe('pointsInBox', () => {
  it('includes the edges and excludes what is outside', () => {
    const pts = [pt(1, 0, 0, 5, 5), pt(2, 0, 0, 5.01, 5), pt(3, 0, 0, 4.9, 5)];
    expect(pointsInBox(pts, { t0: 5, t1: 5, o0: 5, o1: 5 }).map((p) => p[0])).toEqual([1]);
    expect(pointsInBox(pts, { t0: 5, t1: 6, o0: 0, o1: 10 }).map((p) => p[0])).toEqual([1, 2]);
  });
});

describe('compose', () => {
  it('counts by source and level in level order and reports the threat range', () => {
    const levels = ['CRITICAL', 'HIGH', 'MEDIUM'];
    const sources = ['github', 'hn'];
    const c = compose([pt(1, 0, 1, 6, 1), pt(2, 1, 0, 9, 1), pt(3, 0, 1, 7, 1)], sources, levels);
    expect(c.bySource).toEqual([{ source: 'github', count: 2 }, { source: 'hn', count: 1 }]);
    expect(c.byLevel).toEqual([{ level: 'CRITICAL', count: 1 }, { level: 'HIGH', count: 2 }]);
    expect([c.threatMin, c.threatMax]).toEqual([6, 9]);
  });
});

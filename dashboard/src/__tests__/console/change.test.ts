import { describe, expect, it } from 'vitest';
import { PlatePoint, baselineSpanDays, changeGrid, extent, negated, splitByTime } from '../../console/plate/change';

const pt = (id: number, threat: number, opp: number, epoch: number): PlatePoint => [id, 0, 0, threat, opp, epoch];
const DAY = 86_400;
const CUT = 1_000_000;

function valueAt(grid: ReturnType<typeof changeGrid>, threat: number, opp: number): number {
  const i = Math.round(threat / (10 / grid.cols));
  const j = Math.round((10 - opp) / (10 / grid.rows));
  return grid.values[j * (grid.cols + 1) + i];
}

describe('splitByTime', () => {
  it('puts the cutoff second in the recent group', () => {
    const { recent, baseline } = splitByTime([pt(1, 1, 1, CUT), pt(2, 1, 1, CUT - 1)], CUT);
    expect(recent.map((p) => p[0])).toEqual([1]);
    expect(baseline.map((p) => p[0])).toEqual([2]);
  });
});

describe('baselineSpanDays', () => {
  it('is zero with no baseline and seven when the plate is complete', () => {
    expect(baselineSpanDays([], CUT, false)).toBe(0);
    expect(baselineSpanDays([pt(1, 1, 1, CUT - DAY)], CUT, false)).toBe(7);
  });
  it('shrinks to the rows that arrived when the plate was cut at its cap', () => {
    expect(baselineSpanDays([pt(1, 1, 1, CUT - 2 * DAY)], CUT, true)).toBeCloseTo(2, 5);
    expect(baselineSpanDays([pt(1, 1, 1, CUT - 20 * DAY)], CUT, true)).toBe(7);
  });
});

describe('changeGrid', () => {
  it('is positive where today is busier than the usual daily rate and negative where it is quieter', () => {
    const recent = [pt(1, 8, 8, CUT), pt(2, 8, 8, CUT)];
    const baseline = [pt(3, 2, 2, CUT - DAY), pt(4, 2, 2, CUT - 2 * DAY)];
    const grid = changeGrid(recent, baseline, 7, 100, 100, 0.5);
    expect(valueAt(grid, 8, 8)).toBeCloseTo(2, 1);
    expect(valueAt(grid, 2, 2)).toBeCloseTo(-2 / 7, 1);
    expect(grid.max).toBeCloseTo(2, 1);
  });

  it('is flat where the day matches the usual rate', () => {
    const recent = [pt(1, 5, 5, CUT)];
    const baseline = Array.from({ length: 7 }, (_, i) => pt(10 + i, 5, 5, CUT - (i + 1) * DAY));
    const grid = changeGrid(recent, baseline, 7, 100, 100, 0.5);
    expect(Math.abs(valueAt(grid, 5, 5))).toBeLessThan(1e-4);
  });

  it('treats everything as new when there is no baseline span', () => {
    const grid = changeGrid([pt(1, 5, 5, CUT)], [], 0, 50, 50, 0.5);
    expect(grid.max).toBeCloseTo(1, 1);
  });

  it('negated flips the sign without changing max', () => {
    const grid = changeGrid([pt(1, 5, 5, CUT)], [], 7, 20, 20, 0.5);
    const n = negated(grid);
    expect(n.max).toBe(grid.max);
    expect(n.values[10 * 21 + 10]).toBeCloseTo(-grid.values[10 * 21 + 10], 6);
  });
});

describe('extent', () => {
  it('reports the largest rise and fall separately', () => {
    const grid = changeGrid([pt(1, 8, 8, CUT), pt(2, 8, 8, CUT)], [pt(3, 2, 2, CUT - DAY)], 7, 100, 100, 0.5);
    const { rise, fall } = extent(grid);
    expect(rise).toBeCloseTo(2, 1);
    expect(fall).toBeCloseTo(1 / 7, 1);
  });
});

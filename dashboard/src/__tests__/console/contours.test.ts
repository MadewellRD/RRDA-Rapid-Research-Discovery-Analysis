import { describe, expect, it } from 'vitest';
import { contourPath, densityGrid } from '../../console/plate/contours';

describe('densityGrid', () => {
  it('peaks at the cell nearest a lone point, with row 0 as score 10', () => {
    const grid = densityGrid([[5, 8]], 100, 100, 0.5);
    let peak = 0;
    let at = -1;
    grid.values.forEach((v, i) => {
      if (v > peak) {
        peak = v;
        at = i;
      }
    });
    const stride = grid.cols + 1;
    expect(at % stride).toBe(50); // threat 5 of 10 across 100 cells
    expect(Math.floor(at / stride)).toBe(20); // opportunity 8 is 20 cells below the top
    expect(grid.max).toBeCloseTo(1, 5);
  });

  it('adds the density of nearby points', () => {
    const one = densityGrid([[5, 5]], 50, 50, 0.5);
    const two = densityGrid([[5, 5], [5.1, 5]], 50, 50, 0.5);
    expect(two.max).toBeGreaterThan(one.max * 1.8);
  });

  it('keeps points on the edge inside the grid', () => {
    const grid = densityGrid([[0, 0], [10, 10]], 20, 20, 0.5);
    expect(grid.max).toBeGreaterThan(0.9);
    expect(grid.values.length).toBe(21 * 21);
  });
});

describe('contourPath', () => {
  const project = (col: number, row: number) => [col, row] as const;

  it('traces a loop around one cluster', () => {
    const grid = densityGrid([[5, 5], [5.2, 5.1], [4.9, 4.8]], 60, 60, 0.6);
    const d = contourPath(grid, grid.max * 0.5, project);
    expect(d.startsWith('M')).toBe(true);
    const nums = [...d.matchAll(/-?\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
    const xs = nums.filter((_, i) => i % 2 === 0);
    const ys = nums.filter((_, i) => i % 2 === 1);
    // The loop surrounds the cluster centre (30, 30) in grid units.
    expect(Math.min(...xs)).toBeLessThan(30);
    expect(Math.max(...xs)).toBeGreaterThan(30);
    expect(Math.min(...ys)).toBeLessThan(30);
    expect(Math.max(...ys)).toBeGreaterThan(30);
  });

  it('draws nothing above the peak or on an empty grid', () => {
    const grid = densityGrid([[5, 5]], 40, 40, 0.5);
    expect(contourPath(grid, grid.max * 1.01, project)).toBe('');
    expect(contourPath(densityGrid([], 40, 40, 0.5), 0.1, project)).toBe('');
  });
});

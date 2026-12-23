/**
 * Density contours for the plate. Points are splatted onto a grid with a
 * Gaussian kernel (cost is points x kernel area, not points x cells), then
 * iso-lines are traced with marching squares. Pure functions, no DOM.
 */

export type DensityGrid = { cols: number; rows: number; values: Float32Array; max: number };

/** Scores run 0 to 10 on both axes. `bandwidth` is in score units. */
export function densityGrid(points: ReadonlyArray<readonly [number, number]>, cols: number, rows: number, bandwidth: number): DensityGrid {
  const stride = cols + 1;
  const values = new Float32Array(stride * (rows + 1));
  const cellX = 10 / cols;
  const cellY = 10 / rows;
  const radiusX = Math.ceil((4 * bandwidth) / cellX);
  const radiusY = Math.ceil((4 * bandwidth) / cellY);
  for (const [x, y] of points) {
    const cx = Math.round(x / cellX);
    // Row 0 is the top (score 10), so row index grows as the score falls.
    const cy = Math.round((10 - y) / cellY);
    for (let j = Math.max(0, cy - radiusY); j <= Math.min(rows, cy + radiusY); j += 1) {
      const dy = ((10 - j * cellY) - y) / bandwidth;
      for (let i = Math.max(0, cx - radiusX); i <= Math.min(cols, cx + radiusX); i += 1) {
        const dx = (i * cellX - x) / bandwidth;
        const q = dx * dx + dy * dy;
        if (q < 16) values[j * stride + i] += Math.exp(-q / 2);
      }
    }
  }
  let max = 0;
  for (let k = 0; k < values.length; k += 1) if (values[k] > max) max = values[k];
  return { cols, rows, values, max };
}

type Pt = readonly [number, number];

/**
 * Marching squares at one iso-level. `project` maps a position in grid units
 * (column, row) to pixels. Returns one SVG path string of line segments.
 */
export function contourPath(grid: DensityGrid, level: number, project: (col: number, row: number) => Pt): string {
  const { cols, rows, values } = grid;
  const stride = cols + 1;
  const at = (i: number, j: number) => values[j * stride + i];
  const t = (a: number, b: number) => (level - a) / (b - a);
  let d = '';
  const seg = (p: Pt, q: Pt) => {
    d += `M${p[0].toFixed(1)} ${p[1].toFixed(1)}L${q[0].toFixed(1)} ${q[1].toFixed(1)}`;
  };
  for (let j = 0; j < rows; j += 1) {
    for (let i = 0; i < cols; i += 1) {
      const a = at(i, j);
      const b = at(i + 1, j);
      const c = at(i + 1, j + 1);
      const e = at(i, j + 1);
      const idx = (a > level ? 8 : 0) | (b > level ? 4 : 0) | (c > level ? 2 : 0) | (e > level ? 1 : 0);
      if (idx === 0 || idx === 15) continue;
      const top = project(i + t(a, b), j);
      const right = project(i + 1, j + t(b, c));
      const bottom = project(i + t(e, c), j + 1);
      const left = project(i, j + t(a, e));
      switch (idx) {
        case 1: case 14: seg(left, bottom); break;
        case 2: case 13: seg(bottom, right); break;
        case 3: case 12: seg(left, right); break;
        case 4: case 11: seg(top, right); break;
        case 5: seg(top, left); seg(bottom, right); break;
        case 6: case 9: seg(top, bottom); break;
        case 7: case 8: seg(top, left); break;
        case 10: seg(top, right); seg(left, bottom); break;
      }
    }
  }
  return d;
}

/** Fractions of the peak density at which lines are drawn, faint to strong. */
export const CONTOUR_FRACTIONS = [0.05, 0.1, 0.17, 0.26, 0.38, 0.52, 0.7, 0.88] as const;

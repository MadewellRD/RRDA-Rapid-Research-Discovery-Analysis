import { DensityGrid, densityGrid } from './contours';

export type PlatePoint = readonly [number, number, number, number, number, number];

export const RECENT_HOURS = 24;
export const BASELINE_DAYS = 7;

export type Split = { recent: PlatePoint[]; baseline: PlatePoint[] };

/** Points at or after `cutoffEpoch` are recent; the rest are the baseline. */
export function splitByTime(points: ReadonlyArray<PlatePoint>, cutoffEpoch: number): Split {
  const recent: PlatePoint[] = [];
  const baseline: PlatePoint[] = [];
  for (const p of points) (p[5] >= cutoffEpoch ? recent : baseline).push(p);
  return { recent, baseline };
}

/**
 * How many days of baseline the data really covers. When the plate was cut
 * at its row cap the older end is missing, so the baseline spans only back to
 * the oldest row that arrived; dividing by a full week would understate it.
 */
export function baselineSpanDays(baseline: ReadonlyArray<PlatePoint>, cutoffEpoch: number, truncated: boolean): number {
  if (baseline.length === 0) return 0;
  if (!truncated) return BASELINE_DAYS;
  const oldest = Math.min(...baseline.map((p) => p[5]));
  return Math.min(BASELINE_DAYS, Math.max(1 / 24, (cutoffEpoch - oldest) / 86_400));
}

/**
 * Recent density per day minus baseline density per day. Positive means the
 * area is busier than usual, negative quieter. `max` is the largest absolute
 * value so contour fractions mean the same thing in both directions.
 */
export function changeGrid(
  recent: ReadonlyArray<PlatePoint>,
  baseline: ReadonlyArray<PlatePoint>,
  baselineDays: number,
  cols: number,
  rows: number,
  bandwidth: number
): DensityGrid {
  const pick = (p: PlatePoint) => [p[3], p[4]] as const;
  const r = densityGrid(recent.map(pick), cols, rows, bandwidth);
  const b = densityGrid(baseline.map(pick), cols, rows, bandwidth);
  const perDay = baselineDays > 0 ? 1 / baselineDays : 0;
  const recentDays = RECENT_HOURS / 24;
  const values = new Float32Array(r.values.length);
  let max = 0;
  for (let i = 0; i < values.length; i += 1) {
    values[i] = r.values[i] / recentDays - b.values[i] * perDay;
    const a = Math.abs(values[i]);
    if (a > max) max = a;
  }
  return { cols, rows, values, max };
}

/** Largest rise and largest fall in the grid, both as positive numbers. */
export function extent(grid: DensityGrid): { rise: number; fall: number } {
  let rise = 0;
  let fall = 0;
  for (const v of grid.values) {
    if (v > rise) rise = v;
    if (-v > fall) fall = -v;
  }
  return { rise, fall };
}

export function negated(grid: DensityGrid): DensityGrid {
  return { ...grid, values: grid.values.map((v) => -v) };
}

/** Fractions of the largest change at which lines are drawn. */
export const CHANGE_FRACTIONS = [0.2, 0.4, 0.65, 0.9] as const;

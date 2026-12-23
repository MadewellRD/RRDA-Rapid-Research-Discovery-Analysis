import { ApiError } from '../api/client';

/** A score as one decimal, or the word "none" when the row has no score. */
export function score(value: string | number | null | undefined): string {
  const n = typeof value === 'string' ? Number.parseFloat(value) : value;
  return typeof n === 'number' && Number.isFinite(n) ? n.toFixed(1) : 'none';
}

/** An API failure in words: a network failure says so, any other answer is quoted. */
export function errorText(error: Error): string {
  return error instanceof ApiError && error.status === 0 ? error.message : `The API answered: ${error.message}`;
}

/** What to tell the person when a write was refused or failed. */
export function writeFailure(cause: unknown, verb: string): string {
  const err = cause as ApiError;
  if (err.status === 401 || err.status === 403) return 'The admin key was refused. Set the right key and try again.';
  return `Could not ${verb}. ${errorText(err)}`;
}

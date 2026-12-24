/**
 * Scanners store finer source names than the scanner that produced them:
 * github_trending and github_search, hackernews and hackernews_show,
 * arxiv and arxiv_category. The family is the part before the first
 * underscore. A source filter matches the exact stored name or, when it names
 * a family, every source in it, so "github" finds both kinds of GitHub row.
 */
export function sourceFamily(source: string): string {
  const i = source.indexOf('_');
  return i === -1 ? source : source.slice(0, i);
}

/**
 * SQL for a `source` filter. `params` is the query's parameter list: the
 * clause pushes its own values and numbers them. The value is escaped for LIKE
 * so a name containing % or _ matches only itself.
 */
export function sourceFilter(value: string, params: Array<string | number>, column = 'source'): string {
  params.push(value);
  const exact = params.length;
  params.push(`${value.replace(/[\\%_]/g, (c) => `\\${c}`)}\\_%`);
  const family = params.length;
  return `(${column} = $${exact} OR ${column} LIKE $${family} ESCAPE '\\')`;
}

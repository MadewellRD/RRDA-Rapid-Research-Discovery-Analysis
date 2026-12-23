/**
 * Strict GitHub repository URL parsing for the deep-analysis clone path.
 *
 * Discovery URLs are attacker-influenced (Hacker News submissions, RSS items
 * and operator-defined API scanners all supply arbitrary strings), so a URL is
 * never passed to git or a shell as received. It is parsed here, checked
 * against an allowlist of host and scheme, reduced to an owner and repository
 * name that match GitHub's own naming rules, and the clone URL is rebuilt from
 * those two validated parts.
 */

export interface GitHubRepoRef {
  owner: string;
  repo: string;
  /** Canonical clone URL rebuilt from the validated owner and repo. */
  cloneUrl: string;
  /** Filesystem-safe directory name, lower case, unique per owner and repo. */
  slug: string;
}

/** Hosts accepted for repository clones. Exact match, no subdomains. */
export const ALLOWED_GITHUB_HOSTS: readonly string[] = ['github.com', 'www.github.com'];

// GitHub user and organisation names: alphanumerics and single hyphens, 1 to 39
// characters, never starting or ending with a hyphen.
const OWNER_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;
// Repository names: letters, digits, '.', '_' and '-', up to 100 characters,
// starting with an alphanumeric so a name can never read as a git option.
const REPO_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

function hasControlCharacter(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

const SSH_PATTERN = /^git@github\.com:([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/;

/**
 * Returns a validated repository reference, or null when the input is not a
 * plain GitHub repository URL. Accepts https and http (normalised to https)
 * on the hosts in ALLOWED_GITHUB_HOSTS, and the git@github.com:owner/repo
 * form. Extra path segments (/tree/main, /issues), queries and fragments are
 * ignored. Credentials and ports are rejected.
 */
export function parseGitHubRepoUrl(input: unknown): GitHubRepoRef | null {
  if (typeof input !== 'string') return null;
  const raw = input.trim();
  if (raw.length === 0 || raw.length > 2048) return null;
  // No whitespace or control characters anywhere, even inside a query string.
  if (/\s/.test(raw) || hasControlCharacter(raw)) return null;

  let owner: string;
  let repoSegment: string;

  const ssh = SSH_PATTERN.exec(raw);
  if (ssh) {
    owner = ssh[1];
    repoSegment = ssh[2];
  } else {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      return null;
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (url.username || url.password || url.port) return null;
    if (!ALLOWED_GITHUB_HOSTS.includes(url.hostname.toLowerCase())) return null;
    const segments = url.pathname.split('/').filter((s) => s.length > 0);
    if (segments.length < 2) return null;
    owner = segments[0];
    repoSegment = segments[1];
  }

  const repo = repoSegment.replace(/\.git$/i, '');
  if (!OWNER_PATTERN.test(owner)) return null;
  if (!REPO_PATTERN.test(repo)) return null;
  if (repo === '.' || repo === '..' || repo.includes('..')) return null;

  return {
    owner,
    repo,
    cloneUrl: `https://github.com/${owner}/${repo}.git`,
    slug: `${owner}-${repo}`.toLowerCase(),
  };
}

/** SQL fragment form of the same check, used to pre-filter candidate rows. */
export const GITHUB_REPO_URL_SQL_REGEX = '^https?://(www\\.)?github\\.com/[A-Za-z0-9-]+/[A-Za-z0-9][A-Za-z0-9._-]*';

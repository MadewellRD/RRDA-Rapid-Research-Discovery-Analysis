import logger from '../logger.js';
import { Octokit } from '@octokit/rest';
import { getSetting } from '../config/settings.js';
import { z } from 'zod';
import { Discovery } from '../types/index.js';
import { BaseScannerPlugin, probeHealth } from './BaseScannerPlugin.js';
import type { ScannerKindDefinition } from './ScannerFactory.js';
import { HealthStatus, ScannerConfigRecord, ScannerType } from './ScannerPlugin.js';

/**
 * UPG-01: per-instance config. `languages`/`since` drive the trending scan;
 * a non-empty `keywords` list adds a keyword search pass with `minStars`.
 */
export const githubConfigSchema = z.object({
  languages: z.array(z.string().min(1)).min(1).default(['typescript', 'javascript', 'python']),
  since: z.enum(['daily', 'weekly', 'monthly']).default('daily'),
  keywords: z.array(z.string().min(1)).default([]),
  minStars: z.number().int().min(0).default(10),
});
export type GitHubPluginConfig = z.infer<typeof githubConfigSchema>;

/** Built-in record; mirrors the pre-UPG-01 hardcoded scheduler values. */
export const githubDefaultRecord: ScannerConfigRecord = {
  scannerId: 'github',
  kind: 'github',
  displayName: 'GitHub Trending',
  enabled: true,
  schedule: '*/15 * * * *',
  config: { languages: ['typescript', 'javascript', 'python'], since: 'daily', keywords: [], minStars: 10 },
  builtIn: true,
};

export interface GitHubScanConfig {
  trending?: {
    languages?: string[];
    since?: 'daily' | 'weekly' | 'monthly';
    /** Raises the trending star floor above TRENDING_MIN_STARS; never lowers it. */
    minStars?: number;
  };
  search?: {
    keywords: string[];
    minStars?: number;
  };
}

/** Window for "trending": repositories created within this many days. */
const SINCE_DAYS = { daily: 1, weekly: 7, monthly: 30 } as const;

/** Star floor for the trending pass (the value that was hardcoded before G-19). */
export const TRENDING_MIN_STARS = 50;

/**
 * G-19: builds the trending search query from the scanner's settings. Before
 * this the `since` setting was validated and editable but ignored, and the window
 * was always 7 days.
 */
export function buildTrendingQuery(
  language: string,
  since: 'daily' | 'weekly' | 'monthly' = 'daily',
  minStars: number = 0,
  now: Date = new Date()
): string {
  const from = new Date(now.getTime());
  from.setUTCDate(from.getUTCDate() - SINCE_DAYS[since]);
  const floor = Math.max(TRENDING_MIN_STARS, minStars);
  return [`language:${language}`, `created:>${from.toISOString().split('T')[0]}`, `stars:>${floor}`].join(' ');
}

/**
 * Builds the message for a scanner with no usable account, naming the variable
 * that is actually missing. A username set without its token is called out,
 * since that is the likeliest misconfiguration.
 */
export function describeMissingCredentials(slots: Array<{ n: number; token: string; username: string }>): string {
  const orphaned = slots.filter((slot) => !slot.token && slot.username);
  if (orphaned.length > 0) {
    const detail = orphaned.map((slot) => `GITHUB_USERNAME_${slot.n} is set but GITHUB_TOKEN_${slot.n} is empty`).join('; ');
    return `no GitHub token configured (${detail}). Set GITHUB_TOKEN_1 to enable GitHub scanning.`;
  }
  return 'no GitHub token configured. Set GITHUB_TOKEN_1 to enable GitHub scanning (GITHUB_USERNAME_1 is an optional label).';
}

export class GitHubScanner extends BaseScannerPlugin<GitHubPluginConfig> {
  readonly type: ScannerType = 'api';
  private octokit: Octokit;
  private accountIndex: number = 0;
  private accounts: Array<{ token: string; username: string }>;
  /** False when no GitHub tokens are configured (GL-08 graceful degradation). */
  private hasCredentials: boolean;
  /** Names the environment variable that is actually missing. */
  private missingCredentialsMessage: string;

  constructor(record: ScannerConfigRecord = githubDefaultRecord) {
    super(record, githubConfigSchema);
    // Multi-account support for rate limit distribution. Only the token
    // authenticates; the username is a label for rotation log lines, so an
    // account is usable whenever its token is set (DEF-20261222-002).
    const slots = [1, 2].map((n) => ({
      n,
      token: (getSetting(`GITHUB_TOKEN_${n}`) ?? '').trim(),
      username: (getSetting(`GITHUB_USERNAME_${n}`) ?? '').trim(),
    }));
    this.accounts = slots
      .filter((slot) => slot.token)
      .map((slot) => ({ token: slot.token, username: slot.username || `account ${slot.n}` }));
    this.missingCredentialsMessage = describeMissingCredentials(slots);

    if (this.accounts.length === 0) {
      this.hasCredentials = false;
      logger.warn(`⚠️  GitHubScanner disabled: ${this.missingCredentialsMessage}`);
      // Unauthenticated client, never called while disabled; keeps the field typed.
      this.octokit = new Octokit({});
      return;
    }

    this.hasCredentials = true;

    // Start with first account
    this.octokit = new Octokit({
      auth: this.accounts[0].token,
    });

    logger.info(`🐙 GitHub Scanner initialized with ${this.accounts.length} account(s)`);
  }

  /**
   * UPG-01 ScannerPlugin.scan(): trending pass for the configured languages,
   * plus a keyword search pass when keywords are configured.
   */
  async scan(): Promise<Discovery[]> {
    const settings = this.settings;
    const discoveries = await this.scanTrending({ languages: settings.languages, since: settings.since, minStars: settings.minStars });
    if (settings.keywords.length > 0) {
      discoveries.push(...(await this.searchByKeywords(settings.keywords, settings.minStars)));
    }
    return discoveries;
  }

  /** Healthy when a token is configured and the API reports remaining quota. */
  async healthCheck(): Promise<HealthStatus> {
    return probeHealth(async () => {
      if (!this.hasCredentials) {
        throw new Error(this.missingCredentialsMessage);
      }
      const rate = await this.checkRateLimit();
      if (rate.remaining <= 0) {
        throw new Error(`GitHub rate limit exhausted until ${rate.reset.toISOString()}`);
      }
      return `${rate.remaining}/${rate.limit} requests remaining`;
    });
  }

  /**
   * Rotate to next GitHub account for rate limit distribution
   */
  private rotateAccount(): void {
    this.accountIndex = (this.accountIndex + 1) % this.accounts.length;
    const account = this.accounts[this.accountIndex];
    
    this.octokit = new Octokit({
      auth: account.token,
    });
    
    logger.info(`🔄 Rotated to GitHub account: ${account.username}`);
  }

  /**
   * Check rate limit status
   */
  async checkRateLimit(): Promise<{
    remaining: number;
    limit: number;
    reset: Date;
  }> {
    try {
      const { data } = await this.octokit.rateLimit.get();
      
      return {
        remaining: data.rate.remaining,
        limit: data.rate.limit,
        reset: new Date(data.rate.reset * 1000),
      };
    } catch (error) {
      logger.error(`Rate limit check failed: ${error}`);
      throw error;
    }
  }

  /**
   * Scan GitHub trending repositories
   */
  async scanTrending(config: GitHubScanConfig['trending'] = {}): Promise<Discovery[]> {
    if (!this.hasCredentials) {
      logger.warn(`⚠️  GitHubScanner.scanTrending skipped: ${this.missingCredentialsMessage}`);
      return [];
    }

    logger.info('📊 Scanning GitHub trending repositories...');

    const discoveries: Discovery[] = [];
    const languages = config.languages || ['typescript', 'python', 'javascript', 'rust', 'go'];

    // GitHub doesn't have an official trending API, so we'll use search with recent activity
    // as a proxy for trending
    for (const language of languages) {
      try {
        const query = buildTrendingQuery(language, config.since, config.minStars);

        const { data } = await this.octokit.search.repos({
          q: query,
          sort: 'stars',
          order: 'desc',
          per_page: 10,
        });

        for (const repo of data.items) {
          // Skip if owner is null
          if (!repo.owner) continue;

          discoveries.push({
            source: 'github_trending',
            sourceId: repo.id.toString(),
            url: repo.html_url,
            title: repo.full_name,
            description: repo.description || undefined,
            stars: repo.stargazers_count,
            forks: repo.forks_count,
            metadata: {
              language: repo.language,
              topics: repo.topics || [],
              createdAt: repo.created_at,
              updatedAt: repo.updated_at,
              owner: repo.owner.login,
              hasIssues: repo.has_issues,
              openIssues: repo.open_issues_count,
              watchers: repo.watchers_count,
              defaultBranch: repo.default_branch,
            },
          });
        }

        logger.info(`   ✅ Found ${data.items.length} trending ${language} repos`);

        // Small delay to be polite
        await this.sleep(1000);

      } catch (error: any) {
        if (error.status === 403) {
          logger.info('   ⚠️  Rate limit hit, rotating account...');
          this.rotateAccount();
        } else {
          logger.error(`   ❌ Error scanning ${language}:`, error.message);
        }
      }
    }

    logger.info(`📊 Trending scan complete: ${discoveries.length} repositories found`);
    return discoveries;
  }

  /**
   * Search GitHub by keywords
   */
  async searchByKeywords(keywords: string[], minStars: number = 10): Promise<Discovery[]> {
    if (!this.hasCredentials) {
      logger.warn(`⚠️  GitHubScanner.searchByKeywords skipped: ${this.missingCredentialsMessage}`);
      return [];
    }

    logger.info(`🔍 Searching GitHub for keywords: ${keywords.join(', ')}`);

    const discoveries: Discovery[] = [];
    const seenRepos = new Set<string>();

    for (const keyword of keywords) {
      try {
        // Search in repository name, description, and README
        const query = [
          keyword,
          `stars:>=${minStars}`,
          'fork:false', // Exclude forks
        ].join(' ');

        const { data } = await this.octokit.search.repos({
          q: query,
          sort: 'stars',
          order: 'desc',
          per_page: 20,
        });

        for (const repo of data.items) {
          // Skip if owner is null or already seen
          if (!repo.owner) continue;
          if (seenRepos.has(repo.html_url)) continue;
          seenRepos.add(repo.html_url);

          discoveries.push({
            source: 'github_search',
            sourceId: repo.id.toString(),
            url: repo.html_url,
            title: repo.full_name,
            description: repo.description || undefined,
            stars: repo.stargazers_count,
            forks: repo.forks_count,
            metadata: {
              language: repo.language,
              topics: repo.topics || [],
              matchedKeyword: keyword,
              createdAt: repo.created_at,
              updatedAt: repo.updated_at,
              owner: repo.owner.login,
              license: repo.license?.name,
            },
          });
        }

        logger.info(`   ✅ Keyword "${keyword}": ${data.items.length} results`);

        await this.sleep(2000); // Be polite with rate limits

      } catch (error: any) {
        if (error.status === 403) {
          logger.info('   ⚠️  Rate limit hit, rotating account...');
          this.rotateAccount();
          await this.sleep(5000);
        } else {
          logger.error(`   ❌ Error searching "${keyword}":`, error.message);
        }
      }
    }

    logger.info(`🔍 Search complete: ${discoveries.length} unique repositories found`);
    return discoveries;
  }

  /**
   * Get detailed repository information
   */
  async getRepoDetails(owner: string, repo: string): Promise<any> {
    try {
      const { data } = await this.octokit.repos.get({
        owner,
        repo,
      });

      return data;
    } catch (error: any) {
      logger.error(`❌ Error fetching ${owner}/${repo}:`, error.message);
      throw error;
    }
  }

  /**
   * Get repository README
   */
  async getReadme(owner: string, repo: string): Promise<string | null> {
    try {
      const { data } = await this.octokit.repos.getReadme({
        owner,
        repo,
      });

      // Decode base64 content
      const content = Buffer.from(data.content, 'base64').toString('utf-8');
      return content;
    } catch (error) {
      return null;
    }
  }

  /**
   * Get repository languages breakdown
   */
  async getLanguages(owner: string, repo: string): Promise<Record<string, number>> {
    try {
      const { data } = await this.octokit.repos.listLanguages({
        owner,
        repo,
      });

      return data;
    } catch (error) {
      return {};
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

export const definition: ScannerKindDefinition = {
  kind: 'github',
  type: 'api',
  displayName: 'GitHub',
  builtIn: true,
  configSchema: githubConfigSchema,
  create: (record) => new GitHubScanner(record),
};

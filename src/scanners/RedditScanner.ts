import logger from '../logger.js';
import { Discovery } from '../types/index.js';

interface RedditPost {
  data: {
    id: string;
    title: string;
    url: string;
    selftext?: string;
    author: string;
    created_utc: number;
    score: number;
    num_comments: number;
    subreddit: string;
    permalink: string;
    is_self: boolean;
  };
}

interface RedditResponse {
  data: {
    children: RedditPost[];
  };
}

export interface RedditScanConfig {
  subreddits?: string[];
  minScore?: number;
  timeFilter?: 'hour' | 'day' | 'week' | 'month' | 'year' | 'all';
}

export class RedditScanner {
  private baseUrl = 'https://www.reddit.com';

  constructor() {
    logger.info('🔴 Reddit Scanner initialized');
  }

  async scanSubreddits(config: RedditScanConfig = {}): Promise<Discovery[]> {
    const subreddits = config.subreddits || ['programming', 'machinelearning', 'artificial', 'startups'];
    const minScore = config.minScore || 10;
    const timeFilter = config.timeFilter || 'day';

    logger.info(`🔴 Scanning Reddit: r/${subreddits.join(', r/')}`);

    const discoveries: Discovery[] = [];

    for (const subreddit of subreddits) {
      try {
        const url = `${this.baseUrl}/r/${subreddit}/top.json?t=${timeFilter}&limit=25`;
        const response = await this.fetchWithBackoff(url, `r/${subreddit}`);

        if (!response) {
          // Non-recoverable (GL-09): 429 exhausted the retry budget.
          // fetchWithBackoff already logged it; skip this subreddit and
          // keep scanning the rest.
          continue;
        }

        // Check if response is actually JSON
        const contentType = response.headers.get('content-type');
        if (!contentType || !contentType.includes('application/json')) {
          logger.info(`   ⚠️  r/${subreddit}: Reddit returned HTML (rate limited or blocked)`);
          await this.sleep(5000); // Wait longer before next request
          continue;
        }

        const data = (await response.json()) as RedditResponse;

        if (data.data && data.data.children) {
          for (const post of data.data.children) {
            if (post.data.score < minScore) continue;

            if (post.data.is_self && post.data.score < 50) continue;

            discoveries.push({
              source: 'reddit',
              sourceId: post.data.id,
              url: post.data.is_self ? `${this.baseUrl}${post.data.permalink}` : post.data.url,
              title: post.data.title,
              description: post.data.selftext?.substring(0, 500),
              upvotes: post.data.score,
              comments: post.data.num_comments,
              metadata: {
                subreddit: post.data.subreddit,
                author: post.data.author,
                createdAt: new Date(post.data.created_utc * 1000),
                permalink: `${this.baseUrl}${post.data.permalink}`,
                isSelfPost: post.data.is_self,
              },
            });
          }
        }

        const count = discoveries.filter((d) => d.metadata?.subreddit === subreddit).length;
        logger.info(`   ✅ r/${subreddit}: ${count} posts`);

        await this.sleep(3000); // Longer delay to be polite
      } catch (error: any) {
        logger.error(`   ❌ Error scanning r/${subreddit}:`, error.message);
        await this.sleep(5000);
      }
    }

    logger.info(`🔴 Reddit scan complete: ${discoveries.length} posts found`);
    return discoveries;
  }

  async searchByKeywords(keywords: string[], minScore: number = 10): Promise<Discovery[]> {
    logger.info(`🔍 Searching Reddit for: ${keywords.join(', ')}`);

    const discoveries: Discovery[] = [];
    const seenIds = new Set<string>();

    for (const keyword of keywords) {
      try {
        const query = encodeURIComponent(keyword);
        const url = `${this.baseUrl}/search.json?q=${query}&sort=relevance&t=month&limit=20`;

        const response = await this.fetchWithBackoff(url, `search "${keyword}"`);

        if (!response) {
          // Non-recoverable (GL-09): 429 exhausted the retry budget.
          continue;
        }

        const contentType = response.headers.get('content-type');
        if (!contentType || !contentType.includes('application/json')) {
          logger.info(`   ⚠️  Search "${keyword}": Reddit returned HTML (rate limited)`);
          await this.sleep(5000);
          continue;
        }

        const data = (await response.json()) as RedditResponse;

        if (data.data && data.data.children) {
          for (const post of data.data.children) {
            if (seenIds.has(post.data.id)) continue;
            if (post.data.score < minScore) continue;

            seenIds.add(post.data.id);

            discoveries.push({
              source: 'reddit_search',
              sourceId: post.data.id,
              url: post.data.is_self ? `${this.baseUrl}${post.data.permalink}` : post.data.url,
              title: post.data.title,
              description: post.data.selftext?.substring(0, 500),
              upvotes: post.data.score,
              comments: post.data.num_comments,
              metadata: {
                subreddit: post.data.subreddit,
                author: post.data.author,
                createdAt: new Date(post.data.created_utc * 1000),
                permalink: `${this.baseUrl}${post.data.permalink}`,
                matchedKeyword: keyword,
              },
            });
          }
        }

        const count = discoveries.filter((d) => d.metadata?.matchedKeyword === keyword).length;
        logger.info(`   ✅ Keyword "${keyword}": ${count} results`);

        await this.sleep(3000);
      } catch (error: any) {
        logger.error(`   ❌ Error searching "${keyword}":`, error.message);
        await this.sleep(5000);
      }
    }

    logger.info(`🔍 Search complete: ${discoveries.length} unique posts found`);
    return discoveries;
  }

  /**
   * Issues a GET request with exponential backoff on HTTP 429 (GL-09).
   *
   * Retries up to `maxRetries` times. Honors a numeric Retry-After header
   * when Reddit sends one; otherwise backs off 1s / 2s / 4s. Returns the
   * Response on the first non-429 status (including 4xx/5xx, which callers
   * already handle via their own content-type/json checks), or `null` once
   * the retry budget is exhausted -- a non-recoverable failure. The caller
   * logs nothing further for that case; this method already has, and the
   * caller treats `null` as an empty contribution for that request.
   */
  private async fetchWithBackoff(
    url: string,
    context: string,
    maxRetries: number = 3
  ): Promise<Response | null> {
    let attempt = 0;

    for (;;) {
      const response = await fetch(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; RDA-Intelligence/1.0; +https://madewellrd.com)',
          Accept: 'application/json',
        },
      });

      if (response.status !== 429) {
        return response;
      }

      attempt += 1;

      if (attempt > maxRetries) {
        logger.error(`   ❌ ${context}: still rate limited (429) after ${maxRetries} retries, giving up`);
        return null;
      }

      const retryAfterHeader = response.headers.get('retry-after');
      const retryAfterSeconds = retryAfterHeader ? Number(retryAfterHeader) : NaN;
      const backoffMs =
        Number.isFinite(retryAfterSeconds) && retryAfterSeconds >= 0
          ? retryAfterSeconds * 1000
          : 1000 * 2 ** (attempt - 1);

      logger.info(`   ⏳ ${context}: 429 rate limited, retry ${attempt}/${maxRetries} in ${backoffMs}ms`);
      await this.sleep(backoffMs);
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

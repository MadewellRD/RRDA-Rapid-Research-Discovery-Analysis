import logger from '../logger.js';
import { z } from 'zod';
import { Discovery } from '../types/index.js';
import { BaseScannerPlugin, probeHealth } from './BaseScannerPlugin.js';
import type { ScannerKindDefinition } from './ScannerFactory.js';
import { HealthStatus, ScannerConfigRecord, ScannerType } from './ScannerPlugin.js';

/**
 * UPG-01: per-instance config. Front page and (optionally) Show HN are
 * scanned every pass; a non-empty `keywords` list adds an Algolia keyword
 * search pass with `keywordMinScore`.
 */
export const hackerNewsConfigSchema = z.object({
  frontPageMinScore: z.number().int().min(0).default(100),
  includeShowHN: z.boolean().default(true),
  showHNMinScore: z.number().int().min(0).default(20),
  keywords: z.array(z.string().min(1)).default([]),
  keywordMinScore: z.number().int().min(0).default(10),
});
export type HackerNewsPluginConfig = z.infer<typeof hackerNewsConfigSchema>;

/** Built-in record; mirrors the pre-UPG-01 hardcoded scheduler values. */
export const hackerNewsDefaultRecord: ScannerConfigRecord = {
  scannerId: 'hackernews',
  kind: 'hackernews',
  displayName: 'Hacker News',
  enabled: true,
  schedule: '0 * * * *',
  config: { frontPageMinScore: 100, includeShowHN: true, showHNMinScore: 20, keywords: [], keywordMinScore: 10 },
  builtIn: true,
};

interface HNItem {
  id: number;
  type: string;
  by?: string;
  time: number;
  text?: string;
  title?: string;
  url?: string;
  score?: number;
  descendants?: number;
}

interface HNSearchResult {
  hits: Array<{
    objectID: string;
    title: string;
    url?: string;
    story_text?: string;
    points: number;
    num_comments: number;
    author: string;
    created_at: string;
    _tags: string[];
  }>;
}

export interface HackerNewsScanConfig {
  minScore?: number;
  maxAge?: number;
  includeShowHN?: boolean;
  includeAskHN?: boolean;
}

export class HackerNewsScanner extends BaseScannerPlugin<HackerNewsPluginConfig> {
  readonly type: ScannerType = 'api';
  private baseUrl = 'https://hacker-news.firebaseio.com/v0';
  private algoliaUrl = 'https://hn.algolia.com/api/v1';

  constructor(record: ScannerConfigRecord = hackerNewsDefaultRecord) {
    super(record, hackerNewsConfigSchema);
    logger.info('📰 Hacker News Scanner initialized');
  }

  /** UPG-01 ScannerPlugin.scan(): front page, Show HN, then keyword search. */
  async scan(): Promise<Discovery[]> {
    const settings = this.settings;
    const discoveries = await this.scanFrontPage({ minScore: settings.frontPageMinScore });
    if (settings.includeShowHN) {
      discoveries.push(...(await this.scanShowHN(settings.showHNMinScore)));
    }
    if (settings.keywords.length > 0) {
      discoveries.push(...(await this.searchByKeywords(settings.keywords, settings.keywordMinScore)));
    }
    return discoveries;
  }

  /** Healthy when the Firebase API answers maxitem.json with a number. */
  async healthCheck(): Promise<HealthStatus> {
    return probeHealth(async () => {
      const response = await fetch(`${this.baseUrl}/maxitem.json`);
      if (!response.ok) throw new Error(`Hacker News API returned HTTP ${response.status}`);
      const maxItem = (await response.json()) as unknown;
      if (typeof maxItem !== 'number') throw new Error('Hacker News API returned an unexpected payload');
      return `max item ${maxItem}`;
    });
  }

  async scanFrontPage(config: HackerNewsScanConfig = {}): Promise<Discovery[]> {
    logger.info('📰 Scanning Hacker News front page...');

    const minScore = config.minScore || 10;
    const discoveries: Discovery[] = [];

    try {
      const topStoriesRes = await fetch(`${this.baseUrl}/topstories.json`);
      const topStories = await topStoriesRes.json() as number[];

      const storyPromises = topStories.slice(0, 30).map(id => this.getItem(id));
      const stories = await Promise.all(storyPromises);

      for (const story of stories) {
        if (!story || !story.title) continue;
        if (story.score && story.score < minScore) continue;

        if (story.url) {
          discoveries.push(this.storyToDiscovery(story));
        }
      }

      logger.info(`   ✅ Found ${discoveries.length} front page stories (score >= ${minScore})`);

    } catch (error: any) {
      logger.error('   ❌ Error scanning front page:', error.message);
    }

    return discoveries;
  }

  async searchByKeywords(keywords: string[], minScore: number = 10): Promise<Discovery[]> {
    logger.info(`🔍 Searching Hacker News for: ${keywords.join(', ')}`);

    const discoveries: Discovery[] = [];
    const seenIds = new Set<string>();

    for (const keyword of keywords) {
      try {
        const searchUrl = `${this.algoliaUrl}/search?query=${encodeURIComponent(keyword)}&tags=story&hitsPerPage=20`;
        const response = await fetch(searchUrl);
        const data = await response.json() as HNSearchResult;

        for (const hit of data.hits) {
          if (seenIds.has(hit.objectID)) continue;
          if (hit.points < minScore) continue;
          if (!hit.url) continue;

          seenIds.add(hit.objectID);

          discoveries.push({
            source: 'hackernews',
            sourceId: hit.objectID,
            url: hit.url,
            title: hit.title,
            description: hit.story_text || undefined,
            upvotes: hit.points,
            comments: hit.num_comments,
            metadata: {
              author: hit.author,
              createdAt: new Date(hit.created_at),
              matchedKeyword: keyword,
              storyUrl: `https://news.ycombinator.com/item?id=${hit.objectID}`,
              tags: hit._tags,
            },
          });
        }

        logger.info(`   ✅ Keyword "${keyword}": ${data.hits.length} results`);
        await this.sleep(1000);

      } catch (error: any) {
        logger.error(`   ❌ Error searching "${keyword}":`, error.message);
      }
    }

    logger.info(`🔍 Search complete: ${discoveries.length} unique stories found`);
    return discoveries;
  }

  async scanShowHN(minScore: number = 10): Promise<Discovery[]> {
    logger.info('🚀 Scanning "Show HN" posts...');

    const discoveries: Discovery[] = [];

    try {
      const searchUrl = `${this.algoliaUrl}/search?query=&tags=show_hn&hitsPerPage=30`;
      const response = await fetch(searchUrl);
      const data = await response.json() as HNSearchResult;

      for (const hit of data.hits) {
        if (hit.points < minScore) continue;

        discoveries.push({
          source: 'hackernews_show',
          sourceId: hit.objectID,
          url: hit.url || `https://news.ycombinator.com/item?id=${hit.objectID}`,
          title: hit.title,
          description: hit.story_text || undefined,
          upvotes: hit.points,
          comments: hit.num_comments,
          metadata: {
            author: hit.author,
            createdAt: new Date(hit.created_at),
            storyUrl: `https://news.ycombinator.com/item?id=${hit.objectID}`,
            isShowHN: true,
          },
        });
      }

      logger.info(`   ✅ Found ${discoveries.length} Show HN posts (score >= ${minScore})`);

    } catch (error: any) {
      logger.error('   ❌ Error scanning Show HN:', error.message);
    }

    return discoveries;
  }

  async scanTrending(keywords: string[]): Promise<Discovery[]> {
    logger.info('📈 Scanning trending HN topics...');

    const discoveries: Discovery[] = [];
    const oneDayAgo = Math.floor(Date.now() / 1000) - (24 * 60 * 60);

    for (const keyword of keywords) {
      try {
        const searchUrl = `${this.algoliaUrl}/search?query=${encodeURIComponent(keyword)}&tags=story&numericFilters=created_at_i>${oneDayAgo}&hitsPerPage=10`;
        const response = await fetch(searchUrl);
        const data = await response.json() as HNSearchResult;

        for (const hit of data.hits) {
          if (!hit.url) continue;

          discoveries.push({
            source: 'hackernews_trending',
            sourceId: hit.objectID,
            url: hit.url,
            title: hit.title,
            description: hit.story_text || undefined,
            upvotes: hit.points,
            comments: hit.num_comments,
            metadata: {
              author: hit.author,
              createdAt: new Date(hit.created_at),
              matchedKeyword: keyword,
              storyUrl: `https://news.ycombinator.com/item?id=${hit.objectID}`,
              ageHours: Math.floor((Date.now() - new Date(hit.created_at).getTime()) / (1000 * 60 * 60)),
            },
          });
        }

        logger.info(`   ✅ Trending "${keyword}": ${data.hits.length} results`);
        await this.sleep(1000);

      } catch (error: any) {
        logger.error(`   ❌ Error scanning trending "${keyword}":`, error.message);
      }
    }

    logger.info(`📈 Trending scan complete: ${discoveries.length} stories found`);
    return discoveries;
  }

  private async getItem(id: number): Promise<HNItem | null> {
    try {
      const response = await fetch(`${this.baseUrl}/item/${id}.json`);
      return await response.json() as HNItem;
    } catch (error) {
      return null;
    }
  }

  private storyToDiscovery(story: HNItem): Discovery {
    return {
      source: 'hackernews',
      sourceId: story.id.toString(),
      url: story.url!,
      title: story.title!,
      description: story.text,
      upvotes: story.score,
      comments: story.descendants,
      metadata: {
        author: story.by,
        createdAt: new Date(story.time * 1000),
        storyUrl: `https://news.ycombinator.com/item?id=${story.id}`,
      },
    };
  }

  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

export const definition: ScannerKindDefinition = {
  kind: 'hackernews',
  type: 'api',
  displayName: 'Hacker News',
  builtIn: true,
  configSchema: hackerNewsConfigSchema,
  create: (record) => new HackerNewsScanner(record),
};

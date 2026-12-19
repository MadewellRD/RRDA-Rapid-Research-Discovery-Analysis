import { XMLParser } from 'fast-xml-parser';
import logger from '../logger.js';
import { z } from 'zod';
import { Discovery } from '../types/index.js';
import { BaseScannerPlugin, probeHealth } from './BaseScannerPlugin.js';
import type { ScannerKindDefinition } from './ScannerFactory.js';
import { HealthStatus, ScannerConfigRecord, ScannerType } from './ScannerPlugin.js';

interface ArxivEntry {
  id: string;
  title: string;
  summary: string;
  authors: string[];
  published: string;
  updated: string;
  link: string;
  categories: string[];
}

export interface ArxivScanConfig {
  categories?: string[];
  maxResults?: number;
}

/** Normalizes a fast-xml-parser field that may be absent, a single object, or an array. */
function toArray<T>(value: T | T[] | undefined | null): T[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

/** ArXiv category ids, e.g. cs.AI, math.CO, q-bio.NC, hep-th. */
const arxivCategory = z.string().regex(/^[a-z-]+(\.[A-Za-z-]+)?$/, 'invalid arXiv category');

/**
 * UPG-01: per-instance config. A non-empty `keywords` list adds a full-text
 * search pass. maxResults is capped at 100 to stay within arXiv API etiquette.
 */
export const arxivConfigSchema = z.object({
  categories: z.array(arxivCategory).min(1).default(['cs.AI', 'cs.SE', 'cs.LG']),
  maxResults: z.number().int().min(1).max(100).default(10),
  keywords: z.array(z.string().min(1)).default([]),
});
export type ArxivPluginConfig = z.infer<typeof arxivConfigSchema>;

/** Built-in record; mirrors the pre-UPG-01 hardcoded scheduler values. */
export const arxivDefaultRecord: ScannerConfigRecord = {
  scannerId: 'arxiv',
  kind: 'arxiv',
  displayName: 'ArXiv',
  enabled: true,
  schedule: '0 0 * * *',
  config: { categories: ['cs.AI', 'cs.LG', 'cs.SE', 'cs.CL'], maxResults: 20, keywords: [] },
  builtIn: true,
};

export class ArxivScanner extends BaseScannerPlugin<ArxivPluginConfig> {
  readonly type: ScannerType = 'api';
  // GL-10: export.arxiv.org must be reached over HTTPS.
  private baseUrl = 'https://export.arxiv.org/api/query';

  private xmlParser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    trimValues: true,
  });

  constructor(record: ScannerConfigRecord = arxivDefaultRecord) {
    super(record, arxivConfigSchema);
    logger.info('📚 ArXiv Scanner initialized');
  }

  /** UPG-01 ScannerPlugin.scan(): configured categories, then keyword search. */
  async scan(): Promise<Discovery[]> {
    const settings = this.settings;
    const discoveries = await this.scanCategories({ categories: settings.categories, maxResults: settings.maxResults });
    if (settings.keywords.length > 0) {
      discoveries.push(...(await this.searchByKeywords(settings.keywords, settings.maxResults)));
    }
    return discoveries;
  }

  /** Healthy when a one-result query for the first category parses as an Atom feed. */
  async healthCheck(): Promise<HealthStatus> {
    return probeHealth(async () => {
      const category = this.settings.categories[0];
      const response = await fetch(`${this.baseUrl}?search_query=${encodeURIComponent(`cat:${category}`)}&start=0&max_results=1`);
      if (!response.ok) throw new Error(`arXiv API returned HTTP ${response.status}`);
      const parsed = this.xmlParser.parse(await response.text());
      if (!parsed?.feed) throw new Error('arXiv API returned a non-Atom payload');
      return `${category} reachable`;
    });
  }

  async searchByKeywords(keywords: string[], maxResults: number = 20): Promise<Discovery[]> {
    logger.info(`📚 Searching ArXiv for: ${keywords.join(', ')}`);

    const discoveries: Discovery[] = [];

    for (const keyword of keywords) {
      try {
        const searchQuery = encodeURIComponent(`all:${keyword}`);
        const url = `${this.baseUrl}?search_query=${searchQuery}&start=0&max_results=${maxResults}&sortBy=submittedDate&sortOrder=descending`;

        const response = await fetch(url);
        const xmlText = await response.text();

        const entries = this.parseArxivXML(xmlText);

        for (const entry of entries) {
          discoveries.push({
            source: 'arxiv',
            sourceId: entry.id,
            url: entry.link,
            title: entry.title,
            description: entry.summary.substring(0, 500),
            metadata: {
              authors: entry.authors,
              published: entry.published,
              updated: entry.updated,
              categories: entry.categories,
              matchedKeyword: keyword,
            },
          });
        }

        logger.info(`   ✅ Keyword "${keyword}": ${entries.length} papers`);

        await this.sleep(3000);
      } catch (error: any) {
        logger.error(`   ❌ Error searching "${keyword}":`, error.message);
      }
    }

    logger.info(`📚 ArXiv search complete: ${discoveries.length} papers found`);
    return discoveries;
  }

  async scanCategories(config: ArxivScanConfig = {}): Promise<Discovery[]> {
    const categories = config.categories || ['cs.AI', 'cs.SE', 'cs.LG'];
    const maxResults = config.maxResults || 10;

    logger.info(`📚 Scanning ArXiv categories: ${categories.join(', ')}`);

    const discoveries: Discovery[] = [];

    for (const category of categories) {
      try {
        const searchQuery = encodeURIComponent(`cat:${category}`);
        const url = `${this.baseUrl}?search_query=${searchQuery}&start=0&max_results=${maxResults}&sortBy=submittedDate&sortOrder=descending`;

        const response = await fetch(url);
        const xmlText = await response.text();

        const entries = this.parseArxivXML(xmlText);

        for (const entry of entries) {
          discoveries.push({
            source: 'arxiv_category',
            sourceId: entry.id,
            url: entry.link,
            title: entry.title,
            description: entry.summary.substring(0, 500),
            metadata: {
              authors: entry.authors,
              published: entry.published,
              updated: entry.updated,
              categories: entry.categories,
              primaryCategory: category,
            },
          });
        }

        logger.info(`   ✅ Category "${category}": ${entries.length} papers`);

        await this.sleep(3000);
      } catch (error: any) {
        logger.error(`   ❌ Error scanning "${category}":`, error.message);
      }
    }

    logger.info(`📚 Category scan complete: ${discoveries.length} papers found`);
    return discoveries;
  }

  /**
   * Parses an ArXiv Atom feed response into ArxivEntry[] using fast-xml-parser
   * (GL-10). Regex-based tag extraction is gone: a multi-line <summary>, an
   * attribute-bearing tag, or an unexpected namespace prefix no longer risks
   * a silent parse miss the way hand-rolled regexes did.
   */
  private parseArxivXML(xmlText: string): ArxivEntry[] {
    const parsed = this.xmlParser.parse(xmlText);
    const feed = parsed?.feed;
    if (!feed) return [];

    const rawEntries = toArray(feed.entry);

    return rawEntries.map((raw: any): ArxivEntry => {
      const authors = toArray(raw.author)
        .map((author: any) => (typeof author === 'string' ? author : (author?.name ?? '')))
        .filter(Boolean);

      const categories = toArray(raw.category)
        .map((cat: any) => cat?.['@_term'] ?? '')
        .filter(Boolean);

      const links = toArray(raw.link);
      const pdfLink = links.find((l: any) => l?.['@_title'] === 'pdf');
      const entryId = typeof raw.id === 'string' ? raw.id : String(raw.id ?? '');
      const link = pdfLink?.['@_href'] ?? entryId;

      return {
        id: entryId,
        title: this.cleanWhitespace(String(raw.title ?? '')),
        summary: this.cleanWhitespace(String(raw.summary ?? '')),
        authors,
        published: String(raw.published ?? ''),
        updated: String(raw.updated ?? ''),
        link,
        categories,
      };
    });
  }

  private cleanWhitespace(text: string): string {
    return text.replace(/\s+/g, ' ').trim();
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

export const definition: ScannerKindDefinition = {
  kind: 'arxiv',
  type: 'api',
  displayName: 'ArXiv',
  builtIn: true,
  configSchema: arxivConfigSchema,
  create: (record) => new ArxivScanner(record),
};

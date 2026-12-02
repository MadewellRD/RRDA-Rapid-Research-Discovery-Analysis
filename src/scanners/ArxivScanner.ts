import { XMLParser } from 'fast-xml-parser';
import logger from '../logger.js';
import { Discovery } from '../types/index.js';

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

export class ArxivScanner {
  // GL-10: export.arxiv.org must be reached over HTTPS.
  private baseUrl = 'https://export.arxiv.org/api/query';

  private xmlParser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    trimValues: true,
  });

  constructor() {
    logger.info('📚 ArXiv Scanner initialized');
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

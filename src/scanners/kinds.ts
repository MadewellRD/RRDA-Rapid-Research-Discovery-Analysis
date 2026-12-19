import type { ScannerKindDefinition } from './ScannerFactory.js';
import { definition as github } from './GitHubScanner.js';
import { definition as hackernews } from './HackerNewsScanner.js';
import { definition as reddit } from './RedditScanner.js';
import { definition as arxiv } from './ArxivScanner.js';
import { definition as genericApi } from './GenericApiScanner.js';
import { definition as rssFeed } from './RssFeedScanner.js';

/**
 * UPG-01: every scanner kind RRDA can instantiate. Adding a scanner type is
 * one import and one entry here; no scheduler or API change is needed.
 */
export const SCANNER_KINDS: ScannerKindDefinition[] = [github, hackernews, reddit, arxiv, genericApi, rssFeed];

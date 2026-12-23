import logger from '../logger.js';
import dotenv from 'dotenv';
import { Pool } from 'pg';
import { GitHubScanner } from '../scanners/GitHubScanner.js';
import { Discovery, IntelligenceLevel } from '../types/index.js';
import { getPool } from '../database/pool.js';
import { createLLMClient, getDefaultModel, isLocalProvider } from '../llm/client.js';
import { AssessmentValidationError, parseAssessment } from './assessmentSchema.js';

// Load env vars
dotenv.config();

const MAX_REASONING_CHARS = 4000;
const MAX_ACTION_CHARS = 1000;

/** Engagement counters are stored as whole numbers; a missing or non-finite value is 0. */
function toCount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : 0;
}

/** Returns a trimmed string capped at `max` characters, or null when there is no text. */
function clampText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed.slice(0, max);
}

export class RDACore {
  private pool: Pool;
  private llm: ReturnType<typeof createLLMClient>;
  private githubScanner: GitHubScanner;

  constructor() {
    // Shared database pool
    this.pool = getPool();

    // LLM for intelligence analysis (OpenAI or BitNet)
    this.llm = createLLMClient();

    // GitHub scanner
    this.githubScanner = new GitHubScanner();

    logger.info('🤖 RRDA Core initialized');
  }

  async assessIntelligence(discovery: Discovery): Promise<IntelligenceLevel> {
    logger.info(`🔍 Assessing: ${discovery.title}`);

    // Cap metadata size to prevent token exhaustion / prompt injection
    const metadataStr = JSON.stringify(discovery.metadata || {});
    if (metadataStr.length > 10000) {
      discovery.metadata = { _truncated: true, originalSize: metadataStr.length };
    }

    const prompt = `You are RRDA, an autonomous research and competitive-intelligence analyst for developer tools and AI software systems. Assess this discovery's strategic value.

Discovery:
Source: ${discovery.source}
Title: ${discovery.title}
Description: ${discovery.description || 'N/A'}
URL: ${discovery.url}
Stars: ${discovery.stars || 0}
Metadata: ${JSON.stringify(discovery.metadata, null, 2)}

RRDA Focus Areas:
- AI developer tooling and autonomous software systems
- Software delivery automation and developer platforms
- Code generation, orchestration, governance, testing, and observability
- Signals that matter to engineering teams evaluating modern software tooling

Assess this discovery on:
1. Competitive Threat (0-10): How important is this as a market signal or competitive move?
2. Opportunity Value (0-10): How valuable is this for future RRDA analysis, coverage, or product direction?
3. Intelligence Level: CRITICAL, HIGH, MEDIUM, LOW, or NOISE
4. Recommended Action: What should we do?

CRITICAL = Direct competitor or game-changing opportunity
HIGH = Relevant technology or significant opportunity
MEDIUM = Interesting, worth monitoring
LOW = Tangentially relevant
NOISE = Irrelevant

Respond with valid JSON (no markdown):
{
  "level": "HIGH",
  "threatScore": 7.5,
  "opportunityScore": 8.0,
  "reasoning": "This is a strong signal because...",
  "recommendedAction": "Analyze architecture, track the team, and compare differentiation",
  "shouldAnalyzeDeep": true
}`;

    const first = await this.llm.chat.completions.create({
      model: getDefaultModel(),
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.3,
    });
    this.logCost(first);
    const firstReply = first.choices[0]?.message?.content ?? '';

    // G-12: the reply is validated, never trusted. An invalid reply is sent back
    // once with the exact problems listed (one extra call at most), then rejected.
    try {
      return parseAssessment(firstReply);
    } catch (err) {
      if (!(err instanceof AssessmentValidationError)) throw err;
      logger.warn(`   Assessment reply rejected (${err.issues.join('; ')}), asking the model to repair it once`);

      const repair = await this.llm.chat.completions.create({
        model: getDefaultModel(),
        messages: [
          { role: 'user', content: prompt },
          { role: 'assistant', content: firstReply.slice(0, 2000) },
          {
            role: 'user',
            content: `Your previous reply could not be used: ${err.issues.join('; ')}. Reply again with ONLY the JSON object described above, with level exactly one of CRITICAL, HIGH, MEDIUM, LOW, NOISE and both scores numbers from 0 to 10.`,
          },
        ],
        temperature: 0,
      });
      this.logCost(repair);
      return parseAssessment(repair.choices[0]?.message?.content ?? '');
    }
  }

  private logCost(completion: { usage?: { total_tokens?: number } | null }): void {
    if (isLocalProvider()) {
      logger.info(`   💰 Local inference (free)`);
    } else {
      const tokens = completion.usage?.total_tokens || 0;
      const cost = (tokens * 0.00000015).toFixed(6);
      logger.info(`   💰 Assessment cost: $${cost}`);
    }
  }

  async storeDiscovery(discovery: Discovery, assessment: IntelligenceLevel): Promise<number> {
    // G-05: the model's reasoning, recommended action and deep-analysis flag are
    // stored with the scores (they were previously discarded). Text is capped so
    // a runaway completion cannot bloat the row.
    const reasoning = clampText(assessment.reasoning, MAX_REASONING_CHARS);
    const recommendedAction = clampText(assessment.recommendedAction, MAX_ACTION_CHARS);
    // G-13: Hacker News and Reddit scanners report points and comment counts;
    // they were collected and then dropped by this INSERT, so every stored
    // upvote and comment count read 0.
    const shouldAnalyzeDeep = typeof assessment.shouldAnalyzeDeep === 'boolean' ? assessment.shouldAnalyzeDeep : null;

    const result = await this.pool.query(
      // GL-33: status is written explicitly as 'analyzed' -- this insert
      // always runs after assessIntelligence() has already produced
      // `assessment`, so there is no unassessed row to leave at the schema
      // default. On re-scan (ON CONFLICT), an already-'archived' row stays
      // archived rather than being silently revived to 'analyzed'.
      `INSERT INTO discoveries
       (source, source_id, url, title, description, stars, forks,
        intelligence_level, threat_score, opportunity_score, metadata,
        reasoning, recommended_action, should_analyze_deep, assessed_model, assessed_at,
        upvotes, comments, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, NOW(), $16, $17, $18)
       ON CONFLICT (source, url)
       DO UPDATE SET
         stars = EXCLUDED.stars,
         upvotes = EXCLUDED.upvotes,
         comments = EXCLUDED.comments,
         intelligence_level = EXCLUDED.intelligence_level,
         threat_score = EXCLUDED.threat_score,
         opportunity_score = EXCLUDED.opportunity_score,
         reasoning = EXCLUDED.reasoning,
         recommended_action = EXCLUDED.recommended_action,
         should_analyze_deep = EXCLUDED.should_analyze_deep,
         assessed_model = EXCLUDED.assessed_model,
         assessed_at = EXCLUDED.assessed_at,
         status = CASE WHEN discoveries.status = 'archived'
                        THEN discoveries.status
                        ELSE EXCLUDED.status END,
         last_checked = NOW()
       RETURNING id`,
      [
        discovery.source,
        discovery.sourceId || discovery.url,
        discovery.url,
        discovery.title,
        discovery.description,
        discovery.stars || 0,
        discovery.forks || 0,
        assessment.level,
        assessment.threatScore,
        assessment.opportunityScore,
        JSON.stringify(discovery.metadata || {}),
        reasoning,
        recommendedAction,
        shouldAnalyzeDeep,
        getDefaultModel(),
        toCount(discovery.upvotes),
        toCount(discovery.comments),
        'analyzed',
      ]
    );

    return result.rows[0].id;
  }

  async performFullScan(): Promise<void> {
    logger.info('🚀 RDA Full Scan Starting...');
    logger.info('='.repeat(60));

    const keywords = [
      'autonomous development',
      'code generation',
      'AI agents',
      'legacy migration',
      'COBOL modernization',
    ];

    const discoveries = await this.githubScanner.searchByKeywords(keywords, 100);
    logger.info(`\n📊 Found ${discoveries.length} repositories to analyze\n`);

    let criticalCount = 0;
    let highCount = 0;

    for (let i = 0; i < discoveries.length; i++) {
      const discovery = discoveries[i];
      logger.info(`\n[${i + 1}/${discoveries.length}] ${discovery.title}`);

      try {
        const assessment = await this.assessIntelligence(discovery);
        const discoveryId = await this.storeDiscovery(discovery, assessment);

        logger.info(`   📊 Level: ${assessment.level}`);
        logger.info(`   ⚠️  Threat: ${assessment.threatScore}/10`);
        logger.info(`   💡 Opportunity: ${assessment.opportunityScore}/10`);
        logger.info(`   💾 Stored as ID: ${discoveryId}`);

        if (assessment.level === 'CRITICAL') criticalCount++;
        if (assessment.level === 'HIGH') highCount++;

        await this.sleep(2000);

      } catch (error: any) {
        logger.error(`   ❌ Error: ${error.message}`);
      }
    }

    logger.info('\n' + '='.repeat(60));
    logger.info('🎯 RRDA Scan Complete!');
    logger.info('='.repeat(60));
    logger.info(`📊 Total Analyzed: ${discoveries.length}`);
    logger.info(`🚨 Critical Threats: ${criticalCount}`);
    logger.info(`⚠️  High Priority: ${highCount}`);
    logger.info('='.repeat(60));
  }

  private cleanJsonResponse(content: string): string {
    let cleaned = content.trim();
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '');
    cleaned = cleaned.replace(/\s*```\s*$/, '');
    return cleaned.trim();
  }

  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

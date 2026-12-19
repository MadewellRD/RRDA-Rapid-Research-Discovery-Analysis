import { Router, Request, Response } from 'express';
import { getKind } from '../scanners/ScannerFactory.js';
import { ScannerConfigStore, StoredScannerConfig } from '../scanners/ScannerConfigStore.js';
import { HealthStatus, ScannerType } from '../scanners/ScannerPlugin.js';

/**
 * /api/v1/scanners -- scanner configuration API.
 * UPG-02: read endpoints (list, detail) so the dashboard can read config.
 * Contract: docs/engineering-spec/scanner-plugin-contract.md (C-4).
 * Mounted behind the admin rate limiter and admin API key (audit UA-04).
 */
export interface ScannerSummary {
  id: string;
  name: string;
  kind: string;
  /** Category from the kind definition; 'custom' if the kind is not registered in this build. */
  type: ScannerType;
  enabled: boolean;
  schedule: string;
  builtIn: boolean;
  lastRunAt: string | null;
  lastRunStatus: 'success' | 'failure' | null;
  health: HealthStatus | null;
  createdAt: string;
  updatedAt: string;
}

export interface ScannerDetail extends ScannerSummary {
  config: Record<string, unknown>;
  lastRunError: string | null;
}

export function toSummary(stored: StoredScannerConfig): ScannerSummary {
  return {
    id: stored.scannerId,
    name: stored.displayName,
    kind: stored.kind,
    type: getKind(stored.kind)?.type ?? 'custom',
    enabled: stored.enabled,
    schedule: stored.schedule,
    builtIn: stored.builtIn,
    lastRunAt: stored.lastRunAt,
    lastRunStatus: stored.lastRunStatus,
    health: stored.lastHealth,
    createdAt: stored.createdAt,
    updatedAt: stored.updatedAt,
  };
}

/** Detail view with secrets masked by the kind's redactConfig. */
export function toDetail(stored: StoredScannerConfig): ScannerDetail {
  const redact = getKind(stored.kind)?.redactConfig;
  return {
    ...toSummary(stored),
    config: redact ? redact(stored.config) : stored.config,
    lastRunError: stored.lastRunError,
  };
}

export interface ScannerRouterDeps {
  store: Pick<ScannerConfigStore, 'list' | 'get'>;
}

export function createScannerRouter(deps: ScannerRouterDeps = { store: new ScannerConfigStore() }): Router {
  const router = Router();
  const { store } = deps;

  router.get('/', async (_req: Request, res: Response) => {
    const scanners = await store.list();
    res.json({ scanners: scanners.map(toSummary) });
  });

  router.get('/:id', async (req: Request, res: Response) => {
    const stored = await store.get(String(req.params.id));
    if (!stored) {
      res.status(404).json({ error: 'Scanner not found' });
      return;
    }
    res.json(toDetail(stored));
  });

  return router;
}

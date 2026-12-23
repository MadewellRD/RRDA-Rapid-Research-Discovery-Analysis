import { Router, Request, Response } from 'express';
import { SettingsRejectedError, SettingsService } from '../config/SettingsService.js';

/**
 * /api/v1/admin/settings (DEC-20261223-007). Mounted behind the admin rate
 * limiter and admin API key. Contract: docs/engineering-spec/settings-contract.md.
 */
export function createSettingsRouter(service: SettingsService): Router {
  const router = Router();

  router.get('/', async (_req: Request, res: Response) => {
    res.json(await service.view());
  });

  router.get('/history', async (req: Request, res: Response) => {
    const key = typeof req.query.key === 'string' ? req.query.key : undefined;
    const limit = Number.parseInt(String(req.query.limit ?? '50'), 10);
    res.json(await service.history(key, Number.isFinite(limit) ? limit : 50));
  });

  router.patch('/', async (req: Request, res: Response) => {
    const body = req.body as unknown;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      res.status(400).json({ error: 'Body must be a flat { "KEY": "value" | null } object' });
      return;
    }
    try {
      res.json({ ok: true, ...(await service.update(body as Record<string, unknown>)) });
    } catch (error) {
      if (error instanceof SettingsRejectedError) {
        res.status(422).json({ error: error.message, errors: error.errors });
        return;
      }
      throw error;
    }
  });

  return router;
}

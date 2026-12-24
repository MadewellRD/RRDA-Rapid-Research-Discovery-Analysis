import { Router, Request, Response } from 'express';
import { isSlotName, testSlot as defaultTestSlot, type SlotTestResult } from '../llm/slotTest.js';
import { SLOT_NAMES, type SlotName } from '../llm/slots.js';

/**
 * /api/v1/admin/llm (DEC-20261224-002). Mounted behind the admin rate limiter
 * and admin API key.
 *
 * POST /slots/:slot/test sends one tiny request to what the slot resolves to
 * right now and answers 200 with { ok, ... } whether or not the model worked.
 * An unknown slot is 400. The answer never contains the API key.
 */
export function createLlmRouter(testSlot: (slot: SlotName) => Promise<SlotTestResult> = defaultTestSlot): Router {
  const router = Router();

  router.post('/slots/:slot/test', async (req: Request, res: Response) => {
    const slot = String(req.params.slot);
    if (!isSlotName(slot)) {
      res.status(400).json({ error: `Unknown slot "${slot}". Slots: ${SLOT_NAMES.join(', ')}.` });
      return;
    }
    res.json(await testSlot(slot));
  });

  return router;
}

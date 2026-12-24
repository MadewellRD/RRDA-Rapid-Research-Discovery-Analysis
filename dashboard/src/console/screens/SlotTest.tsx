import { useState } from 'react';
import { ApiError, apiPost } from '../api/client';
import { SlotName, SlotTestResult } from '../api/types';
import { writeFailure } from '../app/text';
import { slotResultLine } from '../settings/logic';

/** Sends one tiny request to what the slot resolves to now, and says what came back. */
export function SlotTest({ slot, apiKey }: { slot: SlotName; apiKey: string }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SlotTestResult | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const run = async () => {
    setBusy(true);
    setResult(null);
    setFailure(null);
    try {
      setResult(await apiPost<SlotTestResult>(`/api/v1/admin/llm/slots/${slot}/test`, {}, { apiKey }));
    } catch (cause) {
      const status = (cause as ApiError).status;
      setFailure(status === 404 ? 'This server cannot test model slots yet.' : writeFailure(cause, 'test this slot'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="slot-test">
      <div className="inline">
        <button type="button" className="link" disabled={busy || apiKey === ''} onClick={() => void run()}>
          {busy ? 'Testing' : 'Test this slot'}
        </button>
        {apiKey === '' ? <span className="quiet">Needs the admin key.</span> : null}
        {busy ? <span className="quiet">Waits up to a minute for a slow local model.</span> : null}
      </div>
      {result ? (
        <p className={result.ok ? 'quiet slot-ok' : 'fail-text'} role="status">{slotResultLine(result)}</p>
      ) : null}
      {failure ? <p className="fail-text" role="alert">{failure}</p> : null}
    </div>
  );
}

import { useEffect, useState } from 'react';
import { ApiError, apiPost } from '../api/client';
import { BulkArchiveResult } from '../api/types';
import { BULK_ARCHIVE_MAX, Composition } from '../plate/brush';

export type BrushPanelProps = {
  /** Ids inside the box, from the plate on screen. */
  ids: number[];
  composition: Composition;
  apiKey: string;
  onClear: () => void;
  /** Called after the server confirms, so the plate and lists reload. */
  onArchived: (result: BulkArchiveResult) => void;
};

function why(error: ApiError): string {
  if (error.status === 401 || error.status === 403) return 'The admin key was refused. Set the right key and try again.';
  if (error.status === 0) return error.message;
  return `Could not archive. The API answered: ${error.message}`;
}

export function BrushPanel({ ids, composition, apiKey, onClear, onArchived }: BrushPanelProps) {
  const [frozen, setFrozen] = useState<number[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  // A new box starts a new decision.
  const signature = ids.join(',');
  useEffect(() => {
    setFrozen(null);
    setFailure(null);
  }, [signature]);

  const tooMany = ids.length > BULK_ARCHIVE_MAX;
  const disabledReason = !apiKey
    ? 'Archiving needs the admin key. Set it at the top right.'
    : tooMany
      ? `One archive takes up to ${BULK_ARCHIVE_MAX} discoveries and ${ids.length} are selected. Draw a smaller box.`
      : null;

  const run = async () => {
    if (!frozen) return;
    setBusy(true);
    setFailure(null);
    try {
      const result = await apiPost<BulkArchiveResult>('/api/v1/admin/discoveries/archive', { ids: frozen }, { apiKey });
      setFrozen(null);
      onArchived(result);
    } catch (cause) {
      setFailure(why(cause as ApiError));
      setFrozen(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="brush" aria-label="Selected area">
      <h2 className="rail-title">Selected area</h2>
      <p className="brush-count"><b>{ids.length}</b> <span>{ids.length === 1 ? 'discovery' : 'discoveries'}</span></p>
      <p className="quiet">
        {composition.bySource.map((s) => `${s.count} ${s.source}`).join(', ')}.{' '}
        {composition.byLevel.map((l) => `${l.count} ${l.level.toLowerCase()}`).join(', ')}.{' '}
        Threat {composition.threatMin.toFixed(1)} to {composition.threatMax.toFixed(1)}.
      </p>
      {frozen ? (
        <div className="actions">
          <button type="button" className="link danger" disabled={busy} onClick={() => void run()}>
            {busy ? 'Archiving' : `Archive ${frozen.length} for good`}
          </button>
          <button type="button" className="link quiet" disabled={busy} onClick={() => setFrozen(null)}>Cancel</button>
          <p className="quiet">Archiving is one-way. These {frozen.length} leave the plate and cannot be restored.</p>
        </div>
      ) : (
        <div className="actions">
          <button type="button" className="link" disabled={disabledReason !== null} onClick={() => setFrozen([...ids])}>
            Archive {ids.length}
          </button>
          <button type="button" className="link quiet" onClick={onClear}>Clear selection</button>
          {disabledReason ? <p className="quiet">{disabledReason}</p> : null}
        </div>
      )}
      {failure ? <p className="fail-text" role="alert">{failure}</p> : null}
    </section>
  );
}

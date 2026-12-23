import { useEffect, useState } from 'react';
import { apiPatch, apiPut } from '../api/client';
import { DiscoverySummary, MarkResult } from '../api/types';
import { writeFailure } from '../app/text';

/** Mark or unmark one discovery for review. Needs the admin key. */
export function MarkControl({ item, apiKey, onMarked }: { item: DiscoverySummary; apiKey: string; onMarked: () => void }) {
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const marked = item.mark === 'review';

  useEffect(() => {
    setEditing(false);
    setNote('');
    setFailure(null);
  }, [item.id]);

  const save = async (state: 'review' | 'none', text: string) => {
    setBusy(true);
    setFailure(null);
    try {
      await apiPut<MarkResult>(`/api/v1/admin/discoveries/${item.id}/mark`, state === 'review' && text.trim() ? { state, note: text.trim() } : { state }, { apiKey });
      setEditing(false);
      onMarked();
    } catch (cause) {
      setFailure(writeFailure(cause, 'save the mark'));
    } finally {
      setBusy(false);
    }
  };

  if (!apiKey) {
    return (
      <div className="actions">
        {marked ? <p className="quiet">Marked for review{item.mark_note ? `: ${item.mark_note}` : ''}.</p> : null}
        <button type="button" className="link" disabled>{marked ? 'Clear mark' : 'Mark for review'}</button>
        <p className="quiet">Marking needs the admin key. Set it at the top right.</p>
      </div>
    );
  }
  if (editing) {
    return (
      <form className="actions" onSubmit={(e) => { e.preventDefault(); void save('review', note); }}>
        <label className="quiet" htmlFor="mark-note">Note, optional, up to 500 characters</label>
        <input id="mark-note" className="note-input" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
        <div className="inline">
          <button type="submit" className="link" disabled={busy}>{busy ? 'Saving' : 'Save mark'}</button>
          <button type="button" className="link quiet" disabled={busy} onClick={() => setEditing(false)}>Cancel</button>
        </div>
        {failure ? <p className="fail-text" role="alert">{failure}</p> : null}
      </form>
    );
  }
  return (
    <div className="actions">
      {marked ? <p className="quiet">Marked for review{item.mark_note ? `: ${item.mark_note}` : ''}.</p> : null}
      <div className="inline">
        {marked ? (
          <button type="button" className="link" disabled={busy} onClick={() => void save('none', '')}>Clear mark</button>
        ) : null}
        <button type="button" className="link" disabled={busy} onClick={() => { setNote(item.mark_note ?? ''); setEditing(true); }}>
          {marked ? 'Edit note' : 'Mark for review'}
        </button>
      </div>
      {failure ? <p className="fail-text" role="alert">{failure}</p> : null}
    </div>
  );
}


/** Archive one discovery. Two steps, because archiving is terminal. Needs the admin key. */
export function ArchiveControl({ item, apiKey, onArchived }: { item: DiscoverySummary; apiKey: string; onArchived: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    setConfirming(false);
    setFailure(null);
  }, [item.id]);

  const archive = async () => {
    setBusy(true);
    setFailure(null);
    try {
      await apiPatch(`/api/v1/admin/discoveries/${item.id}/archive`, {}, { apiKey });
      onArchived();
    } catch (cause) {
      setFailure(writeFailure(cause, 'archive'));
      setConfirming(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {confirming ? (
        <div className="actions">
          <button type="button" className="link danger" disabled={busy} onClick={() => void archive()}>
            {busy ? 'Archiving' : 'Archive for good'}
          </button>
          <button type="button" className="link quiet" disabled={busy} onClick={() => setConfirming(false)}>Cancel</button>
          <p className="quiet">Archiving is one-way. The discovery leaves the plate and cannot be restored.</p>
        </div>
      ) : (
        <div className="actions">
          <button type="button" className="link" disabled={!apiKey} onClick={() => setConfirming(true)}>Archive</button>
          {!apiKey ? <p className="quiet">Archiving needs the admin key. Set it at the top right.</p> : null}
        </div>
      )}
      {failure ? <p className="fail-text" role="alert">{failure}</p> : null}
    </>
  );
}

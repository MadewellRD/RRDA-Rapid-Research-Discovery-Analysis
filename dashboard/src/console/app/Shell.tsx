import { ReactNode, useState } from 'react';
import { ROUTES, RouteId } from './routes';

type ShellProps = {
  route: RouteId;
  caption: string;
  apiKeySet: boolean;
  onSetKey: (key: string) => void;
  onClearKey: () => void;
  children: ReactNode;
};

export function Shell({ route, caption, apiKeySet, onSetKey, onClearKey, children }: ShellProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');

  const save = () => {
    const key = draft.trim();
    if (key) onSetKey(key);
    setDraft('');
    setEditing(false);
  };

  return (
    <div className="shell">
      <header className="shell-header">
        <a className="wordmark" href="#/" aria-label="RRDA home">RRDA</a>
        <p className="caption" aria-live="polite">{caption}</p>
        <nav className="shell-nav" aria-label="Console">
          {ROUTES.map((r) => (
            <a key={r.id} href={`#${r.path}`} aria-current={r.id === route ? 'page' : undefined}>
              {r.label}
            </a>
          ))}
          <a href="#overview" className="classic">Classic console</a>
        </nav>
        <div className="keybox">
          {editing ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                save();
              }}
            >
              <label htmlFor="admin-key" className="visually-hidden">Admin key</label>
              <input
                id="admin-key"
                type="password"
                autoComplete="off"
                autoFocus
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="Admin key"
              />
              <button type="submit" className="link">Use key</button>
              <button type="button" className="link quiet" onClick={() => setEditing(false)}>Cancel</button>
            </form>
          ) : apiKeySet ? (
            <>
              <span className="quiet">Admin key set for this tab</span>
              <button type="button" className="link quiet" onClick={onClearKey}>Forget key</button>
            </>
          ) : (
            <button type="button" className="link" onClick={() => setEditing(true)}>Set admin key</button>
          )}
        </div>
      </header>
      <main className="shell-main">{children}</main>
    </div>
  );
}

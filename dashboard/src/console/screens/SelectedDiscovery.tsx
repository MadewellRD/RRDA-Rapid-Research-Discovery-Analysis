import { DiscoverySummary } from '../api/types';
import { errorText, score } from '../app/text';
import { formatAge } from '../app/time';
import { ArchiveControl, MarkControl } from './DiscoveryActions';

export type SelectedProps = {
  item: DiscoverySummary | null;
  loading: boolean;
  error: Error | null;
  apiKey: string;
  onArchived: () => void;
  onMarked: () => void;
  now: number;
};

export function SelectedDiscovery({ item, loading, error, apiKey, onArchived, onMarked, now }: SelectedProps) {
  if (error && !item) {
    return <p className="quiet" role="alert">Could not load this discovery. {errorText(error)}</p>;
  }
  if (!item) {
    return <p className="quiet">{loading ? 'Loading the selected discovery.' : 'Select a mark on the plate to read it here.'}</p>;
  }

  const archived = item.status === 'archived';

  return (
    <article className="selected">
      <p className="meta">
        {item.source}, {formatAge(item.discovered_at, now)}
        {item.intelligence_level ? `, ${item.intelligence_level.toLowerCase()}` : ', not scored'}
      </p>
      <h2 className="selected-title">
        <a href={item.url} target="_blank" rel="noreferrer noopener">{item.title}</a>
      </h2>
      <div className="numerals">
        <div><b>{score(item.threat_score)}</b><span>threat</span></div>
        <div><b>{score(item.opportunity_score)}</b><span>opportunity</span></div>
      </div>
      {item.description ? <p className="blurb">{item.description}</p> : null}
      {item.reasoning ? <p className="blurb"><b>Why it scored this way.</b> {item.reasoning}</p> : null}
      {item.recommended_action ? <p className="blurb"><b>Recommended action.</b> {item.recommended_action}</p> : null}
      {archived ? null : <MarkControl item={item} apiKey={apiKey} onMarked={onMarked} />}
      {archived ? <p className="quiet">Archived. This cannot be undone.</p> : <ArchiveControl item={item} apiKey={apiKey} onArchived={onArchived} />}
    </article>
  );
}

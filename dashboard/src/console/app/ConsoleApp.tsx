import { useState } from 'react';
import { useApiKey } from '../hooks/useApiKey';
import { Briefing } from '../screens/Briefing';
import { DeepReports } from '../screens/DeepReports';
import { Discoveries } from '../screens/Discoveries';
import { Scanners } from '../screens/Scanners';
import { Search } from '../screens/Search';
import { Settings } from '../screens/Settings';
import { Shell } from './Shell';
import { useRoute } from './routes';

export function ConsoleApp() {
  const route = useRoute();
  const { apiKey, setApiKey, clearApiKey } = useApiKey();
  const [caption, setCaption] = useState('');

  return (
    <Shell route={route} caption={caption} apiKeySet={apiKey !== ''} onSetKey={setApiKey} onClearKey={clearApiKey}>
      {route === 'briefing' ? <Briefing apiKey={apiKey} onCaption={setCaption} /> : null}
      {route === 'discoveries' ? <Discoveries apiKey={apiKey} onCaption={setCaption} /> : null}
      {route === 'search' ? <Search apiKey={apiKey} onCaption={setCaption} /> : null}
      {route === 'reports' ? <DeepReports onCaption={setCaption} /> : null}
      {route === 'scanners' ? <Scanners apiKey={apiKey} onCaption={setCaption} /> : null}
      {route === 'settings' ? <Settings apiKey={apiKey} onCaption={setCaption} /> : null}
    </Shell>
  );
}

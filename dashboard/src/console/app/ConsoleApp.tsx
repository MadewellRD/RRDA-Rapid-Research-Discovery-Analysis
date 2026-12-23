import { useState } from 'react';
import { useApiKey } from '../hooks/useApiKey';
import { Home } from '../screens/Home';
import { Shell } from './Shell';
import { useRoute } from './routes';

export function ConsoleApp() {
  const route = useRoute();
  const { apiKey, setApiKey, clearApiKey } = useApiKey();
  const [caption, setCaption] = useState('');

  return (
    <Shell route={route} caption={caption} apiKeySet={apiKey !== ''} onSetKey={setApiKey} onClearKey={clearApiKey}>
      {route === 'home' ? <Home apiKey={apiKey} onCaption={setCaption} /> : null}
    </Shell>
  );
}

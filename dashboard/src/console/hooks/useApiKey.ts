import { useCallback, useState } from 'react';

// Same session key as the classic console, so a key set in one is honoured by the other.
const STORAGE_KEY = 'rrda_api_key';

export function useApiKey() {
  const [apiKey, setState] = useState<string>(() => sessionStorage.getItem(STORAGE_KEY) ?? '');
  const setApiKey = useCallback((key: string) => {
    sessionStorage.setItem(STORAGE_KEY, key);
    setState(key);
  }, []);
  const clearApiKey = useCallback(() => {
    sessionStorage.removeItem(STORAGE_KEY);
    setState('');
  }, []);
  return { apiKey, setApiKey, clearApiKey };
}

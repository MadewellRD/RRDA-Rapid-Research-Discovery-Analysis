import { useCallback, useState } from 'react';

// The admin key lives in this tab's sessionStorage only. It is never written to disk or sent anywhere but the API.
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

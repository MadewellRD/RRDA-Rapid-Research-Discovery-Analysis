import { useEffect, useState } from 'react';
import App from './App';
import { ConsoleApp } from './console/app/ConsoleApp';
import { isConsoleHash } from './console/app/routes';

/**
 * The console is the default. The classic console stays reachable under its
 * own hashes (#overview and so on) until the cut-over removes it.
 */
export default function Root() {
  const [consoleActive, setConsoleActive] = useState(() => isConsoleHash(window.location.hash));
  useEffect(() => {
    const onChange = () => setConsoleActive(isConsoleHash(window.location.hash));
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return consoleActive ? <ConsoleApp /> : <App />;
}

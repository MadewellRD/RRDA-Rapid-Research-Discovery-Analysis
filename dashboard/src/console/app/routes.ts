import { useEffect, useState } from 'react';

/** Console routes live under `#/`. Anything else in the hash belongs to the classic console. */
export type RouteId = 'briefing' | 'discoveries' | 'search' | 'reports' | 'proposals' | 'scanners' | 'operations' | 'settings';

export const ROUTES: ReadonlyArray<{ id: RouteId; path: string; label: string }> = [
  { id: 'briefing', path: '/', label: 'Briefing' },
  { id: 'discoveries', path: '/discoveries', label: 'Discoveries' },
  { id: 'search', path: '/search', label: 'Search' },
  { id: 'proposals', path: '/proposals', label: 'Proposals' },
  { id: 'reports', path: '/reports', label: 'Deep reports' },
  { id: 'scanners', path: '/scanners', label: 'Scanners' },
  { id: 'operations', path: '/operations', label: 'Operations' },
  { id: 'settings', path: '/settings', label: 'Settings' },
];

export function isConsoleHash(hash: string): boolean {
  return hash === '' || hash === '#' || hash.startsWith('#/');
}

export function routeFromHash(hash: string): RouteId {
  const path = hash.replace(/^#/, '') || '/';
  return ROUTES.find((r) => r.path === path)?.id ?? 'briefing';
}

export function useRoute(): RouteId {
  const [route, setRoute] = useState<RouteId>(() => routeFromHash(window.location.hash));
  useEffect(() => {
    const onChange = () => setRoute(routeFromHash(window.location.hash));
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return route;
}

import { API_BASE } from '../../apiBase';

/**
 * Whether the server exposes a route. A 404 means the route does not exist.
 * Any other status (including 401 or 403 from the admin gate) means it does.
 * A network failure says nothing about the route, so it is reported separately.
 */
export type Capability = 'present' | 'absent' | 'unreachable';

export async function probeEndpoint(path: string, signal?: AbortSignal): Promise<Capability> {
  try {
    const res = await fetch(`${API_BASE}${path}`, { method: 'GET', signal });
    return res.status === 404 ? 'absent' : 'present';
  } catch (cause) {
    if (cause instanceof DOMException && cause.name === 'AbortError') throw cause;
    return 'unreachable';
  }
}

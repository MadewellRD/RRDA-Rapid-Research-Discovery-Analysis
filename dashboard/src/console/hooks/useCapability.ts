import { useEffect, useState } from 'react';
import { Capability, probeEndpoint } from '../api/probe';

/** Probe once per mount. `null` while the probe is in flight. */
export function useCapability(path: string): Capability | null {
  const [state, setState] = useState<Capability | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    probeEndpoint(path, controller.signal).then(setState, () => undefined);
    return () => controller.abort();
  }, [path]);
  return state;
}

// Hash routes, so the site needs no server rewrites and the trip key in the fragment never reaches a server log.
import { useEffect, useState } from 'react';

export function useHash(): string {
  const [h, setH] = useState(() => location.hash || '#/');
  useEffect(() => {
    const on = () => setH(location.hash || '#/');
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  return h;
}

export function go(hash: string, replace = false): void {
  if (replace) {
    history.replaceState(null, '', hash);
    dispatchEvent(new HashChangeEvent('hashchange'));
  } else location.hash = hash;
}

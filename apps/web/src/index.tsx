import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { App, ProjectApp } from '@weave/client';

const legacyFlag = 'weave.legacy';
const readFlag = () => {
  try {
    return localStorage.getItem(legacyFlag) === '1';
  } catch {
    return false;
  }
};
const writeFlag = (on: boolean) => {
  try {
    if (on) localStorage.setItem(legacyFlag, '1');
    else localStorage.removeItem(legacyFlag);
  } catch {
    // Storage may be unavailable; hash-based selection still works for this page.
  }
};
const hash = () => location.hash.slice(1);
const legacyHash = () => hash().startsWith('legacy');
// Old App routes are only kept on the old UI while the user is in legacy mode; a plain URL
// (welcome) or a project route always leaves legacy mode and can be revisited later.
const oldRoute = () => /^(home|agents|settings|library|run\/)/.test(hash());
const useLegacy = () => legacyHash() || (readFlag() && oldRoute());

function Root() {
  const [legacy, setLegacy] = useState(() => {
    const active = useLegacy();
    if (legacyHash()) writeFlag(true);
    else if (!active) writeFlag(false);
    return active;
  });
  useEffect(() => {
    const sync = () => {
      const next = useLegacy();
      if (legacyHash()) writeFlag(true);
      else if (!next) writeFlag(false);
      setLegacy(next);
    };
    window.addEventListener('hashchange', sync);
    window.addEventListener('popstate', sync);
    return () => {
      window.removeEventListener('hashchange', sync);
      window.removeEventListener('popstate', sync);
    };
  }, []);
  return legacy ? <App /> : <ProjectApp />;
}

createRoot(document.getElementById('root')!).render(<Root />);

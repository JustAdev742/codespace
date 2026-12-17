import { lazy, Suspense, useEffect, type ComponentType, type LazyExoticComponent } from 'react';
import { IN_BROWSER } from './api/client';
import { Toasts } from './components/ui';
import { AuthScreen, Splash } from './features/shell/AuthScreen';
import { Onboarding } from './features/shell/Onboarding';
import { Shell } from './features/shell/Shell';
import { navigate, parsePath, usePath } from './lib/router';
import { needsSetup, useApp } from './state/app';

// The web app's notices (update ready, install from Safari). Not in the desktop bundle: an `if`
// on the build-time constant lets the bundler drop the import (a ?: expression does not).
let WebBanners: LazyExoticComponent<ComponentType> | null = null;
if (IN_BROWSER) WebBanners = lazy(() => import('./web/WebBanners'));

export function App() {
  const auth = useApp((state) => state.auth);
  const hasStatus = useApp((state) => state.status !== null);
  const setup = useApp(needsSetup);
  const path = usePath();
  const route = parsePath(path);

  useEffect(() => {
    if (path === '/' || route.unknown) navigate('/chat', { replace: true });
  }, [path, route.unknown]);

  let screen;
  if (auth === 'missing' || auth === 'unauthorized' || (auth === 'unreachable' && !hasStatus)) screen = <AuthScreen state={auth} />;
  else if (!hasStatus) screen = <Splash />;
  else if (setup) screen = <Onboarding />;
  else screen = <Shell route={route} />;

  return (
    <>
      {screen}
      {WebBanners && (
        <Suspense fallback={null}>
          <WebBanners />
        </Suspense>
      )}
      <Toasts />
    </>
  );
}

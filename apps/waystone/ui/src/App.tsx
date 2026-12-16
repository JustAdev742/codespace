import { useEffect } from 'react';
import { Toasts } from './components/ui';
import { AuthScreen, Splash } from './features/shell/AuthScreen';
import { Onboarding } from './features/shell/Onboarding';
import { Shell } from './features/shell/Shell';
import { navigate, parsePath, usePath } from './lib/router';
import { needsSetup, useApp } from './state/app';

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
      <Toasts />
    </>
  );
}

// Fonts are bundled with the app (OFL-1.1) and served from this origin; nothing is fetched
// from a font service. Latin and Latin Extended subsets only.
import '@fontsource-variable/besley/wght.css';
import '@fontsource-variable/atkinson-hyperlegible-next/wght.css';
import '@fontsource-variable/atkinson-hyperlegible-next/wght-italic.css';
import '@fontsource-variable/atkinson-hyperlegible-mono/wght.css';

import './styles/tokens.css';
import './styles/base.css';
import './styles/controls.css';
import './styles/shell.css';
import './styles/trail.css';
import './styles/chat.css';
import './styles/markdown.css';
import './styles/pages.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { IN_BROWSER } from './api/client';
import { App } from './App';
import { startApp } from './state/app';

// The web app's phone layout, service worker and updates. Not in the desktop bundle.
if (IN_BROWSER) void import('./web').then((web) => web.startWeb());

void startApp();

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

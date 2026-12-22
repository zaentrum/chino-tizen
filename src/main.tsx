import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { loadWebapis } from './tv/tizen';
import { registerRemoteKeys } from './tv/keys';
import App from './App';
import { authStore } from './auth/session';
import './index.css';

declare global {
  interface Window {
    __chinoStarted?: boolean;
  }
}

// Boot order matters on Tizen: load the native Web Device API first (AVPlay
// lives there), then claim the extra remote keys, then mount React.
//
// The build gives today's engines a module script and older ones a classic
// one (vite.config.ts). The page loads the classic one only where this mark
// is missing once the module script's turn has passed
// (tools/legacy-loader.js); should both run all the same, the first to start
// is the app, the other starts nothing.
async function boot() {
  if (window.__chinoStarted) return;
  window.__chinoStarted = true;
  await loadWebapis();
  registerRemoteKeys();
  authStore.start();
  const root = document.getElementById('root');
  if (!root) throw new Error('#root missing');
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

void boot();

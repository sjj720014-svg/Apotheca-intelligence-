import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { initAppAutoUpdater } from './utils/pwa.ts';
import { reportClientError } from './utils/safeUrl.ts';
import './index.css';

if (typeof window !== 'undefined') {
  initAppAutoUpdater();
  window.addEventListener('error', (event) => {
    reportClientError('window.onerror', event.error || event.message);
  });
  window.addEventListener('unhandledrejection', (event) => {
    reportClientError('window.unhandledrejection', event.reason);
  });
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);

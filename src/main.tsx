import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { installE2eBridge } from './lib/e2e-bridge';
import './index.css';

// Test-only path-opening bridge; absent from release builds.
if (import.meta.env.TAURI_ENV_DEBUG === 'true') {
  installE2eBridge();
}

const rootElement = document.getElementById('root');

if (!rootElement) {
  throw new Error('Root element #root not found');
}

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

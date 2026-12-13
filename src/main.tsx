import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { resolveApiUrl } from './lib/apiConfig.ts';

// Universal fetch interceptor: safely attempts to route /api/* requests to backend without crashing if window.fetch has only a getter
try {
  const originalFetch = window.fetch;
  if (typeof originalFetch === 'function') {
    const boundFetch = originalFetch.bind(window);
    const safeFetch = function (input: RequestInfo | URL, init?: RequestInit) {
      if (typeof input === 'string' && input.startsWith('/api/')) {
        const resolved = resolveApiUrl(input);
        return boundFetch(resolved, init);
      }
      return boundFetch(input, init);
    };

    try {
      window.fetch = safeFetch as typeof window.fetch;
    } catch {
      try {
        Object.defineProperty(window, 'fetch', {
          value: safeFetch,
          writable: true,
          configurable: true,
        });
      } catch {
        // Read-only getter in this browser sandbox; fail gracefully without throwing
      }
    }
  }
} catch {
  // Silent fallback: never prevent application initialization
}

// Safeguard against third-party browser extension injection errors (e.g. MetaMask / Web3 wallets)
window.addEventListener('error', (event) => {
  const msg = event?.message || event?.error?.message || '';
  if (
    msg.includes('Cannot redefine property: ethereum') ||
    msg.includes('redefine property: ethereum') ||
    msg.includes('evmProviders')
  ) {
    event.stopImmediatePropagation();
    event.preventDefault();
  }
}, true);

window.addEventListener('unhandledrejection', (event) => {
  const reason = event?.reason?.message || String(event?.reason || '');
  if (reason.includes('ethereum') || reason.includes('Cannot redefine property')) {
    event.stopImmediatePropagation();
    event.preventDefault();
  }
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

if ('serviceWorker' in navigator && window.location.protocol.startsWith('http')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((err) => {
      console.warn('PWA ServiceWorker registration failed:', err);
    });
  });
}


import React from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

// Signal to index.html boot watchdog that the JS bundle loaded cleanly
(window as unknown as { __TAHTABAG_MOUNTED__?: boolean }).__TAHTABAG_MOUNTED__ = true;

// Safely clear stale dev workbox precaches without crashing in restricted iframes/private Safari
try {
  if (import.meta.env.DEV && typeof window !== 'undefined' && 'caches' in window && window.caches) {
    window.caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith('workbox-precache'))
            .map((k) => window.caches.delete(k))
        )
      )
      .catch(() => {});
  }
} catch {
  // Ignore Storage/SecurityError in sandboxed contexts
}

// Defer SW registration until after initial paint so it never blocks app startup
window.setTimeout(() => {
  try {
    registerSW({
      immediate: true,
      onNeedReload() {
        if (!import.meta.env.DEV) {
          window.location.reload();
        }
      },
      onRegisterError() {
        // Never block app rendering if SW registration fails in restricted iframe/private mode
      },
    });
  } catch {
    // Ignore SW registration failure
  }
}, 0);

interface ErrorBoundaryState {
  hasError: boolean;
}

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  handleHardReload = async () => {
    try {
      if ('caches' in window) {
        const keys = await window.caches.keys();
        await Promise.all(keys.map((k) => window.caches.delete(k)));
      }
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister()));
      }
    } catch {
      // ignore cleanup failure
    }
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#F4F6F8] text-slate-900 flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-2xl bg-white border border-slate-200 shadow-lg p-6 text-center space-y-4">
            <h1 className="text-lg font-bold text-slate-900">
              TahtaBağ Yenilenmeye Hazır
            </h1>
            <p className="text-sm text-slate-600">
              Güncelleme sırasında tarayıcı önbelleği eski sürümde kalmış olabilir. Tek tıkla
              temizleyip yeniden açabilirsiniz.
            </p>
            <button
              type="button"
              onClick={() => void this.handleHardReload()}
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-sm font-semibold transition-colors"
            >
              Önbelleği Temizle ve Aç
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(
  <AppErrorBoundary>
    <App />
  </AppErrorBoundary>
);

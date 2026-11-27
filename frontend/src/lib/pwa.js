// PWA helpers: service-worker registration and the deferred install prompt.
import { useEffect, useState } from 'react';

let deferredPrompt = null;
const listeners = new Set();
const notify = () => listeners.forEach((fn) => fn());

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    try { localStorage.setItem('fm-pwa-installed', '1'); } catch { /* ignore */ }
    notify();
  });
}

export function registerServiceWorker() {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  // Service workers need a secure context (HTTPS or localhost).
  if (!window.isSecureContext) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
  });
}

export function isStandalone() {
  return window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;
}

export function platformInfo() {
  const ua = navigator.userAgent || '';
  return {
    android: /Android/i.test(ua),
    ios: /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1),
    mobile: /Android|iPhone|iPad|iPod|Mobile/i.test(ua),
  };
}

export async function promptInstall() {
  if (!deferredPrompt) return 'unavailable';
  deferredPrompt.prompt();
  const choice = await deferredPrompt.userChoice.catch(() => ({ outcome: 'dismissed' }));
  deferredPrompt = null;
  notify();
  return choice.outcome;
}

/** { canPrompt, installed } — reactive. */
export function useInstallState() {
  const read = () => ({
    canPrompt: !!deferredPrompt,
    installed: isStandalone(),
  });
  const [state, setState] = useState(read);
  useEffect(() => {
    const fn = () => setState(read());
    listeners.add(fn);
    fn();
    return () => listeners.delete(fn);
  }, []);
  return state;
}

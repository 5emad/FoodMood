// Colour-scheme preference: 'light' | 'dark' | 'auto' (follows the OS).
import { useEffect, useState } from 'react';

const KEY = 'fm-theme';
const EVENT = 'fm-theme-change';

export function getThemePref() {
  try {
    const v = window.localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : 'auto';
  } catch {
    return 'auto';
  }
}

export function resolvedTheme() {
  return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
}

export function applyTheme() {
  if (typeof window.__fmApplyTheme === 'function') {
    window.__fmApplyTheme();
  } else {
    const pref = getThemePref();
    const dark = pref === 'dark' || (pref === 'auto' && window.matchMedia?.('(prefers-color-scheme: dark)').matches);
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    document.documentElement.setAttribute('data-theme-pref', pref);
  }
  window.dispatchEvent(new CustomEvent(EVENT));
}

export function setThemePref(pref) {
  const next = pref === 'light' || pref === 'dark' ? pref : 'auto';
  try {
    if (next === 'auto') window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, next);
  } catch { /* private mode */ }
  applyTheme();
}

/** Re-renders when the effective theme changes (toggle or OS switch). */
export function useResolvedTheme() {
  const [theme, setTheme] = useState(() => (typeof document === 'undefined' ? 'light' : resolvedTheme()));
  useEffect(() => {
    const update = () => setTheme(resolvedTheme());
    const obs = new MutationObserver(update);
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    window.addEventListener(EVENT, update);
    return () => { obs.disconnect(); window.removeEventListener(EVENT, update); };
  }, []);
  return theme;
}

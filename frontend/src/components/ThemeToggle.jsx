import { useEffect, useState } from 'react';
import { getThemePref, setThemePref } from '../lib/theme';

const OPTIONS = [
  { value: 'light', icon: 'fa-sun', label: 'روشن' },
  { value: 'auto', icon: 'fa-circle-half-stroke', label: 'خودکار' },
  { value: 'dark', icon: 'fa-moon', label: 'تیره' },
];

/** Three-way segmented switch: light / auto (system) / dark. */
export default function ThemeToggle({ compact = false, className = '' }) {
  const [pref, setPref] = useState(getThemePref);

  useEffect(() => {
    const sync = () => setPref(getThemePref());
    window.addEventListener('fm-theme-change', sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener('fm-theme-change', sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  return (
    <div className={`fm-theme-toggle${compact ? ' fm-theme-toggle--compact' : ''} ${className}`} role="radiogroup" aria-label="حالت نمایش">
      {OPTIONS.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={pref === o.value}
          className={`fm-theme-opt${pref === o.value ? ' is-active' : ''}`}
          onClick={() => { setThemePref(o.value); setPref(o.value); }}
          title={`حالت ${o.label}`}
        >
          <i className={`fas ${o.icon}`} aria-hidden="true" />
          {!compact && <span>{o.label}</span>}
        </button>
      ))}
    </div>
  );
}

export const ACCENTS = { violet: '#8b5cf6', blue: '#3b82f6', emerald: '#10b981', rose: '#f43f5e', amber: '#f59e0b', cyan: '#06b6d4', orange: '#f97316', mono: '#9ca3af' };
export const THEMES = [
  ['default', 'Default', 'follows light/dark'], ['midnight', 'Midnight', 'dark'], ['nord', 'Nord', 'dark'], ['dracula', 'Dracula', 'dark'],
  ['terminal', 'Terminal', 'dark'], ['contrast', 'High contrast', 'dark'], ['solarized', 'Solarized', 'light'], ['paper', 'Paper', 'light'],
];
export const MODES = [['system', 'System'], ['dark', 'Dark'], ['light', 'Light']];

export const getTheme = () => { try { return { mode: 'system', accent: 'violet', name: 'default', ...JSON.parse(localStorage.getItem('friday.theme') || '{}') }; } catch { return { mode: 'system', accent: 'violet', name: 'default' }; } };

/** Apply + persist locally. Returns the theme so callers can also save it to the user's profile. */
export function applyTheme(patch = {}) {
  const t = { ...getTheme(), ...patch };
  const r = document.documentElement;
  const mode = t.mode === 'system' ? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : t.mode;
  r.dataset.mode = mode; r.dataset.accent = t.accent || 'violet'; r.dataset.theme = t.name || 'default';
  if (t.custom) {
    r.style.setProperty('--accent', t.custom);
    const n = parseInt(t.custom.slice(1), 16), lum = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
    r.style.setProperty('--accent-fg', lum > 0.6 ? '#111' : '#fff');
  } else { r.style.removeProperty('--accent'); r.style.removeProperty('--accent-fg'); }
  try { localStorage.setItem('friday.theme', JSON.stringify(t)); } catch { /* private mode */ }
  return t;
}
matchMedia('(prefers-color-scheme: light)').addEventListener?.('change', () => { if (getTheme().mode === 'system') applyTheme(); });

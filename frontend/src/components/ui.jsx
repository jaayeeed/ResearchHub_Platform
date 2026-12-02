// Shared helpers and UI components
import React, { useEffect, useRef, useState } from 'react';

// API
export async function api(path, { method = 'GET', body, form, raw } = {}) {
  const token = localStorage.getItem('token');
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  let payload;
  if (form) payload = form;
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(`/api${path}`, { method, headers, body: payload });
  if (raw && res.ok) return res;
  const data = (res.headers.get('content-type') || '').includes('json') ? await res.json() : null;
  if (res.status === 401 && token) {
    localStorage.removeItem('token');
    window.dispatchEvent(new Event('auth:logout'));
  }
  if (!res.ok) throw Object.assign(new Error(data?.error || `Request failed (${res.status})`), { status: res.status, data });
  // lets open charts refresh after any successful change
  if (method !== 'GET') window.dispatchEvent(new CustomEvent('data:changed', { detail: { path } }));
  return data;
}

// Toasts
export const toast = (message, type = 'ok') => window.dispatchEvent(new CustomEvent('toast', { detail: { message, type } }));
export const toastError = (e) => toast(e.message || String(e), 'error');

export function Toasts() {
  const [items, setItems] = useState([]);
  const dismiss = (id) => {
    setItems((x) => x.map((t) => (t.id === id ? { ...t, leaving: true } : t)));
    setTimeout(() => setItems((x) => x.filter((t) => t.id !== id)), 240);
  };
  useEffect(() => {
    const on = (e) => {
      const id = Math.random();
      setItems((x) => [...x.slice(-3), { id, ...e.detail }]);
      setTimeout(() => dismiss(id), e.detail.type === 'ok' ? 3600 : 5200);
    };
    window.addEventListener('toast', on);
    return () => window.removeEventListener('toast', on);
  }, []);
  return (
    <div className="toasts" role="status" aria-live="polite">
      {items.map((t) => (
        <div key={t.id} className={`toast ${t.type} ${t.leaving ? 'leaving' : ''}`}>
          <Icon name={t.type === 'error' || t.type === 'warn' ? 'alert' : 'check'} size={17} />
          <span>{t.message}</span>
          <button className="toast-close" onClick={() => dismiss(t.id)} aria-label="Dismiss"><Icon name="x" size={14} /></button>
        </div>
      ))}
    </div>
  );
}

// Promise-based replacements for confirm() and prompt()
export const confirmAction = (message, options = {}) =>
  new Promise((resolve) => window.dispatchEvent(new CustomEvent('dialog', { detail: { kind: 'confirm', message, ...options, resolve } })));
// Resolves to the text, or null on cancel. With { optional: true } an empty answer resolves to ''.
export const promptAction = (message, options = {}) =>
  new Promise((resolve) => window.dispatchEvent(new CustomEvent('dialog', { detail: { kind: 'prompt', message, ...options, resolve } })));
// Resolves to the chosen value, or null on cancel
export const chooseAction = (message, options = {}) =>
  new Promise((resolve) => window.dispatchEvent(new CustomEvent('dialog', { detail: { kind: 'choose', message, ...options, resolve } })));

export function DialogHost() {
  const [dialog, setDialog] = useState(null);
  const [value, setValue] = useState('');
  const [closing, setClosing] = useState(false);
  useEffect(() => {
    const on = (e) => { setDialog(e.detail); setValue(e.detail.defaultValue || ''); setClosing(false); };
    window.addEventListener('dialog', on);
    return () => window.removeEventListener('dialog', on);
  }, []);
  if (!dialog) return null;
  const finish = (result) => {
    setClosing(true);
    setTimeout(() => { dialog.resolve(result); setDialog(null); }, 170);
  };
  const ok = () => finish(dialog.kind === 'prompt' ? (value.trim() ? (dialog.password ? value : value.trim()) : dialog.optional ? '' : null) : true);
  const cancel = () => finish(dialog.kind === 'confirm' ? false : null);
  return (
    <div className={`modal-backdrop ${closing ? 'closing' : ''}`} onMouseDown={(e) => e.target === e.currentTarget && cancel()} onKeyDown={(e) => e.key === 'Escape' && cancel()}>
      <div className="modal dialog" role="alertdialog" aria-modal="true" aria-label={dialog.title || 'Confirm'}>
        <div className="modal-body">
          <div className="dialog-head">
            <span className={`dialog-icon ${dialog.danger ? 'danger' : ''}`}><Icon name={dialog.icon || (dialog.danger ? 'alert' : 'check')} size={20} /></span>
            <div>
              <h3>{dialog.title || (dialog.kind === 'prompt' ? 'Enter a value' : 'Are you sure?')}</h3>
              <p className="muted">{dialog.message}</p>
            </div>
          </div>
          {dialog.kind === 'prompt' && (
            <input autoFocus type={dialog.password ? 'password' : 'text'} autoComplete={dialog.password ? 'current-password' : 'off'} value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && ok()} placeholder={dialog.placeholder || ''} aria-label={dialog.title || dialog.message} />
          )}
          <div className="btn-row end">
            <button className="btn ghost" onClick={cancel} autoFocus={dialog.kind !== 'prompt'}>Cancel</button>
            {dialog.kind === 'choose'
              ? dialog.choices.map((c) => <button key={c.value} className={`btn ${c.primary ? 'primary' : ''}`} onClick={() => finish(c.value)}>{c.label}</button>)
              : <button className={`btn ${dialog.danger ? 'danger' : 'primary'}`} onClick={ok}>{dialog.confirmLabel || 'Confirm'}</button>}
          </div>
        </div>
      </div>
    </div>
  );
}

// Formatting
export const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
// Date-only values are stored as midnight UTC and read in UTC; values with a time use local time
export const toInputDate = (d, local = false) => {
  if (!d) return '';
  const x = new Date(d);
  if (!local) return x.toISOString().slice(0, 10);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
};
export const dayKey = (d, hasTime) => toInputDate(d, hasTime);
export const toInputTime = (d) => (d ? new Date(d).toTimeString().slice(0, 5) : '');
export const fmtTime = (d) => new Date(d).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
export const fmtDateTime = (d) => (d ? `${fmtDate(d)}, ${fmtTime(d)}` : '—');
// shows the time only when one was set
export const fmtDeadline = (d, hasTime) => (!d ? '—' : hasTime ? fmtDateTime(d) : new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }));
export const fmtBytes = (b = 0) => (b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(1)} KB` : `${(b / 1048576).toFixed(1)} MB`);
export const initials = (name = '') => name.split(' ').filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
export const roleLabel = { student: 'Student', professor: 'Professor', researcher: 'Researcher', admin: 'Administrator' };

// Icons
const PATHS = {
  home: 'M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-8 9a8 8 0 0 1 16 0',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zm10 3-5-5',
  chart: 'M4 20V10m6 10V4m6 16v-7m4 7H2',
  book: 'M4 4h10a4 4 0 0 1 4 4v12H8a4 4 0 0 1-4-4zm14 16h2V6',
  check: 'M4 12l5 5L20 6',
  folder: 'M3 6a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z',
  plus: 'M12 5v14M5 12h14',
  x: 'M6 6l12 12M18 6 6 18',
  logout: 'M15 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4M10 16l-4-4 4-4M6 12h10',
  generate: 'M15 4V2M15 16v-2M8 9h2M20 9h2M17.8 11.8 19 13M15 9h.01M17.8 6.2 19 5M3 21l9-9M12.2 6.2 11 5',
  pin: 'M12 17v5M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z',
  userPlus: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM19 8v6M22 11h-6',
  userCheck: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM16 11l2 2 4-4',
  users: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75',
  bell: 'M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0',
  award: 'M12 15a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM8.21 13.89 7 23l5-3 5 3-1.21-9.12',
  send: 'M22 2 11 13M22 2l-7 20-4-9-9-4z',
  folderPlus: 'M3 6a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1zM12 10v6M9 13h6',
  refresh: 'M3 12a9 9 0 0 1 15-6.7L21 8M21 3v5h-5M21 12a9 9 0 0 1-15 6.7L3 16M3 21v-5h5',
  message: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z',
  shieldPlus: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM12 9v6M9 12h6',
  alert: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 8v4M12 16h.01',
  sort: 'M3 6h18M6 12h12M10 18h4',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  history: 'M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 2',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  board: 'M4 4h5v16H4zM10 4h5v11h-5zM16 4h4v7h-4z',
  list: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
  grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  star: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z',
  globe: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3c2.5 2.7 2.5 15.3 0 18M12 3c-2.5 2.7-2.5 15.3 0 18',
  phone: 'M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2',
  pin2: 'M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21zM12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5',
  building: 'M4 21V5l8-3 8 3v16M4 21h16M9 21v-5h6v5M8 8h.01M12 8h.01M16 8h.01M8 12h.01M12 12h.01M16 12h.01',
  inbox: 'M3 13l3-9h12l3 9M3 13v7h18v-7M3 13h5l1 3h6l1-3h5',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  flag: 'M4 22V4M4 4h12l-2 4 2 4H4',
  paperclip: 'M21 11.5l-8.6 8.6a5 5 0 0 1-7.1-7.1l8.6-8.6a3.3 3.3 0 0 1 4.7 4.7l-8.6 8.6a1.7 1.7 0 0 1-2.4-2.4l7.9-7.9',
  image: 'M4 4h16v16H4zM4 16l5-5 4 4 3-3 4 4M15 9.5a1.5 1.5 0 1 0 0-.01',
  file: 'M14 3H6v18h12V7zM14 3v4h4M9 13h6M9 17h6',
  monitor: 'M3 4h18v12H3zM8 20h8M12 16v4',
  arrowLeft: 'M19 12H5M11 18l-6-6 6-6',
  palette: 'M12 3a9 9 0 1 0 0 18c1 0 1.5-.7 1.5-1.5 0-.4-.2-.8-.4-1.1-.3-.3-.4-.7-.4-1.1 0-.8.7-1.5 1.5-1.5H16a5 5 0 0 0 5-5c0-4.1-4-7.8-9-7.8zM7.5 12.5a1 1 0 1 0 0-.01M10 8a1 1 0 1 0 0-.01M14 8a1 1 0 1 0 0-.01',
  activity: 'M3 12h4l3-8 4 16 3-8h4',
  calendar: 'M4 5h16v16H4zM4 10h16M9 3v4M15 3v4',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',
  chevLeft: 'M15 6l-6 6 6 6',
  chevRight: 'M9 6l6 6-6 6',
  upload: 'M12 16V4m-5 5 5-5 5 5M4 20h16',
  download: 'M12 4v12m-5-5 5 5 5-5M4 20h16',
  trash: 'M4 7h16M9 7V4h6v3m-8 0 1 13h8l1-13',
  edit: 'M4 20h4L19 9l-4-4L4 16zm10-14 4 4',
  menu: 'M4 6h16M4 12h16M4 18h16',
  link: 'M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1m2 4a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1',
  mail: 'M3 6h18v12H3zM3 7l9 6 9-6',
  lock: 'M6 11h12v9H6zM8 11V8a4 4 0 0 1 8 0v3',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zm10 3a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  eyeOff: 'M3 3l18 18M10.6 5.1A9.7 9.7 0 0 1 12 5c6 0 10 7 10 7a17 17 0 0 1-3.2 3.9M6.6 6.6C3.8 8.4 2 12 2 12s4 7 10 7a9.6 9.6 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2',
  id: 'M3 5h18v14H3zM7 10h4M7 14h6M15 10h2',
  key: 'M10.5 13.5a4.5 4.5 0 1 1-6.4 6.4 4.5 4.5 0 0 1 6.4-6.4zM10.5 13.5 20 4m-3 3 3 3m-6 0 2 2',
  bookmark: 'M6 3h12v18l-6-4-6 4z',
  sun: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  moon: 'M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z',
  quote: 'M7 7h4v4c0 3-2 5-4 6M15 7h4v4c0 3-2 5-4 6',
  back: 'M19 12H5m6-6-6 6 6 6',
  student: 'M2 9l10-5 10 5-10 5zM6 11v5c3 2 9 2 12 0v-5M22 9v6',
  professor: 'M3 7h18v12H3zM8 7V5h8v2M3 12h18',
  researcher: 'M9 3h6M10 3v6l-5 9a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3M7 15h10',
  reply: 'M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11',
  undo: 'M3 7v6h6M3.5 13A9 9 0 1 0 6 6.3L3 9',
  info: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 16v-5M12 8h.01',
  archive: 'M3 4h18v4H3zM5 8v12h14V8M10 12h4',
  target: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 12h.01',
  flask: 'M9 3h6M10 3v6L4.5 18.5A2 2 0 0 0 6.2 21.5h11.6a2 2 0 0 0 1.7-3L14 9V3M7.5 15h9',
  up: 'M12 19V5M6 11l6-6 6 6',
  down: 'M12 5v14M6 13l6 6 6-6',
};
export const Icon = ({ name, size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={PATHS[name]} />
  </svg>
);

// Logo
export function Logo({ size = 34, onDark, wordmark = true }) {
  return (
    <span className={`logo ${onDark ? 'on-dark' : ''}`}>
      <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true">
        <rect width="40" height="40" rx="11" className="logo-tile" />
        <path d="M11 12.5 20 21.5M29.5 13.5 20 21.5M19 31 20 21.5M11 12.5 29.5 13.5" className="logo-edge" fill="none" strokeWidth="1.7" strokeLinecap="round" />
        <circle cx="11" cy="12.5" r="3" className="logo-node" />
        <circle cx="29.5" cy="13.5" r="3" className="logo-node" />
        <circle cx="19" cy="31" r="3" className="logo-node" />
        <circle cx="20" cy="21.5" r="4.6" className="logo-hub" />
      </svg>
      {wordmark && <span className="logo-text">Research<b>Hub</b></span>}
    </span>
  );
}

// Theme
// Preference is a theme name or 'system'; returns the theme in use.
// The toggle switches between Dark and the last light theme.
export const THEMES = [
  ['light', 'Light', 'Official Research Hub: white, navy and orange'],
  ['dark', 'Dark', 'Official dark navy, easy on the eyes'],
  ['ocean', 'Ocean Blue', 'Calm professional blues'],
  ['forest', 'Forest Green', 'Natural greens'],
  ['purple', 'Royal Purple', 'Elegant purples'],
];
const THEME_KEYS = [...THEMES.map(([k]) => k), 'system'];
export function useTheme() {
  const media = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  const [pref, setPrefState] = useState(() => { try { const t = localStorage.getItem('theme'); return THEME_KEYS.includes(t) ? t : 'system'; } catch { return 'system'; } });
  const [systemDark, setSystemDark] = useState(() => !!media?.matches);
  useEffect(() => {
    if (!media) return undefined;
    const on = (e) => setSystemDark(e.matches);
    media.addEventListener?.('change', on);
    return () => media.removeEventListener?.('change', on);
  }, []);
  const theme = pref === 'system' ? (systemDark ? 'dark' : 'light') : pref;
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem('theme', pref);
      if (theme !== 'dark') localStorage.setItem('lightTheme', theme);
    } catch { /* storage unavailable */ }
  }, [theme, pref]);
  const setPref = (t) => THEME_KEYS.includes(t) && setPrefState(t);
  const toggle = () => setPref(theme === 'dark' ? (localStorage.getItem('lightTheme') || 'light') : 'dark');
  return [theme, toggle, setPref, pref];
}

export const ThemeButton = ({ theme, onToggle }) => (
  <button className="icon-btn" onClick={onToggle} aria-label={theme === 'dark' ? 'Use light theme' : 'Use dark theme'} title={theme === 'dark' ? 'Light theme' : 'Dark theme'}>
    <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
  </button>
);

// Inputs
export const IconInput = ({ icon, ...props }) => (
  <div className="input-wrap"><Icon name={icon} size={17} /><input {...props} /></div>
);

export function PasswordInput(props) {
  const [show, setShow] = useState(false);
  return (
    <div className="input-wrap">
      <Icon name="lock" size={17} />
      <input {...props} type={show ? 'text' : 'password'} />
      <button type="button" className="reveal" onClick={() => setShow(!show)} aria-label={show ? 'Hide password' : 'Show password'}>
        <Icon name={show ? 'eyeOff' : 'eye'} size={17} />
      </button>
    </div>
  );
}

// 0-4
export function passwordStrength(p = '') {
  if (!(p.length >= 8 && /[A-Za-z]/.test(p) && /\d/.test(p))) return { score: p ? 1 : 0, label: 'Too weak' };
  let score = 2;
  if (p.length >= 12) score++;
  if (/[a-z]/.test(p) && /[A-Z]/.test(p) && /[^A-Za-z0-9]/.test(p)) score++;
  return { score, label: ['', 'Too weak', 'Fair', 'Good', 'Strong'][score] };
}

export const StrengthMeter = ({ password }) => {
  const strength = passwordStrength(password);
  return (
    <div className={`strength s${strength.score}`} aria-live="polite">
      <span className="bars">{[1, 2, 3, 4].map((n) => <i key={n} className={n <= strength.score ? 'on' : ''} />)}</span>
      {password && <small>{strength.label}</small>}
    </div>
  );
};

// Basic components
// Plays the closing animation before unmounting
export function Modal({ title, onClose, children, wide }) {
  const [closing, setClosing] = useState(false);
  const close = React.useCallback(() => {
    setClosing(true);
    setTimeout(onClose, 170);
  }, [onClose]);
  useEffect(() => {
    const esc = (e) => e.key === 'Escape' && close();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [close]);
  return (
    <div className={`modal-backdrop ${closing ? 'closing' : ''}`} onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <header>
          <h3>{title}</h3>
          <button className="icon-btn" onClick={close} aria-label="Close"><Icon name="x" /></button>
        </header>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

export const Field = ({ label, hint, children, error }) => (
  <label className="field">
    <span className="field-label">{label}</span>
    {children}
    {error ? <span className="field-error">{error}</span> : hint && <span className="field-hint">{hint}</span>}
  </label>
);

export function Avatar({ user, size = 40, square }) {
  const style = { width: size, height: size, fontSize: size * 0.38 };
  return user?.avatar ? (
    <img className={`avatar ${square ? 'square' : ''}`} src={user.avatar} alt="" style={style} />
  ) : (
    <span className={`avatar placeholder ${square ? 'square' : ''}`} style={style}>{initials(user?.name)}</span>
  );
}

export function ScoreRing({ value, size = 52 }) {
  const r = size / 2 - 4, c = 2 * Math.PI * r;
  return (
    <div className="score-ring" style={{ width: size, height: size }} title={`${value}% match`}>
      <svg width={size} height={size}>
        <circle cx={size / 2} cy={size / 2} r={r} className="track" />
        <circle cx={size / 2} cy={size / 2} r={r} className="value" strokeDasharray={c} strokeDashoffset={c * (1 - value / 100)} />
      </svg>
      <span>{value}</span>
    </div>
  );
}

export const Progress = ({ value }) => (
  <div className="progress" role="progressbar" aria-valuenow={value} aria-valuemin="0" aria-valuemax="100"><span style={{ width: `${value}%` }} /></div>
);

export const Empty = ({ title, text, action }) => (
  <div className="empty"><h4>{title}</h4>{text && <p>{text}</p>}{action}</div>
);

export const Tabs = ({ tabs, value, onChange }) => (
  <div className="tabs" role="tablist">
    {tabs.map(([key, label]) => (
      <button key={key} role="tab" aria-selected={value === key} className={value === key ? 'active' : ''} onClick={() => onChange(key)}>{label}</button>
    ))}
  </div>
);

// Enter or comma adds a tag
export function TagInput({ value = [], onChange, suggestions = [], placeholder }) {
  const [text, setText] = useState('');
  const id = React.useId();
  const add = (t) => {
    const v = t.trim().replace(/,$/, '');
    if (v && !value.some((x) => x.toLowerCase() === v.toLowerCase())) onChange([...value, v]);
    setText('');
  };
  return (
    <div className="tag-input">
      {value.map((t) => (
        <span className="chip" key={t}>{t}<button type="button" aria-label={`Remove ${t}`} onClick={() => onChange(value.filter((x) => x !== t))}>×</button></span>
      ))}
      <input
        list={id}
        value={text}
        placeholder={value.length ? '' : placeholder}
        onChange={(e) => (e.target.value.endsWith(',') ? add(e.target.value) : setText(e.target.value))}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); add(text); }
          if (e.key === 'Backspace' && !text && value.length) onChange(value.slice(0, -1));
        }}
        onBlur={() => text && add(text)}
      />
      <datalist id={id}>{suggestions.filter((s) => !value.includes(s)).map((s) => <option key={s} value={s} />)}</datalist>
    </div>
  );
}

export function BarChart({ data, height = 140, unit = '' }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  const w = 100 / data.length;
  return (
    <svg className="bar-chart" viewBox={`0 0 100 ${height / 3}`} preserveAspectRatio="none" style={{ height }} role="img" aria-label="Weekly activity chart">
      {data.map((d, i) => {
        const h = (d.value / max) * (height / 3 - 6);
        return (
          <rect key={i} x={i * w + w * 0.18} width={w * 0.64} y={height / 3 - h} height={Math.max(h, 0.4)} rx="0.6">
            <title>{`${d.label}: ${d.value}${unit}`}</title>
          </rect>
        );
      })}
    </svg>
  );
}

export function useLoad(loader, deps = []) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const reload = React.useCallback(() => {
    setLoading(true);
    return loader().then(setData).catch(toastError).finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { reload(); }, [reload]);
  return [data, reload, loading, setData];
}

// Uploads use XMLHttpRequest because fetch cannot report upload progress
export function apiUpload(path, form, { onProgress, method = 'POST' } = {}) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, `/api${path}`);
    const token = localStorage.getItem('token');
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => {
      let data = null;
      try { data = JSON.parse(xhr.responseText); } catch { /* not JSON */ }
      if (xhr.status === 401 && token) { localStorage.removeItem('token'); window.dispatchEvent(new Event('auth:logout')); }
      if (xhr.status >= 400) return reject(Object.assign(new Error(data?.error || `Upload failed (${xhr.status})`), { status: xhr.status, data }));
      window.dispatchEvent(new CustomEvent('data:changed', { detail: { path } }));
      resolve(data);
    };
    xhr.onerror = () => reject(new Error('The upload failed. Check your connection and try again.'));
    xhr.send(form);
  });
}

export const extOf = (name) => (String(name).match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase();

// Downloads a file that needs the auth header
export async function downloadAuthed(path, name) {
  try {
    const res = await api(path, { raw: true });
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  } catch (e) { toastError(e); }
}

export const ViewNav = ({ items, value, onChange, label }) => (
  <nav className="view-nav" aria-label={label}>
    {items.map(([k, l, icon, count]) => (
      <button key={k} type="button" className={value === k ? 'active' : ''} aria-current={value === k ? 'page' : undefined} onClick={() => onChange(k)}>
        <Icon name={icon} size={16} /><span>{l}</span>{count !== undefined && count !== null && <small>{count}</small>}
      </button>
    ))}
  </nav>
);

// <img src> cannot send the auth header, so protected images are fetched and shown as object URLs (cached per path)
const blobCache = new Map();
export function useBlobUrl(path) {
  const [url, setUrl] = useState(() => (path && blobCache.get(path)?.url) || null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!path) { setUrl(null); return undefined; }
    let alive = true;
    let entry = blobCache.get(path);
    if (!entry) {
      entry = { promise: api(path, { raw: true }).then((r) => r.blob()).then((b) => { entry.url = URL.createObjectURL(b); return entry.url; }) };
      blobCache.set(path, entry);
      entry.promise.catch(() => blobCache.delete(path));
    }
    entry.promise.then((u) => alive && setUrl(u)).catch(() => alive && setFailed(true));
    return () => { alive = false; };
  }, [path]);
  return [url, failed];
}

// Back navigation: uses the browser history when the previous page was in this tab,
// otherwise goes to a fallback page inside the app.
const NAV_KEY = 'navTrail';
const readTrail = () => { try { return JSON.parse(sessionStorage.getItem(NAV_KEY)) || []; } catch { return []; } };
export function trackNavigation() {
  const record = () => {
    const here = window.location.hash || '#/dashboard';
    const trail = readTrail();
    if (trail.at(-2) === here) trail.pop();
    else if (trail.at(-1) !== here) trail.push(here);
    try { sessionStorage.setItem(NAV_KEY, JSON.stringify(trail.slice(-50))); } catch { /* ignore */ }
  };
  record();
  window.addEventListener('hashchange', record);
  return () => window.removeEventListener('hashchange', record);
}
export function goBack(fallback = 'dashboard') {
  const trail = readTrail();
  if (trail.length > 1 && window.history.length > 1) window.history.back();
  else window.location.hash = `/${fallback}`;
}
export const BackButton = ({ fallback = 'dashboard', label = 'Back', onClick }) => (
  <button type="button" className="back-link" onClick={onClick || (() => goBack(fallback))}>
    <Icon name="arrowLeft" size={16} />{label}
  </button>
);

// Charts (SVG, no library). Colours come from the --chart-* variables in styles.css.
// Every mark has a tooltip and every chart can be shown as a table.
export const WORK_SERIES = [
  { key: 'completed', label: 'Completed', color: 'var(--chart-done)' },
  { key: 'ongoing', label: 'In progress', color: 'var(--chart-active)' },
  { key: 'pending', label: 'Pending', color: 'var(--chart-pending)' },
];
export const pctOf = (n, total) => (total ? Math.round((n / total) * 100) : 0);

export function useTip() {
  const ref = useRef(null);
  const [tip, setTip] = useState(null);
  const show = (e, content) => {
    const box = ref.current?.getBoundingClientRect();
    if (!box) return;
    let x = e.clientX, y = e.clientY;
    if (x === undefined || e.type === 'focus') { const m = e.currentTarget.getBoundingClientRect(); x = m.left + m.width / 2; y = m.top; }
    setTip({ x: x - box.left, y: y - box.top, flip: x - box.left > box.width * 0.62, content });
  };
  return { ref, tip, show, hide: () => setTip(null) };
}
export const ChartTip = ({ tip }) => tip && (
  <div className={`chart-tip ${tip.flip ? 'flip' : ''}`} style={{ left: tip.x, top: tip.y }} role="tooltip">{tip.content}</div>
);
export const TipBody = ({ title, rows }) => (
  <>
    <strong>{title}</strong>
    {rows.map(([label, value, color]) => (
      <span key={label} className="tip-row">{color && <i style={{ background: color }} />}<span>{label}</span><b>{value}</b></span>
    ))}
  </>
);

// element width, tracked with ResizeObserver
function useWidth(fallback = 600) {
  const ref = useRef(null);
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    if (!ref.current) return undefined;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(240, Math.round(e.contentRect.width))));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

export const ChartLegend = ({ items }) => (
  <ul className="chart-legend">
    {items.map((it) => <li key={it.label}><i style={{ background: it.color }} />{it.label}{it.value !== undefined && <b>{it.value}</b>}</li>)}
  </ul>
);

export const ChartTable = ({ head, rows, caption }) => (
  <details className="chart-table">
    <summary>Show as table</summary>
    <table className="table compact">
      {caption && <caption className="sr-only">{caption}</caption>}
      <thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
    </table>
  </details>
);

// 100% bar split into completed / in progress / pending
export function StackedBar({ parts, total, unit = 'items' }) {
  const t = useTip();
  const shown = parts.filter((p) => p.value > 0);
  return (
    <div className="chart-box" ref={t.ref} onMouseLeave={t.hide}>
      <div className="stacked-bar" role="img" aria-label={parts.map((p) => `${p.label} ${p.value}`).join(', ')}>
        {total ? shown.map((p) => (
          <span key={p.key} style={{ flexGrow: p.value, background: p.color }} tabIndex={0}
            onMouseMove={(e) => t.show(e, <TipBody title={p.label} rows={[[unit, `${p.value} of ${total}`], ['Share', `${pctOf(p.value, total)}%`]]} />)}
            onFocus={(e) => t.show(e, <TipBody title={p.label} rows={[[unit, `${p.value} of ${total}`], ['Share', `${pctOf(p.value, total)}%`]]} />)} onBlur={t.hide} />
        )) : <span className="empty-track" />}
      </div>
      <ChartTip tip={t.tip} />
    </div>
  );
}

export function Doughnut({ parts, total, centerLabel = 'tasks', size = 168 }) {
  const t = useTip();
  const stroke = 22, r = (size - stroke) / 2, c = 2 * Math.PI * r;
  const gap = parts.filter((p) => p.value > 0).length > 1 ? 2 : 0;
  let offset = 0;
  return (
    <div className="chart-box doughnut" ref={t.ref} onMouseLeave={t.hide} style={{ width: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={parts.map((p) => `${p.label} ${p.value}`).join(', ')}>
        <g transform={`rotate(-90 ${size / 2} ${size / 2})`}>
          <circle cx={size / 2} cy={size / 2} r={r} className="doughnut-track" strokeWidth={stroke} />
          {total > 0 && parts.map((p) => {
            if (!p.value) return null;
            const len = (p.value / total) * c;
            const el = (
              <circle key={p.key} cx={size / 2} cy={size / 2} r={r} fill="none" stroke={p.color} strokeWidth={stroke}
                strokeDasharray={`${Math.max(len - gap, 0.5)} ${c}`} strokeDashoffset={-offset} tabIndex={0} className="doughnut-slice"
                onMouseMove={(e) => t.show(e, <TipBody title={p.label} rows={[['Tasks', p.value], ['Share', `${pctOf(p.value, total)}%`]]} />)}
                onFocus={(e) => t.show(e, <TipBody title={p.label} rows={[['Tasks', p.value], ['Share', `${pctOf(p.value, total)}%`]]} />)} onBlur={t.hide} />
            );
            offset += len;
            return el;
          })}
        </g>
      </svg>
      <div className="doughnut-center"><strong>{total}</strong><span>{centerLabel}</span></div>
      <ChartTip tip={t.tip} />
    </div>
  );
}

const niceMax = (v) => {
  if (v <= 4) return 4;
  const step = Math.pow(10, Math.floor(Math.log10(v)));
  return [1, 2, 2.5, 5, 10].map((m) => m * step).find((m) => m >= v);
};

// points: [{ label, value (null = no data), tip }]
export function LineChart({ points, max, unit = '', height = 230, ariaLabel }) {
  const [boxRef, width] = useWidth();
  const t = useTip();
  const [hover, setHover] = useState(null);
  const pad = { l: 40, r: 18, t: 14, b: 30 };
  const vals = points.map((p) => p.value).filter((v) => v !== null);
  const top = max ?? niceMax(Math.max(0, ...vals));
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(top * f * 10) / 10);
  const w = width - pad.l - pad.r, h = height - pad.t - pad.b;
  const x = (i) => pad.l + (points.length > 1 ? (i / (points.length - 1)) * w : w / 2);
  const y = (v) => pad.t + h - (v / top) * h;
  // split at missing values so gaps are not drawn as lines
  const runs = [];
  points.forEach((p, i) => { if (p.value === null) return; const last = runs.at(-1); if (last && last.at(-1).i === i - 1) last.push({ i, v: p.value }); else runs.push([{ i, v: p.value }]); });
  const every = Math.ceil(points.length / Math.max(2, Math.floor(w / 72)));
  const lastPt = [...points.keys()].reverse().find((i) => points[i].value !== null);
  const pick = (e) => {
    const box = e.currentTarget.getBoundingClientRect();
    const i = Math.round(((e.clientX - box.left) / box.width) * (points.length - 1));
    return Math.max(0, Math.min(points.length - 1, i));
  };
  const showAt = (e, i) => { setHover(i); t.show(e, points[i].tip); };

  return (
    <div className="chart-box" ref={(el) => { boxRef.current = el; t.ref.current = el; }}>
      <svg width={width} height={height} role="img" aria-label={ariaLabel} className="line-chart">
        {ticks.map((v) => (
          <g key={v}>
            <line x1={pad.l} x2={width - pad.r} y1={y(v)} y2={y(v)} className="grid" />
            <text x={pad.l - 8} y={y(v)} dy="0.32em" textAnchor="end" className="axis">{v}{unit}</text>
          </g>
        ))}
        {points.map((p, i) => i % every === 0 || i === points.length - 1 ? (
          <text key={i} x={x(i)} y={height - 8} textAnchor={i === 0 ? 'start' : i === points.length - 1 ? 'end' : 'middle'} className="axis">{p.label}</text>
        ) : null)}
        {runs.map((run, k) => (
          <g key={k}>
            {run.length > 1 && <path className="line-area" d={`M${x(run[0].i)},${y(0)} ${run.map((q) => `L${x(q.i)},${y(q.v)}`).join(' ')} L${x(run.at(-1).i)},${y(0)}Z`} />}
            <path className="line-path" d={run.map((q, j) => `${j ? 'L' : 'M'}${x(q.i)},${y(q.v)}`).join(' ')} />
            {run.length === 1 && <circle cx={x(run[0].i)} cy={y(run[0].v)} r="4" className="line-dot" />}
          </g>
        ))}
        {lastPt !== undefined && (
          <g>
            <circle cx={x(lastPt)} cy={y(points[lastPt].value)} r="4.5" className="line-dot" />
            <text x={Math.min(x(lastPt), width - pad.r)} y={y(points[lastPt].value) - 10} textAnchor="end" className="end-label">{points[lastPt].value}{unit}</text>
          </g>
        )}
        {hover !== null && (
          <g pointerEvents="none">
            <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={pad.t + h} className="crosshair" />
            {points[hover].value !== null && <circle cx={x(hover)} cy={y(points[hover].value)} r="5" className="line-dot hover" />}
          </g>
        )}
        <rect x={pad.l} y={pad.t} width={w} height={h} fill="transparent" tabIndex={0} aria-label="Move along the chart for details"
          onMouseMove={(e) => showAt(e, pick(e))} onMouseLeave={() => { setHover(null); t.hide(); }}
          onFocus={(e) => showAt(e, lastPt ?? points.length - 1)} onBlur={() => { setHover(null); t.hide(); }}
          onKeyDown={(e) => {
            if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
            e.preventDefault();
            const i = Math.max(0, Math.min(points.length - 1, (hover ?? points.length - 1) + (e.key === 'ArrowLeft' ? -1 : 1)));
            setHover(i);
            t.show({ clientX: e.currentTarget.getBoundingClientRect().left + x(i) - pad.l, clientY: e.currentTarget.getBoundingClientRect().top + y(points[i].value ?? 0) - pad.t }, points[i].tip);
          }} />
      </svg>
      <ChartTip tip={t.tip} />
    </div>
  );
}

// items: [{ id, label, value (0-100), tip, muted }]
export function HBarChart({ items, unit = '%', max = 100 }) {
  const t = useTip();
  return (
    <div className="chart-box hbar" ref={t.ref} onMouseLeave={t.hide}>
      {items.map((it) => (
        <div key={it.id} className={`hbar-row ${it.muted ? 'muted' : ''}`} tabIndex={0}
          onMouseMove={(e) => t.show(e, it.tip)} onFocus={(e) => t.show(e, it.tip)} onBlur={t.hide}>
          <span className="hbar-label" title={it.label}>{it.label}</span>
          <span className="hbar-track"><span className="hbar-fill" style={{ width: `${(it.value / max) * 100}%` }} /></span>
          <b className="hbar-value">{it.value}{unit}</b>
        </div>
      ))}
      <ChartTip tip={t.tip} />
    </div>
  );
}

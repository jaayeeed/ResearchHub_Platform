import React, { useState, useEffect } from 'react';
import { api, BackButton, confirmAction, Field, fmtDate, Icon, Logo, passwordStrength, promptAction, roleLabel, StrengthMeter, THEMES, toast, toastError, useLoad } from '../components/ui.jsx';
import { ProfileEditor } from './Profile.jsx';

// Security
export function TwoFactorPanel({ user, setUser }) {
  const [setup, setSetup] = useState(null);
  const [code, setCode] = useState('');
  const [disablePw, setDisablePw] = useState('');
  const start2fa = async () => { try { setSetup(await api('/auth/2fa/setup', { method: 'POST' })); } catch (e) { toastError(e); } };
  const enable2fa = async () => {
    try { setUser(await api('/auth/2fa/enable', { method: 'POST', body: { code } })); setSetup(null); setCode(''); toast('Two-factor authentication is on'); } catch (e) { toastError(e); }
  };
  const disable2fa = async () => {
    try { setUser(await api('/auth/2fa/disable', { method: 'POST', body: { password: disablePw } })); setDisablePw(''); toast('Two-factor authentication is off'); } catch (e) { toastError(e); }
  };
  return (
    <section className="panel">
      <div className="row-between">
        <div><h2>Two-factor authentication</h2><p className="muted">Ask for a code from an authenticator app every time you sign in.</p></div>
        <span className={`badge ${user.twoFactorEnabled ? 'ok' : ''}`}>{user.twoFactorEnabled ? 'On' : 'Off'}</span>
      </div>
      {!user.twoFactorEnabled && !setup && <button className="btn" onClick={start2fa}><Icon name="shield" />Turn on two-factor</button>}
      {setup && (
        <div className="twofa-setup">
          <img src={setup.qr} alt="QR code for authenticator app" />
          <div>
            <p>Scan the code with Google Authenticator, Microsoft Authenticator or Authy. You can also type this key: <code>{setup.secret}</code></p>
            <Field label="Enter the 6-digit code to confirm"><input className="code-input" maxLength={6} inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} /></Field>
            <div className="btn-row"><button className="btn primary" onClick={enable2fa} disabled={code.length !== 6}>Confirm and turn on</button><button className="btn ghost" onClick={() => setSetup(null)}>Cancel</button></div>
          </div>
        </div>
      )}
      {user.twoFactorEnabled && (
        <div className="inline-add">
          <input type="password" placeholder="Your password" value={disablePw} onChange={(e) => setDisablePw(e.target.value)} aria-label="Your password" />
          <button className="btn" onClick={disable2fa} disabled={!disablePw}>Turn off two-factor</button>
        </div>
      )}
    </section>
  );
}

export function PasswordPanel({ user }) {
  const [pw, setPw] = useState({ current: '', next: '', confirm: '' });
  const [busy, setBusy] = useState(false);
  const changePw = async (e) => {
    e.preventDefault();
    if (pw.next !== pw.confirm) return toast('The new passwords do not match.', 'warn');
    if (passwordStrength(pw.next).score < 2) return toast('Use at least 8 characters with letters and numbers.', 'warn');
    setBusy(true);
    try {
      const r = await api('/auth/password', { method: 'POST', body: { current: pw.current, next: pw.next } });
      if (r.token) localStorage.setItem('token', r.token);
      setPw({ current: '', next: '', confirm: '' });
      toast('Password changed. Other devices were signed out.');
    } catch (err) { toastError(err); } finally { setBusy(false); }
  };
  return (
    <section className="panel">
      <h2>Change password</h2>
      <form className="stack narrow-form" onSubmit={changePw}>
        <Field label="Current password"><input type="password" required value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} autoComplete="current-password" /></Field>
        <Field label="New password"><input type="password" required minLength={8} value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} autoComplete="new-password" /></Field>
        <StrengthMeter password={pw.next} />
        <Field label="Confirm new password"><input type="password" required value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} autoComplete="new-password" /></Field>
        <div><button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Update password'}</button></div>
      </form>
      {user && <p className="muted small">Account created {fmtDate(user.createdAt)}. Last sign-in {fmtDate(user.lastLogin)}.</p>}
    </section>
  );
}

export function DeleteAccountPanel({ user, onDeleted }) {
  const [deleting, setDeleting] = useState(false);
  const [deletePw, setDeletePw] = useState('');
  const [confirmText, setConfirmText] = useState('');
  const deleteAccount = async () => {
    try { await api('/auth/account', { method: 'DELETE', body: { password: deletePw } }); toast('Your profile was deleted'); onDeleted(); } catch (e) { toastError(e); }
  };
  if (user.isSystemAdmin) {
    return (
      <section className="panel danger-zone">
        <h2>Delete profile</h2>
        <p className="muted">This is the primary System Administrator account. It is protected and cannot be deleted, so the platform always has an administrator.</p>
      </section>
    );
  }
  return (
    <section className="panel danger-zone">
      <h2>Delete profile</h2>
      <p className="muted">This permanently removes your profile, projects, papers, tasks, files and conversations. It cannot be undone.</p>
      {!deleting ? (
        <button className="btn danger" onClick={() => setDeleting(true)}><Icon name="trash" />Delete my profile</button>
      ) : (
        <div className="stack">
          <Field label='Type "DELETE" to confirm'><input value={confirmText} onChange={(e) => setConfirmText(e.target.value)} /></Field>
          <Field label="Your password"><input type="password" value={deletePw} onChange={(e) => setDeletePw(e.target.value)} /></Field>
          <div className="btn-row">
            <button className="btn danger" disabled={confirmText !== 'DELETE' || !deletePw} onClick={deleteAccount}>Permanently delete</button>
            <button className="btn ghost" onClick={() => setDeleting(false)}>Keep my profile</button>
          </div>
        </div>
      )}
    </section>
  );
}

const SECTIONS = [
  ['account', 'Account', 'user', 'Photo, name and profile details'],
  ['security', 'Security', 'lock', 'Password, two-factor sign-in and sessions'],
  ['appearance', 'Appearance', 'palette', 'Five colour themes: Light, Dark, Ocean Blue, Forest Green and Royal Purple'],
  ['notifications', 'Notifications', 'bell', 'What you are told about, and deadline reminders'],
  ['privacy', 'Privacy', 'eye', 'Who sees your profile and can connect with you'],
  ['manage', 'Account management', 'logout', 'Log out, or delete your account'],
  ['admin', 'Administrator', 'shield', 'Your admin role'],
  ['about', 'About Research Hub', 'info', 'Version and release information'],
];

export function SettingsPage({ user, setUser, section, theme, themePref, setThemePref, onSignOut, onDeleted }) {
  const visible = SECTIONS.filter(([k]) => k !== 'admin' || user.role === 'admin');
  const current = visible.find(([k]) => k === section) ? section : 'account';
  const [, label, , text] = visible.find(([k]) => k === current);
  return (
    <div className="page">
      <BackButton fallback="dashboard" />
      <header className="page-head"><div><h1>Settings</h1><p className="lead">Everything about your account in one place.</p></div></header>
      <div className="settings-layout">
        <nav className="settings-nav" aria-label="Settings sections">
          {visible.map(([k, l, icon]) => (
            <a key={k} href={`#/settings/${k}`} className={k === current ? 'active' : ''} aria-current={k === current ? 'page' : undefined}><Icon name={icon} size={17} />{l}</a>
          ))}
        </nav>
        <div className="settings-body" key={current}>
          <div className="settings-title"><h2>{label}</h2><p className="muted">{text}</p></div>
          {current === 'account' && <AccountSettings user={user} setUser={setUser} />}
          {current === 'security' && (<><PasswordPanel user={user} /><TwoFactorPanel user={user} setUser={setUser} /><SessionsPanel /></>)}
          {current === 'appearance' && <AppearanceSettings theme={theme} pref={themePref} setPref={setThemePref} />}
          {current === 'notifications' && <NotificationSettings user={user} setUser={setUser} />}
          {current === 'privacy' && <PrivacySettings user={user} setUser={setUser} />}
          {current === 'manage' && (
            <>
              <section className="panel">
                <h2>Log out</h2>
                <p className="muted">Sign out of Research Hub on this device.</p>
                <button className="btn primary" onClick={onSignOut}><Icon name="logout" size={16} />Log out</button>
              </section>
              <DeleteAccountPanel user={user} onDeleted={onDeleted} />
            </>
          )}
          {current === 'admin' && user.role === 'admin' && <AdminRoleSettings user={user} setUser={setUser} />}
          {current === 'about' && <AboutSettings />}
        </div>
      </div>
    </div>
  );
}

// Version and release come from GET /api/system/info (root package.json)
function AboutSettings() {
  const [info, setInfo] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => { api('/system/info').then(setInfo).catch(setError); }, []);
  if (error) return <section className="panel"><p className="alert error">System information could not be loaded: {error.message}</p></section>;
  if (!info) return <div className="page-loading">Loading…</div>;
  const rows = [
    ['Application name', info.appName],
    ['System version', <span className="version-pill">v{info.version}</span>],
    ['Release', info.releaseName || 'Not specified'],
    ['Last updated', info.releasedAt ? fmtDate(info.releasedAt) : 'Not specified'],
    ['Environment', info.environment],
    ['Service status', <span className={info.database === 'connected' ? 'ok-text' : 'danger-text'}>{info.database === 'connected' ? 'API online, database connected' : 'API online, database not connected'}</span>],
  ];
  return (
    <>
      <section className="panel about-panel">
        <div className="about-head">
          <Logo size={44} wordmark={false} />
          <div><h3>{info.appName}</h3><p className="muted">Version {info.version}{info.releaseName ? ` · ${info.releaseName}` : ''}</p></div>
        </div>
        <dl className="about-list">{rows.map(([k, v]) => <React.Fragment key={k}><dt>{k}</dt><dd>{v}</dd></React.Fragment>)}</dl>
      </section>
      {info.releaseNotes?.length > 0 && (
        <section className="panel">
          <h2>Release information</h2>
          <ul className="release-notes">{info.releaseNotes.map((n) => <li key={n}><Icon name="check" size={15} />{n}</li>)}</ul>
        </section>
      )}
    </>
  );
}

function AccountSettings({ user, setUser }) {
  return <ProfileEditor user={user} setUser={setUser} sections={['personal', 'account']} />;
}

function SessionsPanel() {
  const [busy, setBusy] = useState(false);
  const revoke = async () => {
    if (!(await confirmAction('Every other browser and device where you are signed in will be signed out. You stay signed in here.', { title: 'Sign out of other devices?', confirmLabel: 'Sign out others', icon: 'logout' }))) return;
    setBusy(true);
    try { const r = await api('/auth/sessions/revoke-others', { method: 'POST' }); localStorage.setItem('token', r.token); toast('Other devices were signed out'); } catch (e) { toastError(e); } finally { setBusy(false); }
  };
  return (
    <section className="panel">
      <h2>Sessions</h2>
      <p className="muted">Changing or resetting your password also signs out your other devices.</p>
      <button className="btn" onClick={revoke} disabled={busy}><Icon name="logout" size={16} />Sign out of all other devices</button>
    </section>
  );
}

function AppearanceSettings({ theme, pref, setPref }) {
  const following = pref === 'system';
  return (
    <section className="panel">
      <h2>Colour theme</h2>
      <p className="muted">Changes apply immediately everywhere and are saved to your account, so they follow you to other devices.</p>
      <div className="theme-grid" role="radiogroup" aria-label="Colour theme">
        {THEMES.map(([k, label, hint]) => {
          const selected = !following && pref === k;
          return (
            <button key={k} role="radio" aria-checked={selected} className={`theme-card ${selected ? 'selected' : ''}`} onClick={() => setPref(k)}>
              <span className="theme-preview" data-theme={k} aria-hidden="true">
                <span className="tp-side"><i /><i className="on" /><i /><i /></span>
                <span className="tp-main">
                  <span className="tp-title" />
                  <span className="tp-card"><span className="tp-line" /><span className="tp-line short" /><span className="tp-btn" /></span>
                  <span className="tp-chips"><i /><i /><i /></span>
                </span>
              </span>
              <span className="theme-name">{selected && <Icon name="check" size={15} />}<strong>{label}</strong></span>
              <small>{hint}</small>
            </button>
          );
        })}
      </div>
      <label className="toggle-row">
        <span><strong>Match my device</strong><small>Use Light or Dark automatically, following your computer or phone setting{following ? ` (now ${theme === 'dark' ? 'Dark' : 'Light'})` : ''}</small></span>
        <input type="checkbox" className="switch" checked={following} onChange={(e) => setPref(e.target.checked ? 'system' : theme)} />
      </label>
    </section>
  );
}

const NOTIFY_OPTIONS = [
  ['connections', 'Connections', 'New connection requests and accepted requests'],
  ['teams', 'Teams', 'Team invitations, shared files and discussion messages'],
  ['tasks', 'Tasks', 'Tasks assigned to you and status changes'],
  ['deadlines', 'Deadline reminders', 'Reminders before deadlines and when something is overdue'],
  ['reports', 'Report updates', 'When an administrator answers your report or feedback'],
];

const LEAD_LABEL = { 1: '1 hour', 3: '3 hours', 6: '6 hours', 12: '12 hours', 24: '1 day', 48: '2 days', 72: '3 days', 168: '1 week' };

function NotificationSettings({ user, setUser }) {
  const prefs = user.notificationPrefs || {};
  const [rem, , , setRem] = useLoad(() => api('/reminder-settings'));
  const [busy, setBusy] = useState(false);
  const toggle = async (k, v) => {
    try { setUser(await api('/auth/preferences', { method: 'PUT', body: { notificationPrefs: { [k]: v } } })); toast(v ? 'Turned on' : 'Turned off'); } catch (e) { toastError(e); }
  };
  const saveReminders = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api('/reminder-settings', { method: 'PUT', body: { leadHours: Number(rem.leadHours), overdue: rem.overdue, projects: rem.projects, tzOffset: new Date().getTimezoneOffset() } });
      toast('Reminder settings saved');
    } catch (err) { toastError(err); } finally { setBusy(false); }
  };
  return (
    <>
      <section className="panel">
        <h2>Notification categories</h2>
        <p className="muted">Messages from administrators always arrive.</p>
        <div className="toggle-list">
          {NOTIFY_OPTIONS.map(([k, l, hint]) => (
            <label key={k} className="toggle-row">
              <span><strong>{l}</strong><small>{hint}</small></span>
              <input type="checkbox" className="switch" checked={prefs[k] !== false} onChange={(e) => toggle(k, e.target.checked)} />
            </label>
          ))}
        </div>
      </section>
      <section className="panel">
        <h2>Deadline reminders</h2>
        {!rem ? <div className="page-loading">Loading…</div> : (
          <form onSubmit={saveReminders} className="stack narrow-form">
            <Field label="Remind me before a deadline">
              <select value={rem.leadHours} onChange={(e) => setRem({ ...rem, leadHours: e.target.value })} disabled={prefs.deadlines === false}>
                {(rem.options || Object.keys(LEAD_LABEL)).map((h) => <option key={h} value={h}>{LEAD_LABEL[h]} before</option>)}
              </select>
            </Field>
            <label className="switch-row"><input type="checkbox" checked={!!rem.overdue} onChange={(e) => setRem({ ...rem, overdue: e.target.checked })} disabled={prefs.deadlines === false} /><span>Tell me when something becomes overdue</span></label>
            <label className="switch-row"><input type="checkbox" checked={!!rem.projects} onChange={(e) => setRem({ ...rem, projects: e.target.checked })} disabled={prefs.deadlines === false} /><span>Include project deadlines and milestones</span></label>
            {prefs.deadlines === false && <p className="muted small">Deadline reminders are turned off above.</p>}
            <div><button className="btn primary" disabled={busy || prefs.deadlines === false}>{busy ? 'Saving…' : 'Save reminders'}</button></div>
          </form>
        )}
      </section>
    </>
  );
}

function PrivacySettings({ user, setUser }) {
  const [p, setP] = useState({
    profileVisibility: user.privacy?.profileVisibility || 'everyone',
    connectionRequests: user.privacy?.connectionRequests || 'everyone',
    showContact: user.showContact !== false,
    showActiveStatus: user.privacy?.showActiveStatus !== false,
  });
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      setUser(await api('/auth/preferences', { method: 'PUT', body: { privacy: { profileVisibility: p.profileVisibility, connectionRequests: p.connectionRequests, showActiveStatus: p.showActiveStatus }, showContact: p.showContact } }));
      toast('Privacy settings saved');
    } catch (e) { toastError(e); } finally { setBusy(false); }
  };
  const Radio = ({ name, value, label, hint }) => (
    <label className={`radio-row ${p[name] === value ? 'selected' : ''}`}>
      <input type="radio" name={name} checked={p[name] === value} onChange={() => setP({ ...p, [name]: value })} />
      <span><strong>{label}</strong>{hint && <small>{hint}</small>}</span>
    </label>
  );
  return (
    <>
      <section className="panel">
        <h2>Who can see my full profile</h2>
        <div className="radio-list">
          <Radio name="profileVisibility" value="everyone" label="Every member" hint="Your research details appear to anyone who opens your profile" />
          <Radio name="profileVisibility" value="connections" label="Only my connections" hint="Others see just your name, role, headline and institution" />
        </div>
        <label className="toggle-row">
          <span><strong>Show my contact details</strong><small>Extra emails, phone numbers and addresses on your profile</small></span>
          <input type="checkbox" className="switch" checked={p.showContact} onChange={(e) => setP({ ...p, showContact: e.target.checked })} />
        </label>
      </section>
      <section className="panel">
        <h2>Who can send me connection requests</h2>
        <div className="radio-list">
          <Radio name="connectionRequests" value="everyone" label="Every member" />
          <Radio name="connectionRequests" value="same-institution" label="Only people from my institution" />
          <Radio name="connectionRequests" value="nobody" label="Nobody" hint="You can still send requests yourself" />
        </div>
        <p className="muted small">Only people you are connected with can message you.</p>
      </section>
      <section className="panel">
        <h2>Active status</h2>
        <label className="toggle-row">
          <span><strong>Show when I'm active</strong><small>Your connections see a green dot when you are online and when you were last active. If you turn this off, you also will not see theirs.</small></span>
          <input type="checkbox" className="switch" checked={p.showActiveStatus} onChange={(e) => setP({ ...p, showActiveStatus: e.target.checked })} />
        </label>
      </section>
      <div className="save-bar"><button className="btn primary" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save privacy settings'}</button></div>
    </>
  );
}

function AdminRoleSettings({ user, setUser }) {
  const [busy, setBusy] = useState(false);
  const stepDown = async () => {
    const ok = await confirmAction(
      `You will lose administrator access right away: the Admin console, user management and report management will close. Your role will become ${roleLabel[user.roleBeforeAdmin || 'researcher']}. Only the System Administrator can make you an admin again.`,
      { title: 'Step down as administrator?', confirmLabel: 'Continue', danger: true, icon: 'shield' },
    );
    if (!ok) return;
    const password = await promptAction('Enter your password to confirm.', { title: 'Confirm with your password', placeholder: 'Password', confirmLabel: 'Step down', icon: 'lock', password: true });
    if (!password) return;
    setBusy(true);
    try {
      const u = await api('/admin/step-down', { method: 'POST', body: { password } });
      setUser(u);
      toast(`You are no longer an administrator. Your role is now ${roleLabel[u.role]}.`);
      window.location.hash = '/dashboard';
    } catch (e) { toastError(e); } finally { setBusy(false); }
  };
  return (
    <>
      <section className="panel">
        <h2>Your role</h2>
        <p>{user.isSystemAdmin ? 'Primary System Administrator' : 'Administrator'}</p>
        <div className="btn-row"><a className="btn" href="#/admin"><Icon name="shield" size={16} />Open Admin console</a><a className="btn ghost" href="#/admin/reports"><Icon name="flag" size={16} />Reports & feedback</a></div>
      </section>
      {user.isSystemAdmin ? (
        <section className="panel protected-note">
          <h2><Icon name="lock" size={18} />Protected account</h2>
          <p className="muted">This is the primary System Administrator. It always keeps admin rights so the platform is never left without an administrator: it cannot step down, be blocked, be demoted or be deleted, by you or by other admins.</p>
        </section>
      ) : (
        <section className="panel danger-zone">
          <h2>Step down as administrator</h2>
          <p className="muted">Give up your admin rights and go back to a normal account. Your projects, papers and files stay as they are.</p>
          <button className="btn danger" onClick={stepDown} disabled={busy}><Icon name="logout" size={16} />{busy ? 'Stepping down…' : 'Leave administrator role'}</button>
        </section>
      )}
    </>
  );
}

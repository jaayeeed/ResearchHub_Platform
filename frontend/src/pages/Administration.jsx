import React, { useState } from 'react';
import { api, Avatar, confirmAction, Empty, Field, fmtDate, Icon, Modal, promptAction, roleLabel, Tabs, toast, toastError, useLoad } from '../components/ui.jsx';
import { AdminReports } from './Support.jsx';

const MEMBER_ROLES = { student: 'Student', professor: 'Professor', researcher: 'Researcher' };

const ADMIN_TABS = ['overview', 'approvals', 'users', 'reports', 'codes', 'settings', 'logs'];

export default function AdminPage({ me, initialTab }) {
  const [tab, setTabState] = useState(ADMIN_TABS.includes(initialTab) ? initialTab : 'overview');
  const setTab = (t) => { setTabState(t); window.history.replaceState(null, '', `#/admin${t === 'overview' ? '' : `/${t}`}`); };
  const [stats, reloadStats] = useLoad(() => api('/admin/stats'));
  const pending = (stats?.statuses?.pending || 0) + (stats?.resetRequests || 0);

  return (
    <div className="page">
      <header className="page-head">
        <div><h1>Admin console</h1><p className="lead">Control who can join, verify faculty, and manage every account on the platform.</p></div>
      </header>
      <Tabs
        tabs={[['overview', 'Overview'], ['approvals', `Approvals${pending ? ` (${pending})` : ''}`], ['users', 'Users'], ['reports', 'Reports & feedback'], ['codes', 'Faculty codes'], ['settings', 'Platform settings'], ['logs', 'Activity log']]}
        value={tab}
        onChange={setTab}
      />
      {tab === 'overview' && <Overview stats={stats} go={setTab} />}
      {tab === 'approvals' && (<><Users me={me} fixedStatus="pending" onChanged={reloadStats} /><ResetRequests onChanged={reloadStats} /></>)}
      {tab === 'users' && <Users me={me} onChanged={reloadStats} />}
      {tab === 'reports' && <AdminReports />}
      {tab === 'codes' && <Codes />}
      {tab === 'settings' && <Settings />}
      {tab === 'logs' && <Logs />}
    </div>
  );
}

function Overview({ stats, go }) {
  if (!stats) return <div className="page-loading">Loading…</div>;
  const r = stats.roles, s = stats.statuses, c = stats.content;
  return (
    <>
      {stats.mail?.configured && stats.mail.ok === false && (
        <div className="alert error" role="alert"><Icon name="alert" size={18} /><div><strong>Password reset emails are not being sent.</strong> {stats.mail.error} Fix it in backend/.env and restart the server. Until then, reset passwords for members from Approvals.</div></div>
      )}
      {stats.mail && !stats.mail.configured && (
        <div className="alert info"><Icon name="mail" size={18} /><div>Password reset emails are not set up (SMTP_HOST is empty in backend/.env), so reset links are only printed in the server terminal.</div></div>
      )}
      <section className="stat-strip">
        <div className="stat"><strong>{(r.student || 0) + (r.professor || 0) + (r.researcher || 0)}</strong><span>Members</span></div>
        <button className="stat attention" onClick={() => go('approvals')}><strong>{s.pending || 0}</strong><span>Waiting for approval</span></button>
        <button className="stat attention" onClick={() => go('approvals')}><strong>{stats.resetRequests || 0}</strong><span>Password reset requests</span></button>
        <div className="stat"><strong>{c.papers}</strong><span>Papers saved</span></div>
      </section>
      <div className="grid-2">
        <section className="panel">
          <h2>Members by role</h2>
          <dl className="kv">
            <dt>Students</dt><dd>{r.student || 0}</dd>
            <dt>Professors</dt><dd>{r.professor || 0}</dd>
            <dt>Researchers</dt><dd>{r.researcher || 0}</dd>
            <dt>Administrators</dt><dd>{r.admin || 0}</dd>
          </dl>
        </section>
        <section className="panel">
          <h2>Workspace content</h2>
          <dl className="kv">
            <dt>Projects</dt><dd>{c.projects}</dd><dt>Papers</dt><dd>{c.papers}</dd><dt>Tasks</dt><dd>{c.tasks}</dd><dt>Files</dt><dd>{c.files}</dd>
          </dl>
        </section>
      </div>
      <section className="panel">
        <h2>Newest members</h2>
        <ul className="list-plain">
          {stats.recent.map((u) => (
            <li key={u._id} className="row-between">
              <span className="who"><Avatar user={u} size={30} /><span>{u.name} <small className="muted">{u.email}</small></span></span>
              <span><span className={`badge role-${u.role}`}>{roleLabel[u.role]}</span> <span className={`badge s-${u.status}`}>{u.status}</span></span>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

// Users and approvals
function Users({ me, fixedStatus, onChanged }) {
  const [filters, setFilters] = useState({ q: '', role: '', status: fixedStatus || '' });
  const [users, reload] = useLoad(() => api(`/admin/users?${new URLSearchParams(filters)}`), [filters]);
  const [adding, setAdding] = useState(false);
  const [viewing, setViewing] = useState(null);
  const refresh = () => { reload(); onChanged(); };

  const run = async (fn, msg) => { try { await fn(); toast(msg); refresh(); } catch (e) { toastError(e); } };
  const setStatus = (u, status, msg) => run(() => api(`/admin/users/${u._id}/status`, { method: 'PATCH', body: { status } }), msg);

  // shown to the System Administrator only; the server checks this as well
  const promote = async (u) => {
    const ok = await confirmAction(`${u.name} will get full access to the Admin console: approving and blocking users, faculty codes and settings. Their current role (${roleLabel[u.role]}) is remembered in case you remove admin rights later.`, {
      title: `Promote ${u.name} to admin?`, confirmLabel: 'Promote to admin', icon: 'shieldPlus',
    });
    if (ok) run(() => api(`/admin/users/${u._id}/promote`, { method: 'POST' }), `${u.name} is now an admin`);
  };
  const demote = async (u) => {
    const ok = await confirmAction(`${u.name} will lose access to the Admin console and go back to being a ${(u.roleBeforeAdmin || 'researcher')}.`, {
      title: 'Remove admin rights?', confirmLabel: 'Remove admin rights', danger: true,
    });
    if (ok) run(() => api(`/admin/users/${u._id}/demote`, { method: 'POST' }), `Admin rights removed from ${u.name}`);
  };

  const action = async (u, a) => {
    if (a === 'promote') return promote(u);
    if (a === 'demote') return demote(u);
    if (a === 'approve') setStatus(u, 'active', `${u.name} approved`);
    if (a === 'reject') setStatus(u, 'rejected', `${u.name} rejected`);
    if (a === 'block') setStatus(u, 'blocked', `${u.name} blocked`);
    if (a === 'unblock') setStatus(u, 'active', `${u.name} unblocked`);
    if (a === 'view') setViewing(u._id);
    if (a === 'reset-2fa') run(() => api(`/admin/users/${u._id}/reset-2fa`, { method: 'POST' }), 'Two-factor reset');
    if (a === 'reset-password') {
      const password = await promptAction(`Set a temporary password for ${u.email}. Use at least 8 characters with letters and numbers.`, { title: 'Reset password', placeholder: 'Temporary password', confirmLabel: 'Reset password', icon: 'lock' });
      if (password) run(() => api(`/admin/users/${u._id}/reset-password`, { method: 'POST', body: { password } }), 'Password reset');
    }
    if (a === 'remove' && (await confirmAction(`${u.name} and all their data (projects, papers, tasks, files, publications) will be deleted permanently.`, { title: 'Remove user', confirmLabel: 'Remove user', danger: true })))
      run(() => api(`/admin/users/${u._id}`, { method: 'DELETE' }), 'User removed');
  };
  const changeRole = (u, role) => run(() => api(`/admin/users/${u._id}`, { method: 'PATCH', body: { role } }), `Role changed to ${roleLabel[role]}`);
  const approveAll = async () => (await confirmAction('Every account that is waiting will be able to sign in.', { title: 'Approve all?', confirmLabel: 'Approve all' })) && run(() => api('/admin/users/approve-all', { method: 'POST' }), 'All pending accounts approved');

  return (
    <>
      <div className="toolbar">
        <input placeholder="Search name, email, enrollment no." value={filters.q} onChange={(e) => setFilters({ ...filters, q: e.target.value })} aria-label="Search users" />
        <select value={filters.role} onChange={(e) => setFilters({ ...filters, role: e.target.value })} aria-label="Role">
          <option value="">All roles</option>{Object.entries(roleLabel).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        {!fixedStatus && (
          <select value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })} aria-label="Status">
            <option value="">All statuses</option><option value="active">Active</option><option value="pending">Pending</option><option value="blocked">Blocked</option><option value="rejected">Rejected</option>
          </select>
        )}
        {fixedStatus ? <button className="btn" onClick={approveAll} disabled={!users?.length}>Approve all</button>
          : <button className="btn primary" onClick={() => setAdding(true)}><Icon name="plus" />Add user</button>}
      </div>

      {!users ? <div className="page-loading">Loading…</div> : !users.length ? (
        <Empty title={fixedStatus ? 'No one is waiting' : 'No users found'} text={fixedStatus ? 'New registrations that need approval will appear here.' : 'Try another search.'} />
      ) : fixedStatus ? (
        <div className="card-grid">
          {users.map((u) => (
            <article key={u._id} className="approval-card">
              <div className="who"><Avatar user={u} size={40} /><div><strong>{u.name}</strong><small className="muted block">{u.email}</small></div></div>
              <dl className="kv small">
                <dt>Role</dt><dd>{roleLabel[u.role]}</dd>
                <dt>University</dt><dd>{u.personalEmail ? (u.institution || '—') : u.emailDomain || u.email.split('@')[1]}</dd>
                {u.personalEmail && <><dt>Email type</dt><dd>Personal</dd></>}
                {u.enrollmentNo && <><dt>Student ID</dt><dd>{u.enrollmentNo}</dd></>}
                {u.facultyCode && <><dt>Faculty code</dt><dd>{u.facultyCode}</dd></>}
                <dt>Requested</dt><dd>{fmtDate(u.createdAt)}</dd>
              </dl>
              {u.domainVerified === false && <p className="note small">{u.emailDomain} is not a recognised university domain. Check it before approving.</p>}
              <div className="btn-row">
                {u.domainVerified === false
                  ? <button className="btn primary small" onClick={() => run(() => api(`/admin/users/${u._id}/approve-domain`, { method: 'POST' }), `${u.name} approved and ${u.emailDomain} trusted`)}>Approve and trust domain</button>
                  : <button className="btn primary small" onClick={() => action(u, 'approve')}>Approve</button>}
                <button className="btn ghost small" onClick={() => action(u, 'reject')}>Reject</button>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Member</th><th>Role</th><th>Status</th><th>2FA</th><th>Joined</th><th>Last sign-in</th><th aria-label="Actions" /></tr></thead>
            <tbody>
              {users.map((u) => {
                const self = u._id === me._id;
                const locked = self || u.isSystemAdmin || (u.role === 'admin' && !me.isSystemAdmin);
                return (
                  <tr key={u._id}>
                    <td><span className="who"><Avatar user={u} size={30} /><span><strong>{u.name}</strong><small className="muted block">{u.email}{u.enrollmentNo ? `, ID ${u.enrollmentNo}` : ''}</small></span></span></td>
                    <td>
                      {u.role === 'admin' ? (
                        <span className="badge role-admin" title={u.isSystemAdmin ? 'Primary System Administrator: protected from deletion, blocking and demotion' : undefined}>{u.isSystemAdmin ? <><Icon name="lock" size={12} /> System admin</> : 'Admin'}</span>
                      ) : (
                        <select value={u.role} disabled={locked} onChange={(e) => changeRole(u, e.target.value)} aria-label="Role">
                          {Object.entries(MEMBER_ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                        </select>
                      )}
                    </td>
                    <td><span className={`badge s-${u.status}`}>{u.status}</span>{u.personalEmail && <span className="badge">personal email</span>}{u.passwordResetRequestedAt && <span className="badge warn">reset requested</span>}</td>
                    <td>{u.twoFactorEnabled ? 'On' : 'Off'}</td>
                    <td>{fmtDate(u.createdAt)}</td>
                    <td>{fmtDate(u.lastLogin)}</td>
                    <td>
                      <select className="action-select" value="" disabled={locked} onChange={(e) => action(u, e.target.value)} aria-label={`Actions for ${u.name}`}>
                        <option value="">{self ? 'You' : locked ? 'Protected' : 'Actions'}</option>
                        {me.isSystemAdmin && u.role !== 'admin' && u.status === 'active' && <option value="promote">Promote to admin</option>}
                        {me.isSystemAdmin && u.role === 'admin' && !u.isSystemAdmin && <option value="demote">Remove admin rights</option>}
                        <option value="view">View details</option>
                        {u.status === 'pending' && <option value="approve">Approve</option>}
                        {u.status === 'pending' && <option value="reject">Reject</option>}
                        {u.status === 'rejected' && <option value="approve">Approve</option>}
                        {u.status === 'active' && <option value="block">Block</option>}
                        {u.status === 'blocked' && <option value="unblock">Unblock</option>}
                        <option value="reset-password">Reset password</option>
                        {u.twoFactorEnabled && <option value="reset-2fa">Reset two-factor</option>}
                        <option value="remove">Remove user</option>
                      </select>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {adding && <AddUser canAddAdmin={!!me.isSystemAdmin} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); refresh(); }} />}
      {viewing && <UserDetail id={viewing} onClose={() => setViewing(null)} />}
    </>
  );
}

// Users who requested a reset; the admin sets a temporary password
function ResetRequests({ onChanged }) {
  const [users, reload] = useLoad(() => api('/admin/users?resetRequested=1'));
  const [pw, setPw] = useState({});
  const randomPw = () => `Temp-${Math.random().toString(36).slice(2, 6)}${Math.floor(Math.random() * 90 + 10)}`;
  const reset = async (u) => {
    try {
      await api(`/admin/users/${u._id}/reset-password`, { method: 'POST', body: { password: pw[u._id] } });
      toast(`Temporary password set for ${u.name}. Share it with them privately.`);
      reload();
      onChanged();
    } catch (e) { toastError(e); }
  };
  if (!users?.length) return null;
  return (
    <section className="panel reset-panel">
      <h2>Password reset requests</h2>
      <p className="muted">Set a temporary password, then give it to the member in person or by their official email.</p>
      <ul className="list-plain">
        {users.map((u) => (
          <li key={u._id} className="reset-row">
            <span className="who"><Avatar user={u} size={32} /><span><strong>{u.name}</strong><small className="muted block">{u.email}, requested {fmtDate(u.passwordResetRequestedAt)}</small></span></span>
            <span className="inline-add">
              <input value={pw[u._id] || ''} onChange={(e) => setPw({ ...pw, [u._id]: e.target.value })} placeholder="Temporary password" aria-label={`Temporary password for ${u.name}`} />
              <button className="btn ghost small" onClick={() => setPw({ ...pw, [u._id]: randomPw() })}>Generate</button>
              <button className="btn primary small" disabled={!pw[u._id]} onClick={() => reset(u)}>Set password</button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function AddUser({ canAddAdmin, onClose, onSaved }) {
  const [f, setF] = useState({ name: '', email: '', password: '', role: 'student', status: 'active', enrollmentNo: '' });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const save = async (e) => {
    e.preventDefault();
    try { await api('/admin/users', { method: 'POST', body: f }); toast('User added'); onSaved(); } catch (err) { toastError(err); }
  };
  return (
    <Modal title="Add user" onClose={onClose}>
      <form onSubmit={save}>
        <p className="muted">Users added here skip the normal verification steps.</p>
        <Field label="Full name"><input required value={f.name} onChange={set('name')} /></Field>
        <Field label="Email"><input type="email" required value={f.email} onChange={set('email')} /></Field>
        <Field label="Temporary password" hint="Share it with the user privately"><input required minLength={8} value={f.password} onChange={set('password')} /></Field>
        <div className="grid-2 tight">
          <Field label="Role"><select value={f.role} onChange={set('role')}>{Object.entries(canAddAdmin ? roleLabel : MEMBER_ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
          <Field label="Status"><select value={f.status} onChange={set('status')}><option value="active">Active</option><option value="pending">Pending</option></select></Field>
        </div>
        {f.role === 'student' && <Field label="Student ID (optional)"><input value={f.enrollmentNo} onChange={set('enrollmentNo')} /></Field>}
        <div className="btn-row end"><button type="button" className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary">Add user</button></div>
      </form>
    </Modal>
  );
}

function UserDetail({ id, onClose }) {
  const [data] = useLoad(() => api(`/admin/users/${id}`), [id]);
  return (
    <Modal title="User details" onClose={onClose}>
      {!data ? <div className="page-loading">Loading…</div> : (
        <>
          <div className="who"><Avatar user={data.user} size={56} /><div><strong>{data.user.name}</strong><small className="muted block">{data.user.email}</small></div></div>
          <dl className="kv">
            <dt>Role</dt><dd>{roleLabel[data.user.role]}</dd>
            <dt>Status</dt><dd>{data.user.status}</dd>
            <dt>University domain</dt><dd>{data.user.emailDomain || data.user.email.split('@')[1]}{data.user.domainVerified === false ? ' (unverified)' : ''}</dd>
            {data.user.enrollmentNo && <><dt>Student ID</dt><dd>{data.user.enrollmentNo}</dd></>}
            {data.user.facultyCode && <><dt>Faculty code used</dt><dd>{data.user.facultyCode}</dd></>}
            <dt>Institution</dt><dd>{data.user.institution || '—'}</dd>
            <dt>Phones</dt><dd>{data.user.phones?.map((p) => p.value).join(', ') || '—'}</dd>
            <dt>Joined</dt><dd>{fmtDate(data.user.createdAt)}</dd>
            <dt>Projects / papers</dt><dd>{data.counts.projects} / {data.counts.papers}</dd>
            <dt>Tasks / files</dt><dd>{data.counts.tasks} / {data.counts.files}</dd>
          </dl>
        </>
      )}
    </Modal>
  );
}

// Faculty codes
export function Codes() {
  const [codes, reload] = useLoad(() => api('/admin/codes'));
  const [f, setF] = useState({ count: 1, expiresInDays: 30, note: '' });
  const create = async (e) => {
    e.preventDefault();
    try { const made = await api('/admin/codes', { method: 'POST', body: f }); toast(`${made.length} code(s) created`); reload(); } catch (err) { toastError(err); }
  };
  const copy = (code) => navigator.clipboard?.writeText(code).then(() => toast('Code copied'));
  const revoke = async (c) => { try { await api(`/admin/codes/${c._id}/revoke`, { method: 'PATCH' }); reload(); } catch (e) { toastError(e); } };
  const remove = async (c) => { try { await api(`/admin/codes/${c._id}`, { method: 'DELETE' }); reload(); } catch (e) { toastError(e); } };
  const state = (c) => (c.usedBy || c.usedAt ? 'used' : c.revoked ? 'revoked' : c.expiresAt && new Date(c.expiresAt) < new Date() ? 'expired' : 'available');

  return (
    <>
      <form className="panel inline-add" onSubmit={create}>
        <Field label="How many"><input type="number" min="1" max="20" value={f.count} onChange={(e) => setF({ ...f, count: e.target.value })} /></Field>
        <Field label="Valid for (days)" hint="0 = never expires"><input type="number" min="0" value={f.expiresInDays} onChange={(e) => setF({ ...f, expiresInDays: e.target.value })} /></Field>
        <Field label="Note"><input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder="For CSE department faculty" /></Field>
        <button className="btn primary">Generate codes</button>
      </form>
      <p className="muted">Give one code to each professor. A code works for a single registration.</p>
      {!codes ? <div className="page-loading">Loading…</div> : codes.length ? (
        <table className="table">
          <thead><tr><th>Code</th><th>Note</th><th>State</th><th>Used by</th><th>Expires</th><th aria-label="Actions" /></tr></thead>
          <tbody>
            {codes.map((c) => (
              <tr key={c._id} className={state(c) !== 'available' ? 'faded' : ''}>
                <td><code className="code">{c.code}</code></td>
                <td>{c.note || '—'}</td>
                <td><span className={`badge code-${state(c)}`}>{state(c)}</span></td>
                <td>{c.usedBy ? `${c.usedBy.name}` : c.usedAt ? 'Deleted account' : '—'}</td>
                <td>{c.expiresAt ? fmtDate(c.expiresAt) : 'Never'}</td>
                <td className="actions">
                  {state(c) === 'available' && <><button className="btn ghost small" onClick={() => copy(c.code)}>Copy</button><button className="btn ghost small" onClick={() => revoke(c)}>Revoke</button></>}
                  {state(c) !== 'available' && state(c) !== 'used' && <button className="btn ghost small" onClick={() => remove(c)}>Delete</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <Empty title="No codes yet" text="Generate a code and share it with a professor so they can register." />}
    </>
  );
}

// Settings
export function Settings() {
  const [s, , , setS] = useLoad(() => api('/admin/settings'));
  if (!s) return <div className="page-loading">Loading…</div>;
  const toggle = async (key) => {
    try { setS(await api('/admin/settings', { method: 'PUT', body: { [key]: !s[key] } })); toast('Setting saved'); } catch (e) { toastError(e); }
  };
  const rows = [
    ['allowRegistration', 'Allow new registrations', 'Turn off to stop anyone from signing up.'],
    ['studentApproval', 'Approve students manually', 'Students with a valid enrollment number wait for your approval.'],
    ['professorApproval', 'Approve professors manually', 'Even with a valid faculty code, professors wait for your approval.'],
    ['researcherApproval', 'Approve researchers manually', 'Researchers with a university email wait for your approval.'],
  ];
  return (
    <>
    <TrustedDomains settings={s} onSaved={setS} />
    <section className="panel">
      {rows.map(([key, title, text]) => (
        <label key={key} className="setting-row">
          <div><strong>{title}</strong><p className="muted small">{text}</p></div>
          <span className="toggle"><input type="checkbox" checked={!!s[key]} onChange={() => toggle(key)} /><span /></span>
        </label>
      ))}
    </section>
    </>
  );
}

// Universities whose domain does not end in .edu, .edu.xx or .ac.xx
function TrustedDomains({ settings, onSaved }) {
  const [domain, setDomain] = useState('');
  const save = async (list) => {
    try { onSaved(await api('/admin/settings', { method: 'PUT', body: { trustedDomains: list } })); setDomain(''); toast('University list updated'); } catch (e) { toastError(e); }
  };
  const add = (e) => {
    e.preventDefault();
    const d = domain.trim().toLowerCase().replace(/^.*@/, '');
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(d)) return toast('Enter a domain like utoronto.ca', 'error');
    save([...(settings.trustedDomains || []), d]);
  };
  return (
    <section className="panel">
      <h2>University email domains</h2>
      <p className="muted">
        Emails ending in <code>.edu</code>, <code>.edu.xx</code> or <code>.ac.xx</code> are accepted automatically (for example mit.edu, diu.edu.bd, du.ac.bd, ox.ac.uk).
        Students and researchers may also use a personal email (they must type their university name). Professors must use a
        university email: if their domain is not recognised, they wait for your review. Add other university domains here.
      </p>
      <div className="domain-list">
        {(settings.trustedDomains || []).length
          ? settings.trustedDomains.map((d) => <span key={d} className="chip quiet">{d}<button aria-label={`Remove ${d}`} onClick={() => save(settings.trustedDomains.filter((x) => x !== d))}>×</button></span>)
          : <span className="muted small">No extra universities added yet.</span>}
      </div>
      <form className="inline-add" onSubmit={add}>
        <input value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="utoronto.ca" aria-label="University domain" />
        <button className="btn">Add university</button>
      </form>
    </section>
  );
}

function Logs() {
  const [logs] = useLoad(() => api('/admin/logs'));
  if (!logs) return <div className="page-loading">Loading…</div>;
  return logs.length ? (
    <table className="table">
      <thead><tr><th>When</th><th>Who</th><th>Action</th><th>Target</th><th>Detail</th></tr></thead>
      <tbody>
        {logs.map((l) => (
          <tr key={l._id}><td>{new Date(l.createdAt).toLocaleString('en-GB')}</td><td>{l.actor}</td><td><span className="badge">{l.action}</span></td><td>{l.target || '—'}</td><td className="muted small">{l.detail}</td></tr>
        ))}
      </tbody>
    </table>
  ) : <Empty title="No activity yet" />;
}

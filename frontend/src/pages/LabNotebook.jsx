import React, { useState, useEffect, useRef, useMemo } from 'react';
import { api, apiUpload, Avatar, confirmAction, downloadAuthed, Empty, extOf, Field, fmtBytes, fmtDate, fmtDateTime, Icon, Modal, TagInput, toast, toastError, useBlobUrl, useLoad, ViewNav } from '../components/ui.jsx';

export const STATUSES = [['draft', 'Draft'], ['active', 'Active'], ['on-hold', 'On hold'], ['completed', 'Completed'], ['archived', 'Archived']];

const STATUS = Object.fromEntries(STATUSES);

const ROLE = { owner: 'Owner', editor: 'Editor', viewer: 'Viewer' };

const LAB_EXTS = ['jpg', 'jpeg', 'png', 'webp', 'pdf', 'doc', 'docx', 'xls', 'xlsx', 'csv', 'txt', 'ppt', 'pptx', 'zip'];

const MAX_FILE = 10 * 1024 * 1024;

const go = (h) => { window.location.hash = h; };

const toLocalInput = (d) => { const x = d ? new Date(d) : new Date(); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 16); };

const dateOnly = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');

export const StatusBadge = ({ status }) => <span className={`nb-status nbs-${status}`}>{STATUS[status] || status}</span>;

export default function LabNotebookPage({ sub, tab, me }) {
  if (sub === 'new') return <ExperimentForm me={me} />;
  if (sub && tab === 'edit') return <EditExperiment id={sub} me={me} />;
  if (sub) return <ExperimentDetail key={sub} id={sub} tab={tab || 'overview'} me={me} />;
  return <NotebookDashboard me={me} />;
}

// Dashboard
const SCOPES = [['all', 'All experiments', 'flask'], ['mine', 'My experiments', 'user'], ['shared', 'Shared with me', 'users'], ['pinned', 'Pinned', 'pin']];

function NotebookDashboard() {
  const [summary, reloadSummary] = useLoad(() => api('/lab/summary'));
  const [f, setF] = useState(() => { try { return { scope: 'all', q: '', status: '', category: '', tag: '', from: '', to: '', sort: 'updated', ...JSON.parse(sessionStorage.getItem('nb-filters') || '{}') }; } catch { return { scope: 'all', q: '', status: '', category: '', tag: '', from: '', to: '', sort: 'updated' }; } });
  const [view, setView] = useState(() => localStorage.getItem('nb-view') || 'cards');
  const [q, setQ] = useState(f.q);
  useEffect(() => { const t = setTimeout(() => setF((x) => ({ ...x, q })), 300); return () => clearTimeout(t); }, [q]);
  useEffect(() => { try { sessionStorage.setItem('nb-filters', JSON.stringify(f)); } catch { /* private mode */ } }, [f]);
  const query = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
  const [list, reload] = useLoad(() => api(`/lab/experiments?${query}`), [query]);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const filtered = f.status || f.category || f.tag || f.from || f.to || f.q;
  const pin = async (x) => { try { await api(`/lab/experiments/${x._id}/pin`, { method: 'POST' }); reload(); reloadSummary(); } catch (e) { toastError(e); } };
  const c = summary?.counts;
  return (
    <div className="page nb-page">
      <header className="page-head">
        <div><h1>Research Lab Notebook</h1><p className="lead">Record daily experiments, procedures, observations and results, with files, versions and collaborators.</p></div>
        <a className="btn primary" href="#/notebook/new"><Icon name="plus" size={16} />New experiment</a>
      </header>
      <section className="nb-stats" aria-label="Experiment totals">
        {[['Total experiments', c?.total, 'flask', 'total', ''], ['Active', c?.active, 'activity', 'active', 'active'], ['Completed', c?.completed, 'check', 'completed', 'completed'], ['Drafts', c?.draft, 'edit', 'draft', 'draft']].map(([label, n, icon, cls, st]) => (
          <button type="button" key={label} className={`nb-stat ${cls} ${f.status === st && st ? 'on' : ''}`} onClick={() => setF({ ...f, status: f.status === st ? '' : st })} aria-pressed={!!st && f.status === st}>
            <span className="nb-stat-icon"><Icon name={icon} size={20} /></span><strong>{n ?? '–'}</strong><span>{label}</span>
          </button>
        ))}
      </section>
      <div className="nb-layout">
        <div className="nb-main">
          <ViewNav label="Which experiments" value={f.scope} onChange={(scope) => setF({ ...f, scope })} items={SCOPES.map(([k, l, i]) => [k, l, i, c ? { all: c.total, mine: c.mine, shared: c.shared, pinned: c.pinned }[k] : null])} />
          <div className="nb-toolbar">
            <div className="search-bar nb-search"><Icon name="search" size={16} /><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by title or Experiment ID (EXP-…)" aria-label="Search experiments" /></div>
            <select value={f.status} onChange={set('status')} aria-label="Filter by status"><option value="">All statuses</option>{STATUSES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
            <select value={f.category} onChange={set('category')} aria-label="Filter by category"><option value="">All categories</option>{(summary?.categories || []).map((x) => <option key={x}>{x}</option>)}</select>
            <select value={f.tag} onChange={set('tag')} aria-label="Filter by tag"><option value="">All tags</option>{(summary?.tags || []).map((x) => <option key={x}>{x}</option>)}</select>
            <label className="nb-date">From <input type="date" value={f.from} onChange={set('from')} /></label>
            <label className="nb-date">To <input type="date" value={f.to} onChange={set('to')} /></label>
            <select value={f.sort} onChange={set('sort')} aria-label="Sort"><option value="updated">Recently updated</option><option value="created">Newest first</option><option value="title">Title A–Z</option></select>
            <div className="segmented" role="group" aria-label="View">
              {[['cards', 'grid', 'Cards'], ['list', 'list', 'List']].map(([k, icon, l]) => <button type="button" key={k} className={view === k ? 'active' : ''} aria-pressed={view === k} onClick={() => { setView(k); localStorage.setItem('nb-view', k); }} title={`${l} view`}><Icon name={icon} size={15} />{l}</button>)}
            </div>
            {filtered && <button type="button" className="link small" onClick={() => { setQ(''); setF({ ...f, q: '', status: '', category: '', tag: '', from: '', to: '' }); }}>Clear filters</button>}
          </div>
          {!list ? <div className="page-loading">Loading experiments…</div> : !list.length ? (
            filtered || f.scope !== 'all' ? <Empty title="No experiments match" text="Try other filters, or clear them." />
              : <Empty title="Your notebook is empty" text="Create your first experiment to start recording daily work." action={<a className="btn primary" href="#/notebook/new">New experiment</a>} />
          ) : view === 'cards' ? (
            <div className="nb-cards">{list.map((x) => <ExperimentCard key={x._id} x={x} onPin={() => pin(x)} />)}</div>
          ) : (
            <div className="table-wrap">
              <table className="table nb-table">
                <thead><tr><th>ID</th><th>Title</th><th>Status</th><th>Category</th><th>Dates</th><th>Records</th><th>Updated</th><th /></tr></thead>
                <tbody>{list.map((x) => (
                  <tr key={x._id} className="clickable" tabIndex={0} onClick={() => go(`/notebook/${x._id}`)} onKeyDown={(e) => e.key === 'Enter' && go(`/notebook/${x._id}`)}>
                    <td className="nb-code">{x.code}</td>
                    <td className="strong">{x.title}{x.myRole !== 'owner' && <small className="muted"> · shared by {x.owner.name}</small>}</td>
                    <td><StatusBadge status={x.status} /></td><td>{x.category || '—'}</td>
                    <td className="small">{x.startDate ? fmtDate(x.startDate) : '—'}{x.endDate ? ` – ${fmtDate(x.endDate)}` : ''}</td>
                    <td>{x.entries}</td><td className="small">{fmtDate(x.updatedAt)}</td>
                    <td><button type="button" className={`icon-btn ${x.pinned ? 'pinned' : ''}`} onClick={(e) => { e.stopPropagation(); pin(x); }} aria-label={x.pinned ? `Unpin ${x.title}` : `Pin ${x.title}`} aria-pressed={x.pinned}><Icon name="pin" size={15} /></button></td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </div>
        <aside className="nb-side">
          <section className="panel">
            <h2>Recently updated</h2>
            {summary?.recent?.length ? <ul className="nb-recent">{summary.recent.map((r) => <li key={r._id}><a href={`#/notebook/${r._id}`}><strong>{r.title}</strong><small>{r.code} · {fmtDateTime(r.updatedAt)}</small></a><StatusBadge status={r.status} /></li>)}</ul> : <p className="muted small">Nothing yet.</p>}
          </section>
          <section className="panel">
            <h2>Recent activity</h2>
            {summary?.activity?.length ? <ActivityList items={summary.activity} withExperiment /> : <p className="muted small">Activity appears here as you and your collaborators work.</p>}
          </section>
        </aside>
      </div>
    </div>
  );
}

function ExperimentCard({ x, onPin }) {
  return (
    <article className={`nb-card nbs-${x.status}`} onClick={() => go(`/notebook/${x._id}`)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && go(`/notebook/${x._id}`)}>
      <div className="row-between"><span className="nb-code">{x.code}</span>
        <button type="button" className={`icon-btn tiny ${x.pinned ? 'pinned' : ''}`} onClick={(e) => { e.stopPropagation(); onPin(); }} aria-label={x.pinned ? `Unpin ${x.title}` : `Pin ${x.title}`} aria-pressed={x.pinned} title={x.pinned ? 'Unpin' : 'Pin'}><Icon name="pin" size={15} /></button>
      </div>
      <h3>{x.title}</h3>
      <div className="nb-card-meta"><StatusBadge status={x.status} />{x.category && <span className="chip quiet">{x.category}</span>}{x.myRole !== 'owner' && <span className="chip quiet">{ROLE[x.myRole]}</span>}</div>
      {x.objective && <p className="nb-card-obj">{x.objective}</p>}
      <p className="nb-card-dates"><Icon name="calendar" size={14} />{x.startDate ? fmtDate(x.startDate) : 'No start date'}{x.endDate ? ` – ${fmtDate(x.endDate)}` : ''}</p>
      <footer>
        <span className="nb-people">{[x.owner, ...x.collaborators].slice(0, 4).map((p) => <Avatar key={p._id} user={p} size={24} />)}</span>
        <small className="muted">{x.entries} record{x.entries === 1 ? '' : 's'} · {x.attachments} file{x.attachments === 1 ? '' : 's'} · {fmtDate(x.updatedAt)}</small>
      </footer>
    </article>
  );
}

const ACTION_ICON = { created: 'plus', edited: 'edit', status: 'activity', restored: 'history', 'entry-added': 'book', 'entry-edited': 'edit', 'entry-deleted': 'trash', 'file-added': 'paperclip', 'file-deleted': 'trash', 'collaborator-added': 'userPlus', 'collaborator-removed': 'users', 'collaborator-role': 'users', report: 'download' };

const ACTION_TEXT = { created: 'created the experiment', edited: 'edited', status: 'changed the status', restored: 'restored a version', 'entry-added': 'added a daily record', 'entry-edited': 'edited a daily record', 'entry-deleted': 'deleted a daily record', 'file-added': 'attached', 'file-deleted': 'removed', 'collaborator-added': 'added a collaborator', 'collaborator-removed': 'changed collaborators', 'collaborator-role': 'changed a role', report: 'exported the PDF report' };

function ActivityList({ items, withExperiment }) {
  return (
    <ul className="nb-activity">
      {items.map((a) => (
        <li key={a._id}>
          <span className="nb-act-icon"><Icon name={ACTION_ICON[a.action] || 'activity'} size={13} /></span>
          <div><p><strong>{a.user.name}</strong> {ACTION_TEXT[a.action] || a.action}{a.detail ? <span className="muted">: {a.detail}</span> : ''}</p>
            <small className="muted">{withExperiment && a.experiment?.code ? <><a href={`#/notebook/${a.experiment._id}`}>{a.experiment.code}</a> · </> : ''}{fmtDateTime(a.createdAt)}</small></div>
        </li>
      ))}
    </ul>
  );
}

// Create and edit
const SECTIONS = [
  ['Basics', [['title', 'Experiment title', 'input', { required: true, max: 200 }], ['category', 'Experiment category', 'category'], ['description', 'Description', 'textarea', { rows: 3, max: 10000 }]]],
  ['Objectives and hypothesis', [['objective', 'Objective', 'textarea', { rows: 3, max: 5000 }], ['researchQuestion', 'Research question', 'textarea', { rows: 2, max: 2000 }], ['hypothesis', 'Hypothesis', 'textarea', { rows: 2, max: 3000 }]]],
  ['Materials and procedure', [['materials', 'Materials and equipment', 'textarea', { rows: 4, max: 10000 }], ['procedure', 'Experimental procedure', 'textarea', { rows: 6, max: 20000 }]]],
  ['Results', [['expectedResults', 'Expected results', 'textarea', { rows: 3, max: 5000 }], ['observations', 'Actual observations', 'textarea', { rows: 4, max: 20000 }], ['results', 'Results and findings', 'textarea', { rows: 4, max: 20000 }], ['conclusion', 'Conclusion', 'textarea', { rows: 3, max: 10000 }], ['challenges', 'Challenges and limitations', 'textarea', { rows: 3, max: 10000 }]]],
];

const TEXT_KEYS = ['title', 'category', 'description', 'objective', 'researchQuestion', 'hypothesis', 'materials', 'procedure', 'expectedResults', 'observations', 'results', 'conclusion', 'challenges'];

const formFrom = (x = {}) => ({ ...Object.fromEntries(TEXT_KEYS.map((k) => [k, x[k] || ''])), project: x.project?._id || '', startDate: dateOnly(x.startDate), endDate: dateOnly(x.endDate), status: x.status || 'draft', tags: x.tags || [] });

function EditExperiment({ id, me }) {
  const [x] = useLoad(() => api(`/lab/experiments/${id}`).catch((e) => { toastError(e); return false; }), [id]);
  if (x === null) return <div className="page-loading">Loading…</div>;
  if (!x) return <div className="page"><Empty title="Experiment not found" text="It may have been deleted, or it was not shared with you." action={<a className="btn" href="#/notebook">Back to the notebook</a>} /></div>;
  if (x.myRole === 'viewer') return <div className="page"><Empty title="View only" text="You can view this experiment, but only its owner and editors can change it." action={<a className="btn" href={`#/notebook/${id}`}>Open the experiment</a>} /></div>;
  return <ExperimentForm me={me} existing={x} />;
}

function ExperimentForm({ existing }) {
  const editing = !!existing;
  const [f, setF] = useState(() => formFrom(existing));
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [projects] = useLoad(() => (editing && existing.myRole !== 'owner' ? Promise.resolve([]) : api('/projects')));
  const [summary] = useLoad(() => api('/lab/summary'));
  const [people] = useLoad(() => (editing ? Promise.resolve([]) : api('/lab/collaborator-candidates')));
  const [collab, setCollab] = useState({});
  const set = (k) => (e) => { setF({ ...f, [k]: e.target.value }); if (errors[k]) setErrors({ ...errors, [k]: undefined }); };
  const validate = () => {
    const e = {};
    if (f.title.trim().length < 3) e.title = 'Give the experiment a title of at least 3 characters.';
    if (f.startDate && f.endDate && f.endDate < f.startDate) e.endDate = 'The end date is before the start date.';
    setErrors(e);
    if (Object.keys(e).length) { toast('Please fix the highlighted fields.', 'warn'); document.querySelector('.nb-form [aria-invalid="true"]')?.focus(); }
    return !Object.keys(e).length;
  };
  const save = async (status) => {
    if (!validate()) return;
    setBusy(true);
    const body = { ...f, ...(status ? { status } : {}), startDate: f.startDate || null, endDate: f.endDate || null, project: f.project || null };
    try {
      const r = editing
        ? await api(`/lab/experiments/${existing._id}`, { method: 'PUT', body: { ...body, baseVersion: existing.version } })
        : await api('/lab/experiments', { method: 'POST', body: { ...body, collaborators: Object.entries(collab).map(([user, role]) => ({ user, role })) } });
      toast(editing ? (r.version > existing.version ? `Saved as version ${r.version}` : 'No changes to save') : `${r.code} created as ${STATUS[r.status]}`);
      go(`/notebook/${r._id}`);
    } catch (e) {
      if (e.data?.fields) setErrors(e.data.fields);
      toastError(e);
    } finally { setBusy(false); }
  };
  const input = (k, label, type, o = {}) => {
    const id = `nb-${k}`;
    const err = errors[k];
    const common = { id, value: f[k], onChange: set(k), 'aria-invalid': !!err, 'aria-describedby': err ? `${id}-err` : undefined, maxLength: o.max };
    return (
      <div className={`nb-field ${type === 'textarea' ? 'wide' : ''} ${err ? 'has-error' : ''}`} key={k}>
        <label htmlFor={id}>{label}{o.required && <span className="req" aria-hidden="true"> *</span>}{o.max && type === 'textarea' && <small className="mf-count">{f[k].length.toLocaleString('en')}/{o.max.toLocaleString('en')}</small>}</label>
        {type === 'textarea' ? <textarea rows={o.rows} {...common} /> : type === 'category' ? <><input list="nb-cats" {...common} placeholder="e.g. Microbiology, Field trial" /><datalist id="nb-cats">{(summary?.categories || []).map((c) => <option key={c} value={c} />)}</datalist></> : <input {...common} required={o.required} />}
        {err && <span className="nb-err" id={`${id}-err`} role="alert"><Icon name="alert" size={13} />{err}</span>}
      </div>
    );
  };
  return (
    <div className="page nb-page">
      <a className="back-link" href={editing ? `#/notebook/${existing._id}` : '#/notebook'}><Icon name="arrowLeft" size={16} />{editing ? 'Back to the experiment' : 'Lab Notebook'}</a>
      <header className="page-head"><div><h1>{editing ? `Edit ${existing.code}` : 'New experiment'}</h1><p className="lead">{editing ? `Saving creates version ${existing.version + 1}. Earlier versions are kept and can be compared or restored.` : 'Only the title is required. Save it as a draft and fill in the rest as the work goes on.'}</p></div></header>
      <form className="nb-form" onSubmit={(e) => { e.preventDefault(); save(); }} noValidate>
        <div className="nb-form-main">
          {SECTIONS.map(([title, fields]) => (
            <section className="panel" key={title}><h2>{title}</h2>
              {title === 'Basics' && <div className="nb-field"><label>Experiment ID</label><p className="nb-id">{editing ? existing.code : 'Assigned automatically when you save (EXP-year-number)'}</p></div>}
              <div className="nb-grid">{fields.map(([k, label, type, o]) => input(k, label, type, o))}</div>
            </section>
          ))}
        </div>
        <aside className="nb-form-side">
          <section className="panel">
            <h2>Status and dates</h2>
            {editing && <div className="nb-field"><label htmlFor="nb-status">Status</label><select id="nb-status" value={f.status} onChange={set('status')}>{STATUSES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>}
            <div className={`nb-field ${errors.startDate ? 'has-error' : ''}`}><label htmlFor="nb-start">Start date</label><input id="nb-start" type="date" value={f.startDate} onChange={set('startDate')} aria-invalid={!!errors.startDate} />{errors.startDate && <span className="nb-err" role="alert">{errors.startDate}</span>}</div>
            <div className={`nb-field ${errors.endDate ? 'has-error' : ''}`}><label htmlFor="nb-end">End date</label><input id="nb-end" type="date" value={f.endDate} min={f.startDate || undefined} onChange={set('endDate')} aria-invalid={!!errors.endDate} aria-describedby={errors.endDate ? 'nb-end-err' : undefined} />{errors.endDate && <span className="nb-err" id="nb-end-err" role="alert"><Icon name="alert" size={13} />{errors.endDate}</span>}</div>
          </section>
          <section className="panel">
            <h2>Organisation</h2>
            <div className={`nb-field ${errors.project ? 'has-error' : ''}`}><label htmlFor="nb-project">Associated research project</label>
              {editing && existing.myRole !== 'owner' ? <p className="muted small">{existing.project?.title || 'None'} (only the owner can change it)</p>
                : <select id="nb-project" value={f.project} onChange={set('project')}><option value="">None</option>{(projects || []).map((p) => <option key={p._id} value={p._id}>{p.title}</option>)}</select>}
              {errors.project && <span className="nb-err" role="alert">{errors.project}</span>}
            </div>
            <div className="nb-field"><label>Tags</label><TagInput value={f.tags} onChange={(tags) => setF({ ...f, tags })} suggestions={summary?.tags || []} placeholder="Add a tag and press Enter" />{errors.tags && <span className="nb-err" role="alert">{errors.tags}</span>}</div>
          </section>
          {!editing && (
            <section className="panel">
              <h2>Collaborators</h2>
              <p className="muted small">Your connections and research team members. Editors can change the experiment and add records; viewers can only read.</p>
              {!people ? <div className="page-loading">Loading…</div> : people.length ? (
                <ul className="nb-pick">{people.map((u) => (
                  <li key={u._id}><Avatar user={u} size={28} /><span><strong>{u.name}</strong><small>{u.via}</small></span>
                    <select value={collab[u._id] || ''} onChange={(e) => setCollab((c) => { const n = { ...c }; if (e.target.value) n[u._id] = e.target.value; else delete n[u._id]; return n; })} aria-label={`Access for ${u.name}`}>
                      <option value="">No access</option><option value="viewer">Viewer</option><option value="editor">Editor</option>
                    </select></li>
                ))}</ul>
              ) : <p className="muted small">Connect with researchers or join a team to share experiments.</p>}
            </section>
          )}
          <div className="nb-actions">
            {editing ? <button className="btn primary block" disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</button> : (
              <>
                <button type="button" className="btn block" disabled={busy} onClick={() => save('draft')}><Icon name="edit" size={16} />Save as draft</button>
                <button type="button" className="btn primary block" disabled={busy} onClick={() => save('active')}><Icon name="flask" size={16} />Save as active</button>
              </>
            )}
          </div>
        </aside>
      </form>
    </div>
  );
}

// Experiment details
const TABS = [['overview', 'Overview', 'home'], ['objectives', 'Objectives & hypothesis', 'target'], ['materials', 'Materials & procedures', 'list'], ['logbook', 'Daily logbook', 'book'], ['results', 'Observations & results', 'chart'], ['attachments', 'Attachments', 'paperclip'], ['versions', 'Version history', 'history'], ['collaborators', 'Collaborators', 'users']];

function ExperimentDetail({ id, tab }) {
  const [x, reload, , setX] = useLoad(() => api(`/lab/experiments/${id}`).catch((e) => { if (e.status !== 404) toastError(e); return false; }), [id]);
  if (x === null) return <div className="page-loading">Loading experiment…</div>;
  if (!x) return <div className="page"><a className="back-link" href="#/notebook"><Icon name="arrowLeft" size={16} />Lab Notebook</a><Empty title="Experiment not found" text="It may have been deleted, or it was not shared with you." /></div>;
  const canEdit = x.myRole === 'owner' || x.myRole === 'editor';
  const setTab = (t) => go(`/notebook/${id}/${t}`);
  const pin = async () => { try { const r = await api(`/lab/experiments/${id}/pin`, { method: 'POST' }); setX({ ...x, pinned: r.pinned }); toast(r.pinned ? 'Pinned' : 'Unpinned'); } catch (e) { toastError(e); } };
  const setStatus = async (status) => {
    try { setX(await api(`/lab/experiments/${id}`, { method: 'PUT', body: { status, baseVersion: x.version } })); toast(`Status: ${STATUS[status]}`); } catch (e) { toastError(e); reload(); }
  };
  const remove = async () => {
    if (!(await confirmAction(`${x.code} "${x.title}" is deleted with its daily records, files, version history and activity. Collaborators lose access. This cannot be undone.`, { title: 'Delete experiment?', confirmLabel: 'Delete experiment', danger: true, icon: 'trash' }))) return;
    try { await api(`/lab/experiments/${id}`, { method: 'DELETE' }); toast('Experiment deleted'); go('/notebook'); } catch (e) { toastError(e); }
  };
  const exportPdf = () => { toast('Preparing the PDF report…'); downloadAuthed(`/lab/experiments/${id}/report.pdf?tz=${new Date().getTimezoneOffset()}`, `${x.code}-report.pdf`); };
  return (
    <div className="page nb-page">
      <a className="back-link" href="#/notebook"><Icon name="arrowLeft" size={16} />Lab Notebook</a>
      <header className={`nb-hero nbs-${x.status}`}>
        <div className="nb-hero-main">
          <p className="nb-hero-meta"><span className="nb-code">{x.code}</span><StatusBadge status={x.status} /><span className="chip quiet">{ROLE[x.myRole]}</span>{x.category && <span className="chip quiet">{x.category}</span>}<span className="muted small">Version {x.version}</span></p>
          <h1>{x.title}</h1>
          <p className="muted small">{x.startDate ? `${fmtDate(x.startDate)}${x.endDate ? ` – ${fmtDate(x.endDate)}` : ' – ongoing'}` : 'No dates set'} · owner {x.owner.name}{x.lastEditedBy ? ` · last edited by ${x.lastEditedBy.name}, ${fmtDateTime(x.updatedAt)}` : ''}</p>
        </div>
        <div className="nb-hero-actions">
          {canEdit && <label className="nb-status-pick">Status <select value={x.status} onChange={(e) => setStatus(e.target.value)} aria-label="Change status">{STATUSES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>}
          <button type="button" className={`btn ${x.pinned ? 'pinned' : ''}`} onClick={pin} aria-pressed={x.pinned}><Icon name="pin" size={16} />{x.pinned ? 'Pinned' : 'Pin'}</button>
          <button type="button" className="btn" onClick={exportPdf}><Icon name="download" size={16} />Export PDF</button>
          {canEdit && <a className="btn primary" href={`#/notebook/${id}/edit`}><Icon name="edit" size={16} />Edit</a>}
          {x.myRole === 'owner' && <button type="button" className="icon-btn danger-text" onClick={remove} aria-label="Delete experiment" title="Delete experiment"><Icon name="trash" size={17} /></button>}
        </div>
      </header>
      <nav className="nb-tabs" role="tablist" aria-label="Experiment sections">
        {TABS.map(([k, l, i]) => <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'active' : ''} onClick={() => setTab(k)}><Icon name={i} size={15} />{l}{k === 'logbook' && x.entries ? <small>{x.entries}</small> : k === 'attachments' && x.attachments ? <small>{x.attachments}</small> : k === 'versions' ? <small>{x.version}</small> : null}</button>)}
      </nav>
      <div className="nb-tab-body" key={tab}>
        {tab === 'overview' && <Overview x={x} setTab={setTab} />}
        {tab === 'objectives' && <TextSection x={x} fields={[['objective', 'Objective'], ['researchQuestion', 'Research question'], ['hypothesis', 'Hypothesis'], ['description', 'Description']]} canEdit={canEdit} />}
        {tab === 'materials' && <TextSection x={x} fields={[['materials', 'Materials and equipment'], ['procedure', 'Experimental procedure']]} canEdit={canEdit} />}
        {tab === 'logbook' && <Logbook x={x} canEdit={canEdit} onChanged={reload} />}
        {tab === 'results' && <TextSection x={x} fields={[['expectedResults', 'Expected results'], ['observations', 'Actual observations'], ['results', 'Results and findings'], ['conclusion', 'Conclusion'], ['challenges', 'Challenges and limitations']]} canEdit={canEdit} />}
        {tab === 'attachments' && <Attachments x={x} canEdit={canEdit} onChanged={reload} />}
        {tab === 'versions' && <Versions x={x} canEdit={canEdit} onRestored={(n) => { setX(n); }} />}
        {tab === 'collaborators' && <Collaborators x={x} onChanged={reload} />}
        {!TABS.some(([k]) => k === tab) && tab !== 'edit' && <Empty title="Unknown section" action={<button className="btn" onClick={() => setTab('overview')}>Overview</button>} />}
      </div>
    </div>
  );
}

function Overview({ x, setTab }) {
  const [activity] = useLoad(() => api(`/lab/experiments/${x._id}/activity`), [x._id, x.version]);
  const days = x.startDate ? Math.max(0, Math.round(((x.endDate ? new Date(x.endDate) : new Date()) - new Date(x.startDate)) / 86400000)) : null;
  return (
    <div className="nb-overview">
      <div className="nb-facts">
        {[['Daily records', x.entries, 'book', 'logbook'], ['Attachments', x.attachments, 'paperclip', 'attachments'], ['Versions', x.version, 'history', 'versions'], ['Collaborators', x.collaborators.length, 'users', 'collaborators']].map(([l, n, i, t]) => (
          <button type="button" key={l} className="nb-fact" onClick={() => setTab(t)}><Icon name={i} size={18} /><strong>{n}</strong><span>{l}</span></button>
        ))}
      </div>
      <div className="grid-2">
        <section className="panel">
          <h2>Summary</h2>
          <dl className="about-list compact">
            <dt>Experiment ID</dt><dd className="nb-code">{x.code}</dd>
            <dt>Status</dt><dd><StatusBadge status={x.status} /></dd>
            <dt>Category</dt><dd>{x.category || '—'}</dd>
            <dt>Research project</dt><dd>{x.project ? <a href={`#/progress/${x.project._id}`}>{x.project.title}</a> : '—'}</dd>
            <dt>Start date</dt><dd>{x.startDate ? fmtDate(x.startDate) : '—'}</dd>
            <dt>End date</dt><dd>{x.endDate ? fmtDate(x.endDate) : '—'}</dd>
            {days !== null && <><dt>Duration</dt><dd>{days} day{days === 1 ? '' : 's'}{x.endDate ? '' : ' so far'}</dd></>}
            <dt>Last daily record</dt><dd>{x.lastEntryAt ? fmtDateTime(x.lastEntryAt) : '—'}</dd>
            <dt>Created</dt><dd>{fmtDateTime(x.createdAt)}</dd>
            <dt>Tags</dt><dd>{x.tags.length ? <span className="chips">{x.tags.map((t) => <span key={t} className="chip quiet">{t}</span>)}</span> : '—'}</dd>
          </dl>
          {x.description && <><h3 className="mt">Description</h3><p className="pre-wrap">{x.description}</p></>}
          {x.objective && <><h3 className="mt">Objective</h3><p className="pre-wrap">{x.objective}</p></>}
        </section>
        <section className="panel">
          <h2>Activity history</h2>
          {!activity ? <div className="page-loading">Loading…</div> : activity.length ? <ActivityList items={activity.slice(0, 15)} /> : <p className="muted">No activity yet.</p>}
        </section>
      </div>
    </div>
  );
}

function TextSection({ x, fields, canEdit }) {
  return (
    <div className="nb-text">
      {fields.map(([k, l]) => (
        <section key={k} className={`panel ${x[k] ? '' : 'is-empty'}`}>
          <h2>{l}</h2>
          {x[k] ? <p className="pre-wrap">{x[k]}</p> : <p className="muted">Not recorded yet.{canEdit && <> <a href={`#/notebook/${x._id}/edit`}>Add it</a></>}</p>}
        </section>
      ))}
    </div>
  );
}

// Daily logbook
const ENTRY_PARTS = [['objective', "Today's objective", 2], ['procedure', 'Procedure performed', 3], ['observations', 'Observations', 3], ['measurements', 'Measurements and results', 3], ['unexpected', 'Unexpected findings', 2], ['challenges', 'Challenges', 2], ['nextSteps', 'Conclusions and next steps', 2]];

function Logbook({ x, canEdit, onChanged }) {
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [order, setOrder] = useState('desc');
  const [editing, setEditing] = useState(null);
  useEffect(() => { const t = setTimeout(() => setQuery(q), 300); return () => clearTimeout(t); }, [q]);
  const qs = new URLSearchParams(Object.entries({ q: query, from, to, order }).filter(([, v]) => v)).toString();
  const [list, reload] = useLoad(() => api(`/lab/experiments/${x._id}/entries?${qs}`), [x._id, qs]);
  const remove = async (e) => {
    if (!(await confirmAction(`The record of ${fmtDateTime(e.entryDate)} is deleted. Its files stay in Attachments.`, { title: 'Delete daily record?', confirmLabel: 'Delete', danger: true, icon: 'trash' }))) return;
    try { await api(`/lab/experiments/${x._id}/entries/${e._id}`, { method: 'DELETE' }); toast('Record deleted'); reload(); onChanged(); } catch (err) { toastError(err); }
  };
  return (
    <section>
      <div className="nb-toolbar">
        <div className="search-bar nb-search"><Icon name="search" size={16} /><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search the records" aria-label="Search daily records" /></div>
        <label className="nb-date">From <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="nb-date">To <input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <select value={order} onChange={(e) => setOrder(e.target.value)} aria-label="Order"><option value="desc">Newest first</option><option value="asc">Oldest first (chronological)</option></select>
        {canEdit && <button type="button" className="btn primary" onClick={() => setEditing({})}><Icon name="plus" size={16} />New daily record</button>}
      </div>
      {!list ? <div className="page-loading">Loading records…</div> : !list.length ? <Empty title={q || from || to ? 'No records match' : 'No daily records yet'} text={canEdit ? 'Record what you did today: objective, procedure, observations, measurements and next steps.' : 'The owner and editors add daily records here.'} />
        : (
          <ol className="nb-timeline">
            {list.map((e) => (
              <li key={e._id} className="nb-entry">
                <span className="nb-entry-dot" aria-hidden="true" />
                <article className="panel">
                  <header>
                    <div><time dateTime={e.entryDate}>{new Date(e.entryDate).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</time>{e.title && <h3>{e.title}</h3>}</div>
                    <div className="btn-row tight">
                      {canEdit && <button type="button" className="btn small ghost" onClick={() => setEditing(e)}><Icon name="edit" size={14} />Edit</button>}
                      {(x.myRole === 'owner' || (canEdit && e.author._id === x.meId)) && <button type="button" className="icon-btn tiny" onClick={() => remove(e)} aria-label="Delete record"><Icon name="trash" size={14} /></button>}
                    </div>
                  </header>
                  <dl className="nb-entry-parts">{ENTRY_PARTS.filter(([k]) => e[k]).map(([k, l]) => <React.Fragment key={k}><dt>{l}</dt><dd className="pre-wrap">{e[k]}</dd></React.Fragment>)}</dl>
                  <EntryFiles x={x} entry={e} canEdit={canEdit} onChanged={() => { reload(); onChanged(); }} />
                  <footer className="muted small"><Avatar user={e.author} size={20} />Recorded by {e.author.name} · created {fmtDateTime(e.createdAt)}{e.updatedAt !== e.createdAt && <> · last updated {fmtDateTime(e.updatedAt)}{e.lastEditedBy && e.lastEditedBy._id !== e.author._id ? ` by ${e.lastEditedBy.name}` : ''}</>}</footer>
                </article>
              </li>
            ))}
          </ol>
        )}
      {editing && <EntryForm x={x} entry={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); onChanged(); }} />}
    </section>
  );
}

function EntryForm({ x, entry, onClose, onSaved }) {
  const editing = !!entry._id;
  const [f, setF] = useState(() => ({ entryDate: toLocalInput(entry.entryDate), title: entry.title || '', ...Object.fromEntries(ENTRY_PARTS.map(([k]) => [k, entry[k] || ''])) }));
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const save = async (e) => {
    e.preventDefault();
    const err = {};
    if (!f.entryDate) err.entryDate = 'Choose the date and time.';
    if (!ENTRY_PARTS.some(([k]) => f[k].trim())) err.observations = 'Write at least one part of the record.';
    setErrors(err);
    if (Object.keys(err).length) return;
    setBusy(true);
    const body = { ...f, entryDate: new Date(f.entryDate).toISOString() };
    try {
      await api(editing ? `/lab/experiments/${x._id}/entries/${entry._id}` : `/lab/experiments/${x._id}/entries`, { method: editing ? 'PUT' : 'POST', body });
      toast(editing ? 'Record updated' : 'Daily record saved');
      onSaved();
    } catch (er) { if (er.data?.fields) setErrors(er.data.fields); toastError(er); } finally { setBusy(false); }
  };
  return (
    <Modal title={editing ? 'Edit daily record' : 'New daily record'} onClose={onClose} wide>
      <form className="nb-entry-form" onSubmit={save} noValidate>
        <div className="grid-2 tight">
          <Field label="Date and time" error={errors.entryDate}><input type="datetime-local" value={f.entryDate} onChange={(e) => setF({ ...f, entryDate: e.target.value })} aria-invalid={!!errors.entryDate} required /></Field>
          <Field label="Short title (optional)"><input value={f.title} maxLength={200} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="e.g. Day 5, second sampling" /></Field>
        </div>
        {ENTRY_PARTS.map(([k, l, rows]) => <Field key={k} label={l} error={errors[k]}><textarea rows={rows} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} aria-invalid={!!errors[k]} /></Field>)}
        <p className="muted small">Author and the created / updated times are recorded automatically. Files for this record can be attached after saving.</p>
        <div className="btn-row end"><button type="button" className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy}>{busy ? 'Saving…' : editing ? 'Save changes' : 'Save record'}</button></div>
      </form>
    </Modal>
  );
}

// Attachments
function pickFiles(list) {
  const ok = [], problems = [];
  for (const f of list) {
    if (!LAB_EXTS.includes(extOf(f.name))) problems.push(`${f.name}: this file type is not supported`);
    else if (f.size > MAX_FILE) problems.push(`${f.name}: larger than 10 MB`);
    else if (ok.length >= 5) problems.push(`${f.name}: up to 5 files at a time`);
    else ok.push(f);
  }
  if (problems.length) toast(problems.join('. '), 'warn');
  return ok;
}

async function uploadTo(x, files, entryId, setProgress) {
  const form = new FormData();
  files.forEach((f) => form.append('files', f));
  if (entryId) form.append('entry', entryId);
  setProgress(0);
  try { const r = await apiUpload(`/lab/experiments/${x._id}/attachments`, form, { onProgress: setProgress }); toast(`${r.length} file${r.length > 1 ? 's' : ''} attached`); return true; }
  catch (e) { toastError(e); return false; } finally { setProgress(null); }
}

function EntryFiles({ x, entry, canEdit, onChanged }) {
  const [list, reload] = useLoad(() => (entry.attachments ? api(`/lab/experiments/${x._id}/attachments?entry=${entry._id}`) : Promise.resolve([])), [entry._id, entry.attachments]);
  const [progress, setProgress] = useState(null);
  const ref = useRef(null);
  const add = async (files) => { const okFiles = pickFiles(files); if (okFiles.length && (await uploadTo(x, okFiles, entry._id, setProgress))) { reload(); onChanged(); } };
  if (!canEdit && !list?.length) return null;
  return (
    <div className="nb-entry-files">
      {list?.length > 0 && <div className="nb-file-chips">{list.map((a) => <FileChipLab key={a._id} a={a} x={x} onDeleted={() => { reload(); onChanged(); }} compact />)}</div>}
      {canEdit && <><button type="button" className="btn small ghost" onClick={() => ref.current.click()} disabled={progress !== null}><Icon name="paperclip" size={14} />{progress !== null ? `Uploading… ${progress}%` : 'Attach files to this record'}</button>
        <input ref={ref} type="file" multiple hidden accept={LAB_EXTS.map((e) => `.${e}`).join(',')} onChange={(e) => { add([...e.target.files]); e.target.value = ''; }} /></>}
    </div>
  );
}

function Thumb({ a, onOpen }) {
  const [url, failed] = useBlobUrl(a.image ? `/lab/attachments/${a._id}?inline=1` : null);
  if (!a.image) return <span className={`file-ext ext-${a.ext}`}>{(a.ext || 'file').toUpperCase()}</span>;
  return <button type="button" className="nb-thumb" onClick={onOpen} aria-label={`Preview ${a.name}`}>{url ? <img src={url} alt={a.name} /> : <span>{failed ? '!' : '…'}</span>}</button>;
}

function FileChipLab({ a, x, onDeleted, compact }) {
  const [preview, setPreview] = useState(false);
  const canDelete = x.myRole === 'owner' || (x.myRole === 'editor' && a.uploader._id === x.meId);
  const del = async () => {
    if (!(await confirmAction(`"${a.name}" is deleted for everyone who can see this experiment.`, { title: 'Delete file?', confirmLabel: 'Delete', danger: true, icon: 'trash' }))) return;
    try { await api(`/lab/attachments/${a._id}`, { method: 'DELETE' }); toast('File deleted'); onDeleted(); } catch (e) { toastError(e); }
  };
  return (
    <div className={`file-chip nb-file ${compact ? 'compact' : ''}`}>
      <Thumb a={a} onOpen={() => setPreview(true)} />
      <span className="file-chip-main"><strong title={a.name}>{a.name}</strong><small>{(a.ext || '').toUpperCase()} · {fmtBytes(a.size)} · {fmtDate(a.createdAt)} · {a.uploader.name}</small></span>
      <button type="button" className="icon-btn" onClick={() => downloadAuthed(`/lab/attachments/${a._id}`, a.name)} aria-label={`Download ${a.name}`} title="Download"><Icon name="download" size={16} /></button>
      {canDelete && <button type="button" className="icon-btn" onClick={del} aria-label={`Delete ${a.name}`} title="Delete"><Icon name="trash" size={16} /></button>}
      {preview && <ImagePreview a={a} onClose={() => setPreview(false)} />}
    </div>
  );
}

function ImagePreview({ a, onClose }) {
  const [url] = useBlobUrl(`/lab/attachments/${a._id}?inline=1`);
  return (
    <Modal title={a.name} onClose={onClose} wide>
      <div className="image-viewer">{url && <img src={url} alt={a.name} />}</div>
      <div className="btn-row end"><span className="muted small">{fmtBytes(a.size)} · uploaded by {a.uploader.name}, {fmtDateTime(a.createdAt)}</span><button className="btn primary" onClick={() => downloadAuthed(`/lab/attachments/${a._id}`, a.name)}><Icon name="download" size={16} />Download</button></div>
    </Modal>
  );
}

function Attachments({ x, canEdit, onChanged }) {
  const [list, reload] = useLoad(() => api(`/lab/experiments/${x._id}/attachments`), [x._id]);
  const [entries] = useLoad(() => api(`/lab/experiments/${x._id}/entries?order=asc`), [x._id]);
  const [progress, setProgress] = useState(null);
  const [type, setType] = useState('');
  const [drag, setDrag] = useState(false);
  const ref = useRef(null);
  const add = async (files) => { const okFiles = pickFiles(files); if (okFiles.length && (await uploadTo(x, okFiles, null, setProgress))) { reload(); onChanged(); } };
  const entryName = useMemo(() => new Map((entries || []).map((e) => [e._id, `${fmtDate(e.entryDate)}${e.title ? ` · ${e.title}` : ''}`])), [entries]);
  const kind = (a) => (a.image ? 'image' : ['xls', 'xlsx', 'csv'].includes(a.ext) ? 'data' : ['pdf', 'doc', 'docx', 'txt', 'ppt', 'pptx'].includes(a.ext) ? 'document' : 'other');
  const shown = (list || []).filter((a) => !type || kind(a) === type);
  return (
    <section>
      {canEdit && (
        <label className={`dropzone nb-drop ${drag ? 'drag' : ''}`} onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={(e) => { e.preventDefault(); setDrag(false); add([...e.dataTransfer.files]); }}>
          <Icon name="upload" size={24} /><strong>{progress !== null ? `Uploading… ${progress}%` : 'Drop files here or choose files'}</strong>
          <small>Images (JPG, PNG, WEBP), PDF, Word, Excel, CSV, TXT, PowerPoint, ZIP · up to 10 MB each, 5 at a time. Files are checked and stored privately.</small>
          <input ref={ref} type="file" multiple hidden accept={LAB_EXTS.map((e) => `.${e}`).join(',')} onChange={(e) => { add([...e.target.files]); e.target.value = ''; }} />
        </label>
      )}
      <div className="nb-toolbar">
        <select value={type} onChange={(e) => setType(e.target.value)} aria-label="File type"><option value="">All files ({list?.length || 0})</option><option value="image">Images</option><option value="document">Documents</option><option value="data">Spreadsheets and data</option><option value="other">Other</option></select>
      </div>
      {!list ? <div className="page-loading">Loading files…</div> : shown.length ? (
        <div className="table-wrap">
          <table className="table nb-files">
            <thead><tr><th>File</th><th>Type</th><th>Size</th><th>Uploaded</th><th>By</th><th>Daily record</th><th /></tr></thead>
            <tbody>{shown.map((a) => <AttachmentRow key={a._id} a={a} x={x} record={a.entry ? entryName.get(a.entry) || 'Record' : '—'} onDeleted={() => { reload(); onChanged(); }} />)}</tbody>
          </table>
        </div>
      ) : <Empty title="No files" text={canEdit ? 'Attach images, documents and datasets to this experiment or to a daily record.' : 'No files have been attached yet.'} />}
    </section>
  );
}

function AttachmentRow({ a, x, record, onDeleted }) {
  const [preview, setPreview] = useState(false);
  const canDelete = x.myRole === 'owner' || (x.myRole === 'editor' && a.uploader._id === x.meId);
  const del = async () => {
    if (!(await confirmAction(`"${a.name}" is deleted for everyone who can see this experiment.`, { title: 'Delete file?', confirmLabel: 'Delete', danger: true, icon: 'trash' }))) return;
    try { await api(`/lab/attachments/${a._id}`, { method: 'DELETE' }); toast('File deleted'); onDeleted(); } catch (e) { toastError(e); }
  };
  return (
    <tr>
      <td><span className="nb-file-cell"><Thumb a={a} onOpen={() => setPreview(true)} /><span className="strong">{a.name}</span></span></td>
      <td>{(a.ext || '').toUpperCase()}</td><td>{fmtBytes(a.size)}</td><td className="small">{fmtDateTime(a.createdAt)}</td><td>{a.uploader.name}</td><td className="small">{record}</td>
      <td className="nb-row-actions">
        <button type="button" className="icon-btn" onClick={() => downloadAuthed(`/lab/attachments/${a._id}`, a.name)} aria-label={`Download ${a.name}`} title="Download"><Icon name="download" size={16} /></button>
        {canDelete && <button type="button" className="icon-btn" onClick={del} aria-label={`Delete ${a.name}`} title="Delete"><Icon name="trash" size={16} /></button>}
        {preview && <ImagePreview a={a} onClose={() => setPreview(false)} />}
      </td>
    </tr>
  );
}

// Version history
const FIELD_LABEL = { title: 'Title', category: 'Category', objective: 'Objective', researchQuestion: 'Research question', hypothesis: 'Hypothesis', description: 'Description', materials: 'Materials and equipment', procedure: 'Procedure', expectedResults: 'Expected results', observations: 'Observations', results: 'Results and findings', conclusion: 'Conclusion', challenges: 'Challenges and limitations', project: 'Research project', startDate: 'Start date', endDate: 'End date', status: 'Status', tags: 'Tags' };

export const show = (snap, k) => {
  const v = snap[k];
  if (k === 'project') return snap.projectTitle || '';
  if (k === 'status') return STATUS[v] || v;
  if (k === 'tags') return (v || []).join(', ');
  if (k.endsWith('Date')) return v ? fmtDate(v) : '';
  return v || '';
};

// Word-level diff (LCS); very long texts are compared as a whole
function wordDiff(a, b) {
  const A = a.split(/(\s+)/), B = b.split(/(\s+)/);
  if (A.length * B.length > 2_000_000) return [{ t: 'del', s: a }, { t: 'add', s: b }];
  const dp = Array.from({ length: A.length + 1 }, () => new Uint32Array(B.length + 1));
  for (let i = A.length - 1; i >= 0; i--) for (let j = B.length - 1; j >= 0; j--) dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out = [];
  let i = 0, j = 0;
  const push = (t, s) => { if (out.length && out.at(-1).t === t) out.at(-1).s += s; else out.push({ t, s }); };
  while (i < A.length && j < B.length) {
    if (A[i] === B[j]) { push('same', A[i]); i++; j++; } else if (dp[i + 1][j] >= dp[i][j + 1]) push('del', A[i++]); else push('add', B[j++]);
  }
  while (i < A.length) push('del', A[i++]);
  while (j < B.length) push('add', B[j++]);
  return out;
}

function Versions({ x, canEdit, onRestored }) {
  const [list, reload] = useLoad(() => api(`/lab/experiments/${x._id}/versions`), [x._id, x.version]);
  const [pair, setPair] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (list?.length > 1 && !pair) setPair([list[1].version, list[0].version]); }, [list]); // eslint-disable-line react-hooks/exhaustive-deps
  const restore = async (v) => {
    if (!(await confirmAction(`The experiment's fields are set back to version ${v.version} (${fmtDateTime(v.createdAt)}). This is saved as a new version ${x.version + 1}; nothing in the history is removed.`, { title: `Restore version ${v.version}?`, confirmLabel: 'Restore', icon: 'history' }))) return;
    setBusy(true);
    try { const n = await api(`/lab/experiments/${x._id}/versions/${v.version}/restore`, { method: 'POST' }); toast(`Version ${v.version} restored as version ${n.version}`); onRestored(n); reload(); } catch (e) { toastError(e); } finally { setBusy(false); }
  };
  if (!list) return <div className="page-loading">Loading versions…</div>;
  const byV = new Map(list.map((v) => [v.version, v]));
  const older = pair && byV.get(Math.min(...pair)), newer = pair && byV.get(Math.max(...pair));
  const changedKeys = older && newer ? Object.keys(FIELD_LABEL).filter((k) => show(older.snapshot, k) !== show(newer.snapshot, k)) : [];
  return (
    <div className="nb-versions">
      <section className="panel">
        <h2>All versions</h2>
        <p className="muted small">Every saved change is kept permanently. Choose two versions to compare them.</p>
        <ol className="nb-vlist">
          {list.map((v) => (
            <li key={v.version} className={v.version === x.version ? 'current' : ''}>
              <span className="nb-vnum">v{v.version}</span>
              <div className="nb-vmain">
                <p><strong>{v.action === 'created' ? 'Created' : v.action === 'restored' ? `Restored from v${v.restoredFrom}` : 'Edited'}</strong> by {v.editedBy.name} · {fmtDateTime(v.createdAt)}{v.version === x.version && <span className="badge ok">Current</span>}</p>
                {v.changed?.length > 0 && <p className="muted small">Changed: {v.changed.map((k) => FIELD_LABEL[k] || k).join(', ')}</p>}
              </div>
              <div className="btn-row tight">
                <label className="nb-cmp"><input type="checkbox" checked={!!pair?.includes(v.version)} onChange={(e) => setPair((p) => { const cur = (p || []).filter((n) => n !== v.version); return e.target.checked ? [...cur.slice(-1), v.version] : cur; })} />Compare</label>
                {canEdit && v.version !== x.version && <button type="button" className="btn small" onClick={() => restore(v)} disabled={busy}><Icon name="history" size={14} />Restore</button>}
              </div>
            </li>
          ))}
        </ol>
      </section>
      <section className="panel">
        <h2>{older && newer && older !== newer ? `Compare v${older.version} → v${newer.version}` : 'Compare versions'}</h2>
        {!(older && newer) || older === newer ? <p className="muted">Tick two versions to compare.</p> : !changedKeys.length ? <p className="muted">These versions have the same content.</p> : (
          <div className="nb-diff">
            <p className="muted small"><span className="diff-del">Removed text</span> and <span className="diff-add">added text</span> are marked.</p>
            {changedKeys.map((k) => {
              const a = show(older.snapshot, k), b = show(newer.snapshot, k);
              return (
                <div key={k} className="nb-diff-field">
                  <h3>{FIELD_LABEL[k]}</h3>
                  <p className="pre-wrap">{wordDiff(a, b).map((p, i) => (p.t === 'same' ? <span key={i}>{p.s}</span> : <span key={i} className={p.t === 'add' ? 'diff-add' : 'diff-del'}>{p.s}</span>))}{!a && !b && <span className="muted">empty</span>}</p>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

// Collaborators
function Collaborators({ x, onChanged }) {
  const [data, reload] = useLoad(() => api(`/lab/experiments/${x._id}/collaborators`), [x._id]);
  const isOwner = x.myRole === 'owner';
  const [people] = useLoad(() => (isOwner ? api('/lab/collaborator-candidates') : Promise.resolve([])), [isOwner]);
  const [add, setAdd] = useState({ userId: '', role: 'viewer' });
  const run = async (fn, msg) => { try { await fn(); toast(msg); reload(); onChanged(); } catch (e) { toastError(e); } };
  const addOne = (e) => { e.preventDefault(); if (!add.userId) return; run(() => api(`/lab/experiments/${x._id}/collaborators`, { method: 'POST', body: add }), 'Collaborator added. They were notified.'); setAdd({ userId: '', role: 'viewer' }); };
  const remove = async (c, leaving) => {
    if (!(await confirmAction(leaving ? 'You lose access to this experiment.' : `${c.name} loses access to this experiment. Their records and files stay.`, { title: leaving ? 'Leave this experiment?' : `Remove ${c.name}?`, confirmLabel: leaving ? 'Leave' : 'Remove', danger: true, icon: 'users' }))) return;
    try { await api(`/lab/experiments/${x._id}/collaborators/${c._id}`, { method: 'DELETE' }); toast(leaving ? 'You left the experiment' : 'Collaborator removed'); if (leaving) go('/notebook'); else { reload(); onChanged(); } } catch (e) { toastError(e); }
  };
  if (!data) return <div className="page-loading">Loading…</div>;
  const candidates = (people || []).filter((p) => !data.collaborators.some((c) => c._id === p._id));
  return (
    <div className="grid-2">
      <section className="panel">
        <h2>People with access</h2>
        <ul className="nb-people-list">
          {[data.owner, ...data.collaborators].map((c) => (
            <li key={c._id}>
              <Avatar user={c} size={40} />
              <div><strong>{c.name}</strong><small className="muted">{[c.headline, c.institution].filter(Boolean).join(' · ') || ''}</small>
                <small className="muted">{c.access === 'owner' ? 'Owner' : `Added ${fmtDate(c.addedAt)}${c.addedBy ? ` by ${c.addedBy}` : ''}`} · {c.contributions} action{c.contributions === 1 ? '' : 's'} recorded</small></div>
              {isOwner && c.access !== 'owner' ? (
                <span className="btn-row tight">
                  <select value={c.access} onChange={(e) => run(() => api(`/lab/experiments/${x._id}/collaborators`, { method: 'POST', body: { userId: c._id, role: e.target.value } }), `${c.name} is now ${ROLE[e.target.value].toLowerCase()}`)} aria-label={`Access for ${c.name}`}><option value="editor">Editor</option><option value="viewer">Viewer</option></select>
                  <button type="button" className="icon-btn" onClick={() => remove(c)} aria-label={`Remove ${c.name}`}><Icon name="trash" size={15} /></button>
                </span>
              ) : <span className={`nb-role r-${c.access}`}>{ROLE[c.access]}</span>}
            </li>
          ))}
        </ul>
        {!isOwner && <button type="button" className="btn ghost danger-text" onClick={() => remove({ _id: x.meId }, true)}>Leave this experiment</button>}
      </section>
      <section className="panel">
        <h2>Permissions</h2>
        <ul className="nb-perms">
          <li><span className="nb-role r-owner">Owner</span>Full control: edit, change status, restore versions, manage collaborators, delete.</li>
          <li><span className="nb-role r-editor">Editor</span>Edit the experiment, add and edit daily records, upload files, restore versions.</li>
          <li><span className="nb-role r-viewer">Viewer</span>Read the experiment, records and files, and export the PDF report.</li>
        </ul>
        {isOwner && (
          <form className="nb-add-collab" onSubmit={addOne}>
            <h3>Add a collaborator</h3>
            {candidates.length ? (
              <>
                <Field label="Person"><select value={add.userId} onChange={(e) => setAdd({ ...add, userId: e.target.value })}><option value="">Choose a connection or team member…</option>{candidates.map((p) => <option key={p._id} value={p._id}>{p.name} ({p.via})</option>)}</select></Field>
                <Field label="Access"><select value={add.role} onChange={(e) => setAdd({ ...add, role: e.target.value })}><option value="viewer">Viewer</option><option value="editor">Editor</option></select></Field>
                <button className="btn primary" disabled={!add.userId}><Icon name="userPlus" size={16} />Add</button>
              </>
            ) : <p className="muted small">Everyone you can share with is already here. Experiments can be shared with accepted connections and members of your research teams.</p>}
          </form>
        )}
      </section>
    </div>
  );
}

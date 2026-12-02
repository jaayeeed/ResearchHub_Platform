import React, { useState, useEffect } from 'react';
import { api, apiUpload, Avatar, BackButton, confirmAction, downloadAuthed, Empty, extOf, Field, fmtBytes, fmtDate, fmtDateTime, Icon, Modal, toast, toastError, useBlobUrl, useLoad } from '../components/ui.jsx';

export const REPORT_CATEGORY = {
  bug: ['Bug report', 'Something does not work as it should'],
  technical: ['Technical issue', 'Sign-in, uploads, speed or other problems'],
  user: ['Report a user', 'Spam, harassment or misuse by a member'],
  feature: ['Feature request', 'An idea that would make Research Hub better'],
  feedback: ['General feedback', 'Anything else you want to tell us'],
};

export const REPORT_STATUS = { pending: ['Pending', 'warn'], 'in-review': ['In review', 'info'], resolved: ['Resolved', 'ok'], rejected: ['Rejected', 'danger'] };

const HISTORY_STATUS = { ...REPORT_STATUS, archived: ['Archived', ''], restored: ['Restored', 'info'] };

const StatusBadge = ({ status }) => <span className={`badge ${HISTORY_STATUS[status]?.[1] || ''}`}>{HISTORY_STATUS[status]?.[0] || status}</span>;

// Unreviewed reports are deleted; reviewed ones are only removed from the reporter's list
async function deleteMyReport(r) {
  const permanent = r.deleteMode === 'permanent';
  const ok = await confirmAction(permanent
    ? 'Nobody has reviewed this report yet, so it is deleted permanently, with its attachment.'
    : 'This report was already reviewed or answered. It is removed from your list, but the administrators keep their record and response.',
  { title: `Delete "${r.subject}"?`, confirmLabel: permanent ? 'Delete permanently' : 'Remove from my list', danger: true, icon: 'trash' });
  if (!ok) return false;
  try {
    await api(`/reports/${r._id}`, { method: 'DELETE' });
    toast(permanent ? 'Report deleted' : 'Report removed from your list');
    return true;
  } catch (e) { toastError(e); return false; }
}

const REPORT_EXTS = ['png', 'jpg', 'jpeg', 'webp', 'pdf', 'txt'];

export function FeedbackPage({ sub, go }) {
  if (sub === 'new') return <ReportForm go={go} />;
  if (sub) return <ReportDetail id={sub} />;
  return <MyReports />;
}

function MyReports() {
  const [list, reload] = useLoad(() => api('/reports/mine'));
  return (
    <div className="page">
      <header className="page-head">
        <div><h1>Report & feedback</h1><p className="lead">Tell the administrators about a problem, a member, or an idea. You can follow each report here.</p></div>
        <a className="btn primary" href="#/feedback/new"><Icon name="plus" size={16} />New report</a>
      </header>
      {!list ? <div className="page-loading">Loading…</div> : list.length ? (
        <div className="report-list">
          {list.map((r) => (
            <div key={r._id} className="report-item">
              <a href={`#/feedback/${r._id}`} className="report-row">
                <span className="report-cat">{REPORT_CATEGORY[r.category][0]}</span>
                <strong>{r.subject}</strong>
                <small className="muted">Sent {fmtDate(r.createdAt)}{r.response ? ', answered' : ''}</small>
                <span className="badge-pair">{r.archived && <span className="badge">Archived</span>}<StatusBadge status={r.status} /></span>
              </a>
              <button type="button" className="icon-btn" onClick={async () => { if (await deleteMyReport(r)) reload(); }} aria-label={`Delete report ${r.subject}`} title="Delete"><Icon name="trash" size={16} /></button>
            </div>
          ))}
        </div>
      ) : <Empty title="No reports yet" text="Found a bug or have an idea? Send it to the administrators." action={<a className="btn primary" href="#/feedback/new">New report</a>} />}
    </div>
  );
}

function ReportForm({ go }) {
  const [f, setF] = useState({ category: 'bug', subject: '', description: '', aboutUser: '' });
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [progress, setProgress] = useState(null);
  useEffect(() => () => preview && URL.revokeObjectURL(preview), [preview]);
  const choose = (x) => {
    if (!x) return;
    if (!REPORT_EXTS.includes(extOf(x.name))) return toast('Attach a PNG, JPG, WEBP, PDF or TXT file.', 'warn');
    if (x.size > 5 * 1024 * 1024) return toast('The attachment must be 5 MB or smaller.', 'warn');
    setFile(x);
    setPreview(/^image\//.test(x.type) ? URL.createObjectURL(x) : null);
  };
  const submit = async (e) => {
    e.preventDefault();
    if (f.subject.trim().length < 3) return toast('Write a subject of at least 3 characters.', 'warn');
    if (f.description.trim().length < 10) return toast('Describe it in at least 10 characters.', 'warn');
    const form = new FormData();
    Object.entries(f).forEach(([k, v]) => form.append(k, v));
    if (file) form.append('attachment', file);
    setProgress(0);
    try {
      const r = await apiUpload('/reports', form, { onProgress: setProgress });
      toast('Thank you. Your report was sent to the administrators.');
      go(`feedback/${r._id}`);
    } catch (err) { toastError(err); } finally { setProgress(null); }
  };
  return (
    <div className="page narrow-page">
      <BackButton fallback="feedback" />
      <header className="page-head"><div><h1>New report</h1><p className="lead">Only you and the administrators can see what you send.</p></div></header>
      <form className="panel form-panel" onSubmit={submit}>
        <fieldset className="category-picker">
          <legend className="field-label">Category</legend>
          {Object.entries(REPORT_CATEGORY).map(([k, [label, hint]]) => (
            <label key={k} className={`choice-card ${f.category === k ? 'selected' : ''}`}>
              <input type="radio" name="category" value={k} checked={f.category === k} onChange={() => setF({ ...f, category: k })} />
              <strong>{label}</strong><small>{hint}</small>
            </label>
          ))}
        </fieldset>
        <Field label="Subject"><input value={f.subject} maxLength={150} onChange={(e) => setF({ ...f, subject: e.target.value })} placeholder="A short summary" required /></Field>
        {f.category === 'user' && <Field label="Which member is it about?" hint="Their name or email"><input value={f.aboutUser} maxLength={150} onChange={(e) => setF({ ...f, aboutUser: e.target.value })} /></Field>}
        <Field label="Description" hint={`${f.description.length}/5000`}><textarea rows={6} maxLength={5000} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder="What happened? What did you expect? Steps to repeat it help a lot." required /></Field>
        <div className="attach-field">
          <span className="field-label">Attachment or screenshot (optional)</span>
          {file ? (
            <div className="attach-preview">
              {preview ? <img src={preview} alt="Screenshot preview" /> : <span className={`file-ext ext-${extOf(file.name)}`}>{extOf(file.name).toUpperCase()}</span>}
              <span><strong>{file.name}</strong><small>{fmtBytes(file.size)}</small></span>
              <button type="button" className="btn ghost small" onClick={() => { setFile(null); setPreview(null); }}>Remove</button>
            </div>
          ) : (
            <label className="btn"><Icon name="paperclip" size={16} />Choose a file<input type="file" hidden accept=".png,.jpg,.jpeg,.webp,.pdf,.txt" onChange={(e) => { choose(e.target.files[0]); e.target.value = ''; }} /></label>
          )}
          <small className="muted">PNG, JPG, WEBP, PDF or TXT, up to 5 MB.</small>
        </div>
        {progress !== null && <div className="upload-progress"><span style={{ width: `${progress}%` }} /><small>Sending… {progress}%</small></div>}
        <div className="btn-row end"><a className="btn ghost" href="#/feedback">Cancel</a><button className="btn primary" disabled={progress !== null}><Icon name="send" size={16} />Send report</button></div>
      </form>
    </div>
  );
}

function ReportAttachment({ path, a }) {
  const isImage = ['png', 'jpg', 'jpeg', 'webp'].includes(a.ext);
  const [url] = useBlobUrl(isImage ? path : null);
  return (
    <div className="report-attachment">
      {isImage && url && <img src={url} alt={a.name} />}
      <div className="file-chip">
        <span className={`file-ext ext-${a.ext}`}>{(a.ext || '').toUpperCase()}</span>
        <span className="file-chip-main"><strong>{a.name}</strong><small>{fmtBytes(a.size)}</small></span>
        <button type="button" className="icon-btn" onClick={() => downloadAuthed(path, a.name)} aria-label={`Download ${a.name}`}><Icon name="download" size={16} /></button>
      </div>
    </div>
  );
}

const History = ({ items }) => (
  <ol className="report-history">
    {items.map((h, i) => (
      <li key={i}><StatusBadge status={h.status} /><span className="muted small">{fmtDateTime(h.at)}</span>{h.note && <p>{h.note}</p>}</li>
    ))}
  </ol>
);

function ReportDetail({ id }) {
  const [r] = useLoad(() => api(`/reports/${id}`).catch((e) => { toastError(e); return false; }), [id]);
  if (r === null) return <div className="page-loading">Loading…</div>;
  if (!r) return <div className="page"><BackButton fallback="feedback" /><Empty title="Report not found" /></div>;
  return (
    <div className="page narrow-page">
      <BackButton fallback="feedback" />
      <header className="page-head">
        <div><span className="report-cat">{REPORT_CATEGORY[r.category][0]}</span><h1>{r.subject}</h1><p className="muted">Sent {fmtDateTime(r.createdAt)}</p></div>
        <span className="badge-pair">{r.archived && <span className="badge">Archived</span>}<StatusBadge status={r.status} /></span>
      </header>
      {r.archived && <p className="info-note"><Icon name="archive" size={15} />An administrator archived this report. It is closed, but you can still read it.</p>}
      <section className="panel">
        {r.aboutUser && <p><strong>About:</strong> {r.aboutUser}</p>}
        <p className="pre-wrap">{r.description}</p>
        {r.attachment?.name && <ReportAttachment path={`/reports/${r._id}/attachment`} a={r.attachment} />}
      </section>
      <section className="panel">
        <h2>Administrator response</h2>
        {r.response ? <><p className="pre-wrap">{r.response}</p><p className="muted small">{r.respondedBy?.name || 'Administrator'}, {fmtDateTime(r.respondedAt)}</p></> : <p className="muted">No response yet. You will get a notification when the status changes.</p>}
      </section>
      <section className="panel"><h2>History</h2><History items={r.history || []} /></section>
      <div className="btn-row end">
        <button className="btn ghost danger-text" onClick={async () => { if (await deleteMyReport(r)) window.location.hash = '/feedback'; }}><Icon name="trash" size={16} />{r.deleteMode === 'permanent' ? 'Delete report' : 'Remove from my list'}</button>
      </div>
    </div>
  );
}

// Admin view
export function AdminReports() {
  const [status, setStatus] = useState('');
  const [category, setCategory] = useState('');
  const [view, setView] = useState('active');
  const [data, reload] = useLoad(() => api(`/admin/reports?status=${status}&category=${category}&view=${view}`), [status, category, view]);
  const [open, setOpen] = useState(null);
  return (
    <section className="panel">
      <div className="row-between wrap">
        <h2>Reports & feedback</h2>
        <div className="filters">
          <div className="segmented" role="group" aria-label="Which reports">
            {[['active', 'Active'], ['archived', `Archived${data?.archived ? ` (${data.archived})` : ''}`], ['all', 'All']].map(([k, l]) => (
              <button key={k} type="button" className={view === k ? 'active' : ''} aria-pressed={view === k} onClick={() => setView(k)}>{l}</button>
            ))}
          </div>
          <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status">
            <option value="">All statuses</option>
            {Object.entries(REPORT_STATUS).map(([k, [l]]) => <option key={k} value={k}>{l}{data?.counts?.[k] ? ` (${data.counts[k]})` : ''}</option>)}
          </select>
          <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Filter by category">
            <option value="">All categories</option>
            {Object.entries(REPORT_CATEGORY).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </div>
      </div>
      {!data ? <div className="page-loading">Loading…</div> : data.reports.length ? (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Submitted by</th><th>Category</th><th>Subject</th><th>Date</th><th>Status</th></tr></thead>
            <tbody>
              {data.reports.map((r) => (
                <tr key={r._id} className="clickable" onClick={() => setOpen(r)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setOpen(r)}>
                  <td><span className="cell-user"><Avatar user={r.user} size={28} />{r.user?.name || 'Deleted user'}</span></td>
                  <td>{REPORT_CATEGORY[r.category][0]}</td>
                  <td className="strong">{r.subject}{r.attachment?.name && <Icon name="paperclip" size={14} />}</td>
                  <td>{fmtDate(r.createdAt)}</td>
                  <td><span className="badge-pair"><StatusBadge status={r.status} />{r.archivedAt && <span className="badge">Archived</span>}{r.userDeletedAt && <span className="badge" title="The reporter removed it from their own list">Removed by reporter</span>}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <Empty title="Nothing here" text={status || category ? 'No reports match these filters.' : view === 'archived' ? 'Archived reports appear here.' : 'When members send reports or feedback, they appear here.'} />}
      {open && <ReportManager report={open} onClose={() => setOpen(null)} onSaved={(r) => { setOpen(r); reload(); }} onDeleted={() => { setOpen(null); reload(); }} />}
    </section>
  );
}

function ReportManager({ report: r, onClose, onSaved, onDeleted }) {
  const archive = async () => {
    if (!(await confirmAction('The report leaves the active list. Its details, history and your response are kept, and you can restore it from Archived.', { title: 'Archive this report?', confirmLabel: 'Archive', icon: 'archive' }))) return;
    try { onSaved(await api(`/admin/reports/${r._id}`, { method: 'DELETE' })); toast('Report archived'); } catch (e) { toastError(e); }
  };
  const restore = async () => {
    try { onSaved(await api(`/admin/reports/${r._id}/restore`, { method: 'POST' })); toast('Report restored to the active list'); } catch (e) { toastError(e); }
  };
  const destroy = async () => {
    if (!(await confirmAction(`"${r.subject}" and ${r.response ? 'your response, ' : ''}its history and attachment are deleted for good${r.userDeletedAt ? '' : ', also for the member who sent it'}. Only a short entry stays in the audit log. This cannot be undone.`, { title: 'Delete permanently?', confirmLabel: 'Delete permanently', danger: true, icon: 'trash' }))) return;
    try { await api(`/admin/reports/${r._id}?permanent=1`, { method: 'DELETE' }); toast('Report deleted permanently'); onDeleted(); } catch (e) { toastError(e); }
  };
  const [status, setStatus] = useState(r.status);
  const [response, setResponse] = useState(r.response || '');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try { const x = await api(`/admin/reports/${r._id}`, { method: 'PATCH', body: { status, response } }); toast('Report updated. The member was notified.'); onSaved(x); } catch (e) { toastError(e); } finally { setBusy(false); }
  };
  return (
    <Modal title="Report" onClose={onClose} wide>
      <div className="report-manage">
        <p className="report-meta"><span className="cell-user"><Avatar user={r.user} size={28} /><strong>{r.user?.name}</strong></span><span className="muted">{r.user?.email}</span><span className="report-cat">{REPORT_CATEGORY[r.category][0]}</span><span className="muted">{fmtDateTime(r.createdAt)}</span></p>
        <h3>{r.subject}</h3>
        {r.aboutUser && <p><strong>About:</strong> {r.aboutUser}</p>}
        <p className="pre-wrap">{r.description}</p>
        {r.attachment?.name && <ReportAttachment path={`/admin/reports/${r._id}/attachment`} a={r.attachment} />}
        <div className="grid-2 tight">
          <Field label="Status">
            <select value={status} onChange={(e) => setStatus(e.target.value)}>{Object.entries(REPORT_STATUS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select>
          </Field>
        </div>
        <Field label="Response or resolution note" hint="The member sees this"><textarea rows={4} maxLength={3000} value={response} onChange={(e) => setResponse(e.target.value)} /></Field>
        {r.history?.length > 0 && <details><summary>History</summary><History items={r.history} /></details>}
      </div>
      {(r.archivedAt || r.userDeletedAt) && (
        <p className="info-note"><Icon name="info" size={15} />
          {r.archivedAt ? `Archived ${fmtDateTime(r.archivedAt)}${r.archivedBy?.name ? ` by ${r.archivedBy.name}` : ''}. ` : ''}
          {r.userDeletedAt ? 'The member removed this report from their own list.' : ''}</p>
      )}
      <div className="btn-row end report-actions">
        {r.archivedAt
          ? <><button className="btn ghost danger-text" onClick={destroy}><Icon name="trash" size={16} />Delete permanently</button><button className="btn ghost" onClick={restore}><Icon name="undo" size={16} />Restore</button></>
          : <button className="btn ghost" onClick={archive}><Icon name="archive" size={16} />Archive</button>}
        <span className="spacer" />
        <button className="btn ghost" onClick={onClose}>Close</button><button className="btn primary" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save and notify'}</button>
      </div>
    </Modal>
  );
}

import React, { useState, useEffect, useMemo } from 'react';
import { PinButton, togglePin } from '../components/PinButton.jsx';
import { api, apiUpload, Avatar, BackButton, BarChart, ChartTip, confirmAction, Empty, extOf, Field, fmtBytes, fmtDate, Icon, Modal, Progress, promptAction, roleLabel, Tabs, toast, toastError, useBlobUrl, useLoad, useTip } from '../components/ui.jsx';
import { downloadFile, fileKind, previewFile, uploadFiles, VersionHistory } from './Files.jsx';
import { timeAgo } from './Notifications.jsx';
import { SortSelect, TaskBoard, TaskForm, useTaskSort } from './Tasks.jsx';

const TEAM_ROLE = { owner: 'Owner', admin: 'Team admin', member: 'Member' };

export function TeamsPage({ go }) {
  const [teams, reload] = useLoad(() => api('/teams'));
  const [creating, setCreating] = useState(false);

  const join = async () => {
    const code = await promptAction('Ask a team owner or admin for the team\'s invite code.', { title: 'Join a team', placeholder: 'TEAM-XXXXXX', confirmLabel: 'Join team', icon: 'users' });
    if (!code) return;
    try { const t = await api('/teams/join', { method: 'POST', body: { code } }); toast(`You joined ${t.name}`); go(`teams/${t._id}`); } catch (e) { toastError(e); }
  };

  return (
    <div className="page">
      <header className="page-head">
        <div><h1>Research teams</h1><p className="lead">Private teams with a shared task board, discussion and files. Only members can see a team.</p></div>
        <div className="btn-row">
          <button className="btn" onClick={join}><Icon name="link" size={16} />Join with a code</button>
          <button className="btn primary" onClick={() => setCreating(true)}><Icon name="plus" />Create team</button>
        </div>
      </header>
      {!teams ? <div className="page-loading">Loading…</div> : teams.length ? (
        <div className="card-grid wide">
          {teams.map((t) => (
            <article key={t._id} className="project-card" onClick={() => go(`teams/${t._id}`)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && go(`teams/${t._id}`)}>
              <div className="row-between"><span className={`badge team-role-${t.myRole}`}>{TEAM_ROLE[t.myRole]}</span><small className="muted">{t.memberCount} member{t.memberCount === 1 ? '' : 's'}</small></div>
              <div className="team-card-title"><TeamLogo team={t} size={40} /><h3>{t.name}</h3></div>
              {t.description && <p className="muted small clamp-2">{t.description}</p>}
              <div className="progress-line"><Progress value={t.progress} /><strong>{t.progress}%</strong></div>
              <p className="muted small">{t.openTasks} open of {t.tasks} task{t.tasks === 1 ? '' : 's'}</p>
            </article>
          ))}
        </div>
      ) : (
        <Empty title="You are not in a team yet" text="Create a team for your lab or thesis group, or join one with an invite code."
          action={<div className="btn-row center"><button className="btn primary" onClick={() => setCreating(true)}>Create team</button><button className="btn" onClick={join}>Join with a code</button></div>} />
      )}
      {creating && <TeamForm onClose={() => setCreating(false)} onSaved={(t) => { setCreating(false); reload(); if (t?._id) go(`teams/${t._id}`); }} />}
    </div>
  );
}

function TeamForm({ team, onClose, onSaved }) {
  const [f, setF] = useState({ name: team?.name || '', description: team?.description || '' });
  const [busy, setBusy] = useState(false);
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api(team ? `/teams/${team._id}` : '/teams', { method: team ? 'PUT' : 'POST', body: f });
      toast(team ? 'Team updated' : `Team "${f.name}" created`);
      onSaved(r);
    } catch (err) { toastError(err); } finally { setBusy(false); }
  };
  return (
    <Modal title={team ? 'Edit team' : 'Create team'} onClose={onClose}>
      <form onSubmit={save}>
        <Field label="Team name"><input required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. NLP Lab thesis group" /></Field>
        <Field label="What the team works on"><textarea rows={3} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        {!team && <p className="note">The team is private. You get an invite code to share, and you can add people you are connected with.</p>}
        <div className="btn-row end"><button type="button" className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy}>{busy ? 'Saving…' : team ? 'Save' : 'Create team'}</button></div>
      </form>
    </Modal>
  );
}

export function TeamWorkspace({ id, me, go }) {
  const [team, reloadTeam, , setTeam] = useLoad(() => api(`/teams/${id}`).catch((e) => { toastError(e); go('teams'); return null; }), [id]);
  const [tab, setTab] = useState('overview');
  const [editing, setEditing] = useState(false);
  const [logoOpen, setLogoOpen] = useState(false);
  if (!team) return <div className="page-loading">Loading team…</div>;
  const isAdmin = team.myRole !== 'member';

  const leave = async () => {
    if (!(await confirmAction(`You will lose access to ${team.name}'s tasks, discussion and files.`, { title: 'Leave team', confirmLabel: 'Leave team', danger: true }))) return;
    try { await api(`/teams/${id}/members/${me._id}`, { method: 'DELETE' }); toast(`You left ${team.name}`); go('teams'); } catch (e) { toastError(e); }
  };
  const remove = async () => {
    if (!(await confirmAction(`${team.name} and all its tasks, messages and shared files will be deleted for every member.`, { title: 'Delete team', confirmLabel: 'Delete team', danger: true }))) return;
    try { await api(`/teams/${id}`, { method: 'DELETE' }); toast('Team deleted'); go('teams'); } catch (e) { toastError(e); }
  };

  return (
    <div className="page">
      <BackButton fallback="teams" label="Back" />
      <header className="page-head">
        <div className="team-head">
          <div className="team-logo-slot">
            <TeamLogo team={team} size={64} />
            {isAdmin && <button className="logo-edit" onClick={() => setLogoOpen(true)} aria-label="Upload team logo" title="Upload team logo"><Icon name="image" size={14} /></button>}
          </div>
          <div>
            <span className={`badge team-role-${team.myRole}`}>{TEAM_ROLE[team.myRole]}</span>
            <h1>{team.name}</h1>
            {team.description && <p className="lead">{team.description}</p>}
          </div>
        </div>
        <div className="btn-row">
          {isAdmin && <button className="btn ghost" onClick={() => setLogoOpen(true)}><Icon name="image" size={16} />{team.logoUpdatedAt ? 'Change logo' : 'Upload team logo'}</button>}
          {isAdmin && <button className="btn ghost" onClick={() => setEditing(true)}><Icon name="edit" size={16} />Edit</button>}
          {team.myRole === 'owner' ? <button className="btn ghost danger-text" onClick={remove}><Icon name="trash" size={16} />Delete team</button>
            : <button className="btn ghost danger-text" onClick={leave}>Leave team</button>}
        </div>
      </header>
      <Tabs tabs={[['overview', 'Progress'], ['tasks', 'Tasks'], ['discussion', 'Discussion'], ['files', 'Files'], ['contributions', 'Contributions'], ['members', `Members (${team.members.length})`]]} value={tab} onChange={setTab} />
      {tab === 'overview' && <TeamProgress id={id} onOpenTasks={() => setTab('tasks')} />}
      {tab === 'tasks' && <TeamTasks team={team} me={me} />}
      {tab === 'discussion' && <TeamDiscussion team={team} me={me} />}
      {tab === 'files' && <TeamFiles team={team} me={me} />}
      {tab === 'contributions' && <TeamContributions team={team} me={me} />}
      {tab === 'members' && <TeamMembers team={team} me={me} reload={reloadTeam} setTeam={setTeam} />}
      {editing && <TeamForm team={team} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); reloadTeam(); }} />}
      {logoOpen && <TeamLogoEditor team={team} onClose={() => setLogoOpen(false)} onSaved={(logoUpdatedAt) => { setLogoOpen(false); setTeam({ ...team, logoUpdatedAt }); }} />}
    </div>
  );
}

// Progress and tasks
function TeamProgress({ id, onOpenTasks }) {
  const [p] = useLoad(() => api(`/teams/${id}/progress`), [id]);
  if (!p) return <div className="page-loading">Loading…</div>;
  if (!p.total) return <Empty title="No team tasks yet" text="Add tasks, assign them to members and set deadlines to start tracking progress." action={<button className="btn primary" onClick={onOpenTasks}>Go to tasks</button>} />;
  return (
    <>
      <section className="panel">
        <div className="row-between"><h3>Overall progress</h3><strong className="big-number">{p.percent}%</strong></div>
        <Progress value={p.percent} />
        <div className="stat-strip inline">
          <div className="stat"><strong>{p.done}</strong><span>Done</span></div>
          <div className="stat"><strong>{p.inProgress}</strong><span>In progress</span></div>
          <div className="stat"><strong>{p.todo}</strong><span>To do</span></div>
          <div className="stat"><strong className={p.overdue ? 'danger-text' : ''}>{p.overdue}</strong><span>Overdue</span></div>
        </div>
        <h3>Tasks completed per week</h3>
        <BarChart data={p.weeks.map((w) => ({ label: `Week of ${fmtDate(w.start)}`, value: w.done }))} unit=" tasks" />
        <div className="chart-axis"><span>{fmtDate(p.weeks[0].start)}</span><span>This week</span></div>
      </section>
      <section className="panel">
        <h3>Workload by member</h3>
        {p.unassigned > 0 && <p className="note">{p.unassigned} open task{p.unassigned === 1 ? ' has' : 's have'} no one assigned.</p>}
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Member</th><th>Assigned</th><th>Open</th><th>Done</th><th>Overdue</th><th>Completion</th></tr></thead>
            <tbody>
              {p.members.map((m) => (
                <tr key={m.user._id}>
                  <td><span className="who"><Avatar user={m.user} size={28} /><span>{m.user.name} <small className="muted">{TEAM_ROLE[m.role]}</small></span></span></td>
                  <td>{m.assigned}</td><td>{m.open}</td><td>{m.done}</td>
                  <td className={m.overdue ? 'danger-text' : ''}>{m.overdue}</td>
                  <td className="progress-cell"><Progress value={m.assigned ? Math.round((m.done / m.assigned) * 100) : 0} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

function TeamTasks({ team, me }) {
  const [sort, setSort] = useTaskSort();
  const [mine, setMine] = useState(false);
  const [tasks, reload] = useLoad(() => api(`/teams/${team._id}/tasks?sort=${sort}`), [team._id, sort]);
  const [view, setView] = useState('board');
  const [editing, setEditing] = useState(null);
  const shown = (tasks || []).filter((t) => !mine || t.assignee?._id === me._id);

  const move = async (t, status) => {
    if (t.access === 'view') return toastError(new Error('Only the assignee, the task creator or a team admin can move this task.'));
    try { await api(`/tasks/${t._id}`, { method: 'PUT', body: { status } }); reload(); } catch (e) { toastError(e); }
  };
  return (
    <>
      <div className="toolbar">
        <Tabs tabs={[['board', 'Board'], ['list', 'List']]} value={view} onChange={setView} />
        <SortSelect value={sort} onChange={setSort} />
        <label className="check-inline"><input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} />Only my tasks</label>
        <button className="btn primary" onClick={() => setEditing({ access: 'full' })}><Icon name="plus" />New team task</button>
      </div>
      {!tasks ? <div className="page-loading">Loading…</div> : shown.length ? (
        <TaskBoard tasks={shown} view={view} onOpen={setEditing} onMove={move} onPin={(t) => togglePin('tasks', t, reload)} showAssignee />
      ) : <Empty title={mine ? 'Nothing assigned to you' : 'No team tasks yet'} text="Create a task, assign it to a member and set a deadline. They get a notification." />}
      {editing && <TaskForm task={editing} team={team} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
    </>
  );
}

// Discussion, files and members
function TeamDiscussion({ team, me }) {
  const [posts, reload] = useLoad(() => api(`/teams/${team._id}/posts`), [team._id]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const post = async (e) => {
    e.preventDefault();
    if (!text.trim()) return;
    setBusy(true);
    try { await api(`/teams/${team._id}/posts`, { method: 'POST', body: { text } }); setText(''); reload(); } catch (err) { toastError(err); } finally { setBusy(false); }
  };
  const remove = async (p) => {
    if (!(await confirmAction('This message will be deleted for everyone.', { title: 'Delete message', confirmLabel: 'Delete', danger: true }))) return;
    try { await api(`/teams/${team._id}/posts/${p._id}`, { method: 'DELETE' }); reload(); } catch (e) { toastError(e); }
  };
  return (
    <section className="panel">
      <form className="post-box" onSubmit={post}>
        <textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="Share an update, a question or a link with the team" aria-label="Message"
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) post(e); }} />
        <div className="row-between"><small className="muted">Everyone in the team gets a notification. Ctrl + Enter to post.</small><button className="btn primary" disabled={busy || !text.trim()}><Icon name="send" size={15} />Post</button></div>
      </form>
      {!posts ? <div className="page-loading">Loading…</div> : posts.length ? (
        <ul className="posts">
          {posts.map((p) => (
            <li key={p._id}>
              <Avatar user={p.author} size={34} />
              <div>
                <p className="post-meta"><strong>{p.author?.name || 'Former member'}</strong> <small className="muted">{timeAgo(p.createdAt)}</small></p>
                <p className="post-text">{p.text}</p>
              </div>
              {(p.author?._id === me._id || team.myRole !== 'member') && <button className="icon-btn small" onClick={() => remove(p)} aria-label="Delete message"><Icon name="trash" size={14} /></button>}
            </li>
          ))}
        </ul>
      ) : <p className="muted center">No messages yet. Start the conversation.</p>}
    </section>
  );
}

function TeamFiles({ team, me }) {
  const [files, reload] = useLoad(() => api(`/teams/${team._id}/files`), [team._id]);
  const [uploading, setUploading] = useState(false);
  const [history, setHistory] = useState(null);
  const upload = async (list) => {
    const files = [...(list || [])]; // copy before the input is cleared
    if (!files.length) return;
    setUploading(true);
    try {
      const r = await uploadFiles(files, { team: team._id });
      if (r.cancelled) return toast('Upload cancelled', 'warn');
      toast(r.mode === 'version' ? 'New version shared with the team' : `Shared with ${team.name}`);
      reload();
    } catch (e) { toastError(e); } finally { setUploading(false); }
  };
  const remove = async (f) => {
    if (!(await confirmAction(`"${f.name}" will be deleted for the whole team.`, { title: 'Delete file', confirmLabel: 'Delete', danger: true }))) return;
    try { await api(`/files/${f._id}`, { method: 'DELETE' }); toast('File deleted'); reload(); } catch (e) { toastError(e); }
  };
  return (
    <>
      <label className={`dropzone compact ${uploading ? 'busy' : ''}`} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); upload(e.dataTransfer.files); }}>
        <Icon name="upload" size={22} />
        <span><strong>{uploading ? 'Uploading…' : 'Share files with the team'}</strong> or drop them here (up to 5, 10 MB each)</span>
        <input type="file" multiple hidden onChange={(e) => { upload(e.target.files); e.target.value = ''; }} />
      </label>
      {!files ? <div className="page-loading">Loading…</div> : files.length ? (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th aria-label="Pin" /><th>Name</th><th>Shared by</th><th>Size</th><th>Date</th><th aria-label="Actions" /></tr></thead>
            <tbody>
              {files.map((f) => (
                <tr key={f._id}>
                  <td className="pin-cell"><PinButton pinned={f.pinned} onClick={() => togglePin('files', f, reload)} label={f.name} /></td>
                  <td><span className="file-kind">{fileKind(f.mimeType, f.name)}</span><button className="link strong" onClick={() => previewFile(f)}>{f.name}</button>{f.version > 1 && <button className="badge ver" onClick={() => setHistory(f)}>v{f.version}</button>}</td>
                  <td>{f.owner?.name || '—'}</td>
                  <td>{fmtBytes(f.size)}</td>
                  <td>{fmtDate(f.createdAt)}</td>
                  <td className="actions">
                    <button className="icon-btn" onClick={() => downloadFile(f)} aria-label={`Download ${f.name}`}><Icon name="download" size={16} /></button>
                    <button className="icon-btn" onClick={() => setHistory(f)} aria-label={`Version history of ${f.name}`} title="Version history"><Icon name="history" size={16} /></button>
                    {(f.owner?._id === me._id || team.myRole !== 'member') && <button className="icon-btn" onClick={() => remove(f)} aria-label={`Delete ${f.name}`}><Icon name="trash" size={16} /></button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <Empty title="No shared files yet" text="Files shared here are visible to every team member, and can be found with the search on the Files page." />}
      {history && <VersionHistory file={history} onClose={() => setHistory(null)} onChanged={reload} />}
    </>
  );
}

function TeamMembers({ team, me, reload, setTeam }) {
  const isAdmin = team.myRole !== 'member';
  const [connections] = useLoad(() => (isAdmin ? api('/connections') : Promise.resolve(null)));
  const [adding, setAdding] = useState('');
  const memberIds = new Set(team.members.map((m) => m.user._id));
  const candidates = (connections?.connected || []).filter((c) => !memberIds.has(c.user._id));

  const copy = () => navigator.clipboard?.writeText(team.inviteCode).then(() => toast('Invite code copied'));
  const regenerate = async () => {
    if (!(await confirmAction('The current code stops working. People who already joined stay in the team.', { title: 'Create a new invite code?', confirmLabel: 'Create new code' }))) return;
    try { const r = await api(`/teams/${team._id}/invite-code`, { method: 'POST' }); setTeam({ ...team, inviteCode: r.inviteCode }); toast('New invite code created'); } catch (e) { toastError(e); }
  };
  const add = async () => {
    if (!adding) return;
    try { await api(`/teams/${team._id}/members`, { method: 'POST', body: { userId: adding } }); toast('Member added'); setAdding(''); reload(); } catch (e) { toastError(e); }
  };
  const setRole = async (m, role) => {
    try { await api(`/teams/${team._id}/members/${m.user._id}`, { method: 'PATCH', body: { role } }); toast(`${m.user.name} is now ${role === 'admin' ? 'a team admin' : 'a member'}`); reload(); } catch (e) { toastError(e); }
  };
  const remove = async (m) => {
    if (!(await confirmAction(`${m.user.name} will lose access to this team. Their open tasks become unassigned.`, { title: 'Remove member', confirmLabel: 'Remove', danger: true }))) return;
    try { await api(`/teams/${team._id}/members/${m.user._id}`, { method: 'DELETE' }); toast('Member removed'); reload(); } catch (e) { toastError(e); }
  };

  return (
    <>
      {isAdmin && (
        <section className="panel invite-panel">
          <div>
            <h3>Invite code</h3>
            <p className="muted small">Share this code privately. Anyone with it can join from Research teams → Join with a code.</p>
            <div className="code-row"><code className="code big">{team.inviteCode}</code><button className="btn small" onClick={copy}><Icon name="copy" size={14} />Copy</button><button className="btn ghost small" onClick={regenerate}>New code</button></div>
          </div>
          <div>
            <h3>Add a connection</h3>
            {connections === null ? <p className="muted small">Loading…</p> : candidates.length ? (
              <div className="inline-add">
                <select value={adding} onChange={(e) => setAdding(e.target.value)} aria-label="Person to add">
                  <option value="">Choose someone you are connected with</option>
                  {candidates.map((c) => <option key={c.user._id} value={c.user._id}>{c.user.name}</option>)}
                </select>
                <button className="btn primary" disabled={!adding} onClick={add}>Add to team</button>
              </div>
            ) : <p className="muted small">Everyone you are connected with is already here. Connect with more people from Find collaborators.</p>}
          </div>
        </section>
      )}
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Member</th><th>Team role</th><th>Joined</th><th aria-label="Actions" /></tr></thead>
          <tbody>
            {team.members.map((m) => (
              <tr key={m.user._id}>
                <td><span className="who"><Avatar user={m.user} size={30} /><span><strong>{m.user.name}</strong><small className="muted block">{roleLabel[m.user.role]}{m.user.institution ? `, ${m.user.institution}` : ''}</small></span></span></td>
                <td>
                  {team.myRole === 'owner' && m.role !== 'owner' ? (
                    <select value={m.role} onChange={(e) => setRole(m, e.target.value)} aria-label={`Role of ${m.user.name}`}><option value="member">Member</option><option value="admin">Team admin</option></select>
                  ) : <span className={`badge team-role-${m.role}`}>{TEAM_ROLE[m.role]}</span>}
                </td>
                <td>{fmtDate(m.joinedAt)}</td>
                <td className="actions">
                  {m.user._id !== me._id && m.role !== 'owner' && isAdmin && (m.role === 'member' || team.myRole === 'owner') && <button className="btn ghost small danger-text" onClick={() => remove(m)}>Remove</button>}
                  {m.user._id === me._id && <small className="muted">You</small>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

// Team logo
const teamInitials = (name = '') => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || 'T';

export function TeamLogo({ team, size = 44 }) {
  const path = team?.logoUpdatedAt ? `/teams/${team._id}/logo?v=${new Date(team.logoUpdatedAt).getTime()}` : null;
  const [url, failed] = useBlobUrl(path);
  const style = { width: size, height: size };
  if (path && url && !failed) return <img className="team-logo" src={url} alt={`${team.name} logo`} style={style} />;
  return <span className="team-logo default" style={{ ...style, fontSize: size * 0.36 }} aria-label={`${team?.name || 'Team'} logo`}>{teamInitials(team?.name)}</span>;
}

export function TeamLogoEditor({ team, onClose, onSaved }) {
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [progress, setProgress] = useState(null);
  useEffect(() => () => preview && URL.revokeObjectURL(preview), [preview]);
  const choose = (f) => {
    if (!f) return;
    if (!['png', 'jpg', 'jpeg', 'webp'].includes(extOf(f.name))) return toast('Choose a PNG, JPG or WEBP image.', 'warn');
    if (f.size > 2 * 1024 * 1024) return toast('The logo must be 2 MB or smaller.', 'warn');
    setFile(f);
    setPreview(URL.createObjectURL(f));
  };
  const save = async () => {
    const form = new FormData();
    form.append('logo', file);
    setProgress(0);
    try { const r = await apiUpload(`/teams/${team._id}/logo`, form, { onProgress: setProgress }); toast('Team logo saved'); onSaved(r.logo.updatedAt); } catch (e) { toastError(e); } finally { setProgress(null); }
  };
  const remove = async () => {
    if (!(await confirmAction('The team will show its default icon again.', { title: 'Remove the team logo?', confirmLabel: 'Remove', danger: true }))) return;
    try { await api(`/teams/${team._id}/logo`, { method: 'DELETE' }); toast('Logo removed'); onSaved(null); } catch (e) { toastError(e); }
  };
  return (
    <Modal title="Team logo" onClose={onClose}>
      <div className="logo-editor">
        <div className="logo-previews">
          {preview ? (<><img src={preview} alt="New logo preview" className="team-logo" style={{ width: 96, height: 96 }} /><img src={preview} alt="" className="team-logo round" style={{ width: 44, height: 44 }} /></>)
            : <TeamLogo team={team} size={96} />}
        </div>
        <p className="muted small">{preview ? 'Preview: this is how it looks on the team page and on team cards.' : 'PNG, JPG or WEBP, up to 2 MB. Square images look best.'}</p>
        <label className="btn"><Icon name="image" size={16} />{file ? 'Choose another image' : 'Upload team logo'}<input type="file" hidden accept=".png,.jpg,.jpeg,.webp" onChange={(e) => { choose(e.target.files[0]); e.target.value = ''; }} /></label>
        {progress !== null && <div className="upload-progress"><span style={{ width: `${progress}%` }} /><small>Uploading… {progress}%</small></div>}
      </div>
      <div className="btn-row end">
        {team.logoUpdatedAt && !file && <button className="btn ghost danger-text" onClick={remove}>Remove logo</button>}
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn primary" onClick={save} disabled={!file || progress !== null}>Save logo</button>
      </div>
    </Modal>
  );
}

// Contribution heatmap
const WEEKDAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const levelOf = (count, max) => (!count ? 0 : Math.min(4, Math.max(1, Math.ceil((count / Math.max(max, 1)) * 4))));

const addDay = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

const longDate = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

export function TeamContributions({ team, me }) {
  const [scope, setScope] = useState('all');
  const [data] = useLoad(() => api(`/teams/${team._id}/contributions?scope=${scope}`), [team._id, scope]);
  const [selected, setSelected] = useState(me._id);
  if (!data) return <div className="page-loading">Loading contributions…</div>;
  const member = data.members.find((m) => m.user._id === selected) || data.members[0];
  const ranked = [...data.members].sort((a, b) => b.summary.total - a.summary.total);
  const s = member.summary;
  const tiles = [
    ['Total contributions', s.total, 'in the last year'],
    ['Current streak', `${s.currentStreak} day${s.currentStreak === 1 ? '' : 's'}`, `longest ${s.longestStreak}`],
    ['Most active day', s.mostActiveDay ? s.mostActiveDay.count : '—', s.mostActiveDay ? fmtDate(`${s.mostActiveDay.day}T12:00:00Z`) : 'no activity yet'],
    ['This week', s.last7, 'last 7 days'],
    ['This month', s.last30, 'last 30 days'],
    ['Busiest weekday', s.busiestWeekday === null ? '—' : WEEKDAY[s.busiestWeekday].slice(0, 3), 'by contributions'],
  ];
  return (
    <div className="contrib">
      <div className="analytics-filters">
        <label className="inline-field">
          <span>Member</span>
          <select value={member.user._id} onChange={(e) => setSelected(e.target.value)} aria-label="Member">
            {data.members.map((m) => <option key={m.user._id} value={m.user._id}>{m.user.name}{m.user._id === me._id ? ' (you)' : ''}</option>)}
          </select>
        </label>
        <div className="segmented small" role="tablist" aria-label="Which work to count">
          <button role="tab" aria-selected={scope === 'all'} className={scope === 'all' ? 'active' : ''} onClick={() => setScope('all')}>All research work</button>
          <button role="tab" aria-selected={scope === 'team'} className={scope === 'team' ? 'active' : ''} onClick={() => setScope('team')}>This team only</button>
        </div>
      </div>

      <section className="panel">
        <div className="contrib-head">
          <Avatar user={member.user} size={40} />
          <div><h3>{member.user.name}</h3><p className="muted small">{s.total} contribution{s.total === 1 ? '' : 's'} in the last year, on {s.activeDays} day{s.activeDays === 1 ? '' : 's'}</p></div>
        </div>
        <div className="summary-tiles six">
          {tiles.map(([l, v, sub]) => <div key={l} className="summary-tile"><strong>{v}</strong><span>{l}</span><small>{sub}</small></div>)}
        </div>
        {s.total ? <Heatmap from={data.from} to={data.to} days={member.days} max={data.max} labels={data.labels} /> : (
          <p className="chart-empty">{member.user._id === me._id ? 'No contributions yet. Adding papers, uploading files, finishing tasks and posting in the team discussion all count.' : `${member.user.name} has no recorded contributions ${scope === 'team' ? 'in this team ' : ''}yet.`}</p>
        )}
        <p className="chart-note">Counted: papers added or updated, files and new versions uploaded, tasks created or completed, project progress, publications, team discussion posts and messages to collaborators. Repeating the same action on the same day counts once; viewing pages never counts.</p>
      </section>

      <section className="panel">
        <h3>Compare members</h3>
        <div className="table-wrap">
          <table className="table contrib-compare">
            <thead><tr><th>Member</th><th>Last 12 weeks</th><th>Year</th><th>30 days</th><th>Streak</th></tr></thead>
            <tbody>
              {ranked.map((m) => (
                <tr key={m.user._id} className={`clickable ${m.user._id === member.user._id ? 'selected' : ''}`} onClick={() => setSelected(m.user._id)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setSelected(m.user._id)}>
                  <td><span className="cell-user"><Avatar user={m.user} size={28} />{m.user.name}{m.user._id === me._id ? ' (you)' : ''}</span></td>
                  <td><MiniStrip to={data.to} days={m.days} max={data.max} /></td>
                  <td className="strong">{m.summary.total}</td>
                  <td>{m.summary.last30}</td>
                  <td>{m.summary.currentStreak}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function Heatmap({ from, to, days, max, labels }) {
  const t = useTip();
  const cell = 12, gap = 3, step = cell + gap, left = 30, top = 18;
  const weeks = useMemo(() => {
    const cols = [];
    for (let d = from; d <= to; d = addDay(d, 1)) {
      const wd = new Date(`${d}T00:00:00Z`).getUTCDay();
      if (wd === 0 || !cols.length) cols.push([]);
      cols.at(-1)[wd] = d;
    }
    return cols;
  }, [from, to]);
  const months = [];
  weeks.forEach((w, i) => {
    const first = w.find(Boolean);
    const m = new Date(`${first}T00:00:00Z`).getUTCMonth();
    if (!months.length || months.at(-1).m !== m) months.push({ m, i, label: new Date(`${first}T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' }) });
  });
  const tipFor = (d) => {
    const v = days[d];
    return (
      <>
        <strong>{longDate(d)}</strong>
        <span className="tip-row"><span>Contributions</span><b>{v?.count || 0}</b></span>
        {v && Object.entries(v.types).map(([k, n]) => <span key={k} className="tip-row"><span>{labels[k]}</span><b>{n}</b></span>)}
        {v?.items?.map((x) => <small key={x} className="tip-item">{x}</small>)}
      </>
    );
  };
  const width = left + weeks.length * step, height = top + 7 * step;
  return (
    <div className="heatmap-wrap" ref={t.ref} onMouseLeave={t.hide}>
      <div className="heatmap-scroll">
        <svg width={width} height={height} role="img" aria-label="Daily contributions over the last year" className="heatmap">
          {months.filter((x, i) => i === 0 || x.i - months[i - 1].i >= 3).map((x) => <text key={`${x.i}`} x={left + x.i * step} y={11} className="axis">{x.label}</text>)}
          {[1, 3, 5].map((wd) => <text key={wd} x={0} y={top + wd * step + cell - 2} className="axis">{WEEKDAY[wd].slice(0, 3)}</text>)}
          {weeks.map((w, i) => w.map((d, wd) => d && (
            <rect key={d} x={left + i * step} y={top + wd * step} width={cell} height={cell} rx={2.5}
              className={`heat l${levelOf(days[d]?.count || 0, max)}`} tabIndex={days[d] ? 0 : -1} aria-label={`${longDate(d)}: ${days[d]?.count || 0} contributions`}
              onMouseMove={(e) => t.show(e, tipFor(d))} onFocus={(e) => t.show(e, tipFor(d))} onBlur={t.hide} />
          )))}
        </svg>
      </div>
      <ChartTip tip={t.tip} />
      <div className="heat-legend" aria-hidden="true">Less{[0, 1, 2, 3, 4].map((l) => <i key={l} className={`heat l${l}`} />)}More</div>
    </div>
  );
}

function MiniStrip({ to, days, max }) {
  const cells = [];
  const end = to, start = addDay(end, -83);
  for (let i = 0, d = start; i < 84; i++, d = addDay(d, 1)) cells.push(d);
  return (
    <svg width={12 * 7 + 11 * 2} height={7 * 7 + 6} className="mini-strip" aria-label="Last 12 weeks">
      {cells.map((d, i) => <rect key={d} x={Math.floor(i / 7) * 9} y={(i % 7) * 8} width={7} height={7} rx={1.5} className={`heat l${levelOf(days[d]?.count || 0, max)}`}><title>{`${d}: ${days[d]?.count || 0}`}</title></rect>)}
    </svg>
  );
}

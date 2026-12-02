import React, { useState, useEffect, useRef, useMemo } from 'react';
import { api, Avatar, Empty, fmtBytes, fmtDate, fmtDateTime, fmtDeadline, Icon, Progress, roleLabel, ScoreRing, toast, toastError, useLoad } from '../components/ui.jsx';
import { PersonModal } from './Profile.jsx';
import { ProgressSnapshot } from './ResearchProgress.jsx';
import { TaskForm } from './Tasks.jsx';

const go = (h) => { window.location.hash = h; };

// Welcome popup: signIn() sets a flag in sessionStorage; the Overview reads and removes it,
// so the popup appears once per sign-in.
const WELCOME_KEY = 'rh-welcome';

export const markWelcome = (fresh) => { try { sessionStorage.setItem(WELCOME_KEY, fresh ? 'new' : 'back'); } catch { /* storage blocked */ } };

export const clearWelcome = () => { try { sessionStorage.removeItem(WELCOME_KEY); } catch { /* storage blocked */ } };

const takeWelcome = () => { try { const v = sessionStorage.getItem(WELCOME_KEY); sessionStorage.removeItem(WELCOME_KEY); return v; } catch { return null; } };

export const WELCOME_MS = 3500;

export function WelcomePopup({ user }) {
  const [kind] = useState(takeWelcome);
  const [phase, setPhase] = useState(kind ? 'in' : 'gone');
  useEffect(() => {
    if (phase !== 'in') return undefined;
    const t = setTimeout(() => setPhase('out'), WELCOME_MS);
    return () => clearTimeout(t);
  }, [phase]);
  useEffect(() => {
    if (phase !== 'out') return undefined;
    const t = setTimeout(() => setPhase('gone'), 420); // fade-out duration
    return () => clearTimeout(t);
  }, [phase]);
  if (phase === 'gone') return null;
  const first = String(user?.name || '').trim().split(/\s+/)[0];
  const title = !first ? 'Welcome to Research Hub!' : kind === 'new' ? `Welcome to Research Hub, ${first}!` : `Welcome Back, ${first}!`;
  return (
    <div className={`welcome-pop ${phase}`} role="status" aria-live="polite" data-testid="welcome-popup">
      <span className="welcome-wave" aria-hidden="true">👋</span>
      <div>
        <strong>{title} <span aria-hidden="true">👋</span></strong>
        <p>Welcome to Research Hub. We're happy to have you here. Let's make today productive!</p>
      </div>
      <span className="welcome-timer" aria-hidden="true" />
    </div>
  );
}

// Header and global search
function GlobalSearch({ onPerson }) {
  const [q, setQ] = useState('');
  const [res, setRes] = useState(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const box = useRef(null);
  useEffect(() => {
    if (q.trim().length < 2) { setRes(null); return undefined; }
    let alive = true;
    const t = setTimeout(() => api(`/overview/search?q=${encodeURIComponent(q.trim())}`).then((r) => { if (alive) { setRes(r.results); setActive(-1); setOpen(true); } }).catch(() => {}), 250);
    return () => { alive = false; clearTimeout(t); };
  }, [q]);
  useEffect(() => {
    const close = (e) => !box.current?.contains(e.target) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);
  const choose = (r) => { setOpen(false); setQ(''); if (r.type === 'Member') onPerson(r.userId); else go(r.link.replace(/^#/, '')); };
  const keys = (e) => {
    if (!res?.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(res.length - 1, a + 1)); }
    if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    if (e.key === 'Enter' && active >= 0) { e.preventDefault(); choose(res[active]); }
    if (e.key === 'Escape') setOpen(false);
  };
  return (
    <div className="ov-search" ref={box}>
      <Icon name="search" size={17} />
      <input type="search" value={q} onChange={(e) => setQ(e.target.value)} onFocus={() => res && setOpen(true)} onKeyDown={keys} placeholder="Search projects, tasks, papers, experiments, files, people" aria-label="Search Research Hub" role="combobox" aria-expanded={open && !!res} aria-controls="ov-search-list" aria-autocomplete="list" />
      {open && res && (
        <ul className="ov-search-list" id="ov-search-list" role="listbox">
          {res.length ? res.map((r, i) => (
            <li key={`${r.type}${r.link}${i}`} role="option" aria-selected={i === active} className={i === active ? 'active' : ''} onMouseDown={(e) => { e.preventDefault(); choose(r); }}>
              <span className={`ov-type t-${r.type.toLowerCase()}`}>{r.type}</span><strong>{r.title}</strong>{r.sub && <small>{r.sub}</small>}
            </li>
          )) : <li className="muted small ov-none">Nothing found for “{q}”.</li>}
        </ul>
      )}
    </div>
  );
}

// Summary cards
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);

function SummaryCards({ c }) {
  const cards = [
    ['Total research projects', c.projects, 'chart', 'blue', `${c.completedProjects} completed`, pct(c.completedProjects, c.projects), 'progress'],
    ['Active projects', c.activeProjects, 'activity', 'violet', `${pct(c.activeProjects, c.projects)}% of your projects`, pct(c.activeProjects, c.projects), 'progress'],
    ['Completed projects', c.completedProjects, 'check', 'green', `${c.planningProjects} still in planning`, pct(c.completedProjects, c.projects), 'progress'],
    ['Pending tasks', c.pendingTasks, 'list', 'amber', `${c.inProgressTasks} in progress · ${c.doneTasks} done`, pct(c.doneTasks, c.tasks), 'tasks'],
    ['Overdue tasks', c.overdueTasks, 'alert', 'red', c.overdueTasks ? `${pct(c.overdueTasks, c.pendingTasks)}% of open tasks` : 'Nothing overdue', pct(c.overdueTasks, c.pendingTasks), 'tasks'],
    ['Research papers', c.papers, 'book', 'teal', `${c.readPapers} read`, pct(c.readPapers, c.papers), 'papers'],
    ['Experiments', c.experiments, 'flask', 'navy', `${c.activeExperiments} active · ${c.completedExperiments} completed`, pct(c.completedExperiments, c.experiments), 'notebook'],
    ['Research team members', c.teamMembers, 'users', 'pink', `in ${c.teams} team${c.teams === 1 ? '' : 's'}`, null, 'teams'],
  ];
  const barLabel = { 'Total research projects': 'completed', 'Active projects': 'active', 'Completed projects': 'completed', 'Pending tasks': 'tasks done', 'Overdue tasks': 'of open tasks overdue', 'Research papers': 'read', Experiments: 'completed' };
  return (
    <section className="ov-cards" aria-label="Summary">
      {cards.map(([label, n, icon, color, sub, bar, to]) => (
        <a key={label} className={`ov-card g-${color}`} href={`#/${to}`}>
          <span className="ov-card-icon"><Icon name={icon} size={20} /></span>
          <strong className="ov-card-num">{n}</strong>
          <span className="ov-card-label">{label}</span>
          <small className="ov-card-sub">{sub}</small>
          {bar !== null && <span className="ov-card-bar" role="img" aria-label={`${bar}% ${barLabel[label]}`}><i style={{ width: `${bar}%` }} /></span>}
        </a>
      ))}
    </section>
  );
}

// Projects
const P_STATUS = { planning: 'Planning', active: 'Active', 'on-hold': 'On hold', completed: 'Completed' };

const P_COLOR = ['blue', 'violet', 'teal', 'pink', 'green', 'amber'];

export function Projects({ projects }) {
  const track = useRef(null);
  const [edge, setEdge] = useState({ start: true, end: false });
  const update = () => { const el = track.current; if (el) setEdge({ start: el.scrollLeft < 8, end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 8 }); };
  useEffect(() => { update(); window.addEventListener('resize', update); return () => window.removeEventListener('resize', update); }, [projects.length]);
  const move = (d) => { const el = track.current; el.scrollBy({ left: d * Math.max(260, el.clientWidth * 0.8), behavior: 'smooth' }); };
  return (
    <section className="ov-section">
      <div className="ov-section-head">
        <h2>Research projects</h2>
        <div className="btn-row tight">
          {projects.length > 1 && <><button type="button" className="icon-btn" onClick={() => move(-1)} disabled={edge.start} aria-label="Previous projects"><Icon name="chevLeft" /></button><button type="button" className="icon-btn" onClick={() => move(1)} disabled={edge.end} aria-label="Next projects"><Icon name="chevRight" /></button></>}
          <a className="btn small" href="#/progress"><Icon name="plus" size={14} />New project</a>
        </div>
      </div>
      {projects.length ? (
        <div className="ov-projects" ref={track} onScroll={update}>
          {projects.map((p, i) => (
            <a key={p._id} className={`ov-project c-${P_COLOR[i % P_COLOR.length]}`} href={`#/progress/${p._id}`} aria-label={`${p.title}, ${P_STATUS[p.status]}, ${p.progress}% complete`}>
              <div className="ov-project-top"><span className="ov-project-icon"><Icon name={p.status === 'completed' ? 'check' : 'chart'} size={18} /></span><span className={`badge st-${p.status}`}>{P_STATUS[p.status]}</span></div>
              <h3>{p.title}</h3>
              <p className="ov-project-desc">{p.description || p.domain || 'No description yet.'}</p>
              <div className="ov-project-progress"><span>{p.work.total ? `${p.work.completed} of ${p.work.total} done` : 'No milestones or tasks'}</span><strong>{p.progress}%</strong></div>
              <Progress value={p.progress} />
              <div className="ov-project-foot">
                <span className="ov-avatars">{p.members.slice(0, 4).map((m) => <Avatar key={m._id} user={m} size={26} />)}{p.members.length > 4 && <span className="ov-more">+{p.members.length - 4}</span>}</span>
                <small className={p.overdue ? 'danger-text' : 'muted'}><Icon name="calendar" size={13} />{p.targetDate ? `${p.overdue ? 'Overdue since' : 'Due'} ${fmtDate(p.targetDate)}` : 'No deadline'}</small>
              </div>
            </a>
          ))}
        </div>
      ) : <Empty title="No projects yet" text="Create a research project to track its milestones, tasks and progress." action={<a className="btn primary" href="#/progress">Create a project</a>} />}
    </section>
  );
}

// Tasks
const T_STATUS = { todo: 'To do', 'in-progress': 'In progress', review: 'Review', done: 'Completed' };

const PRIORITY = { urgent: 'Urgent', high: 'High', medium: 'Medium', low: 'Low' };

const P_RANK = { urgent: 0, high: 1, medium: 2, low: 3 };

const TABS = [['mine', 'My tasks'], ['progress', 'In progress'], ['done', 'Completed'], ['overdue', 'Overdue'], ['upcoming', 'Upcoming']];

const DAY = 86400000;

export function Tasks({ data, me, reload }) {
  const [tab, setTab] = useState('mine');
  const [view, setView] = useState(() => localStorage.getItem('ov-task-view') || 'board');
  const [sort, setSort] = useState('priority');
  const [f, setF] = useState({ status: '', priority: '', date: '', assignee: '' });
  const [adding, setAdding] = useState(false);
  const all = data.tasks;
  const inTab = {
    mine: (t) => t.status !== 'done' && (!t.team || t.assignee?._id === me._id || t.owner?._id === me._id),
    progress: (t) => t.status === 'in-progress' || t.status === 'review',
    done: (t) => t.status === 'done',
    overdue: (t) => t.overdue,
    upcoming: (t) => t.status !== 'done' && t.deadline && !t.overdue && new Date(t.deadline) - Date.now() <= 14 * DAY,
  };
  const now = new Date();
  const dateOk = (t) => {
    if (!f.date) return true;
    if (f.date === 'none') return !t.deadline;
    if (!t.deadline) return false;
    const d = new Date(t.deadline);
    if (f.date === 'overdue') return t.overdue;
    if (f.date === 'today') return d.toDateString() === now.toDateString();
    return !t.overdue && d - now <= (f.date === 'week' ? 7 : 30) * DAY;
  };
  const list = useMemo(() => {
    const r = all.filter(inTab[tab]).filter((t) => (!f.status || t.status === f.status) && (!f.priority || t.priority === f.priority) && dateOk(t)
      && (!f.assignee || (f.assignee === 'me' ? (t.team ? t.assignee?._id === me._id : true) : f.assignee === 'none' ? !t.assignee && t.team : t.assignee?._id === f.assignee)));
    const cmp = {
      priority: (a, b) => P_RANK[a.priority] - P_RANK[b.priority] || (a.deadline ? new Date(a.deadline) : Infinity) - (b.deadline ? new Date(b.deadline) : Infinity),
      deadline: (a, b) => (a.deadline ? new Date(a.deadline) : Infinity) - (b.deadline ? new Date(b.deadline) : Infinity),
      created: (a, b) => new Date(b.createdAt) - new Date(a.createdAt),
    }[sort];
    return r.sort(cmp);
  }, [all, tab, f, sort]); // eslint-disable-line react-hooks/exhaustive-deps
  const counts = Object.fromEntries(TABS.map(([k]) => [k, all.filter(inTab[k]).length]));
  const setStatus = async (t, status) => {
    try { await api(`/tasks/${t._id}`, { method: 'PUT', body: { status } }); toast(`"${t.title}": ${T_STATUS[status]}`); reload(); } catch (e) { toastError(e); }
  };
  const filtered = f.status || f.priority || f.date || f.assignee;
  const card = (t) => <TaskCard key={t._id} t={t} onStatus={setStatus} />;
  return (
    <section className="ov-section ov-tasks">
      <div className="ov-section-head">
        <h2>Tasks</h2>
        <div className="btn-row tight">
          <div className="segmented" role="group" aria-label="Task view">
            {[['board', 'board', 'Board'], ['list', 'list', 'List']].map(([k, i, l]) => <button key={k} type="button" className={view === k ? 'active' : ''} aria-pressed={view === k} onClick={() => { setView(k); localStorage.setItem('ov-task-view', k); }}><Icon name={i} size={15} />{l}</button>)}
          </div>
          <button type="button" className="btn primary small" onClick={() => setAdding(true)}><Icon name="plus" size={15} />Add task</button>
        </div>
      </div>
      <div className="ov-task-tabs" role="tablist" aria-label="Task groups">
        {TABS.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} className={`${tab === k ? 'active' : ''} tt-${k}`} onClick={() => setTab(k)}>{l}<small>{counts[k]}</small></button>)}
      </div>
      <div className="ov-task-filters">
        <label><span>Sort</span><select value={sort} onChange={(e) => setSort(e.target.value)}><option value="priority">Priority</option><option value="deadline">Deadline</option><option value="created">Newest</option></select></label>
        <label><span>Status</span><select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}><option value="">Any</option>{Object.entries(T_STATUS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label><span>Priority</span><select value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}><option value="">Any</option>{Object.entries(PRIORITY).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label><span>Deadline</span><select value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })}><option value="">Any</option><option value="today">Today</option><option value="week">Next 7 days</option><option value="month">Next 30 days</option><option value="overdue">Overdue</option><option value="none">No deadline</option></select></label>
        <label><span>Assignee</span><select value={f.assignee} onChange={(e) => setF({ ...f, assignee: e.target.value })}><option value="">Anyone</option><option value="me">Me</option><option value="none">Unassigned team tasks</option>{data.assignees.filter((a) => a._id !== me._id).map((a) => <option key={a._id} value={a._id}>{a.name}</option>)}</select></label>
        {filtered && <button type="button" className="link small" onClick={() => setF({ status: '', priority: '', date: '', assignee: '' })}>Clear</button>}
        <span className="muted small ov-task-count">{list.length} task{list.length === 1 ? '' : 's'}</span>
      </div>
      {!all.length ? <Empty title="No tasks yet" text="Add a task to plan your research work." action={<button className="btn primary" onClick={() => setAdding(true)}>Add task</button>} />
        : !list.length ? <p className="muted ov-empty">No tasks here{filtered ? ' with these filters' : ''}.</p>
        : view === 'board' ? (
          <div className="ov-board">
            {Object.entries(T_STATUS).map(([k, l]) => {
              const col = list.filter((t) => t.status === k);
              return (
                <div key={k} className={`ov-col c-${k}`}>
                  <h3>{l}<small>{col.length}</small></h3>
                  {col.length ? col.map(card) : <p className="muted small">None</p>}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="table-wrap">
            <table className="table ov-task-table">
              <thead><tr><th>Task</th><th>Priority</th><th>Status</th><th>Created</th><th>Deadline</th><th>Assigned</th><th>Progress</th></tr></thead>
              <tbody>{list.map((t) => (
                <tr key={t._id} className={t.overdue ? 'is-overdue' : ''}>
                  <td><a className="strong" href={t.team ? `#/teams/${t.team._id}` : '#/tasks'}>{t.title}</a><small className="muted block">{t.project?.title || t.team?.name || ''}</small></td>
                  <td><span className={`ov-pri p-${t.priority}`}>{PRIORITY[t.priority]}</span></td>
                  <td><StatusSelect t={t} onStatus={setStatus} /></td>
                  <td className="small">{fmtDate(t.createdAt)}</td>
                  <td className={`small ${t.overdue ? 'danger-text strong' : ''}`}>{t.deadline ? fmtDeadline(t.deadline, t.deadlineHasTime) : '—'}{t.overdue && ' (overdue)'}</td>
                  <td>{t.assignee ? <span className="cell-user"><Avatar user={t.assignee} size={22} />{t.assignee.name}</span> : t.team ? <span className="muted small">Unassigned</span> : <span className="muted small">Me</span>}</td>
                  <td><span className="ov-tprog" aria-label={`${t.progress}%`}><i style={{ width: `${t.progress}%` }} /></span></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      <p className="muted small">Progress follows the status: To do 0%, In progress 50%, Review 80%, Completed 100%. Subtasks, comments and task attachments are not part of tasks in Research Hub.</p>
      {adding && <TaskForm task={{}} projects={data.projects} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); reload(); }} />}
    </section>
  );
}

function StatusSelect({ t, onStatus }) {
  const canChange = t.access === 'full' || t.access === 'status';
  if (!canChange) return <span className={`ov-st s-${t.status}`}>{T_STATUS[t.status]}</span>;
  return <select className={`ov-st-select s-${t.status}`} value={t.status} onChange={(e) => onStatus(t, e.target.value)} onClick={(e) => e.stopPropagation()} aria-label={`Status of ${t.title}`}>{Object.entries(T_STATUS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>;
}

function TaskCard({ t, onStatus }) {
  return (
    <article className={`ov-task p-${t.priority} ${t.overdue ? 'is-overdue' : ''}`}>
      <div className="row-between"><span className={`ov-pri p-${t.priority}`}>{PRIORITY[t.priority]}</span>{t.overdue && <span className="ov-overdue"><Icon name="alert" size={12} />Overdue</span>}</div>
      <a className="ov-task-title" href={t.team ? `#/teams/${t.team._id}` : '#/tasks'}>{t.title}</a>
      {(t.project || t.team) && <small className="muted">{t.project?.title || t.team?.name}</small>}
      <dl className="ov-task-dates"><dt>Created</dt><dd>{fmtDate(t.createdAt)}</dd><dt>Deadline</dt><dd className={t.overdue ? 'danger-text' : ''}>{t.deadline ? fmtDeadline(t.deadline, t.deadlineHasTime) : '—'}</dd></dl>
      <span className="ov-tprog" role="img" aria-label={`Progress ${t.progress}%`}><i style={{ width: `${t.progress}%` }} /></span>
      <div className="row-between ov-task-foot">
        {t.assignee ? <span className="cell-user small"><Avatar user={t.assignee} size={22} />{t.assignee.name.split(' ')[0]}</span> : <small className="muted">{t.team ? 'Unassigned' : 'Personal'}</small>}
        <StatusSelect t={t} onStatus={onStatus} />
      </div>
    </article>
  );
}

// Widgets
const KIND_ICON = { task: 'check', project: 'chart', experiment: 'flask', paper: 'book', file: 'file', publication: 'award', team: 'users', chat: 'message', progress: 'activity', lab: 'flask' };

function Widgets({ data }) {
  return (
    <div className="ov-widgets">
      <section className="panel ov-w w-deadlines">
        <h2><Icon name="calendar" size={17} />Upcoming deadlines</h2>
        {data.upcoming.length ? <ul className="ov-list">{data.upcoming.map((u) => (
          <li key={`${u.kind}${u.id}`}><a href={u.link}><span className={`ov-dot k-${u.kind}`}><Icon name={KIND_ICON[u.kind]} size={13} /></span><span className="ov-li-main"><strong>{u.title}</strong><small className="muted">{u.kind[0].toUpperCase() + u.kind.slice(1)}{u.priority ? ` · ${PRIORITY[u.priority]}` : ''}</small></span><span className="ov-when">{fmtDeadline(u.date, u.hasTime)}</span></a></li>
        ))}</ul> : <p className="muted">Nothing due in the next 14 days.</p>}
      </section>
      <section className="panel ov-w w-activity">
        <h2><Icon name="activity" size={17} />Recent research activity</h2>
        {data.activity.length ? <ul className="ov-list">{data.activity.map((a, i) => (
          <li key={i}><span className={`ov-dot k-${a.kind}`}><Icon name={KIND_ICON[a.kind] || 'activity'} size={13} /></span><span className="ov-li-main"><strong>{a.text}</strong><small className="muted">{a.title ? `${a.title} · ` : ''}{a.who} · {fmtDateTime(a.at)}</small></span></li>
        ))}</ul> : <p className="muted">Your research activity shows here as you work.</p>}
      </section>
      <section className="panel ov-w w-files">
        <h2><Icon name="folder" size={17} />Recent file uploads</h2>
        {data.files.length ? <ul className="ov-list">{data.files.map((f) => (
          <li key={f._id}><a href="#/files"><span className="ov-dot k-file"><Icon name="file" size={13} /></span><span className="ov-li-main"><strong>{f.name}</strong><small className="muted">{fmtBytes(f.size)}{f.version > 1 ? ` · v${f.version}` : ''}{f.team ? ` · ${f.team}` : ''} · {f.by}</small></span><span className="ov-when">{fmtDate(f.updatedAt)}</span></a></li>
        ))}</ul> : <p className="muted">No files uploaded yet.</p>}
      </section>
      <section className="panel ov-w w-papers">
        <h2><Icon name="book" size={17} />Recently updated papers</h2>
        {data.papers.length ? <ul className="ov-list">{data.papers.map((p) => (
          <li key={p._id}><a href="#/papers"><span className="ov-dot k-paper"><Icon name="book" size={13} /></span><span className="ov-li-main"><strong>{p.title}</strong><small className="muted">{[p.authors?.slice(0, 2).join(', '), p.year].filter(Boolean).join(' · ')}</small></span><span className={`badge status-${p.readingStatus}`}>{p.readingStatus.replace('-', ' ')}</span></a></li>
        ))}</ul> : <p className="muted">Your paper library is empty.</p>}
      </section>
      <section className="panel ov-w w-teams">
        <h2><Icon name="users" size={17} />Team activity (last 7 days)</h2>
        {data.teams.length ? <ul className="ov-teams">{data.teams.map((t) => (
          <li key={t._id}><a href={`#/teams/${t._id}`}><strong>{t.name}</strong><span className="ov-team-stats"><span><b>{t.members}</b> members</span><span><b>{t.open}</b> open tasks</span><span><b>{t.contributions}</b> contributions</span></span>
            <span className="ov-tprog" role="img" aria-label={`${pct(t.done, t.tasks)}% of team tasks done`}><i style={{ width: `${pct(t.done, t.tasks)}%` }} /></span></a></li>
        ))}</ul> : <p className="muted">Join or create a research team to see its activity here. <a href="#/teams">Research teams</a></p>}
      </section>
    </div>
  );
}

export default function Overview({ user, unread, calendar }) {
  const [data, reload] = useLoad(() => api(`/overview?tz=${new Date().getTimezoneOffset()}`));
  const [extra] = useLoad(() => api('/dashboard'));
  const [person, setPerson] = useState(null);
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  return (
    <div className="page ov-page">
      <WelcomePopup user={user} />
      <header className="ov-header">
        <div className="ov-hello">
          <h1>{greeting}, {String(user.name || '').split(' ')[0] || 'researcher'}</h1>
          <p>{new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })} · {data ? (data.counts.overdueTasks ? `${data.counts.overdueTasks} overdue task${data.counts.overdueTasks > 1 ? 's' : ''} need attention.` : data.counts.pendingTasks ? `${data.counts.pendingTasks} open task${data.counts.pendingTasks > 1 ? 's' : ''}, nothing overdue.` : 'Here is where your research stands today.') : 'Loading your workspace…'}</p>
        </div>
        <GlobalSearch onPerson={setPerson} />
        <div className="ov-header-actions">
          <a className="ov-bell" href="#/notifications" aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}><Icon name="bell" size={20} />{unread > 0 && <span className="ov-bell-n">{unread > 99 ? '99+' : unread}</span>}</a>
          <a className="ov-me" href="#/profile" title="My profile"><Avatar user={user} size={40} /><span><strong>{user.name}</strong><small>{roleLabel[user.role]}</small></span></a>
        </div>
      </header>
      {!data ? <div className="page-loading">Loading your workspace…</div> : (
        <>
          <SummaryCards c={data.counts} />
          <Projects projects={data.projects} />
          <Tasks data={data} me={user} reload={reload} />
          <Widgets data={data} />
          <section className="ov-section"><div className="ov-section-head"><h2>Research progress</h2><a className="btn small ghost" href="#/progress">Open progress charts</a></div><ProgressSnapshot go={(r) => go(`/${r}`)} /></section>
          {calendar}
          {extra && (
            <div className="grid-2">
              <section className="panel">
                <h2>Profile strength</h2>
                <div className="completeness"><strong>{extra.completeness.percent}%</strong><Progress value={extra.completeness.percent} /></div>
                {extra.completeness.missing.length ? <p className="muted">Add {extra.completeness.missing.slice(0, 3).join(', ').toLowerCase()} so the recommendation engine can match you better.</p> : <p className="muted">Your profile is complete.</p>}
                <a className="btn ghost" href="#/profile">Edit profile</a>
              </section>
              <section className="panel">
                <div className="row-between"><h2>Suggested collaborators</h2><a className="btn ghost small" href="#/discover">See all</a></div>
                {extra.people.length ? (
                  <div className="people-row">
                    {extra.people.map((r) => (
                      <button key={r.user._id} className="person-mini" onClick={() => setPerson(r.user._id)}>
                        <Avatar user={r.user} size={44} />
                        <div><strong>{r.user.name}</strong><small>{r.reasons[0] || roleLabel[r.user.role]}</small></div>
                        <ScoreRing value={r.score} size={42} />
                      </button>
                    ))}
                  </div>
                ) : <p className="muted">Add research domains and interests to your profile to get suggestions.</p>}
              </section>
            </div>
          )}
        </>
      )}
      {person && <PersonModal id={person} onClose={() => setPerson(null)} />}
    </div>
  );
}

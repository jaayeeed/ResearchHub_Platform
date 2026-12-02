import React, { useState } from 'react';
import { PinButton, togglePin } from '../components/PinButton.jsx';
import { api, confirmAction, Empty, Field, fmtDate, fmtDeadline, Icon, Modal, Tabs, TagInput, toast, toastError, toInputDate, toInputTime, useLoad, ViewNav } from '../components/ui.jsx';

export const COLUMNS = [['todo', 'To do'], ['in-progress', 'In progress'], ['review', 'Review'], ['done', 'Completed']];

// Sorting is done by the server (GET /tasks?sort=...); pinned tasks stay on top
export const TASK_SORTS = [
  ['smart', 'Smart order (priority + deadline)'],
  ['priority-desc', 'Priority: high to low'],
  ['priority-asc', 'Priority: low to high'],
  ['deadline', 'Deadline: soonest first'],
  ['newest', 'Newest first'],
];

const savedSort = () => { try { return localStorage.getItem('taskSort') || 'smart'; } catch { return 'smart'; } };

export function useTaskSort() {
  const [sort, setSort] = useState(savedSort);
  const change = (v) => { setSort(v); try { localStorage.setItem('taskSort', v); } catch { /* storage unavailable */ } };
  return [sort, change];
}

export const SortSelect = ({ value, onChange }) => (
  <label className="sort-select">
    <Icon name="sort" size={16} />
    <select value={value} onChange={(e) => onChange(e.target.value)} aria-label="Sort tasks">
      {TASK_SORTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
    </select>
  </label>
);

const PRIORITY_LABEL = { urgent: 'Urgent', high: 'High', medium: 'Medium', low: 'Low' };

export const PriorityChip = ({ p }) => <span className={`prio prio-${p}`}><i aria-hidden="true" />{PRIORITY_LABEL[p] || p}</span>;

// colour depends on how close the deadline is
export function DeadlineChip({ t }) {
  if (!t.deadline) return null;
  const done = t.status === 'done';
  const overdue = !done && t.urgency?.label === 'Overdue';
  const soon = !done && !overdue && new Date(t.deadline) - Date.now() < 3 * 86400000;
  return <span className={`due ${overdue ? 'overdue' : soon ? 'soon' : ''} ${done ? 'done' : ''}`}><Icon name="calendar" size={13} />{overdue ? 'Overdue · ' : ''}{fmtDeadline(t.deadline, t.deadlineHasTime)}</span>;
}

// Board and list, also used by team task tabs. Cards can be dragged between columns;
// the status menu does the same for keyboard users.
export function TaskBoard({ tasks, view, onOpen, onMove, onPin, showAssignee, hidePinned }) {
  const pinned = tasks.filter((t) => t.pinned);
  const [over, setOver] = useState(null);
  const drop = (e, status) => {
    e.preventDefault();
    setOver(null);
    const id = e.dataTransfer.getData('text/task');
    const t = tasks.find((x) => x._id === id);
    if (t && t.status !== status) onMove(t, status);
  };
  return (
    <>
      {!hidePinned && pinned.length > 0 && (
        <section className="pinned-strip" aria-label="Pinned tasks">
          <h3><Icon name="pin" size={15} />Pinned</h3>
          <div className="pinned-items">
            {pinned.map((t) => (
              <button key={t._id} className={`pinned-item pr-border-${t.priority}`} onClick={() => onOpen(t)}>
                <strong>{t.title}</strong>
                <small className="muted">{t.status === 'done' ? 'Completed' : t.deadline ? `Due ${fmtDeadline(t.deadline, t.deadlineHasTime)}` : PRIORITY_LABEL[t.priority]}</small>
              </button>
            ))}
          </div>
        </section>
      )}
      {view === 'board' ? (
        <div className="board kanban">
          {COLUMNS.map(([key, label]) => {
            const col = tasks.filter((t) => t.status === key);
            return (
              <section key={key} className={`column col-${key} ${over === key ? 'drop-over' : ''}`} aria-label={`${label}, ${col.length} tasks`}
                onDragOver={(e) => { e.preventDefault(); setOver(key); }} onDragLeave={() => setOver((o) => (o === key ? null : o))} onDrop={(e) => drop(e, key)}>
                <h3>{label} <span>{col.length}</span></h3>
                {col.map((t) => <TaskCard key={t._id} t={t} onOpen={() => onOpen(t)} onMove={onMove} onPin={onPin} showAssignee={showAssignee} />)}
                {!col.length && <p className="column-empty">{key === 'done' ? 'Finished tasks land here' : 'Drop a task here'}</p>}
              </section>
            );
          })}
        </div>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th aria-label="Pin" /><th>Task</th><th>Priority</th><th>Deadline</th><th>{showAssignee ? 'Assigned to' : 'Project'}</th><th>Status</th></tr></thead>
            <tbody>
              {tasks.map((t) => (
                <tr key={t._id} className={t.status === 'done' ? 'faded' : ''}>
                  <td className="pin-cell"><PinButton pinned={t.pinned} onClick={() => onPin(t)} label={t.title} /></td>
                  <td>
                    <button className="link strong" onClick={() => onOpen(t)}>{t.title}</button>
                    {t.urgency.label && t.status !== 'done' && <span className={`badge ${t.urgency.label === 'Overdue' ? 'danger' : 'warn'}`}>{t.urgency.label}</span>}
                    {t.team?.name && <span className="badge team-badge">{t.team.name}</span>}
                  </td>
                  <td><span className={`badge pr-${t.priority}`}>{t.priority}</span></td>
                  <td>{fmtDeadline(t.deadline, t.deadlineHasTime)}</td>
                  <td>{showAssignee ? t.assignee?.name || <span className="muted">Unassigned</span> : t.project?.title || t.team?.name || '—'}</td>
                  <td>
                    <select value={t.status} disabled={t.access === 'view'} onChange={(e) => onMove(t, e.target.value)} aria-label="Status">{COLUMNS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

const DAY_MS = 86400000;

const startToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };

// Overdue / Today / Next 7 days / Later
function groupByDeadline(tasks) {
  const t0 = startToday();
  const groups = [['Overdue', []], ['Today', []], ['Next 7 days', []], ['Later', []]];
  tasks.filter((t) => t.deadline && t.status !== 'done').sort((a, b) => new Date(a.deadline) - new Date(b.deadline)).forEach((t) => {
    const d = new Date(t.deadline).getTime();
    const g = t.urgency?.label === 'Overdue' ? 0 : d < t0 + DAY_MS ? 1 : d < t0 + 8 * DAY_MS ? 2 : 3;
    groups[g][1].push(t);
  });
  return groups.filter(([, list]) => list.length);
}

function TaskLine({ t, onOpen, onPin }) {
  return (
    <li className={`task-line pr-border-${t.priority}`}>
      <PinButton pinned={t.pinned} onClick={() => onPin(t)} label={t.title} />
      <button className="task-line-main" onClick={() => onOpen(t)}>
        <strong>{t.title}</strong>
        <small className="muted">{[t.project?.title, t.team?.name].filter(Boolean).join(' · ') || 'Personal task'}</small>
      </button>
      <PriorityChip p={t.priority} />
      {t.status === 'done' ? <span className="due done"><Icon name="check" size={13} />{t.completedAt ? `Completed ${fmtDate(t.completedAt)}` : 'Completed'}</span> : <DeadlineChip t={t} />}
      <span className={`badge st-${t.status}`}>{COLUMNS.find(([k]) => k === t.status)?.[1]}</span>
    </li>
  );
}

export function TasksPage() {
  const [section, setSection] = useState('overview');
  const [projectFilter, setProjectFilter] = useState('');
  const [sort, setSort] = useTaskSort();
  const [all, reload] = useLoad(() => api(`/tasks?${new URLSearchParams({ sort })}`), [sort]);
  const [projects] = useLoad(() => api('/projects'));
  const [view, setView] = useState('board');
  const [editing, setEditing] = useState(null);

  const move = async (t, status) => {
    try { await api(`/tasks/${t._id}`, { method: 'PUT', body: { status } }); toast(`Moved to ${COLUMNS.find(([k]) => k === status)[1]}`); reload(); } catch (e) { toastError(e); }
  };
  const pin = (t) => togglePin('tasks', t, reload);
  const tasks = all || [];
  const mine = tasks.filter((t) => !t.team && (!projectFilter || (t.project?._id || t.project) === projectFilter));
  const assigned = tasks.filter((t) => t.team);
  const open = tasks.filter((t) => t.status !== 'done');
  const weekAgo = Date.now() - 7 * DAY_MS;
  const t0 = startToday();
  const completed = tasks.filter((t) => t.status === 'done').sort((a, b) => new Date(b.completedAt || b.updatedAt) - new Date(a.completedAt || a.updatedAt));
  const upcoming = groupByDeadline(tasks);
  const counts = {
    open: open.length,
    progress: tasks.filter((t) => t.status === 'in-progress').length,
    review: tasks.filter((t) => t.status === 'review').length,
    overdue: open.filter((t) => t.urgency?.label === 'Overdue').length,
    week: open.filter((t) => t.deadline && new Date(t.deadline) >= t0 && new Date(t.deadline) < t0 + 7 * DAY_MS).length,
    doneWeek: completed.filter((t) => new Date(t.completedAt || t.updatedAt) > weekAgo).length,
  };
  const lineProps = { onOpen: setEditing, onPin: pin };
  const boardTools = (withProject) => (
    <div className="toolbar">
      <Tabs tabs={[['board', 'Board'], ['list', 'List']]} value={view} onChange={setView} />
      <SortSelect value={sort} onChange={setSort} />
      {withProject && (
        <select value={projectFilter} onChange={(e) => setProjectFilter(e.target.value)} aria-label="Filter by project">
          <option value="">All projects</option>{projects?.map((p) => <option key={p._id} value={p._id}>{p.title}</option>)}
        </select>
      )}
    </div>
  );

  return (
    <div className="page">
      <header className="page-head">
        <div><h1>Tasks</h1><p className="lead">Plan research work with priorities and deadlines. Team tasks assigned to you appear here too.</p></div>
        <button className="btn primary" onClick={() => setEditing({})}><Icon name="plus" />New task</button>
      </header>
      <ViewNav label="Task sections" value={section} onChange={setSection} items={[
        ['overview', 'Overview', 'chart'], ['mine', 'My tasks', 'check', all ? mine.filter((t) => t.status !== 'done').length : null],
        ['assigned', 'Assigned to me', 'users', all ? assigned.filter((t) => t.status !== 'done').length : null], ['pinned', 'Pinned', 'pin', all ? tasks.filter((t) => t.pinned).length : null],
        ['upcoming', 'Upcoming deadlines', 'calendar', all ? counts.overdue + counts.week : null], ['completed', 'Completed', 'award', all ? completed.length : null],
      ]} />

      {!all ? <div className="page-loading">Loading…</div> : !tasks.length ? (
        <Empty title="No tasks yet" text="Break your research into small tasks with deadlines. They also appear in the calendar on the Overview page." action={<button className="btn primary" onClick={() => setEditing({})}>Add a task</button>} />
      ) : (
        <>
          {section === 'overview' && (
            <>
              <section className="summary-tiles six task-tiles" aria-label="Task summary">
                {[['Open tasks', counts.open, 'not completed'], ['In progress', counts.progress, 'being worked on'], ['In review', counts.review, 'waiting for a check'],
                  ['Overdue', counts.overdue, 'past the deadline', counts.overdue > 0], ['Due this week', counts.week, 'next 7 days'], ['Completed', counts.doneWeek, 'in the last 7 days']].map(([l, n, sub, alert]) => (
                  <div key={l} className={`summary-tile ${alert ? 'alert' : ''}`}><strong>{n}</strong><span>{l}</span><small>{sub}</small></div>
                ))}
              </section>
              <div className="grid-2 task-overview">
                <section className="panel">
                  <div className="row-between"><h2><Icon name="calendar" size={18} /> Upcoming deadlines</h2><a className="link" href="#/dashboard">Open calendar</a></div>
                  {upcoming.length ? upcoming.slice(0, 2).map(([g, list]) => (
                    <div key={g}><h4 className={`group-label ${g === 'Overdue' ? 'danger-text' : ''}`}>{g}</h4><ul className="task-lines">{list.slice(0, 4).map((t) => <TaskLine key={t._id} t={t} {...lineProps} />)}</ul></div>
                  )) : <p className="chart-empty">No open task has a deadline.</p>}
                  {upcoming.length > 0 && <button className="btn ghost small" onClick={() => setSection('upcoming')}>See all deadlines</button>}
                </section>
                <section className="panel">
                  <h2><Icon name="pin" size={18} /> Pinned</h2>
                  {tasks.some((t) => t.pinned) ? <ul className="task-lines">{tasks.filter((t) => t.pinned).slice(0, 5).map((t) => <TaskLine key={t._id} t={t} {...lineProps} />)}</ul>
                    : <p className="chart-empty">Pin important tasks to keep them here and at the top of every list.</p>}
                  <h2 className="mt"><Icon name="award" size={18} /> Recently completed</h2>
                  {completed.length ? <ul className="task-lines">{completed.slice(0, 3).map((t) => <TaskLine key={t._id} t={t} {...lineProps} />)}</ul> : <p className="chart-empty">Completed tasks will show here.</p>}
                </section>
              </div>
              <h2 className="section-title">Board</h2>
              <TaskBoard tasks={tasks.filter((t) => t.status !== 'done' || new Date(t.completedAt || t.updatedAt) > weekAgo)} view="board" onOpen={setEditing} onMove={move} onPin={pin} hidePinned />
            </>
          )}
          {section === 'mine' && (
            <>
              {boardTools(true)}
              <p className="info-note"><Icon name="pin" size={16} />Drag cards between columns, or use the status menu. {sort === 'smart' ? 'Smart order combines priority with how close the deadline is.' : ''}</p>
              {mine.length ? <TaskBoard tasks={mine} view={view} onOpen={setEditing} onMove={move} onPin={pin} />
                : <Empty title="No personal tasks" text={projectFilter ? 'No tasks in this project.' : 'Create a task for your own research.'} action={<button className="btn primary" onClick={() => setEditing({})}>New task</button>} />}
            </>
          )}
          {section === 'assigned' && (
            <>
              {boardTools(false)}
              {assigned.length ? <TaskBoard tasks={assigned} view={view} onOpen={setEditing} onMove={move} onPin={pin} />
                : <Empty title="Nothing assigned to you" text="When a teammate assigns you a team task, it appears here." />}
            </>
          )}
          {section === 'pinned' && (tasks.some((t) => t.pinned) ? <ul className="task-lines big">{tasks.filter((t) => t.pinned).map((t) => <TaskLine key={t._id} t={t} {...lineProps} />)}</ul>
            : <Empty title="No pinned tasks" text="Use the pin on any task to keep it here and at the top of your lists." />)}
          {section === 'upcoming' && (upcoming.length ? upcoming.map(([g, list]) => (
            <section key={g} className="deadline-group"><h3 className={g === 'Overdue' ? 'danger-text' : ''}>{g} <span>{list.length}</span></h3><ul className="task-lines big">{list.map((t) => <TaskLine key={t._id} t={t} {...lineProps} />)}</ul></section>
          )) : <Empty title="No upcoming deadlines" text="Give tasks a deadline and they show here and in the calendar." />)}
          {section === 'completed' && (completed.length ? <ul className="task-lines big">{completed.map((t) => <TaskLine key={t._id} t={t} {...lineProps} />)}</ul>
            : <Empty title="Nothing completed yet" text="Move a task to Completed when it is finished." />)}
        </>
      )}
      {editing && <TaskForm task={editing} projects={projects || []} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
    </div>
  );
}

function TaskCard({ t, onOpen, onMove, onPin, showAssignee }) {
  const canDrag = t.access !== 'view';
  return (
    <article className={`task-card pr-border-${t.priority} ${t.pinned ? 'is-pinned' : ''}`} draggable={canDrag}
      onDragStart={(e) => { e.dataTransfer.setData('text/task', t._id); e.dataTransfer.effectAllowed = 'move'; e.currentTarget.classList.add('dragging'); }}
      onDragEnd={(e) => e.currentTarget.classList.remove('dragging')}>
      <div className="task-top">
        <button className="task-title" onClick={onOpen}>{t.title}</button>
        <PinButton pinned={t.pinned} onClick={() => onPin(t)} label={t.title} />
      </div>
      <div className="task-meta">
        <PriorityChip p={t.priority} />
        <DeadlineChip t={t} />
      </div>
      {t.team?.name && <small className="muted"><Icon name="users" size={12} /> {t.team.name}</small>}
      {showAssignee && <small className="muted">{t.assignee ? <>Assigned to <strong>{t.assignee.name}</strong></> : 'Unassigned'}</small>}
      {!showAssignee && t.project?.title && <small className="muted"><Icon name="chart" size={12} /> {t.project.title}</small>}
      <select value={t.status} disabled={t.access === 'view'} onChange={(e) => onMove(t, e.target.value)} aria-label="Move task">{COLUMNS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
    </article>
  );
}

// Personal task, or a team task when `team` is set (assignee instead of project)
export function TaskForm({ task, projects = [], team, onClose, onSaved }) {
  const [f, setF] = useState({
    title: task.title || '', description: task.description || '', priority: task.priority || 'medium', status: task.status || 'todo',
    deadline: toInputDate(task.deadline, task.deadlineHasTime), time: task.deadlineHasTime ? toInputTime(task.deadline) : '',
    project: task.project?._id || task.project || '', tags: task.tags || [],
    assignee: task.assignee?._id || task.assignee || '',
  });
  const [saving, setSaving] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const statusOnly = task.access === 'status';
  const readOnly = task.access === 'view';
  const isTeam = !!team || !!task.team;

  const save = async (e) => {
    e.preventDefault();
    setSaving(true);
    // Without a time the deadline covers the whole day
    const { time, ...rest } = f;
    const when = f.deadline ? (time ? { deadline: new Date(`${f.deadline}T${time}`).toISOString(), deadlineHasTime: true } : { deadline: f.deadline, deadlineHasTime: false }) : { deadline: '', deadlineHasTime: false };
    const full = { ...rest, ...when };
    const body = statusOnly ? { status: f.status } : isTeam ? { ...full, project: undefined } : { ...full, assignee: undefined };
    const url = task._id ? `/tasks/${task._id}` : team ? `/teams/${team._id}/tasks` : '/tasks';
    try { await api(url, { method: task._id ? 'PUT' : 'POST', body }); toast(task._id ? 'Task updated' : 'Task added'); onSaved(); } catch (err) { toastError(err); } finally { setSaving(false); }
  };
  const remove = async () => {
    if (!(await confirmAction(`"${task.title}" will be deleted${isTeam ? ' for everyone in the team' : ''}.`, { title: 'Delete task', confirmLabel: 'Delete', danger: true }))) return;
    try { await api(`/tasks/${task._id}`, { method: 'DELETE' }); toast('Task deleted'); onSaved(); } catch (e) { toastError(e); }
  };
  const locked = statusOnly || readOnly;
  return (
    <Modal title={task._id ? (readOnly ? 'Task' : 'Edit task') : 'New task'} onClose={onClose}>
      <form onSubmit={save}>
        {statusOnly && <p className="note">This team task is assigned to you. You can update its status.</p>}
        {readOnly && <p className="note">Only the person who created this task, its assignee or a team admin can change it.</p>}
        <fieldset disabled={locked} className="plain">
          <Field label="Title"><input required value={f.title} onChange={set('title')} placeholder="Collect survey responses" /></Field>
          <Field label="Details"><textarea rows={3} value={f.description} onChange={set('description')} /></Field>
        </fieldset>
        <div className="grid-2 tight">
          <Field label="Priority"><select disabled={locked} value={f.priority} onChange={set('priority')}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option><option value="urgent">Urgent</option></select></Field>
          <Field label="Status"><select disabled={readOnly} value={f.status} onChange={set('status')}>{COLUMNS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          <Field label="Deadline">
            <div className="date-time">
              <input disabled={locked} type="date" value={f.deadline} onChange={set('deadline')} aria-label="Deadline date" />
              <input disabled={locked || !f.deadline} type="time" value={f.time} onChange={set('time')} aria-label="Deadline time (optional)" title="Time (optional)" />
            </div>
          </Field>
          {isTeam ? (
            <Field label="Assigned to">
              <select disabled={locked} value={f.assignee} onChange={set('assignee')}>
                <option value="">Unassigned</option>
                {(team?.members || []).map((m) => <option key={m.user._id} value={m.user._id}>{m.user.name}</option>)}
              </select>
            </Field>
          ) : (
            <Field label="Project"><select value={f.project} onChange={set('project')}><option value="">No project</option>{projects.map((p) => <option key={p._id} value={p._id}>{p.title}</option>)}</select></Field>
          )}
        </div>
        {!locked && <Field label="Tags"><TagInput value={f.tags} onChange={(v) => setF({ ...f, tags: v })} placeholder="writing, experiment…" /></Field>}
        <div className="btn-row end">
          {task._id && task.access !== 'status' && !readOnly && <button type="button" className="btn ghost danger-text" onClick={remove}>Delete</button>}
          <button type="button" className="btn ghost" onClick={onClose}>{readOnly ? 'Close' : 'Cancel'}</button>
          {!readOnly && <button className="btn primary" disabled={saving}>{saving ? 'Saving…' : 'Save task'}</button>}
        </div>
      </form>
    </Modal>
  );
}

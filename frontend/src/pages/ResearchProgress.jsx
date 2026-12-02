import React, { useState, useEffect } from 'react';
import { api, ChartLegend, ChartTable, confirmAction, Doughnut, Empty, Field, fmtDate, HBarChart, Icon, LineChart, Modal, pctOf, Progress, StackedBar, toast, toastError, toInputDate, useLoad, WORK_SERIES } from '../components/ui.jsx';

const STATUS_LABEL = { planning: 'Planning', active: 'Active', 'on-hold': 'On hold', completed: 'Completed' };

// Analytics shared by this page and the Overview; reloads after changes and when the tab regains focus
const PERIOD_LABEL = { week: 'Weekly', month: 'Monthly', year: 'Yearly' };

const METRICS = {
  percent: { label: 'Completion', unit: '%', max: 100, text: 'Share of your tasks finished by the end of each period' },
  completed: { label: 'Tasks completed', unit: '', text: 'Tasks marked done in each period' },
  hours: { label: 'Hours logged', unit: ' h', text: 'Hours recorded in project activity logs' },
};

const bucketLabel = (start, period, long) => {
  const d = new Date(`${start}T00:00:00Z`);
  const o = { timeZone: 'UTC' };
  if (period === 'year') return String(d.getUTCFullYear());
  if (period === 'month') return d.toLocaleDateString('en-GB', { ...o, month: 'short', ...(long || d.getUTCMonth() === 0 ? { year: 'numeric' } : {}) });
  return `${long ? 'Week of ' : ''}${d.toLocaleDateString('en-GB', { ...o, day: 'numeric', month: 'short', ...(long ? { year: 'numeric' } : {}) })}`;
};

function useAnalytics(project, period) {
  const [data, reload, loading] = useLoad(() => api(`/progress/analytics?project=${project}&period=${period}`), [project, period]);
  useEffect(() => {
    let timer;
    const later = () => { clearTimeout(timer); timer = setTimeout(reload, 400); };
    const onVisible = () => document.visibilityState === 'visible' && later();
    window.addEventListener('data:changed', later);
    window.addEventListener('focus', later);
    document.addEventListener('visibilitychange', onVisible);
    return () => { clearTimeout(timer); window.removeEventListener('data:changed', later); window.removeEventListener('focus', later); document.removeEventListener('visibilitychange', onVisible); };
  }, [reload]);
  return [data, loading];
}

const workParts = (w) => WORK_SERIES.map((s) => ({ ...s, value: w[s.key] }));

const taskParts = (t) => [
  { key: 'done', label: 'Completed', color: 'var(--chart-done)', value: t.done },
  { key: 'in-progress', label: 'In progress', color: 'var(--chart-active)', value: t['in-progress'] },
  { key: 'todo', label: 'Pending', color: 'var(--chart-pending)', value: t.todo },
];

export function OverallProgress({ overall, title = 'Overall progress' }) {
  const parts = workParts(overall);
  return (
    <section className="panel chart-panel">
      <h3>{title}</h3>
      <div className="hero-stat"><strong>{overall.percent}%</strong><span>complete, {overall.completed} of {overall.total} work items</span></div>
      <StackedBar parts={parts} total={overall.total} unit="Work items" />
      <ChartLegend items={parts.map((p) => ({ ...p, value: p.value }))} />
      <p className="chart-note">Work items are milestones plus tasks{overall.total ? ` (${overall.milestones} milestones, ${overall.tasks} tasks)` : ''}.</p>
      {!overall.total && <p className="chart-empty">Add milestones to a project or create tasks to see progress here.</p>}
    </section>
  );
}

export function TaskStatusChart({ tasks, children }) {
  const parts = taskParts(tasks);
  const total = parts.reduce((s, p) => s + p.value, 0);
  return (
    <section className="panel chart-panel">
      <h3>Task status</h3>
      {total ? (
        <div className="doughnut-wrap">
          <Doughnut parts={parts} total={total} />
          <ul className="chart-legend stacked">
            {parts.map((p) => <li key={p.key}><i style={{ background: p.color }} />{p.label}<b>{p.value}</b><small>{pctOf(p.value, total)}%</small></li>)}
          </ul>
        </div>
      ) : <p className="chart-empty">No tasks yet. Tasks you create or that are assigned to you are counted here.</p>}
      {children}
    </section>
  );
}

export function ProgressAnalytics() {
  const [project, setProject] = useState('all');
  const [period, setPeriod] = useState('week');
  const [metric, setMetric] = useState('percent');
  const [data, loading] = useAnalytics(project, period);
  if (!data) return <section className="panel"><div className="page-loading">Loading progress charts…</div></section>;
  const { summary: sm, overall, tasks, timeline, comparison } = data;
  const m = METRICS[metric];
  const noHistory = timeline.every((b) => (metric === 'percent' ? b.percent === null : !b[metric]));
  const points = timeline.map((b) => ({
    label: bucketLabel(b.start, period),
    value: metric === 'percent' ? b.percent : b[metric],
    tip: (
      <>
        <strong>{bucketLabel(b.start, period, true)}</strong>
        <span className="tip-row"><span>Completion by the end</span><b>{b.percent === null ? 'No tasks yet' : `${b.percent}% (${b.doneSoFar} of ${b.tasksSoFar})`}</b></span>
        <span className="tip-row"><span>Tasks completed</span><b>{b.completed}</b></span>
        <span className="tip-row"><span>Tasks added</span><b>{b.created}</b></span>
        <span className="tip-row"><span>Hours logged</span><b>{b.hours}</b></span>
      </>
    ),
  }));
  const tiles = [
    ['Total projects', sm.totalProjects], ['Completed projects', sm.completedProjects], ['Active projects', sm.activeProjects],
    ['Total tasks', sm.totalTasks], ['Completed tasks', sm.completedTasks], ['Pending tasks', sm.pendingTasks, 'not started yet'], ['Overdue tasks', sm.overdueTasks, null, sm.overdueTasks > 0],
  ];
  const nothing = !sm.totalProjects && !sm.totalTasks;

  return (
    <div className={`analytics ${loading ? 'is-loading' : ''}`}>
      <div className="analytics-filters">
        <label className="inline-field">
          <span>Project</span>
          <select value={project} onChange={(e) => setProject(e.target.value)} aria-label="Filter by project">
            <option value="all">All projects and tasks</option>
            {data.projects.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
          </select>
        </label>
        <div className="segmented small" role="tablist" aria-label="Time range">
          {Object.entries(PERIOD_LABEL).map(([k, l]) => <button key={k} role="tab" aria-selected={period === k} className={period === k ? 'active' : ''} onClick={() => setPeriod(k)}>{l}</button>)}
        </div>
      </div>

      <section className="summary-tiles" aria-label="Progress summary">
        {tiles.map(([label, n, sub, alert]) => (
          <div key={label} className={`summary-tile ${alert ? 'alert' : ''}`}>
            <strong>{n}</strong><span>{label}</span>{sub && <small>{sub}</small>}
          </div>
        ))}
      </section>

      {nothing ? (
        <Empty title="No progress data yet" text="Create a project with milestones, or add tasks, and your progress charts will appear here." />
      ) : (
        <>
          <div className="grid-2 charts-row">
            <OverallProgress overall={overall} title={data.project ? `Progress: ${data.project.title}` : 'Overall progress'} />
            <TaskStatusChart tasks={tasks} />
          </div>

          <section className="panel chart-panel">
            <div className="chart-head">
              <div><h3>Progress over time</h3><p className="chart-note">{m.text}, {PERIOD_LABEL[period].toLowerCase()}.</p></div>
              <div className="segmented small" role="tablist" aria-label="What to show">
                {Object.entries(METRICS).map(([k, v]) => <button key={k} role="tab" aria-selected={metric === k} className={metric === k ? 'active' : ''} onClick={() => setMetric(k)}>{v.label}</button>)}
              </div>
            </div>
            {noHistory
              ? <p className="chart-empty">No {metric === 'hours' ? 'hours logged' : 'task activity'} in this time range yet.</p>
              : <LineChart points={points} max={m.max} unit={m.unit} ariaLabel={`${m.label} over time`} />}
            <ChartTable caption="Progress over time" head={['Period', 'Completion', 'Completed', 'Added', 'Hours']}
              rows={timeline.map((b) => [bucketLabel(b.start, period, true), b.percent === null ? '—' : `${b.percent}%`, b.completed, b.created, b.hours])} />
          </section>

          <section className="panel chart-panel">
            <div className="chart-head"><div><h3>Project comparison</h3><p className="chart-note">Completion of each of your projects (milestones and tasks).</p></div></div>
            {comparison.length ? (
              <>
                <HBarChart items={[...comparison].sort((a, b) => b.percent - a.percent).map((p) => ({
                  id: p.id, label: p.title, value: p.percent, muted: project !== 'all' && project !== p.id,
                  tip: <><strong>{p.title}</strong>
                    <span className="tip-row"><span>Complete</span><b>{p.percent}%</b></span>
                    <span className="tip-row"><span>Done</span><b>{p.completed} of {p.total}</b></span>
                    <span className="tip-row"><span>In progress</span><b>{p.ongoing}</b></span>
                    <span className="tip-row"><span>Status</span><b>{STATUS_LABEL[p.status]}</b></span></>,
                }))} />
                <ChartTable caption="Project comparison" head={['Project', 'Complete', 'Done', 'In progress', 'Pending', 'Status']}
                  rows={comparison.map((p) => [p.title, `${p.percent}%`, `${p.completed} of ${p.total}`, p.ongoing, p.pending, STATUS_LABEL[p.status]])} />
              </>
            ) : <p className="chart-empty">You have no projects yet. Create one to compare progress.</p>}
          </section>
        </>
      )}
    </div>
  );
}

// Compact version for the Overview
export function ProgressSnapshot({ go }) {
  const [data] = useAnalytics('all', 'week');
  if (!data || (!data.summary.totalProjects && !data.summary.totalTasks)) return null;
  return (
    <div className="grid-2 charts-row snapshot">
      <OverallProgress overall={data.overall} title="Research progress" />
      <TaskStatusChart tasks={data.tasks}>
        <button className="btn ghost chart-link" onClick={() => go('progress')}>Open progress charts</button>
      </TaskStatusChart>
    </div>
  );
}

// openProject comes from #/progress/<id> and opens that project directly
export function ProgressPage({ openProject = null }) {
  const [projects, reload] = useLoad(() => api('/projects'));
  const [editing, setEditing] = useState(null);
  const [openId, setOpenIdState] = useState(openProject);
  const setOpenId = (id) => { setOpenIdState(id); if (!id && openProject) window.location.hash = '/progress'; };
  const refresh = () => reload();
  const open = projects?.find((p) => p._id === openId);

  return (
    <div className="page">
      <header className="page-head">
        <div><h1>Research progress</h1><p className="lead">Record milestones and daily activity for each of your research projects.</p></div>
        <button className="btn primary" onClick={() => setEditing({})}><Icon name="plus" />New project</button>
      </header>

      <ProgressAnalytics />

      {!projects ? <div className="page-loading">Loading…</div> : projects.length ? (
        <div className="card-grid wide">
          {projects.map((p) => (
            <article key={p._id} className="project-card" onClick={() => setOpenId(p._id)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setOpenId(p._id)}>
              <div className="row-between"><span className={`badge st-${p.status}`}>{STATUS_LABEL[p.status]}</span>{p.targetDate && <small className="muted">Due {fmtDate(p.targetDate)}</small>}</div>
              <h3>{p.title}</h3>
              {p.domain && <p className="muted small">{p.domain}</p>}
              <div className="progress-line"><Progress value={p.progress} /><strong>{p.progress}%</strong></div>
              <p className="muted small">{p.work.total ? `${p.work.completed} of ${p.work.total} milestones and tasks done` : 'No milestones or tasks yet'}, {p.hours} hours logged</p>
            </article>
          ))}
        </div>
      ) : <Empty title="No projects yet" text="Create a project for your thesis, paper or experiment to start tracking progress." action={<button className="btn primary" onClick={() => setEditing({})}>Create a project</button>} />}

      {editing && <ProjectForm project={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); refresh(); }} />}
      {open && <ProjectDetail project={open} onClose={() => setOpenId(null)} onEdit={() => { setEditing(open); setOpenId(null); }} onChanged={refresh} />}
    </div>
  );
}

function ProjectForm({ project, onClose, onSaved }) {
  const [f, setF] = useState({
    title: project.title || '', description: project.description || '', domain: project.domain || '', status: project.status || 'active',
    startDate: toInputDate(project.startDate), targetDate: toInputDate(project.targetDate),
    milestones: (project.milestones || []).map((m) => ({ ...m, dueDate: toInputDate(m.dueDate) })),
  });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const setM = (i, k, v) => setF({ ...f, milestones: f.milestones.map((m, j) => (j === i ? { ...m, [k]: v } : m)) });
  const [nameError, setNameError] = useState('');
  const [saving, setSaving] = useState(false);

  // checks the name while typing (case and extra spaces are ignored)
  useEffect(() => {
    const title = f.title.trim();
    if (!title || title.toLowerCase() === (project.title || '').trim().toLowerCase()) return setNameError('');
    const timer = setTimeout(() => {
      api(`/projects/name-available?${new URLSearchParams({ title, except: project._id || '' })}`)
        .then((r) => setNameError(r.available ? '' : `A project named "${title}" already exists. Please choose a different name.`))
        .catch(() => {});
    }, 350);
    return () => clearTimeout(timer);
  }, [f.title, project._id, project.title]);

  const save = async (e) => {
    e.preventDefault();
    if (!f.title.trim()) return setNameError('Give the project a title.');
    if (nameError) return toastError(new Error(nameError));
    setSaving(true);
    const body = { ...f, milestones: f.milestones.filter((m) => m.title.trim()).map((m) => ({ ...m, dueDate: m.dueDate || null })), startDate: f.startDate || null, targetDate: f.targetDate || null };
    try {
      await api(project._id ? `/projects/${project._id}` : '/projects', { method: project._id ? 'PUT' : 'POST', body });
      toast(project._id ? 'Project updated' : 'Project created');
      onSaved();
    } catch (err) {
      if (/already exists/.test(err.message)) setNameError(err.message);
      toastError(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title={project._id ? 'Edit project' : 'New project'} onClose={onClose} wide>
      <form onSubmit={save}>
        <Field label="Title" error={nameError || undefined} hint="Each project needs its own unique name">
          <input required value={f.title} onChange={set('title')} placeholder="Thesis: Crop disease detection from leaf images" aria-invalid={!!nameError} />
        </Field>
        <div className="grid-3">
          <Field label="Domain"><input value={f.domain} onChange={set('domain')} /></Field>
          <Field label="Start date"><input type="date" value={f.startDate} onChange={set('startDate')} /></Field>
          <Field label="Target date"><input type="date" value={f.targetDate} onChange={set('targetDate')} /></Field>
        </div>
        <Field label="Status">
          <select value={f.status} onChange={set('status')}>{Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        </Field>
        <Field label="Description"><textarea rows={3} value={f.description} onChange={set('description')} /></Field>
        <div className="field">
          <span className="field-label">Milestones</span>
          {f.milestones.map((m, i) => (
            <div className="milestone-edit" key={i}>
              <input type="checkbox" checked={!!m.done} onChange={(e) => setM(i, 'done', e.target.checked)} aria-label="Done" />
              <input value={m.title} onChange={(e) => setM(i, 'title', e.target.value)} placeholder="Literature review complete" />
              <input type="date" value={m.dueDate} onChange={(e) => setM(i, 'dueDate', e.target.value)} aria-label="Due date" />
              <button type="button" className="icon-btn" onClick={() => setF({ ...f, milestones: f.milestones.filter((_, j) => j !== i) })} aria-label="Remove"><Icon name="trash" size={16} /></button>
            </div>
          ))}
          <button type="button" className="btn ghost small" onClick={() => setF({ ...f, milestones: [...f.milestones, { title: '', done: false, dueDate: '' }] })}><Icon name="plus" size={15} />Add milestone</button>
        </div>
        <div className="btn-row end"><button type="button" className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" disabled={saving || !!nameError}>{saving ? 'Saving…' : 'Save project'}</button></div>
      </form>
    </Modal>
  );
}

function ProjectDetail({ project: p, onClose, onEdit, onChanged }) {
  const [log, setLog] = useState({ note: '', hours: '', date: toInputDate(new Date()) });

  const toggle = async (i) => {
    const milestones = p.milestones.map((m, j) => (j === i ? { ...m, done: !m.done } : m));
    try { await api(`/projects/${p._id}`, { method: 'PUT', body: { milestones } }); onChanged(); } catch (e) { toastError(e); }
  };
  const addLog = async (e) => {
    e.preventDefault();
    try { await api(`/projects/${p._id}/logs`, { method: 'POST', body: log }); setLog({ ...log, note: '', hours: '' }); toast('Activity recorded'); onChanged(); } catch (err) { toastError(err); }
  };
  const removeLog = async (id) => { try { await api(`/projects/${p._id}/logs/${id}`, { method: 'DELETE' }); onChanged(); } catch (e) { toastError(e); } };
  const remove = async () => {
    if (!(await confirmAction(`Delete "${p.title}" and its activity log? This cannot be undone.`, { title: 'Delete project', confirmLabel: 'Delete', danger: true }))) return;
    try { await api(`/projects/${p._id}`, { method: 'DELETE' }); toast('Project deleted'); onClose(); onChanged(); } catch (e) { toastError(e); }
  };

  return (
    <Modal title={p.title} onClose={onClose} wide>
      <div className="row-between">
        <span className={`badge st-${p.status}`}>{STATUS_LABEL[p.status]}</span>
        <div className="btn-row"><button className="btn ghost small" onClick={onEdit}><Icon name="edit" size={15} />Edit</button><button className="btn ghost small danger-text" onClick={remove}><Icon name="trash" size={15} />Delete</button></div>
      </div>
      {p.description && <p>{p.description}</p>}
      <div className="progress-line"><Progress value={p.progress} /><strong>{p.progress}%</strong></div>
      <p className="muted small">Started {fmtDate(p.startDate)}, target {fmtDate(p.targetDate)}</p>

      <h4>Milestones</h4>
      {p.milestones.length ? (
        <ul className="milestones">
          {p.milestones.map((m, i) => (
            <li key={m._id || i} className={m.done ? 'done' : ''}>
              <label><input type="checkbox" checked={m.done} onChange={() => toggle(i)} /> {m.title}</label>
              {m.dueDate && <small className="muted">{fmtDate(m.dueDate)}</small>}
            </li>
          ))}
        </ul>
      ) : <p className="muted">No milestones. Use Edit to add some.</p>}

      <h4>Activity log</h4>
      <form className="inline-add" onSubmit={addLog}>
        <input required value={log.note} onChange={(e) => setLog({ ...log, note: e.target.value })} placeholder="What did you work on?" />
        <input type="number" min="0" step="0.5" value={log.hours} onChange={(e) => setLog({ ...log, hours: e.target.value })} placeholder="Hours" className="narrow" aria-label="Hours" />
        <input type="date" value={log.date} onChange={(e) => setLog({ ...log, date: e.target.value })} aria-label="Date" />
        <button className="btn">Record</button>
      </form>
      <ul className="timeline">
        {p.logs.map((l) => (
          <li key={l._id}>
            <time>{fmtDate(l.date)}</time>
            <p>{l.note}</p>
            <span className="muted small">{l.hours ? `${l.hours} h` : ''}</span>
            <button className="icon-btn" onClick={() => removeLog(l._id)} aria-label="Delete entry"><Icon name="x" size={14} /></button>
          </li>
        ))}
      </ul>
    </Modal>
  );
}


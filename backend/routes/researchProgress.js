import express from 'express';
import { nameKey, Project, projectProgress, recordActivity, Task } from '../models.js';
import { fail, notFound, pick, wrap } from '../lib/http.js';
import { dueTime, userTz } from './calendar.js';

const router = express.Router();

const PROJECT_FIELDS = ['title', 'description', 'domain', 'status', 'startDate', 'targetDate', 'milestones'];
const withProgress = (p, tasks = []) => {
  const o = p.toJSON();
  o.work = projectProgress(o, tasks);
  o.progress = o.work.percent;
  o.hours = o.logs.reduce((s, l) => s + (l.hours || 0), 0);
  o.logs.sort((a, b) => new Date(b.date) - new Date(a.date));
  return o;
};

export const projectTasks = (p) => Task.find({ owner: p.owner, project: p._id }, 'project status');

// Unique across the platform, ignoring case and extra spaces
const nameTaken = (title, exceptId) => Project.exists({ titleKey: nameKey(title), ...(exceptId ? { _id: { $ne: exceptId } } : {}) });
const takenMessage = (title) => `A project named "${String(title).trim()}" already exists. Please choose a different name.`;

router.get('/projects', wrap(async (req, res) => {
  const list = await Project.find({ owner: req.user._id }).sort({ updatedAt: -1 });
  const tasks = await Task.find({ owner: req.user._id, project: { $in: list.map((p) => p._id) } }, 'project status');
  res.json(list.map((p) => withProgress(p, tasks.filter((t) => String(t.project) === String(p._id)))));
}));

router.get('/projects/name-available', wrap(async (req, res) => {
  const title = String(req.query.title || '');
  res.json({ available: !title.trim() || !(await nameTaken(title, req.query.except || null)) });
}));

router.post('/projects', wrap(async (req, res) => {
  const title = String(req.body.title || '').trim();
  if (!title) return res.status(400).json({ error: 'Give the project a title.' });
  if (await nameTaken(title)) return res.status(409).json({ error: takenMessage(title) });
  const p = await Project.create({ ...pick(req.body, PROJECT_FIELDS), title, titleKey: nameKey(title), owner: req.user._id });
  await recordActivity(req.user, 'project-created', { target: p._id, title: p.title });
  res.status(201).json(withProgress(p));
}));

router.put('/projects/:id', wrap(async (req, res) => {
  const data = pick(req.body, PROJECT_FIELDS);
  if (data.title !== undefined) {
    data.title = String(data.title).trim();
    if (!data.title) return res.status(400).json({ error: 'Give the project a title.' });
    if (await nameTaken(data.title, req.params.id)) return res.status(409).json({ error: takenMessage(data.title) });
    data.titleKey = nameKey(data.title);
  }
  const before = await Project.findOne({ _id: req.params.id, owner: req.user._id }).select('milestones status');
  const p = await Project.findOneAndUpdate({ _id: req.params.id, owner: req.user._id }, data, { new: true, runValidators: true });
  if (!p) return notFound(res, 'Project');
  const doneCount = (x) => (x?.milestones || []).filter((m) => m.done).length;
  if (doneCount(p) > doneCount(before) || (p.status === 'completed' && before?.status !== 'completed'))
    await recordActivity(req.user, 'progress-updated', { target: p._id, title: p.title });
  res.json(withProgress(p, await projectTasks(p)));
}));

router.delete('/projects/:id', wrap(async (req, res) => {
  await Project.deleteOne({ _id: req.params.id, owner: req.user._id });
  await Task.updateMany({ project: req.params.id, owner: req.user._id }, { project: null });
  res.json({ ok: true });
}));

// Activity log
router.post('/projects/:id/logs', wrap(async (req, res) => {
  const { note, hours, date } = req.body;
  if (!note?.trim()) return res.status(400).json({ error: 'Describe the activity.' });
  const p = await Project.findOne({ _id: req.params.id, owner: req.user._id });
  if (!p) return notFound(res, 'Project');
  p.logs.push({ note: note.trim(), hours: Math.max(0, Number(hours) || 0), date: date || Date.now() });
  await p.save();
  await recordActivity(req.user, 'progress-updated', { target: p._id, title: p.title });
  res.json(withProgress(p, await projectTasks(p)));
}));

router.delete('/projects/:id/logs/:logId', wrap(async (req, res) => {
  const p = await Project.findOne({ _id: req.params.id, owner: req.user._id });
  if (!p) return notFound(res, 'Project');
  p.logs.pull(req.params.logId);
  await p.save();
  res.json(withProgress(p, await projectTasks(p)));
}));

// Last 12 weeks
router.get('/progress/summary', wrap(async (req, res) => {
  const [projects, tasks] = await Promise.all([Project.find({ owner: req.user._id }), Task.find({ owner: req.user._id })]);
  const weekStart = (d) => {
    const x = new Date(d);
    x.setHours(0, 0, 0, 0);
    x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
    return x.getTime();
  };
  const weeks = [...Array(12)].map((_, i) => ({ start: weekStart(Date.now() - (11 - i) * 7 * 86400000), hours: 0, tasksDone: 0 }));
  const find = (d) => weeks.find((w) => w.start === weekStart(d));
  projects.forEach((p) => p.logs.forEach((l) => { const w = find(l.date); if (w) w.hours += l.hours || 0; }));
  tasks.forEach((t) => { if (t.completedAt) { const w = find(t.completedAt); if (w) w.tasksDone += 1; } });

  const list = projects.map((p) => withProgress(p, tasks.filter((t) => String(t.project) === String(p._id))));
  res.json({
    weeks,
    totals: {
      projects: list.length,
      active: list.filter((p) => p.status === 'active').length,
      completed: list.filter((p) => p.status === 'completed').length,
      hours: list.reduce((s, p) => s + p.hours, 0),
      avgProgress: list.length ? Math.round(list.reduce((s, p) => s + p.progress, 0) / list.length) : 0,
      tasksDone: tasks.filter((t) => t.status === 'done').length,
      tasksOpen: tasks.filter((t) => t.status !== 'done').length,
    },
  });
}));

// Progress analytics. Tasks are the ones the user created or is assigned to (each counted once),
// milestones come from the user's projects. All periods use the user's time zone.
const PERIODS = { week: 12, month: 12, year: 5 };

// Start of the week, month or year containing t, as a UTC timestamp
function bucketStart(t, period, tz) {
  const d = new Date(t - tz * 60000);
  d.setUTCHours(0, 0, 0, 0);
  if (period === 'week') d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  if (period === 'month') d.setUTCDate(1);
  if (period === 'year') d.setUTCMonth(0, 1);
  return d.getTime() + tz * 60000;
}
function nextBucket(start, period, tz) {
  const d = new Date(start - tz * 60000);
  if (period === 'week') d.setUTCDate(d.getUTCDate() + 7);
  if (period === 'month') d.setUTCMonth(d.getUTCMonth() + 1);
  if (period === 'year') d.setUTCFullYear(d.getUTCFullYear() + 1);
  return d.getTime() + tz * 60000;
}
// older tasks without completedAt fall back to updatedAt
const finishedAt = (t) => (t.status === 'done' ? new Date(t.completedAt || t.updatedAt).getTime() : null);

router.get('/progress/analytics', wrap(async (req, res) => {
  const me = req.user._id;
  const tz = userTz(req.user);
  const period = PERIODS[req.query.period] ? req.query.period : 'week';
  const projectId = req.query.project && req.query.project !== 'all' ? String(req.query.project) : null;

  const projects = await Project.find({ owner: me }).sort({ updatedAt: -1 });
  const selected = projectId ? projects.find((p) => String(p._id) === projectId) : null;
  if (projectId && !selected) return fail(res, 404, 'Project not found.');

  const allTasks = await Task.find({ $or: [{ owner: me }, { assignee: me }] }, 'title status priority deadline deadlineHasTime project owner team createdAt updatedAt completedAt');
  const ownProjectTasks = (p) => allTasks.filter((t) => String(t.project) === String(p._id) && String(t.owner) === String(me));
  const tasks = selected ? ownProjectTasks(selected) : allTasks;
  const scopeProjects = selected ? [selected] : projects;
  const now = Date.now();

  const milestones = scopeProjects.flatMap((p) => p.milestones);
  const msDone = milestones.filter((m) => m.done).length;
  const byStatus = { done: 0, 'in-progress': 0, todo: 0 };
  // review counts as in progress
  tasks.forEach((t) => { const k = t.status === 'review' ? 'in-progress' : t.status; byStatus[k] = (byStatus[k] || 0) + 1; });
  const workTotal = tasks.length + milestones.length;
  const overall = {
    completed: byStatus.done + msDone, ongoing: byStatus['in-progress'], pending: byStatus.todo + (milestones.length - msDone),
    total: workTotal, milestones: milestones.length, tasks: tasks.length,
    percent: workTotal ? Math.round(((byStatus.done + msDone) / workTotal) * 100) : selected?.status === 'completed' ? 100 : 0,
  };

  const summary = {
    totalProjects: scopeProjects.length,
    completedProjects: scopeProjects.filter((p) => p.status === 'completed').length,
    activeProjects: scopeProjects.filter((p) => p.status === 'active').length,
    totalTasks: tasks.length,
    completedTasks: byStatus.done,
    inProgressTasks: byStatus['in-progress'],
    pendingTasks: byStatus.todo,
    overdueTasks: tasks.filter((t) => t.status !== 'done' && t.deadline && dueTime(t.deadline, t.deadlineHasTime, tz) < now).length,
  };

  // share of the work that existed at the end of each period and was finished by then
  const starts = [bucketStart(now, period, tz)];
  while (starts.length < PERIODS[period]) {
    const d = new Date(starts[0] - tz * 60000);
    if (period === 'week') d.setUTCDate(d.getUTCDate() - 7);
    if (period === 'month') d.setUTCMonth(d.getUTCMonth() - 1);
    if (period === 'year') d.setUTCFullYear(d.getUTCFullYear() - 1);
    starts.unshift(d.getTime() + tz * 60000);
  }
  const taskTimes = tasks.map((t) => ({ created: new Date(t.createdAt).getTime(), finished: finishedAt(t) }));
  const logs = scopeProjects.flatMap((p) => p.logs.map((l) => ({ at: new Date(l.date).getTime(), hours: l.hours || 0 })));
  const timeline = starts.map((start) => {
    const end = Math.min(nextBucket(start, period, tz), now + 1);
    const inside = (t) => t !== null && t >= start && t < end;
    const existing = taskTimes.filter((t) => t.created < end);
    const finishedBy = existing.filter((t) => t.finished !== null && t.finished < end).length;
    return {
      start: new Date(start - tz * 60000).toISOString().slice(0, 10),
      completed: taskTimes.filter((t) => inside(t.finished)).length,
      created: taskTimes.filter((t) => inside(t.created)).length,
      hours: Math.round(logs.filter((l) => inside(l.at)).reduce((s, l) => s + l.hours, 0) * 10) / 10,
      percent: existing.length ? Math.round((finishedBy / existing.length) * 100) : null, // null when no tasks existed yet
      tasksSoFar: existing.length,
      doneSoFar: finishedBy,
    };
  });

  const comparison = projects.map((p) => {
    const w = projectProgress(p, ownProjectTasks(p));
    return { id: p._id, title: p.title, status: p.status, ...w };
  });

  res.json({
    period, project: selected ? { id: selected._id, title: selected.title } : null,
    projects: projects.map((p) => ({ id: p._id, title: p.title })),
    overall, tasks: byStatus, summary, timeline, comparison,
    generatedAt: new Date().toISOString(),
  });
}));

export default router;

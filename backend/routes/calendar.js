import express from 'express';
import { Project, Task } from '../models.js';
import { fail, wrap } from '../lib/http.js';

const router = express.Router();

// Calendar events and reminder settings, built from tasks, projects and milestones
export const DAY = 24 * 3600 * 1000;
const LEAD_OPTIONS = [1, 3, 6, 12, 24, 48, 72, 168];
// Date-only deadlines are stored as midnight UTC, so format them in UTC
export const fmtDay = (d) => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
// Timed deadlines are exact. Date-only deadlines last until the end of that day in the user's time zone
// (tz = browser offset in minutes, e.g. -360 for Dhaka).
export const dueTime = (date, hasTime, tz = 0) => new Date(date).getTime() + (hasTime ? 0 : DAY - 1 + tz * 60000);
export const userTz = (user) => Number(user.reminderSettings?.tzOffset) || 0;
export const localClock = (date, tz) => new Date(new Date(date).getTime() - tz * 60000).toISOString().slice(11, 16);
export const localDay = (date, tz) => fmtDay(new Date(new Date(date).getTime() - tz * 60000));

export async function collectEvents(user, from, to) {
  const me = user._id;
  const range = { $gte: from, $lte: to };
  const [tasks, projects] = await Promise.all([
    Task.find({ deadline: range, $or: [{ owner: me, team: null }, { assignee: me }, { owner: me, team: { $ne: null } }] })
      .populate('project', 'title').populate('team', 'name').limit(1000),
    Project.find({ owner: me, $or: [{ targetDate: range }, { 'milestones.dueDate': range }] }).limit(500),
  ]);
  const now = Date.now();
  const tz = userTz(user);
  const events = tasks.map((t) => ({
    id: `task-${t._id}`, kind: 'task', taskId: t._id, title: t.title, project: t.project?.title || null, team: t.team?.name || null,
    date: t.deadline, hasTime: !!t.deadlineHasTime, priority: t.priority, status: t.status,
    done: t.status === 'done', overdue: t.status !== 'done' && dueTime(t.deadline, t.deadlineHasTime, tz) < now,
    link: t.team ? `#/teams/${t.team._id}` : '#/tasks',
  }));
  for (const p of projects) {
    if (p.targetDate && p.targetDate >= from && p.targetDate <= to)
      events.push({
        id: `project-${p._id}`, kind: 'project', title: `Project deadline: ${p.title}`, project: p.title, date: p.targetDate, hasTime: false,
        priority: null, status: p.status, done: p.status === 'completed', overdue: p.status !== 'completed' && dueTime(p.targetDate, false, tz) < now, link: '#/progress',
      });
    for (const m of p.milestones)
      if (m.dueDate && m.dueDate >= from && m.dueDate <= to)
        events.push({
          id: `milestone-${m._id}`, kind: 'milestone', title: `Milestone: ${m.title}`, project: p.title, date: m.dueDate, hasTime: false,
          priority: null, status: m.done ? 'done' : 'todo', done: m.done, overdue: !m.done && dueTime(m.dueDate, false, tz) < now, link: '#/progress',
        });
  }
  return events.sort((a, b) => new Date(a.date) - new Date(b.date));
}

router.get('/calendar', wrap(async (req, res) => {
  const from = new Date(req.query.from || Date.now() - 31 * DAY);
  const to = new Date(req.query.to || Date.now() + 62 * DAY);
  if (isNaN(from) || isNaN(to) || to - from > 400 * DAY) return fail(res, 400, 'Choose a date range of up to one year.');
  // Stored so that background reminders use the same local day
  const tz = Number(req.query.tz);
  if (Number.isInteger(tz) && Math.abs(tz) <= 14 * 60 && tz !== userTz(req.user)) {
    req.user.reminderSettings = { ...(req.user.reminderSettings?.toObject?.() ?? req.user.reminderSettings ?? {}), tzOffset: tz };
    await req.user.save();
  }
  res.json({ events: await collectEvents(req.user, from, to), settings: req.user.reminderSettings });
}));

router.get('/reminder-settings', (req, res) => res.json({ ...req.user.reminderSettings?.toObject?.() ?? req.user.reminderSettings, options: LEAD_OPTIONS }));

router.put('/reminder-settings', wrap(async (req, res) => {
  const s = req.user.reminderSettings || {};
  if (req.body.leadHours !== undefined) {
    const h = Number(req.body.leadHours);
    if (!LEAD_OPTIONS.includes(h)) return fail(res, 400, 'Choose one of the listed reminder times.');
    s.leadHours = h;
  }
  if (req.body.overdue !== undefined) s.overdue = !!req.body.overdue;
  if (req.body.projects !== undefined) s.projects = !!req.body.projects;
  if (Number.isInteger(req.body.tzOffset) && Math.abs(req.body.tzOffset) <= 14 * 60) s.tzOffset = req.body.tzOffset;
  req.user.reminderSettings = s;
  await req.user.save();
  res.json({ ...req.user.reminderSettings.toObject(), options: LEAD_OPTIONS });
}));

export default router;

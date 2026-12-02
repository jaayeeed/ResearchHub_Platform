import express from 'express';
import { notify, recordActivity, Task, Team } from '../models.js';
import { taskUrgency } from '../lib/textAnalysis.js';
import { notFound, pick, same, toList, wrap } from '../lib/http.js';

const router = express.Router();

const TASK_FIELDS = ['title', 'description', 'priority', 'status', 'deadline', 'deadlineHasTime', 'project', 'tags', 'assignee'];
const PRIORITY = { urgent: 4, high: 3, medium: 2, low: 1 };
export const time = (d) => (d ? new Date(d).getTime() : Infinity);

// pinned tasks always come first
export const TASK_SORTS = {
  smart: (a, b) => b.urgency.score - a.urgency.score,
  'priority-desc': (a, b) => PRIORITY[b.priority] - PRIORITY[a.priority] || time(a.deadline) - time(b.deadline),
  'priority-asc': (a, b) => PRIORITY[a.priority] - PRIORITY[b.priority] || time(a.deadline) - time(b.deadline),
  deadline: (a, b) => time(a.deadline) - time(b.deadline) || PRIORITY[b.priority] - PRIORITY[a.priority],
  newest: (a, b) => new Date(b.createdAt) - new Date(a.createdAt),
};
export function sortTasks(tasks, sort = 'smart') {
  const by = TASK_SORTS[sort] || TASK_SORTS.smart;
  return tasks.sort((a, b) => Number(b.pinned) - Number(a.pinned) || by(a, b));
}

// full: may edit everything; status: assignee of a team task, may only change the status
export async function taskAccess(task, user) {
  if (!task.team) return same(task.owner, user._id) ? 'full' : null;
  const team = await Team.findById(task.team?._id ?? task.team).select('members');
  const member = team?.members.find((m) => same(m.user, user._id));
  if (!member) return null;
  if (same(task.owner, user._id) || member.role !== 'member') return 'full';
  return same(task.assignee, user._id) ? 'status' : 'view';
}

export const taskView = (t, userId, access) => ({
  ...t.toJSON(),
  pinnedBy: undefined,
  urgency: taskUrgency(t),
  pinned: (t.pinnedBy || []).some((id) => same(id, userId)),
  access,
});

const prepareTask = (body) => {
  const data = pick(body, TASK_FIELDS);
  if (data.tags !== undefined) data.tags = toList(data.tags);
  if (data.project === '') data.project = null;
  if (data.assignee === '') data.assignee = null;
  if (data.deadline === '') data.deadline = null;
  if (data.deadlineHasTime !== undefined) data.deadlineHasTime = !!data.deadlineHasTime && !!data.deadline;
  if (data.priority && !PRIORITY[data.priority]) delete data.priority;
  if (data.status) data.completedAt = data.status === 'done' ? new Date() : null;
  return data;
};

// own tasks plus team tasks assigned to the user
router.get('/tasks', wrap(async (req, res) => {
  const me = req.user._id;
  const filter = { $or: [{ owner: me, team: null }, { assignee: me, team: { $ne: null } }] };
  if (req.query.project) filter.project = req.query.project;
  if (req.query.pinned) filter.pinnedBy = me;
  const tasks = await Task.find(filter).populate('project', 'title').populate('team', 'name');
  const views = await Promise.all(tasks.map(async (t) => taskView(t, me, t.team ? await taskAccess(t, req.user) : 'full')));
  res.json(sortTasks(views, req.query.sort));
}));

router.post('/tasks', wrap(async (req, res) => {
  if (!req.body.title?.trim()) return res.status(400).json({ error: 'Give the task a title.' });
  const { team, assignee, ...data } = prepareTask(req.body);
  const t = await Task.create({ ...data, owner: req.user._id });
  await recordActivity(req.user, 'task-created', { target: t._id, title: t.title });
  if (t.status === 'done') await recordActivity(req.user, 'task-completed', { target: t._id, title: t.title });
  res.status(201).json(taskView(await t.populate('project', 'title'), req.user._id, 'full'));
}));

router.put('/tasks/:id', wrap(async (req, res) => {
  const existing = await Task.findById(req.params.id);
  if (!existing) return notFound(res, 'Task');
  const access = await taskAccess(existing, req.user);
  if (!access || access === 'view') return res.status(403).json({ error: 'You cannot change this task.' });
  let data = prepareTask(req.body);
  if (access === 'status') data = pick(data, ['status', 'completedAt']);
  if (!existing.team) delete data.assignee;
  if (data.status && data.status === existing.status) delete data.completedAt;

  const oldStatus = existing.status, oldAssignee = existing.assignee;
  if (existing.team && data.assignee) {
    const team = await Team.findById(existing.team?._id ?? existing.team).select('members');
    if (!team.members.some((m) => same(m.user, data.assignee))) return res.status(400).json({ error: 'Assign the task to a member of the team.' });
  }
  existing.set(data);
  await existing.save();
  // counted once per task, for whoever completes it
  if (existing.status === 'done' && oldStatus !== 'done')
    await recordActivity(req.user, 'task-completed', { target: existing._id, team: existing.team?._id ?? existing.team, title: existing.title });

  // notify the people involved in a team task
  if (existing.team) {
    const link = `#/teams/${existing.team}`;
    if (data.assignee && !same(data.assignee, oldAssignee))
      await notify(data.assignee, { type: 'task', title: 'New task assigned to you', message: `${req.user.name} assigned you "${existing.title}".`, link }, req.user._id);
    if (data.status && data.status !== oldStatus)
      await notify([existing.owner, existing.assignee], { type: 'task', title: 'Task status updated', message: `${req.user.name} moved "${existing.title}" to ${data.status.replace('-', ' ')}.`, link }, req.user._id);
  }
  await existing.populate('project', 'title');
  await existing.populate('team', 'name');
  res.json(taskView(existing, req.user._id, access));
}));

// pins are per user
router.post('/tasks/:id/pin', wrap(async (req, res) => {
  const t = await Task.findById(req.params.id);
  if (!t || !(await taskAccess(t, req.user))) return notFound(res, 'Task');
  const pinned = !(t.pinnedBy || []).some((id) => same(id, req.user._id));
  await Task.updateOne({ _id: t._id }, pinned ? { $addToSet: { pinnedBy: req.user._id } } : { $pull: { pinnedBy: req.user._id } });
  res.json({ pinned });
}));

router.delete('/tasks/:id', wrap(async (req, res) => {
  const t = await Task.findById(req.params.id);
  if (!t) return notFound(res, 'Task');
  if ((await taskAccess(t, req.user)) !== 'full') return res.status(403).json({ error: 'Only the task creator or a team admin can delete this task.' });
  await t.deleteOne();
  res.json({ ok: true });
}));

export default router;

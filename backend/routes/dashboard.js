import express from 'express';
import { Activity, ACTIVITY_TYPES, Experiment, ExperimentActivity, FileDoc, Paper, Project, projectProgress, Task, Team, User } from '../models.js';
import { profileCompleteness, recommendPeople } from '../lib/textAnalysis.js';
import { wrap } from '../lib/http.js';
import { PUBLIC_FIELDS, publicView } from './profiles.js';
import { taskAccess, taskView } from './tasks.js';

const router = express.Router();

router.get('/dashboard', wrap(async (req, res) => {
  const me = req.user._id;
  const [projects, papers, openTasks, files, upcoming, recentPapers, candidates] = await Promise.all([
    Project.countDocuments({ owner: me }),
    Paper.countDocuments({ owner: me }),
    Task.countDocuments({ owner: me, status: { $ne: 'done' } }),
    FileDoc.countDocuments({ owner: me }),
    Task.find({ owner: me, status: { $ne: 'done' }, deadline: { $ne: null } }).sort({ deadline: 1 }).limit(5),
    Paper.find({ owner: me }).sort({ createdAt: -1 }).limit(4).select('title authors year readingStatus'),
    User.find({ status: 'active', role: { $ne: 'admin' }, _id: { $ne: me } }).select(PUBLIC_FIELDS).limit(500),
  ]);
  res.json({
    counts: { projects, papers, openTasks, files },
    completeness: profileCompleteness(req.user),
    upcoming,
    recentPapers,
    people: recommendPeople(req.user, candidates, 3).map((r) => ({ ...r, user: publicView(r.user) })),
  });
}));

// Everything the Overview page needs in one request
const dayMs = 86400000;
const deadlineEnd = (t, tz) => (t.deadlineHasTime ? new Date(t.deadline) : new Date(new Date(t.deadline).getTime() + dayMs + (Number(tz) || 0) * 60000));
const TASK_PROGRESS = { todo: 0, 'in-progress': 50, review: 80, done: 100 };
const LAB_ACTION = { created: 'Created experiment', edited: 'Edited experiment', status: 'Changed experiment status', restored: 'Restored an experiment version', 'entry-added': 'Added a daily lab record', 'entry-edited': 'Edited a daily lab record', 'entry-deleted': 'Deleted a daily lab record', 'file-added': 'Attached files to an experiment', 'file-deleted': 'Removed an experiment file', 'collaborator-added': 'Shared an experiment', 'collaborator-removed': 'Changed experiment collaborators', 'collaborator-role': 'Changed a collaborator role', report: 'Exported an experiment report' };
router.get('/overview', wrap(async (req, res) => {
  const me = req.user._id;
  const tz = req.query.tz !== undefined ? Number(req.query.tz) : req.user.reminderSettings?.tzOffset || 0;
  const now = new Date();
  const teams = await Team.find({ 'members.user': me }).select('name members').lean();
  const teamIds = teams.map((t) => t._id);
  const taskFilter = { $or: [{ owner: me, team: null }, { team: { $in: teamIds }, $or: [{ assignee: me }, { owner: me }] }] };
  const [projects, taskDocs, papers, recentPapers, files, experiments, myActivity] = await Promise.all([
    Project.find({ owner: me }).sort({ updatedAt: -1 }).lean(),
    Task.find(taskFilter).populate('project', 'title').populate('team', 'name').populate('assignee', 'name avatar').populate('owner', 'name avatar'),
    Paper.countDocuments({ owner: me }),
    Paper.find({ owner: me }).sort({ updatedAt: -1 }).limit(5).select('title authors year readingStatus updatedAt').lean(),
    FileDoc.find({ $or: [{ owner: me, team: null }, { team: { $in: teamIds } }] }).sort({ updatedAt: -1 }).limit(5).select('name size mimeType version updatedAt owner team lastUploadedBy').populate('lastUploadedBy', 'name').populate('owner', 'name').populate('team', 'name').lean(),
    Experiment.find({ $or: [{ owner: me }, { 'collaborators.user': me }] }).select('status title code updatedAt').lean(),
    Activity.find({ user: me }).sort({ createdAt: -1 }).limit(10).lean(),
  ]);
  const labActivity = experiments.length ? await ExperimentActivity.find({ experiment: { $in: experiments.map((e) => e._id) } }).sort({ createdAt: -1 }).limit(10).populate('user', 'name').lean() : [];

  // "team" = project owner plus everyone assigned to one of its tasks
  const projectTasks = projects.length ? await Task.find({ project: { $in: projects.map((p) => p._id) } }).select('project status assignee').populate('assignee', 'name avatar').lean() : [];
  const projectCards = projects.map((p) => {
    const tasks = projectTasks.filter((t) => String(t.project) === String(p._id));
    const people = new Map([[String(me), { _id: me, name: req.user.name, avatar: req.user.avatar }]]);
    tasks.forEach((t) => t.assignee && people.set(String(t.assignee._id), { _id: t.assignee._id, name: t.assignee.name, avatar: t.assignee.avatar }));
    const progress = projectProgress(p, tasks);
    return { _id: p._id, title: p.title, description: p.description || '', domain: p.domain || '', status: p.status, targetDate: p.targetDate, startDate: p.startDate, progress: progress.percent, work: progress, members: [...people.values()], overdue: !!p.targetDate && p.status !== 'completed' && new Date(p.targetDate).getTime() + dayMs < now.getTime() };
  });

  const tasks = await Promise.all(taskDocs.map(async (t) => {
    const view = taskView(t, me, t.team ? await taskAccess(t, req.user) : 'full');
    const overdue = !!t.deadline && t.status !== 'done' && deadlineEnd(t, tz) < now;
    return { ...view, assignee: t.assignee ? { _id: t.assignee._id, name: t.assignee.name, avatar: t.assignee.avatar } : null, owner: t.owner ? { _id: t.owner._id, name: t.owner.name, avatar: t.owner.avatar } : null, overdue, progress: TASK_PROGRESS[t.status] ?? 0 };
  }));
  const open = tasks.filter((t) => t.status !== 'done');
  const members = new Set();
  teams.forEach((t) => t.members.forEach((m) => String(m.user) !== String(me) && members.add(String(m.user))));

  // next 14 days: open tasks, project targets and experiment end dates
  const soon = now.getTime() + 14 * dayMs;
  const upcoming = [
    ...open.filter((t) => t.deadline && !t.overdue && new Date(t.deadline).getTime() <= soon).map((t) => ({ kind: 'task', id: t._id, title: t.title, date: t.deadline, hasTime: t.deadlineHasTime, priority: t.priority, link: '#/tasks' })),
    ...projectCards.filter((p) => p.targetDate && p.status !== 'completed' && !p.overdue && new Date(p.targetDate).getTime() <= soon).map((p) => ({ kind: 'project', id: p._id, title: p.title, date: p.targetDate, link: `#/progress/${p._id}` })),
    ...(await Experiment.find({ $or: [{ owner: me }, { 'collaborators.user': me }], status: { $in: ['active', 'on-hold'] }, endDate: { $gte: new Date(now.getTime() - dayMs), $lte: new Date(soon) } }).select('title code endDate').lean())
      .map((e) => ({ kind: 'experiment', id: e._id, title: `${e.code} ${e.title}`, date: e.endDate, link: `#/notebook/${e._id}` })),
  ].sort((a, b) => new Date(a.date) - new Date(b.date)).slice(0, 8);

  const activity = [
    ...myActivity.map((a) => ({ at: a.createdAt, text: ACTIVITY_TYPES[a.type]?.label || a.type, title: a.title, who: req.user.name, kind: a.type.split('-')[0] })),
    ...labActivity.map((a) => ({ at: a.createdAt, text: LAB_ACTION[a.action] || a.action, title: a.detail, who: a.user?.name || 'Deleted user', kind: 'lab', link: `#/notebook/${a.experiment}` })),
  ].sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, 10);

  // team activity in the last 7 days
  const weekAgo = new Date(now.getTime() - 7 * dayMs);
  const teamWork = teamIds.length ? await Activity.aggregate([{ $match: { team: { $in: teamIds }, createdAt: { $gte: weekAgo } } }, { $group: { _id: '$team', n: { $sum: 1 } } }]) : [];
  const teamTasks = teamIds.length ? await Task.find({ team: { $in: teamIds } }).select('team status').lean() : [];
  const teamSummary = teams.map((t) => {
    const mine = teamTasks.filter((x) => String(x.team) === String(t._id));
    const done = mine.filter((x) => x.status === 'done').length, all = mine.length;
    return { _id: t._id, name: t.name, members: t.members.length, tasks: all, done, open: all - done, contributions: teamWork.find((x) => String(x._id) === String(t._id))?.n || 0 };
  });

  res.json({
    user: { name: req.user.name, avatar: req.user.avatar },
    counts: {
      projects: projects.length, activeProjects: projects.filter((p) => p.status === 'active').length, completedProjects: projects.filter((p) => p.status === 'completed').length,
      planningProjects: projects.filter((p) => p.status === 'planning').length,
      tasks: tasks.length, pendingTasks: open.length, overdueTasks: open.filter((t) => t.overdue).length, doneTasks: tasks.length - open.length,
      inProgressTasks: tasks.filter((t) => t.status === 'in-progress' || t.status === 'review').length,
      papers, readPapers: await Paper.countDocuments({ owner: me, readingStatus: 'read' }),
      experiments: experiments.length, activeExperiments: experiments.filter((e) => e.status === 'active').length, completedExperiments: experiments.filter((e) => e.status === 'completed').length,
      teamMembers: members.size, teams: teams.length,
    },
    projects: projectCards,
    tasks,
    assignees: [...new Map(tasks.filter((t) => t.assignee).map((t) => [String(t.assignee._id), t.assignee])).values()],
    upcoming,
    activity,
    files: files.map((f) => ({ _id: f._id, name: f.name, size: f.size, version: f.version, updatedAt: f.updatedAt, by: f.lastUploadedBy?.name || f.owner?.name || '', team: f.team?.name || null })),
    papers: recentPapers,
    teams: teamSummary,
  });
}));

const rxOf = (q) => new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
router.get('/overview/search', wrap(async (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 80);
  if (q.length < 2) return res.json({ results: [] });
  const me = req.user._id, rx = rxOf(q);
  const teamIds = (await Team.find({ 'members.user': me }).select('_id').lean()).map((t) => t._id);
  const [projects, tasks, papers, files, experiments, people] = await Promise.all([
    Project.find({ owner: me, $or: [{ title: rx }, { description: rx }] }).limit(5).select('title status').lean(),
    Task.find({ $and: [{ $or: [{ owner: me, team: null }, { team: { $in: teamIds } }] }, { title: rx }] }).limit(5).select('title status team').lean(),
    Paper.find({ owner: me, $or: [{ title: rx }, { authors: rx }] }).limit(5).select('title year').lean(),
    FileDoc.find({ $or: [{ owner: me, team: null }, { team: { $in: teamIds } }], name: rx }).limit(5).select('name team').lean(),
    Experiment.find({ $and: [{ $or: [{ owner: me }, { 'collaborators.user': me }] }, { $or: [{ title: rx }, { code: rx }] }] }).limit(5).select('title code status').lean(),
    User.find({ _id: { $ne: me }, status: 'active', role: { $ne: 'admin' }, name: rx }).limit(5).select('name role institution avatar').lean(),
  ]);
  res.json({ results: [
    ...projects.map((p) => ({ type: 'Project', title: p.title, sub: p.status, link: `#/progress/${p._id}` })),
    ...experiments.map((e) => ({ type: 'Experiment', title: e.title, sub: e.code, link: `#/notebook/${e._id}` })),
    ...tasks.map((t) => ({ type: 'Task', title: t.title, sub: t.status.replace('-', ' '), link: t.team ? `#/teams/${t.team}` : '#/tasks' })),
    ...papers.map((p) => ({ type: 'Paper', title: p.title, sub: p.year ? String(p.year) : '', link: '#/papers' })),
    ...files.map((f) => ({ type: 'File', title: f.name, sub: f.team ? 'Team file' : 'My files', link: '#/files' })),
    ...people.map((u) => ({ type: 'Member', title: u.name, sub: u.institution || u.role, link: `#/discover?q=${encodeURIComponent(u.name)}`, userId: u._id })),
  ] });
}));

export default router;

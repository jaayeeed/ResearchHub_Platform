import express from 'express';
import crypto from 'crypto';
import { Activity, ACTIVITY_TYPES, Connection, FileDoc, notify, pairKey, recordActivity, Task, Team, TeamPost, User } from '../models.js';
import { fail, same, toList, wrap } from '../lib/http.js';
import { checkFile, IMAGE_TYPES, sendStored, uploadParser } from '../lib/uploads.js';
import { DAY, userTz } from './calendar.js';
import { fileView } from './files.js';
import { sortTasks, taskAccess, taskView } from './tasks.js';

const router = express.Router();

const MEMBER_FIELDS = 'name role avatar avatarRatio headline institution';
const newInviteCode = () => `TEAM-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
const roleIn = (team, userId) => team.members.find((m) => same(m.user?._id || m.user, userId))?.role || null;

// need: 'member' | 'admin' (owner or admin) | 'owner'
async function loadTeam(req, res, need = 'member') {
  const team = await Team.findById(req.params.id);
  const role = team && roleIn(team, req.user._id);
  if (!team || !role) {
    fail(res, 404, 'Team not found, or you are not a member.');
    return null;
  }
  if ((need === 'admin' && role === 'member') || (need === 'owner' && role !== 'owner')) {
    fail(res, 403, need === 'owner' ? 'Only the team owner can do this.' : 'Only the team owner or a team admin can do this.');
    return null;
  }
  team.myRole = role;
  return team;
}

export async function teamSummary(team, userId) {
  const tasks = await Task.find({ team: team._id }).select('status deadline');
  const done = tasks.filter((t) => t.status === 'done').length;
  return {
    _id: team._id,
    name: team.name,
    description: team.description,
    memberCount: team.members.length,
    myRole: roleIn(team, userId),
    tasks: tasks.length,
    openTasks: tasks.length - done,
    progress: tasks.length ? Math.round((done / tasks.length) * 100) : 0,
    createdAt: team.createdAt,
    logoUpdatedAt: team.logo?.updatedAt || null,
  };
}

router.get('/teams', wrap(async (req, res) => {
  const teams = await Team.find({ 'members.user': req.user._id }).sort({ updatedAt: -1 });
  res.json(await Promise.all(teams.map((t) => teamSummary(t, req.user._id))));
}));

router.post('/teams', wrap(async (req, res) => {
  const name = String(req.body.name || '').trim();
  if (!name) return fail(res, 400, 'Give the team a name.');
  if (name.length > 80) return fail(res, 400, 'Team names can be up to 80 characters.');
  const team = await Team.create({
    name,
    description: String(req.body.description || '').slice(0, 1000),
    owner: req.user._id,
    members: [{ user: req.user._id, role: 'owner' }],
    inviteCode: newInviteCode(),
  });
  res.status(201).json(await teamSummary(team, req.user._id));
}));

router.post('/teams/join', wrap(async (req, res) => {
  const code = String(req.body.code || '').trim().toUpperCase();
  const team = await Team.findOne({ inviteCode: code });
  if (!team) return fail(res, 404, 'No team has this invite code. Check it with the team owner.');
  if (roleIn(team, req.user._id)) return fail(res, 409, `You are already a member of ${team.name}.`);
  team.members.push({ user: req.user._id, role: 'member' });
  await team.save();
  const admins = team.members.filter((m) => m.role !== 'member').map((m) => m.user);
  await notify(admins, { type: 'team', title: `New member in ${team.name}`, message: `${req.user.name} joined the team with the invite code.`, link: `#/teams/${team._id}` });
  res.json(await teamSummary(team, req.user._id));
}));

router.get('/teams/:id', wrap(async (req, res) => {
  const team = await loadTeam(req, res);
  if (!team) return;
  await team.populate('members.user', MEMBER_FIELDS);
  const t = team.toJSON();
  res.json({
    _id: t._id,
    name: t.name,
    description: t.description,
    createdAt: t.createdAt,
    logoUpdatedAt: t.logo?.updatedAt || null,
    myRole: team.myRole,
    inviteCode: team.myRole === 'member' ? undefined : t.inviteCode,
    members: t.members.filter((m) => m.user).map((m) => ({ user: m.user, role: m.role, joinedAt: m.joinedAt })),
  });
}));

router.put('/teams/:id', wrap(async (req, res) => {
  const team = await loadTeam(req, res, 'admin');
  if (!team) return;
  if (req.body.name !== undefined) {
    if (!String(req.body.name).trim()) return fail(res, 400, 'Give the team a name.');
    team.name = String(req.body.name).trim().slice(0, 80);
  }
  if (req.body.description !== undefined) team.description = String(req.body.description).slice(0, 1000);
  await team.save();
  res.json({ ok: true });
}));

router.post('/teams/:id/invite-code', wrap(async (req, res) => {
  const team = await loadTeam(req, res, 'admin');
  if (!team) return;
  team.inviteCode = newInviteCode();
  await team.save();
  res.json({ inviteCode: team.inviteCode });
}));

// Adds one of the user's connections
router.post('/teams/:id/members', wrap(async (req, res) => {
  const team = await loadTeam(req, res, 'admin');
  if (!team) return;
  const user = await User.findOne({ _id: req.body.userId, status: 'active' }).select('name');
  if (!user) return fail(res, 404, 'Member not found.');
  if (roleIn(team, user._id)) return fail(res, 409, `${user.name} is already in this team.`);
  const connected = await Connection.exists({ pairKey: pairKey(req.user._id, user._id), status: 'accepted' });
  if (!connected) return fail(res, 403, 'You can only add people you are connected with. Share the invite code instead.');
  team.members.push({ user: user._id, role: 'member' });
  await team.save();
  await notify(user._id, { type: 'team', title: `You were added to ${team.name}`, message: `${req.user.name} added you to the research team.`, link: `#/teams/${team._id}` });
  res.status(201).json({ ok: true });
}));

// Owner changes a member between member and admin
router.patch('/teams/:id/members/:userId', wrap(async (req, res) => {
  const team = await loadTeam(req, res, 'owner');
  if (!team) return;
  const m = team.members.find((x) => same(x.user, req.params.userId));
  if (!m) return fail(res, 404, 'This person is not in the team.');
  if (m.role === 'owner') return fail(res, 400, 'The owner always stays the owner.');
  if (!['admin', 'member'].includes(req.body.role)) return fail(res, 400, 'Choose admin or member.');
  m.role = req.body.role;
  await team.save();
  res.json({ ok: true });
}));

// Removes a member, or leaves the team when removing yourself
router.delete('/teams/:id/members/:userId', wrap(async (req, res) => {
  const self = same(req.params.userId, req.user._id);
  const team = await loadTeam(req, res, self ? 'member' : 'admin');
  if (!team) return;
  const m = team.members.find((x) => same(x.user, req.params.userId));
  if (!m) return fail(res, 404, 'This person is not in the team.');
  if (m.role === 'owner') return fail(res, 400, self ? 'You own this team. Delete the team instead of leaving it.' : 'The owner cannot be removed.');
  if (!self && m.role === 'admin' && team.myRole !== 'owner') return fail(res, 403, 'Only the owner can remove a team admin.');
  team.members = team.members.filter((x) => !same(x.user, req.params.userId));
  await team.save();
  await Task.updateMany({ team: team._id, assignee: req.params.userId, status: { $ne: 'done' } }, { assignee: null });
  if (!self) await notify(req.params.userId, { type: 'team', title: `Removed from ${team.name}`, message: `${req.user.name} removed you from the team.`, link: '#/teams' });
  res.json({ ok: true });
}));

router.delete('/teams/:id', wrap(async (req, res) => {
  const team = await loadTeam(req, res, 'owner');
  if (!team) return;
  await Promise.all([Task.deleteMany({ team: team._id }), FileDoc.deleteMany({ team: team._id }), TeamPost.deleteMany({ team: team._id })]);
  await notify(team.members.map((m) => m.user), { type: 'team', title: `${team.name} was deleted`, message: `${req.user.name} deleted the team.`, link: '#/teams' }, req.user._id);
  await team.deleteOne();
  res.json({ ok: true });
}));

// Discussion
router.get('/teams/:id/posts', wrap(async (req, res) => {
  const team = await loadTeam(req, res);
  if (!team) return;
  res.json(await TeamPost.find({ team: team._id }).populate('author', 'name avatar avatarRatio').sort({ createdAt: -1 }).limit(200));
}));

router.post('/teams/:id/posts', wrap(async (req, res) => {
  const team = await loadTeam(req, res);
  if (!team) return;
  const text = String(req.body.text || '').trim();
  if (!text) return fail(res, 400, 'Write a message first.');
  if (text.length > 4000) return fail(res, 400, 'Messages can be up to 4000 characters.');
  const post = await TeamPost.create({ team: team._id, author: req.user._id, text });
  await recordActivity(req.user, 'team-post', { target: post._id, team: team._id, title: team.name });
  await notify(team.members.map((m) => m.user), { type: 'post', title: `New message in ${team.name}`, message: `${req.user.name}: ${text.slice(0, 90)}${text.length > 90 ? '…' : ''}`, link: `#/teams/${team._id}` }, req.user._id);
  res.status(201).json(await post.populate('author', 'name avatar avatarRatio'));
}));

router.delete('/teams/:id/posts/:postId', wrap(async (req, res) => {
  const team = await loadTeam(req, res);
  if (!team) return;
  const post = await TeamPost.findOne({ _id: req.params.postId, team: team._id });
  if (!post) return fail(res, 404, 'Message not found.');
  if (!same(post.author, req.user._id) && team.myRole === 'member') return fail(res, 403, 'You can only delete your own messages.');
  await post.deleteOne();
  res.json({ ok: true });
}));

// Team files are uploaded through POST /files with a team id
router.get('/teams/:id/files', wrap(async (req, res) => {
  const team = await loadTeam(req, res);
  if (!team) return;
  const files = await FileDoc.find({ team: team._id }).populate('owner', 'name').sort({ createdAt: -1 });
  res.json(files.map((f) => fileView(f, req.user._id)));
}));

// Team tasks and progress
router.get('/teams/:id/tasks', wrap(async (req, res) => {
  const team = await loadTeam(req, res);
  if (!team) return;
  const tasks = await Task.find({ team: team._id }).populate('assignee', 'name avatar avatarRatio').populate('owner', 'name');
  const views = await Promise.all(tasks.map(async (t) => taskView(t, req.user._id, await taskAccess(t, req.user))));
  res.json(sortTasks(views, req.query.sort));
}));

router.post('/teams/:id/tasks', wrap(async (req, res) => {
  const team = await loadTeam(req, res);
  if (!team) return;
  const title = String(req.body.title || '').trim();
  if (!title) return fail(res, 400, 'Give the task a title.');
  const assignee = req.body.assignee || null;
  if (assignee && !roleIn(team, assignee)) return fail(res, 400, 'Assign the task to a member of the team.');
  const status = ['todo', 'in-progress', 'review', 'done'].includes(req.body.status) ? req.body.status : 'todo';
  const task = await Task.create({
    owner: req.user._id,
    team: team._id,
    assignee,
    title,
    description: req.body.description || '',
    priority: ['low', 'medium', 'high', 'urgent'].includes(req.body.priority) ? req.body.priority : 'medium',
    status,
    completedAt: status === 'done' ? new Date() : null,
    deadline: req.body.deadline || null,
    deadlineHasTime: !!req.body.deadlineHasTime && !!req.body.deadline,
    tags: toList(req.body.tags),
  });
  await recordActivity(req.user, 'task-created', { target: task._id, team: team._id, title });
  if (status === 'done') await recordActivity(req.user, 'task-completed', { target: task._id, team: team._id, title });
  if (assignee)
    await notify(assignee, { type: 'task', title: 'New task assigned to you', message: `${req.user.name} assigned you "${title}" in ${team.name}.`, link: `#/teams/${team._id}` }, req.user._id);
  await task.populate('assignee', 'name avatar avatarRatio');
  res.status(201).json(taskView(task, req.user._id, 'full'));
}));

// overall progress, workload per member and tasks completed per week
router.get('/teams/:id/progress', wrap(async (req, res) => {
  const team = await loadTeam(req, res);
  if (!team) return;
  await team.populate('members.user', 'name avatar avatarRatio');
  const tasks = await Task.find({ team: team._id });
  const now = Date.now();
  const overdue = (t) => t.status !== 'done' && t.deadline && new Date(t.deadline).getTime() < now;
  const done = tasks.filter((t) => t.status === 'done').length;

  const weekStart = (d) => {
    const x = new Date(d);
    x.setHours(0, 0, 0, 0);
    x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
    return x.getTime();
  };
  const weeks = [...Array(8)].map((_, i) => ({ start: weekStart(now - (7 - i) * 7 * 86400000), done: 0 }));
  tasks.forEach((t) => {
    const w = t.completedAt && weeks.find((x) => x.start === weekStart(t.completedAt));
    if (w) w.done += 1;
  });

  res.json({
    total: tasks.length,
    done,
    inProgress: tasks.filter((t) => t.status === 'in-progress' || t.status === 'review').length,
    review: tasks.filter((t) => t.status === 'review').length,
    todo: tasks.filter((t) => t.status === 'todo').length,
    overdue: tasks.filter(overdue).length,
    unassigned: tasks.filter((t) => !t.assignee && t.status !== 'done').length,
    percent: tasks.length ? Math.round((done / tasks.length) * 100) : 0,
    members: team.members.filter((m) => m.user).map((m) => {
      const mine = tasks.filter((t) => same(t.assignee, m.user._id));
      return {
        user: m.user,
        role: m.role,
        assigned: mine.length,
        done: mine.filter((t) => t.status === 'done').length,
        open: mine.filter((t) => t.status !== 'done').length,
        overdue: mine.filter(overdue).length,
      };
    }),
    weeks,
  });
}));

// Team logo
const logoUpload = uploadParser('logo', { maxFiles: 1, maxBytes: 2 * 1024 * 1024 });
router.post('/teams/:id/logo', logoUpload, wrap(async (req, res) => {
  const team = await loadTeam(req, res, 'admin');
  if (!team) return;
  if (!req.file) return fail(res, 400, 'Choose an image for the logo.');
  const f = checkFile(req.file, IMAGE_TYPES, 2 * 1024 * 1024);
  if (f.error) return fail(res, 400, f.error);
  team.logo = { mimeType: f.mimeType, size: f.size, updatedAt: new Date(), uploadedBy: req.user._id, data: f.data };
  await team.save();
  res.json({ logo: { mimeType: f.mimeType, size: f.size, updatedAt: team.logo.updatedAt } });
}));
router.delete('/teams/:id/logo', wrap(async (req, res) => {
  const team = await loadTeam(req, res, 'admin');
  if (!team) return;
  team.logo = undefined;
  await team.save();
  res.json({ logo: null });
}));
router.get('/teams/:id/logo', wrap(async (req, res) => {
  const team = await loadTeam(req, res);
  if (!team) return;
  const withData = await Team.findById(team._id).select('+logo.data');
  if (!withData.logo?.data) return fail(res, 404, 'This team has no logo.');
  sendStored(res, { ...withData.logo.toObject(), name: `team-logo.${withData.logo.mimeType.split('/')[1]}`, ext: { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[withData.logo.mimeType] }, { inline: true });
}));

// Contribution heatmap. Counts come from the Activity collection, which is only written by
// actions (see recordActivity), not by viewing pages.
const dayStr = (t) => new Date(t).toISOString().slice(0, 10);
const addDaysStr = (d, n) => dayStr(Date.parse(`${d}T00:00:00Z`) + n * DAY);
router.get('/teams/:id/contributions', wrap(async (req, res) => {
  const team = await loadTeam(req, res);
  if (!team) return;
  const scope = req.query.scope === 'team' ? 'team' : 'all';
  await team.populate('members.user', 'name avatar avatarRatio role');
  const members = team.members.filter((m) => m.user);
  const ids = members.map((m) => m.user._id);
  const today = dayStr(Date.now() - userTz(req.user) * 60000);
  // 53 weeks starting on a Sunday
  const back = addDaysStr(today, -364);
  const from = addDaysStr(back, -new Date(`${back}T00:00:00Z`).getUTCDay());
  const filter = { user: { $in: ids }, day: { $gte: from, $lte: today } };
  if (scope === 'team') filter.team = team._id;
  const acts = await Activity.find(filter).select('user team type day title');

  const byUser = new Map(ids.map((id) => [String(id), {}]));
  for (const a of acts) {
    const days = byUser.get(String(a.user));
    if (!days) continue;
    const d = (days[a.day] ||= { count: 0, types: {}, items: [] });
    d.count += 1;
    d.types[a.type] = (d.types[a.type] || 0) + 1;
    if (same(a.team, team._id) && a.title && d.items.length < 4) d.items.push(`${ACTIVITY_TYPES[a.type].label}: ${a.title}`);
  }
  const summarize = (days) => {
    const list = Object.entries(days);
    const sum = (sinceDay) => list.filter(([d]) => d >= sinceDay).reduce((s, [, v]) => s + v.count, 0);
    let streak = 0;
    for (let d = days[today] ? today : addDaysStr(today, -1); days[d]; d = addDaysStr(d, -1)) streak++;
    let longest = 0, run = 0;
    for (let d = from; d <= today; d = addDaysStr(d, 1)) { run = days[d] ? run + 1 : 0; longest = Math.max(longest, run); }
    const best = list.sort((a, b) => b[1].count - a[1].count || (a[0] < b[0] ? 1 : -1))[0];
    const weekdays = [0, 0, 0, 0, 0, 0, 0];
    Object.entries(days).forEach(([d, v]) => { weekdays[new Date(`${d}T00:00:00Z`).getUTCDay()] += v.count; });
    const typeTotals = {};
    Object.values(days).forEach((v) => Object.entries(v.types).forEach(([t, n]) => { typeTotals[t] = (typeTotals[t] || 0) + n; }));
    return {
      total: list.reduce((s, [, v]) => s + v.count, 0),
      last7: sum(addDaysStr(today, -6)),
      last30: sum(addDaysStr(today, -29)),
      activeDays: list.length,
      currentStreak: streak,
      longestStreak: longest,
      mostActiveDay: best ? { day: best[0], count: best[1].count } : null,
      busiestWeekday: weekdays.some(Boolean) ? weekdays.indexOf(Math.max(...weekdays)) : null,
      types: typeTotals,
    };
  };
  const out = members.map((m) => {
    const days = byUser.get(String(m.user._id));
    return { user: { _id: m.user._id, name: m.user.name, avatar: m.user.avatar, avatarRatio: m.user.avatarRatio }, role: m.role, days, summary: summarize({ ...days }) };
  });
  const max = Math.max(0, ...out.flatMap((m) => Object.values(m.days).map((v) => v.count)));
  res.json({
    from, to: today, scope, max, members: out,
    labels: Object.fromEntries(Object.entries(ACTIVITY_TYPES).map(([k, v]) => [k, v.label])),
  });
}));

export default router;

import express from 'express';
import { Notification, notify } from '../models.js';
import { wrap } from '../lib/http.js';
import { collectEvents, DAY, dueTime, fmtDay, localClock, localDay, userTz } from './calendar.js';

const router = express.Router();

// Creates "due soon" and "overdue" reminders. The key prevents duplicates.
async function createDeadlineReminders(user) {
  if (user.notificationPrefs?.deadlines === false) return;
  const settings = user.reminderSettings || {};
  const tz = userTz(user);
  const lead = (settings.leadHours || 24) * 3600 * 1000;
  const now = Date.now();
  const horizon = new Date(now + lead);
  const events = (await collectEvents(user, new Date(now - 30 * DAY), horizon)).filter((e) => !e.done && (settings.projects !== false || e.kind === 'task'));
  for (const e of events) {
    const due = dueTime(e.date, e.hasTime, tz);
    const late = due < now;
    if (late && settings.overdue === false) continue;
    if (!late && due - now > lead) continue;
    const when = e.hasTime ? `${localDay(e.date, tz)} at ${localClock(e.date, tz)}` : fmtDay(e.date);
    const name = e.kind === 'task' ? `"${e.title}"` : e.title;
    await notify(user._id, {
      type: 'deadline',
      title: late ? (e.kind === 'task' ? 'Task overdue' : 'Deadline passed') : 'Upcoming deadline',
      message: `${name} ${late ? 'was due' : 'is due'} ${when}.`,
      link: e.link,
      key: `${late ? 'overdue' : 'due'}:${e.id}:${new Date(e.date).toISOString().slice(0, 16)}`,
    });
  }
}

router.get('/notifications/unread-count', wrap(async (req, res) => {
  await createDeadlineReminders(req.user);
  res.json({ unread: await Notification.countDocuments({ user: req.user._id, read: false, hidden: { $ne: true } }) });
}));

router.get('/notifications', wrap(async (req, res) => {
  await createDeadlineReminders(req.user);
  const filter = { user: req.user._id, hidden: { $ne: true } };
  if (req.query.unread) filter.read = false;
  const [list, unread] = await Promise.all([
    Notification.find(filter).sort({ createdAt: -1 }).limit(100),
    Notification.countDocuments({ user: req.user._id, read: false, hidden: { $ne: true } }),
  ]);
  res.json({ notifications: list, unread });
}));

router.post('/notifications/read-all', wrap(async (req, res) => {
  await Notification.updateMany({ user: req.user._id, read: false }, { read: true });
  res.json({ ok: true });
}));

router.post('/notifications/:id/read', wrap(async (req, res) => {
  await Notification.updateOne({ _id: req.params.id, user: req.user._id }, { read: true });
  res.json({ ok: true });
}));

router.delete('/notifications/:id', wrap(async (req, res) => {
  const n = await Notification.findOne({ _id: req.params.id, user: req.user._id });
  if (n?.key) await n.updateOne({ hidden: true, read: true });
  else if (n) await n.deleteOne();
  res.json({ ok: true });
}));

// removes read notifications
router.delete('/notifications', wrap(async (req, res) => {
  await Notification.updateMany({ user: req.user._id, read: true, key: { $type: 'string' } }, { hidden: true });
  const r = await Notification.deleteMany({ user: req.user._id, read: true, key: { $not: { $type: 'string' } } });
  res.json({ deleted: r.deletedCount });
}));

export default router;

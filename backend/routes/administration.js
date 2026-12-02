import express from 'express';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { audit, AuditLog, deleteUserCompletely, FacultyCode, FileDoc, getSettings, notify, Paper, PasswordReset, Project, Report, REPORT_CATEGORIES, REPORT_STATUSES, Task, User } from '../models.js';
import { EMAIL_RE, requireAdmin, requireAuth, requireSystemAdmin, strongPassword } from '../lib/auth.js';
import { fail, wrap } from '../lib/http.js';
import { checkMail, mailConfigured, mailStatus } from '../lib/mailer.js';
import { sendStored } from '../lib/uploads.js';

const router = express.Router();

router.use(requireAuth, requireAdmin);

router.get('/stats', wrap(async (_req, res) => {
  const [byRole, byStatus, projects, papers, tasks, files, recent, resetRequests] = await Promise.all([
    User.aggregate([{ $group: { _id: '$role', n: { $sum: 1 } } }]),
    User.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
    Project.countDocuments(),
    Paper.countDocuments(),
    Task.countDocuments(),
    FileDoc.countDocuments(),
    User.find({ role: { $ne: 'admin' } }).sort({ createdAt: -1 }).limit(6),
    User.countDocuments({ passwordResetRequestedAt: { $ne: null } }),
  ]);
  const toObj = (arr) => Object.fromEntries(arr.map((x) => [x._id, x.n]));
  if (mailConfigured() && mailStatus.ok === null) await checkMail();
  const mail = { configured: mailConfigured(), ok: mailStatus.ok, error: mailStatus.error, checkedAt: mailStatus.checkedAt };
  res.json({ roles: toObj(byRole), statuses: toObj(byStatus), content: { projects, papers, tasks, files }, recent, resetRequests, mail });
}));

router.get('/users', wrap(async (req, res) => {
  const { q, role, status } = req.query;
  const filter = {};
  if (role) filter.role = role;
  if (status) filter.status = status;
  if (req.query.resetRequested) filter.passwordResetRequestedAt = { $ne: null };
  if (q) {
    const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [{ name: rx }, { email: rx }, { enrollmentNo: rx }, { institution: rx }, { emailDomain: rx }];
  }
  res.json(await User.find(filter).sort({ createdAt: -1 }).limit(500));
}));

router.get('/users/:id', wrap(async (req, res) => {
  const u = await User.findById(req.params.id);
  if (!u) return fail(res, 404, 'User not found.');
  const id = u._id;
  const [projects, papers, tasks, files] = await Promise.all([
    Project.countDocuments({ owner: id }), Paper.countDocuments({ owner: id }), Task.countDocuments({ owner: id }), FileDoc.countDocuments({ owner: id }),
  ]);
  res.json({ user: u, counts: { projects, papers, tasks, files } });
}));

// Admin accounts can only be changed by the System Administrator
async function guardTarget(req, res) {
  const u = await User.findById(req.params.id);
  const self = u && String(u._id) === String(req.user._id);
  let error = null;
  if (!u) error = [404, 'User not found.'];
  else if (u.isSystemAdmin && !self) error = [403, 'The primary System Administrator account is protected. It cannot be deleted, blocked, demoted or edited by other admins.'];
  else if (u.role === 'admin' && !req.user.isSystemAdmin && !self) error = [403, 'Only the System Administrator can change another admin account.'];
  if (error) {
    fail(res, ...error);
    return null;
  }
  return u;
}

// Admin-created accounts skip the email and code checks
router.post('/users', wrap(async (req, res) => {
  const { name, password, role = 'student', status = 'active', enrollmentNo } = req.body;
  const email = String(req.body.email || '').trim().toLowerCase();
  if (!name?.trim()) return fail(res, 400, 'Enter a name.');
  if (!EMAIL_RE.test(email)) return fail(res, 400, 'Enter a valid email.');
  if (!strongPassword(password)) return fail(res, 400, 'Password needs at least 8 characters with letters and numbers.');
  if (!['student', 'professor', 'researcher', 'admin'].includes(role)) return fail(res, 400, 'Unknown role.');
  if (role === 'admin' && !req.user.isSystemAdmin) return fail(res, 403, 'Only the System Administrator can create admin accounts.');
  if (await User.exists({ email })) return fail(res, 409, 'This email is already registered.');
  const emailDomain = email.split('@')[1];
  if (enrollmentNo && (await User.exists({ enrollmentNo, orgKey: emailDomain }))) return fail(res, 409, 'This student ID is already registered at that university.');
  const user = await User.create({
    name: name.trim(), email, role, status, enrollmentNo: enrollmentNo || undefined, emailDomain, orgKey: emailDomain, domainVerified: true,
    passwordHash: await bcrypt.hash(password, 10), emails: [{ label: 'Official', value: email }],
  });
  await audit(req.user, 'user-added', email, role);
  res.status(201).json(user);
}));

router.patch('/users/:id', wrap(async (req, res) => {
  const u = await guardTarget(req, res);
  if (!u) return;
  const isSelf = String(u._id) === String(req.user._id);
  const { name, role, institution, department, enrollmentNo } = req.body;
  if (role && role !== u.role) {
    if (isSelf) return fail(res, 400, 'You cannot change your own role.');
    if (!['student', 'professor', 'researcher'].includes(role)) return fail(res, 400, 'Use "Promote to admin" to make someone an admin.');
    if (u.role === 'admin') return fail(res, 400, 'Use "Remove admin rights" to change an admin back.');
    u.role = role;
  }
  if (name?.trim()) u.name = name.trim();
  if (institution !== undefined) u.institution = institution;
  if (department !== undefined) u.department = department;
  if (enrollmentNo !== undefined) u.enrollmentNo = enrollmentNo || undefined;
  await u.save();
  await audit(req.user, 'user-updated', u.email, JSON.stringify(req.body));
  res.json(u);
}));

// approve, reject, block, unblock
router.patch('/users/:id/status', wrap(async (req, res) => {
  const { status, note = '' } = req.body;
  if (!['active', 'pending', 'blocked', 'rejected'].includes(status)) return fail(res, 400, 'Unknown status.');
  if (String(req.params.id) === String(req.user._id)) return fail(res, 400, 'You cannot change your own status.');
  if (!(await guardTarget(req, res))) return;
  const u = await User.findByIdAndUpdate(req.params.id, { status, statusNote: note }, { new: true });
  await audit(req.user, `status:${status}`, u.email, note);
  res.json(u);
}));

// System Administrator only
router.post('/users/:id/promote', requireSystemAdmin, wrap(async (req, res) => {
  const u = await User.findById(req.params.id);
  if (!u) return fail(res, 404, 'User not found.');
  if (u.role === 'admin') return fail(res, 400, `${u.name} is already an admin.`);
  if (u.status !== 'active') return fail(res, 400, 'Approve or unblock this account before promoting it.');
  u.roleBeforeAdmin = u.role;
  u.role = 'admin';
  await u.save();
  await notify(u._id, { type: 'admin', title: 'You are now an administrator', message: `${req.user.name} gave you admin rights. Reload the page to open the Admin console.`, link: '#/admin' });
  await audit(req.user, 'promoted-to-admin', u.email);
  res.json(u);
}));

// System Administrator only
router.post('/users/:id/demote', requireSystemAdmin, wrap(async (req, res) => {
  const u = await User.findById(req.params.id);
  if (!u) return fail(res, 404, 'User not found.');
  if (u.isSystemAdmin) return fail(res, 400, 'The System Administrator always stays an admin.');
  if (u.role !== 'admin') return fail(res, 400, `${u.name} is not an admin.`);
  u.role = u.roleBeforeAdmin || 'researcher';
  u.roleBeforeAdmin = undefined;
  await u.save();
  await notify(u._id, { type: 'admin', title: 'Admin rights removed', message: `${req.user.name} changed your role back to ${u.role}.`, link: '#/dashboard' });
  await audit(req.user, 'admin-removed', u.email);
  res.json(u);
}));

// Approves the account and adds its email domain to the trusted list
router.post('/users/:id/approve-domain', wrap(async (req, res) => {
  const u = await User.findById(req.params.id);
  if (!u) return fail(res, 404, 'User not found.');
  const s = await getSettings();
  if (u.emailDomain && !s.trustedDomains.includes(u.emailDomain)) {
    s.trustedDomains.push(u.emailDomain);
    await s.save();
  }
  await User.updateMany({ emailDomain: u.emailDomain }, { domainVerified: true });
  u.status = 'active';
  u.domainVerified = true;
  await u.save();
  await audit(req.user, 'domain-trusted', u.emailDomain, `approved ${u.email}`);
  res.json(u);
}));

router.post('/users/approve-all', wrap(async (req, res) => {
  const r = await User.updateMany({ status: 'pending' }, { status: 'active' });
  await audit(req.user, 'approve-all', '', `${r.modifiedCount} accounts`);
  res.json({ approved: r.modifiedCount });
}));

router.post('/users/:id/reset-password', wrap(async (req, res) => {
  if (!strongPassword(req.body.password)) return fail(res, 400, 'Password needs at least 8 characters with letters and numbers.');
  if (!(await guardTarget(req, res))) return;
  // also unlocks the account, ends its sessions and cancels pending reset links
  const u = await User.findByIdAndUpdate(req.params.id, { passwordHash: await bcrypt.hash(req.body.password, 10), failedLogins: 0, lockUntil: null, passwordResetRequestedAt: null, $inc: { tokenVersion: 1 } }, { new: true });
  if (!u) return fail(res, 404, 'User not found.');
  await PasswordReset.updateMany({ user: u._id, usedAt: null }, { usedAt: new Date() });
  await audit(req.user, 'password-reset', u.email);
  res.json({ ok: true });
}));

router.post('/users/:id/reset-2fa', wrap(async (req, res) => {
  if (!(await guardTarget(req, res))) return;
  const u = await User.findByIdAndUpdate(req.params.id, { twoFactor: { enabled: false } }, { new: true });
  if (!u) return fail(res, 404, 'User not found.');
  await audit(req.user, '2fa-reset', u.email);
  res.json(u);
}));

router.delete('/users/:id', wrap(async (req, res) => {
  if (String(req.params.id) === String(req.user._id)) return fail(res, 400, 'You cannot remove your own admin account here.');
  const u = await guardTarget(req, res);
  if (!u) return;
  await deleteUserCompletely(u._id);
  await audit(req.user, 'user-removed', u.email);
  res.json({ ok: true });
}));

// The primary System Administrator cannot step down, and one other active admin must remain
router.post('/step-down', wrap(async (req, res) => {
  const me = req.user;
  if (me.isSystemAdmin) return fail(res, 403, 'You are the primary System Administrator. This account always keeps admin rights, so it cannot step down.');
  if (!(await bcrypt.compare(String(req.body.password || ''), me.passwordHash))) return fail(res, 400, 'Password is incorrect.');
  const others = await User.countDocuments({ role: 'admin', status: 'active', _id: { $ne: me._id } });
  if (!others) return fail(res, 400, 'You are the only active administrator, so you cannot step down.');
  me.role = me.roleBeforeAdmin || 'researcher';
  me.roleBeforeAdmin = undefined;
  await me.save();
  const systemAdmins = await User.find({ isSystemAdmin: true }).select('_id');
  await notify(systemAdmins.map((u) => u._id), { type: 'admin', title: 'An administrator stepped down', message: `${me.name} left the administrator role and is now a ${me.role}.`, link: '#/admin' }, me._id);
  await audit(me, 'stepped-down-as-admin', me.email, `now ${me.role}`);
  res.json(me);
}));

// Problem reports
router.get('/reports', wrap(async (req, res) => {
  const filter = {};
  if (REPORT_STATUSES.includes(req.query.status)) filter.status = req.query.status;
  if (REPORT_CATEGORIES.includes(req.query.category)) filter.category = req.query.category;
  // view: active (default), archived or all
  const view = ['archived', 'all'].includes(req.query.view) ? req.query.view : 'active';
  if (view === 'active') filter.archivedAt = null;
  if (view === 'archived') filter.archivedAt = { $ne: null };
  const [reports, counts, archived] = await Promise.all([
    Report.find(filter).sort({ createdAt: -1 }).limit(500).populate('user', 'name email avatar role').populate('respondedBy', 'name').populate('archivedBy', 'name'),
    Report.aggregate([{ $match: { archivedAt: null } }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
    Report.countDocuments({ archivedAt: { $ne: null } }),
  ]);
  res.json({ reports, counts: Object.fromEntries(counts.map((c) => [c._id, c.n])), archived, view });
}));

router.patch('/reports/:id', wrap(async (req, res) => {
  const report = await Report.findById(req.params.id);
  if (!report) return fail(res, 404, 'Report not found.');
  const { status, response } = req.body;
  if (status !== undefined && !REPORT_STATUSES.includes(status)) return fail(res, 400, 'Unknown status.');
  if (response !== undefined && String(response).length > 3000) return fail(res, 400, 'The response is too long (3000 characters at most).');
  const statusChanged = status && status !== report.status;
  const responseChanged = response !== undefined && String(response).trim() !== (report.response || '');
  if (!statusChanged && !responseChanged) return res.json(report);
  if (statusChanged) report.status = status;
  if (responseChanged) {
    report.response = String(response).trim();
    report.respondedBy = req.user._id;
    report.respondedAt = new Date();
  }
  report.history.push({ status: report.status, note: responseChanged ? report.response : '', by: req.user._id });
  await report.save();
  const label = { pending: 'Pending', 'in-review': 'In review', resolved: 'Resolved', rejected: 'Rejected' }[report.status];
  await notify(report.user, {
    type: 'report',
    title: statusChanged ? `Your report is now ${label.toLowerCase()}` : 'An administrator replied to your report',
    message: `"${report.subject}"${responseChanged ? `: ${report.response.slice(0, 160)}` : ''}`,
    link: `#/feedback/${report._id}`,
  }, req.user._id);
  await audit(req.user, 'report-updated', report.subject, `${report.status}${responseChanged ? ' + response' : ''}`);
  await report.populate('user', 'name email avatar role');
  await report.populate('respondedBy', 'name');
  res.json(report);
}));

// Reports are archived first; only archived reports can be deleted permanently (?permanent=1).
// The audit log keeps a summary of permanently deleted reports.
router.delete('/reports/:id', wrap(async (req, res) => {
  const report = await Report.findById(req.params.id).populate('user', 'email');
  if (!report) return fail(res, 404, 'Report not found.');
  if (req.query.permanent === '1') {
    if (!report.archivedAt) return fail(res, 400, 'Archive the report first. Only archived reports can be deleted permanently.');
    await Report.deleteOne({ _id: report._id });
    await audit(req.user, 'report-deleted', report.subject, `${report.category}, status ${report.status}, from ${report.user?.email || 'deleted user'}${report.response ? ', had an admin response' : ''}`);
    return res.json({ ok: true, mode: 'permanent' });
  }
  if (!report.archivedAt) {
    report.archivedAt = new Date();
    report.archivedBy = req.user._id;
    report.history.push({ status: 'archived', note: '', by: req.user._id });
    await report.save();
    await audit(req.user, 'report-archived', report.subject, `${report.category}, status ${report.status}`);
  }
  await report.populate('user', 'name email avatar role');
  await report.populate('respondedBy', 'name');
  await report.populate('archivedBy', 'name');
  res.json(report);
}));
router.post('/reports/:id/restore', wrap(async (req, res) => {
  const report = await Report.findById(req.params.id);
  if (!report) return fail(res, 404, 'Report not found.');
  if (report.archivedAt) {
    report.archivedAt = null;
    report.archivedBy = undefined;
    report.history.push({ status: 'restored', note: '', by: req.user._id });
    await report.save();
    await audit(req.user, 'report-restored', report.subject, report.category);
  }
  await report.populate('user', 'name email avatar role');
  await report.populate('respondedBy', 'name');
  res.json(report);
}));

router.get('/reports/:id/attachment', wrap(async (req, res) => {
  const report = await Report.findById(req.params.id).select('+attachment.data');
  if (!report?.attachment?.data) return fail(res, 404, 'No attachment.');
  sendStored(res, report.attachment);
}));

// Faculty verification codes
router.get('/codes', wrap(async (_req, res) => {
  res.json(await FacultyCode.find().sort({ createdAt: -1 }).populate('usedBy', 'name email'));
}));

router.post('/codes', wrap(async (req, res) => {
  const count = Math.min(Math.max(Number(req.body.count) || 1, 1), 20);
  const days = Number(req.body.expiresInDays) || 0;
  const make = () => `FAC-${crypto.randomBytes(2).toString('hex')}-${crypto.randomBytes(2).toString('hex')}`.toUpperCase();
  const codes = await FacultyCode.insertMany(
    [...Array(count)].map(() => ({ code: make(), note: req.body.note || '', createdBy: req.user._id, expiresAt: days ? new Date(Date.now() + days * 86400000) : undefined }))
  );
  await audit(req.user, 'codes-created', '', `${count} code(s)`);
  res.status(201).json(codes);
}));

router.patch('/codes/:id/revoke', wrap(async (req, res) => {
  const c = await FacultyCode.findByIdAndUpdate(req.params.id, { revoked: true }, { new: true });
  await audit(req.user, 'code-revoked', c?.code);
  res.json(c);
}));

router.delete('/codes/:id', wrap(async (req, res) => {
  await FacultyCode.deleteOne({ _id: req.params.id });
  res.json({ ok: true });
}));

router.get('/settings', wrap(async (_req, res) => res.json(await getSettings())));

router.put('/settings', wrap(async (req, res) => {
  const s = await getSettings();
  for (const k of ['allowRegistration', 'studentApproval', 'professorApproval', 'researcherApproval'])
    if (req.body[k] !== undefined) s[k] = !!req.body[k];
  if (Array.isArray(req.body.trustedDomains))
    s.trustedDomains = [...new Set(req.body.trustedDomains.map((d) => String(d).trim().toLowerCase().replace(/^@/, '')).filter((d) => /^[a-z0-9.-]+\.[a-z]{2,}$/.test(d)))];
  await s.save();
  await audit(req.user, 'settings-updated', '', JSON.stringify(req.body));
  res.json(s);
}));

router.get('/logs', wrap(async (_req, res) => res.json(await AuditLog.find().sort({ createdAt: -1 }).limit(300))));

export default router;

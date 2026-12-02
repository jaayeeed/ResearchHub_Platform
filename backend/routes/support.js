import express from 'express';
import { audit, notify, Report, REPORT_CATEGORIES, reportUnreviewed, User } from '../models.js';
import { fail, validId, wrap } from '../lib/http.js';
import { checkFile, MB, REPORT_TYPES, sendStored, uploadParser } from '../lib/uploads.js';

const router = express.Router();

// Problem reports, user side. The admin side is in administration.js.

const reportUpload = uploadParser('attachment', { maxFiles: 1, maxBytes: 5 * MB });
const ownReport = async (req, res) => {
  if (!validId(req.params.id)) { fail(res, 404, 'Report not found.'); return null; }
  const r = await Report.findOne({ _id: req.params.id, user: req.user._id, userDeletedAt: null }).populate('respondedBy', 'name');
  if (!r) fail(res, 404, 'Report not found.');
  return r;
};
const reportForUser = (r) => {
  const o = r.toJSON ? r.toJSON() : r;
  delete o.archivedBy;
  delete o.userDeletedAt;
  return { ...o, archived: !!r.archivedAt, deleteMode: reportUnreviewed(r) ? 'permanent' : 'hide' };
};

router.post('/reports', reportUpload, wrap(async (req, res) => {
  const subject = String(req.body.subject || '').trim();
  const description = String(req.body.description || '').trim();
  const { category } = req.body;
  if (!REPORT_CATEGORIES.includes(category)) return fail(res, 400, 'Choose a category.');
  if (subject.length < 3 || subject.length > 150) return fail(res, 400, 'The subject needs 3 to 150 characters.');
  if (description.length < 10 || description.length > 5000) return fail(res, 400, 'Describe it in 10 to 5000 characters.');
  // limit per user and day
  if ((await Report.countDocuments({ user: req.user._id, createdAt: { $gt: new Date(Date.now() - 3600000) } })) >= 10)
    return fail(res, 429, 'You have sent many reports in the last hour. Please wait a little before sending more.');
  let attachment;
  if (req.file) {
    const f = checkFile(req.file, REPORT_TYPES, 5 * MB);
    if (f.error) return fail(res, 400, f.error);
    attachment = { name: f.name, ext: f.ext, mimeType: f.mimeType, size: f.size, data: f.data };
  }
  const report = await Report.create({
    user: req.user._id, category, subject, description,
    aboutUser: category === 'user' ? String(req.body.aboutUser || '').trim().slice(0, 150) : undefined,
    attachment, history: [{ status: 'pending', by: req.user._id }],
  });
  const admins = await User.find({ role: 'admin', status: 'active' }).select('_id');
  await notify(admins.map((a) => a._id), { type: 'admin', title: 'New report or feedback', message: `${req.user.name}: ${subject}`, link: '#/admin/reports' }, req.user._id);
  await audit(req.user, 'report-submitted', subject, category);
  const out = report.toObject();
  if (out.attachment) delete out.attachment.data;
  res.status(201).json(out);
}));

router.get('/reports/mine', wrap(async (req, res) => {
  res.json((await Report.find({ user: req.user._id, userDeletedAt: null }).sort({ createdAt: -1 }).populate('respondedBy', 'name')).map(reportForUser));
}));

router.get('/reports/:id', wrap(async (req, res) => {
  const r = await ownReport(req, res);
  if (r) res.json(reportForUser(r));
}));

// Unreviewed reports are deleted. Reviewed ones are only hidden from the reporter;
// admins keep the record.
router.delete('/reports/:id', wrap(async (req, res) => {
  const r = await ownReport(req, res);
  if (!r) return;
  if (reportUnreviewed(r)) {
    await Report.deleteOne({ _id: r._id, user: req.user._id });
    await audit(req.user, 'report-deleted-by-reporter', r.subject, `${r.category}, unreviewed, removed permanently`);
    return res.json({ ok: true, mode: 'permanent' });
  }
  await Report.updateOne({ _id: r._id }, { $set: { userDeletedAt: new Date() } });
  await audit(req.user, 'report-hidden-by-reporter', r.subject, `${r.category}, status ${r.status}; kept for administrators`);
  res.json({ ok: true, mode: 'hide' });
}));

router.get('/reports/:id/attachment', wrap(async (req, res) => {
  if (!validId(req.params.id)) return fail(res, 404, 'Report not found.');
  const r = await Report.findOne({ _id: req.params.id, user: req.user._id, userDeletedAt: null }).select('+attachment.data');
  if (!r?.attachment?.data) return fail(res, 404, 'No attachment.');
  sendStored(res, r.attachment, { inline: req.query.inline === '1' });
}));

export default router;

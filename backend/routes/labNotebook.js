import express from 'express';
import { Connection, Counter, Experiment, EXPERIMENT_STATUSES, EXPERIMENT_TEXT, EXPERIMENT_VERSIONED, ExperimentActivity, ExperimentAttachment, ExperimentEntry, ExperimentVersion, notify, Project, Team, User } from '../models.js';
import { escapeRegex, fail, same, validId, wrap } from '../lib/http.js';
import { experimentReport } from '../lib/labReport.js';
import { checkFile, MB, sendStored, uploadParser } from '../lib/uploads.js';

const router = express.Router();

const PERSON = 'name avatar role headline institution';
export const LAB_TYPES = ['jpg', 'jpeg', 'png', 'webp', 'pdf', 'doc', 'docx', 'xls', 'xlsx', 'csv', 'txt', 'ppt', 'pptx', 'zip'];
const RANK = { viewer: 1, editor: 2, owner: 3 };
const ENTRY_FIELDS = ['title', 'objective', 'procedure', 'observations', 'measurements', 'unexpected', 'challenges', 'nextSteps'];
const ENTRY_MAX = { title: 200, objective: 5000, procedure: 10000, observations: 10000, measurements: 10000, unexpected: 5000, challenges: 5000, nextSteps: 5000 };

// Access
export function roleOf(exp, userId) {
  if (same(exp.owner, userId)) return 'owner';
  return exp.collaborators?.find((c) => same(c.user, userId))?.role || null;
}
// Responds 404 without access and 403 when the role is too low
async function loadExperiment(req, res, need = 'viewer', id = req.params.id) {
  if (!validId(id)) { fail(res, 404, 'Experiment not found.'); return null; }
  const exp = await Experiment.findById(id);
  const role = exp && roleOf(exp, req.user._id);
  if (!role) { fail(res, 404, 'Experiment not found.'); return null; }
  if (RANK[role] < RANK[need]) {
    fail(res, 403, need === 'owner' ? 'Only the owner of this experiment can do this.' : 'You can view this experiment, but only its owner and editors can change it.');
    return null;
  }
  req.role = role;
  return exp;
}
const accessFilter = (userId) => ({ $or: [{ owner: userId }, { 'collaborators.user': userId }] });
const log = (exp, user, action, detail = '') => ExperimentActivity.create({ experiment: exp._id, user: user._id, action, detail: String(detail).slice(0, 300) }).catch(() => {});

// Validation
const toDate = (v) => { if (v === null || v === '' || v === undefined) return null; const d = new Date(v); return isNaN(d) ? undefined : d; };
// Returns { value } or { error, fields }
async function experimentInput(body, { partial, ownerId }) {
  const v = {}, f = {};
  const has = (k) => body[k] !== undefined;
  if (!partial || has('title')) {
    const t = String(body.title ?? '').trim().replace(/\s+/g, ' ');
    if (t.length < 3) f.title = 'Give the experiment a title of at least 3 characters.';
    else if (t.length > 200) f.title = 'Use at most 200 characters.';
    else v.title = t;
  }
  if (has('category')) { const c = String(body.category || '').trim(); if (c.length > 60) f.category = 'Use at most 60 characters.'; else v.category = c; }
  for (const [k, max] of Object.entries(EXPERIMENT_TEXT)) {
    if (!has(k)) continue;
    const t = String(body[k] ?? '');
    if (t.length > max) f[k] = `Use at most ${max.toLocaleString('en')} characters.`; else v[k] = t;
  }
  if (has('status')) { if (!EXPERIMENT_STATUSES.includes(body.status)) f.status = 'Choose a status from the list.'; else v.status = body.status; }
  for (const k of ['startDate', 'endDate']) if (has(k)) { const d = toDate(body[k]); if (d === undefined) f[k] = 'Enter a valid date.'; else v[k] = d; }
  if (has('tags')) {
    const tags = (Array.isArray(body.tags) ? body.tags : String(body.tags || '').split(',')).map((t) => String(t).trim().replace(/\s+/g, ' ')).filter(Boolean);
    const uniq = [...new Map(tags.map((t) => [t.toLowerCase(), t])).values()];
    if (uniq.length > 20) f.tags = 'Use at most 20 tags.';
    else if (uniq.some((t) => t.length > 40)) f.tags = 'Each tag can have at most 40 characters.';
    else v.tags = uniq;
  }
  if (has('project')) {
    if (!body.project) v.project = null;
    else if (!validId(body.project) || !(await Project.exists({ _id: body.project, owner: ownerId }))) f.project = "Choose one of the experiment owner's research projects.";
    else v.project = body.project;
  }
  return Object.keys(f).length ? { error: 'Some fields need attention.', fields: f } : { value: v };
}

// Versions
const snapshotOf = (exp) => Object.fromEntries(EXPERIMENT_VERSIONED.map((k) => {
  const val = exp[k];
  if (k === 'tags') return [k, [...(val || [])]];
  if (k === 'project') return [k, val ? String(val._id ?? val) : null];
  if (val instanceof Date) return [k, val.toISOString()];
  return [k, val ?? (k.endsWith('Date') ? null : '')];
}));
const differs = (a, b) => JSON.stringify(a ?? null) !== JSON.stringify(b ?? null);
async function writeVersion(exp, user, action, { changed = [], restoredFrom } = {}) {
  await ExperimentVersion.create({ experiment: exp._id, version: exp.version, action, changed, restoredFrom, snapshot: snapshotOf(exp), editedBy: user._id });
}
// EXP-<year>-<0001>, with a per-year counter
async function nextCode() {
  const year = new Date().getFullYear();
  const c = await Counter.findOneAndUpdate({ key: `experiment-${year}` }, { $inc: { seq: 1 } }, { upsert: true, new: true, setDefaultsOnInsert: true });
  return `EXP-${year}-${String(c.seq).padStart(4, '0')}`;
}

const STATUS_LABEL = { draft: 'Draft', active: 'Active', 'on-hold': 'On hold', completed: 'Completed', archived: 'Archived' };
async function listView(exps, userId) {
  const ids = exps.map((e) => e._id);
  const [entryCounts, fileCounts, people, projects] = await Promise.all([
    ExperimentEntry.aggregate([{ $match: { experiment: { $in: ids } } }, { $group: { _id: '$experiment', n: { $sum: 1 }, last: { $max: '$entryDate' } } }]),
    ExperimentAttachment.aggregate([{ $match: { experiment: { $in: ids } } }, { $group: { _id: '$experiment', n: { $sum: 1 } } }]),
    User.find({ _id: { $in: [...new Set(exps.flatMap((e) => [e.owner, ...e.collaborators.map((c) => c.user)]).map(String))] } }).select(PERSON).lean(),
    Project.find({ _id: { $in: exps.map((e) => e.project).filter(Boolean) } }).select('title').lean(),
  ]);
  const byId = (list) => new Map(list.map((x) => [String(x._id), x]));
  const ec = byId(entryCounts), fc = byId(fileCounts), pp = byId(people), pj = byId(projects);
  const person = (id) => { const u = pp.get(String(id)); return u ? { _id: u._id, name: u.name, avatar: u.avatar, role: u.role } : { _id: id, name: 'Deleted user' }; };
  return exps.map((e) => ({
    _id: e._id, code: e.code, title: e.title, category: e.category, status: e.status, tags: e.tags,
    objective: (e.objective || '').slice(0, 220), startDate: e.startDate, endDate: e.endDate, createdAt: e.createdAt, updatedAt: e.updatedAt, version: e.version,
    project: e.project ? { _id: e.project, title: pj.get(String(e.project))?.title || 'Project' } : null,
    owner: person(e.owner), collaborators: e.collaborators.map((c) => ({ ...person(c.user), access: c.role })),
    myRole: roleOf(e, userId), pinned: e.pinnedBy.some((u) => same(u, userId)),
    entries: ec.get(String(e._id))?.n || 0, lastEntryAt: ec.get(String(e._id))?.last || null, attachments: fc.get(String(e._id))?.n || 0,
  }));
}
async function detailView(exp, userId) {
  const [view] = await listView([exp], userId);
  const editor = exp.lastEditedBy ? await User.findById(exp.lastEditedBy).select('name').lean() : null;
  return { ...view, meId: userId, ...Object.fromEntries(Object.keys(EXPERIMENT_TEXT).map((k) => [k, exp[k]])), lastEditedBy: editor ? { _id: editor._id, name: editor.name } : null, collaboratorsDetail: exp.collaborators.map((c) => ({ user: c.user, role: c.role, addedAt: c.addedAt })) };
}

router.get('/lab/summary', wrap(async (req, res) => {
  const me = req.user._id;
  const all = await Experiment.find(accessFilter(me)).select('owner status pinnedBy collaborators category tags title code updatedAt').sort({ updatedAt: -1 }).lean();
  const count = (fn) => all.filter(fn).length;
  const ids = all.map((e) => e._id);
  const activity = await ExperimentActivity.find({ experiment: { $in: ids } }).sort({ createdAt: -1 }).limit(12).populate('user', 'name avatar').lean();
  const titles = new Map(all.map((e) => [String(e._id), { title: e.title, code: e.code }]));
  res.json({
    counts: {
      total: all.length, active: count((e) => e.status === 'active'), completed: count((e) => e.status === 'completed'), draft: count((e) => e.status === 'draft'),
      onHold: count((e) => e.status === 'on-hold'), archived: count((e) => e.status === 'archived'),
      mine: count((e) => same(e.owner, me)), shared: count((e) => !same(e.owner, me)), pinned: count((e) => (e.pinnedBy || []).some((u) => same(u, me))),
    },
    recent: all.slice(0, 5).map((e) => ({ _id: e._id, title: e.title, code: e.code, status: e.status, updatedAt: e.updatedAt })),
    activity: activity.map((a) => ({ _id: a._id, action: a.action, detail: a.detail, createdAt: a.createdAt, user: a.user ? { name: a.user.name, avatar: a.user.avatar, _id: a.user._id } : { name: 'Deleted user' }, experiment: { _id: a.experiment, ...titles.get(String(a.experiment)) } })),
    categories: [...new Set(all.map((e) => e.category).filter(Boolean))].sort(),
    tags: [...new Set(all.flatMap((e) => e.tags || []))].sort().slice(0, 100),
  });
}));

// Experiments

router.get('/lab/experiments', wrap(async (req, res) => {
  const me = req.user._id;
  const q = req.query;
  const and = [accessFilter(me)];
  if (q.scope === 'mine') and.push({ owner: me });
  if (q.scope === 'shared') and.push({ owner: { $ne: me } });
  if (q.scope === 'pinned') and.push({ pinnedBy: me });
  if (EXPERIMENT_STATUSES.includes(q.status)) and.push({ status: q.status });
  if (q.category) and.push({ category: String(q.category) });
  if (q.tag) and.push({ tags: String(q.tag) });
  if (q.project && validId(q.project)) and.push({ project: q.project });
  const text = String(q.q || '').trim().slice(0, 100);
  if (text) { const rx = new RegExp(escapeRegex(text), 'i'); and.push({ $or: [{ title: rx }, { code: rx }] }); }
  // matches the start date, or the creation date when there is no start date
  const from = q.from ? new Date(q.from) : null, to = q.to ? new Date(q.to) : null;
  if (from && !isNaN(from)) and.push({ $or: [{ endDate: { $gte: from } }, { endDate: null, createdAt: { $gte: from } }, { endDate: null, startDate: { $gte: from } }] });
  if (to && !isNaN(to)) { const end = new Date(to); end.setUTCHours(23, 59, 59, 999); and.push({ $or: [{ startDate: { $lte: end } }, { startDate: null, createdAt: { $lte: end } }] }); }
  const sort = { created: { createdAt: -1 }, title: { title: 1 }, updated: { updatedAt: -1 } }[q.sort] || { updatedAt: -1 };
  const list = await Experiment.find({ $and: and }).sort(sort).limit(500);
  if (q.sort === 'title') list.sort((a, b) => a.title.localeCompare(b.title, 'en', { sensitivity: 'base' }));
  res.json(await listView(list, me));
}));

router.post('/lab/experiments', wrap(async (req, res) => {
  const b = req.body || {};
  if (b.status && !['draft', 'active'].includes(b.status)) return fail(res, 400, 'A new experiment is saved as Draft or Active.');
  const { value, error, fields } = await experimentInput({ status: 'draft', ...b }, { partial: false, ownerId: req.user._id });
  if (error) return res.status(400).json({ error, fields });
  if (value.startDate && value.endDate && value.endDate < value.startDate) return res.status(400).json({ error: 'Some fields need attention.', fields: { endDate: 'The end date is before the start date.' } });
  const exp = await Experiment.create({ ...value, owner: req.user._id, code: await nextCode(), version: 1, lastEditedBy: req.user._id });
  await writeVersion(exp, req.user, 'created');
  log(exp, req.user, 'created', `${exp.code} saved as ${STATUS_LABEL[exp.status]}`);
  const added = [];
  for (const c of (Array.isArray(b.collaborators) ? b.collaborators : []).slice(0, 30)) {
    const r = await addCollaborator(exp, req.user, c.user || c.userId, c.role);
    if (!r.error) added.push(r.user);
  }
  if (added.length) await exp.save();
  res.status(201).json(await detailView(exp, req.user._id));
}));

router.get('/lab/experiments/:id', wrap(async (req, res) => {
  const exp = await loadExperiment(req, res);
  if (exp) res.json(await detailView(exp, req.user._id));
}));

// Owner and editors. Each change that alters a field writes a new version.
router.put('/lab/experiments/:id', wrap(async (req, res) => {
  const exp = await loadExperiment(req, res, 'editor');
  if (!exp) return;
  const { value, error, fields } = await experimentInput(req.body || {}, { partial: true, ownerId: exp.owner });
  if (error) return res.status(400).json({ error, fields });
  const start = value.startDate !== undefined ? value.startDate : exp.startDate, end = value.endDate !== undefined ? value.endDate : exp.endDate;
  if (start && end && end < start) return res.status(400).json({ error: 'Some fields need attention.', fields: { endDate: 'The end date is before the start date.' } });
  // reject if someone else saved after this form was loaded
  if (req.body.baseVersion !== undefined && Number(req.body.baseVersion) !== exp.version) return fail(res, 409, `This experiment was changed by someone else (now version ${exp.version}). Reload it to see their changes before saving.`);
  const before = snapshotOf(exp);
  Object.assign(exp, value);
  const after = snapshotOf(exp);
  const changed = EXPERIMENT_VERSIONED.filter((k) => differs(before[k], after[k]));
  if (!changed.length) return res.json(await detailView(exp, req.user._id));
  exp.version += 1;
  exp.lastEditedBy = req.user._id;
  await exp.save();
  await writeVersion(exp, req.user, 'edited', { changed });
  if (changed.includes('status')) log(exp, req.user, 'status', `Status: ${STATUS_LABEL[before.status]} → ${STATUS_LABEL[exp.status]}`);
  if (changed.some((k) => k !== 'status')) log(exp, req.user, 'edited', `Version ${exp.version}: ${changed.filter((k) => k !== 'status').join(', ')}`);
  res.json(await detailView(exp, req.user._id));
}));

router.delete('/lab/experiments/:id', wrap(async (req, res) => {
  const exp = await loadExperiment(req, res, 'owner');
  if (!exp) return;
  await Promise.all([
    ExperimentEntry.deleteMany({ experiment: exp._id }), ExperimentAttachment.deleteMany({ experiment: exp._id }),
    ExperimentVersion.deleteMany({ experiment: exp._id }), ExperimentActivity.deleteMany({ experiment: exp._id }),
  ]);
  await Experiment.deleteOne({ _id: exp._id });
  res.json({ ok: true });
}));

router.post('/lab/experiments/:id/pin', wrap(async (req, res) => {
  const exp = await loadExperiment(req, res);
  if (!exp) return;
  const pinned = exp.pinnedBy.some((u) => same(u, req.user._id));
  await Experiment.updateOne({ _id: exp._id }, pinned ? { $pull: { pinnedBy: req.user._id } } : { $addToSet: { pinnedBy: req.user._id } }, { timestamps: false });
  res.json({ pinned: !pinned });
}));

// Version history
router.get('/lab/experiments/:id/versions', wrap(async (req, res) => {
  const exp = await loadExperiment(req, res);
  if (!exp) return;
  const versions = await ExperimentVersion.find({ experiment: exp._id }).sort({ version: -1 }).populate('editedBy', 'name avatar').lean();
  const projectIds = [...new Set(versions.map((v) => v.snapshot.project).filter(Boolean))];
  const projects = new Map((await Project.find({ _id: { $in: projectIds } }).select('title').lean()).map((p) => [String(p._id), p.title]));
  res.json(versions.map((v) => ({
    _id: v._id, version: v.version, action: v.action, restoredFrom: v.restoredFrom, changed: v.changed, createdAt: v.createdAt,
    editedBy: v.editedBy ? { _id: v.editedBy._id, name: v.editedBy.name, avatar: v.editedBy.avatar } : { name: 'Deleted user' },
    snapshot: { ...v.snapshot, projectTitle: v.snapshot.project ? projects.get(String(v.snapshot.project)) || 'Deleted project' : '' },
  })));
}));
// Restoring writes a new version with the old values
router.post('/lab/experiments/:id/versions/:version/restore', wrap(async (req, res) => {
  const exp = await loadExperiment(req, res, 'editor');
  if (!exp) return;
  const v = await ExperimentVersion.findOne({ experiment: exp._id, version: Number(req.params.version) });
  if (!v) return fail(res, 404, 'Version not found.');
  if (v.version === exp.version) return fail(res, 400, 'This is already the current version.');
  const before = snapshotOf(exp);
  for (const k of EXPERIMENT_VERSIONED) {
    let val = v.snapshot[k];
    if (k === 'project' && val && !(await Project.exists({ _id: val, owner: exp.owner }))) val = null;
    if (k.endsWith('Date')) val = val ? new Date(val) : null;
    exp[k] = val ?? (k === 'tags' ? [] : k.endsWith('Date') || k === 'project' ? null : '');
  }
  const changed = EXPERIMENT_VERSIONED.filter((k) => differs(before[k], snapshotOf(exp)[k]));
  exp.version += 1;
  exp.lastEditedBy = req.user._id;
  await exp.save();
  await writeVersion(exp, req.user, 'restored', { changed, restoredFrom: v.version });
  log(exp, req.user, 'restored', `Restored version ${v.version} as version ${exp.version}`);
  res.json(await detailView(exp, req.user._id));
}));

// Daily logbook
function entryInput(body, partial) {
  const v = {}, f = {};
  if (!partial || body.entryDate !== undefined) {
    const d = new Date(body.entryDate);
    if (!body.entryDate || isNaN(d)) f.entryDate = 'Choose the date and time of this record.';
    else if (d > new Date(Date.now() + 366 * 86400000)) f.entryDate = 'The date is too far in the future.';
    else v.entryDate = d;
  }
  for (const k of ENTRY_FIELDS) {
    if (body[k] === undefined) continue;
    const t = String(body[k] ?? '');
    if (t.length > ENTRY_MAX[k]) f[k] = `Use at most ${ENTRY_MAX[k].toLocaleString('en')} characters.`; else v[k] = k === 'title' ? t.trim() : t;
  }
  return Object.keys(f).length ? { error: 'Some fields need attention.', fields: f } : { value: v };
}
const entryView = (e, users) => {
  const u = (id) => { const x = users.get(String(id)); return x ? { _id: x._id, name: x.name, avatar: x.avatar } : { _id: id, name: 'Deleted user' }; };
  return { ...e, author: u(e.author), lastEditedBy: e.lastEditedBy ? u(e.lastEditedBy) : null };
};
async function entriesWithPeople(list) {
  const ids = [...new Set(list.flatMap((e) => [e.author, e.lastEditedBy]).filter(Boolean).map(String))];
  const users = new Map((await User.find({ _id: { $in: ids } }).select('name avatar').lean()).map((x) => [String(x._id), x]));
  return list.map((e) => entryView(e, users));
}

router.get('/lab/experiments/:id/entries', wrap(async (req, res) => {
  const exp = await loadExperiment(req, res);
  if (!exp) return;
  const filter = { experiment: exp._id };
  const text = String(req.query.q || '').trim().slice(0, 100);
  if (text) { const rx = new RegExp(escapeRegex(text), 'i'); filter.$or = ENTRY_FIELDS.map((k) => ({ [k]: rx })); }
  const from = req.query.from ? new Date(req.query.from) : null, to = req.query.to ? new Date(req.query.to) : null;
  if (from && !isNaN(from)) filter.entryDate = { ...(filter.entryDate || {}), $gte: from };
  if (to && !isNaN(to)) { const end = new Date(to); end.setUTCHours(23, 59, 59, 999); filter.entryDate = { ...(filter.entryDate || {}), $lte: end }; }
  const list = await ExperimentEntry.find(filter).sort({ entryDate: req.query.order === 'asc' ? 1 : -1, createdAt: -1 }).limit(1000).lean();
  const files = await ExperimentAttachment.aggregate([{ $match: { experiment: exp._id, entry: { $ne: null } } }, { $group: { _id: '$entry', n: { $sum: 1 } } }]);
  const fc = new Map(files.map((x) => [String(x._id), x.n]));
  res.json((await entriesWithPeople(list)).map((e) => ({ ...e, attachments: fc.get(String(e._id)) || 0 })));
}));
router.post('/lab/experiments/:id/entries', wrap(async (req, res) => {
  const exp = await loadExperiment(req, res, 'editor');
  if (!exp) return;
  const { value, error, fields } = entryInput(req.body || {}, false);
  if (error) return res.status(400).json({ error, fields });
  if (!ENTRY_FIELDS.some((k) => k !== 'title' && String(value[k] || '').trim())) return res.status(400).json({ error: 'Write at least one part of the record (objective, procedure, observations…).', fields: { observations: 'Write at least one part of the record.' } });
  const e = await ExperimentEntry.create({ ...value, experiment: exp._id, author: req.user._id, lastEditedBy: req.user._id });
  await Experiment.updateOne({ _id: exp._id }, { $set: { updatedAt: new Date() } }, { timestamps: false });
  log(exp, req.user, 'entry-added', `Daily record for ${e.entryDate.toISOString().slice(0, 10)}${e.title ? `: ${e.title}` : ''}`);
  res.status(201).json((await entriesWithPeople([e.toObject()]))[0]);
}));
router.put('/lab/experiments/:id/entries/:entryId', wrap(async (req, res) => {
  const exp = await loadExperiment(req, res, 'editor');
  if (!exp) return;
  const e = validId(req.params.entryId) && (await ExperimentEntry.findOne({ _id: req.params.entryId, experiment: exp._id }));
  if (!e) return fail(res, 404, 'Daily record not found.');
  const { value, error, fields } = entryInput(req.body || {}, true);
  if (error) return res.status(400).json({ error, fields });
  Object.assign(e, value);
  e.lastEditedBy = req.user._id;
  await e.save();
  log(exp, req.user, 'entry-edited', `Daily record for ${e.entryDate.toISOString().slice(0, 10)}${e.title ? `: ${e.title}` : ''}`);
  res.json((await entriesWithPeople([e.toObject()]))[0]);
}));
// Author or owner. Attachments of the record stay with the experiment.
router.delete('/lab/experiments/:id/entries/:entryId', wrap(async (req, res) => {
  const exp = await loadExperiment(req, res, 'editor');
  if (!exp) return;
  const e = validId(req.params.entryId) && (await ExperimentEntry.findOne({ _id: req.params.entryId, experiment: exp._id }));
  if (!e) return fail(res, 404, 'Daily record not found.');
  if (req.role !== 'owner' && !same(e.author, req.user._id)) return fail(res, 403, 'Only the person who wrote this record, or the experiment owner, can delete it.');
  await ExperimentAttachment.updateMany({ entry: e._id }, { $set: { entry: null } });
  await ExperimentEntry.deleteOne({ _id: e._id });
  log(exp, req.user, 'entry-deleted', `Daily record for ${e.entryDate.toISOString().slice(0, 10)}`);
  res.json({ ok: true });
}));

// Attachments
const labUpload = uploadParser('files', { maxFiles: 5, maxBytes: 10 * MB });
const attachmentView = (a, users) => ({ _id: a._id, name: a.name, ext: a.ext, mimeType: a.mimeType, size: a.size, image: a.image, entry: a.entry, createdAt: a.createdAt, uploader: users.get(String(a.uploader)) || { _id: a.uploader, name: 'Deleted user' } });
async function attachmentsWithPeople(list) {
  const users = new Map((await User.find({ _id: { $in: [...new Set(list.map((a) => String(a.uploader)))] } }).select('name avatar').lean()).map((u) => [String(u._id), { _id: u._id, name: u.name, avatar: u.avatar }]));
  return list.map((a) => attachmentView(a, users));
}
router.get('/lab/experiments/:id/attachments', wrap(async (req, res) => {
  const exp = await loadExperiment(req, res);
  if (!exp) return;
  const filter = { experiment: exp._id };
  if (req.query.entry) filter.entry = validId(req.query.entry) ? req.query.entry : null;
  res.json(await attachmentsWithPeople(await ExperimentAttachment.find(filter).sort({ createdAt: -1 }).lean()));
}));
router.post('/lab/experiments/:id/attachments', labUpload, wrap(async (req, res) => {
  const exp = await loadExperiment(req, res, 'editor');
  if (!exp) return;
  const files = req.files || [];
  if (!files.length) return fail(res, 400, 'Choose at least one file.');
  let entry = null;
  if (req.body.entry) {
    if (!validId(req.body.entry) || !(await ExperimentEntry.exists({ _id: req.body.entry, experiment: exp._id }))) return fail(res, 400, 'That daily record does not belong to this experiment.');
    entry = req.body.entry;
  }
  const checked = files.map((f) => checkFile(f, LAB_TYPES, 10 * MB));
  const bad = checked.find((f) => f.error);
  if (bad) return fail(res, 400, bad.error);
  const total = await ExperimentAttachment.aggregate([{ $match: { experiment: exp._id } }, { $group: { _id: null, n: { $sum: '$size' } } }]);
  if ((total[0]?.n || 0) + checked.reduce((s, f) => s + f.size, 0) > 200 * MB) return fail(res, 400, 'This experiment already holds 200 MB of files, the most one experiment can keep.');
  const saved = await ExperimentAttachment.insertMany(checked.map((f) => ({ experiment: exp._id, entry, uploader: req.user._id, name: f.name, ext: f.ext, mimeType: f.mimeType, size: f.size, image: f.image, data: f.data })));
  await Experiment.updateOne({ _id: exp._id }, { $set: { updatedAt: new Date() } }, { timestamps: false });
  log(exp, req.user, 'file-added', `${saved.map((a) => a.name).join(', ')}${entry ? ' (daily record)' : ''}`);
  res.status(201).json(await attachmentsWithPeople(saved.map((a) => a.toObject())));
}));
async function loadAttachment(req, res, need) {
  const a = validId(req.params.attId) && (await ExperimentAttachment.findById(req.params.attId).select(need === 'download' ? '+data' : ''));
  if (!a) { fail(res, 404, 'File not found.'); return {}; }
  const exp = await Experiment.findById(a.experiment);
  const role = exp && roleOf(exp, req.user._id);
  if (!role) { fail(res, 404, 'File not found.'); return {}; }
  return { a, exp, role };
}
router.get('/lab/attachments/:attId', wrap(async (req, res) => {
  const { a } = await loadAttachment(req, res, 'download');
  if (a) sendStored(res, a, { inline: req.query.inline === '1' });
}));
// Uploader or owner
router.delete('/lab/attachments/:attId', wrap(async (req, res) => {
  const { a, exp, role } = await loadAttachment(req, res);
  if (!a) return;
  if (role !== 'owner' && !(role === 'editor' && same(a.uploader, req.user._id))) return fail(res, 403, 'Only the person who uploaded this file, or the experiment owner, can delete it.');
  await ExperimentAttachment.deleteOne({ _id: a._id });
  log(exp, req.user, 'file-deleted', a.name);
  res.json({ ok: true });
}));

// Collaborators
// Accepted connections and members of the owner's teams
export async function candidates(ownerId) {
  const conns = await Connection.find({ status: 'accepted', $or: [{ requester: ownerId }, { recipient: ownerId }] }).select('requester recipient').lean();
  const teams = await Team.find({ 'members.user': ownerId }).select('name members').lean();
  const reason = new Map();
  conns.forEach((c) => { const other = same(c.requester, ownerId) ? c.recipient : c.requester; reason.set(String(other), 'Connection'); });
  teams.forEach((t) => t.members.forEach((m) => { if (!same(m.user, ownerId) && !reason.has(String(m.user))) reason.set(String(m.user), `Team: ${t.name}`); }));
  const users = await User.find({ _id: { $in: [...reason.keys()] }, status: 'active' }).select(PERSON).lean();
  return users.map((u) => ({ _id: u._id, name: u.name, avatar: u.avatar, role: u.role, headline: u.headline, institution: u.institution, via: reason.get(String(u._id)) })).sort((a, b) => a.name.localeCompare(b.name));
}
async function addCollaborator(exp, actor, userId, role) {
  if (!validId(userId) || same(userId, exp.owner)) return { error: 'Choose one of your connections or team members.' };
  if (!['editor', 'viewer'].includes(role)) return { error: 'Choose Editor or Viewer.' };
  const allowed = await candidates(exp.owner);
  const person = allowed.find((u) => same(u._id, userId));
  if (!person) return { error: 'You can only share experiments with accepted connections and members of your research teams.' };
  const existing = exp.collaborators.find((c) => same(c.user, userId));
  if (existing) existing.role = role;
  else exp.collaborators.push({ user: userId, role, addedBy: actor._id, addedAt: new Date() });
  if (!existing) {
    await notify(userId, { type: 'lab', title: 'An experiment was shared with you', message: `${actor.name} added you as ${role} to "${exp.title}" (${exp.code})`, link: `#/notebook/${exp._id}` }, actor._id);
    log(exp, actor, 'collaborator-added', `${person.name} as ${role}`);
  } else log(exp, actor, 'collaborator-role', `${person.name} is now ${role}`);
  return { user: person };
}
router.get('/lab/experiments/:id/collaborators', wrap(async (req, res) => {
  const exp = await loadExperiment(req, res);
  if (!exp) return;
  const ids = [exp.owner, ...exp.collaborators.map((c) => c.user), ...exp.collaborators.map((c) => c.addedBy)].filter(Boolean);
  const users = new Map((await User.find({ _id: { $in: ids } }).select(`${PERSON} email`).lean()).map((u) => [String(u._id), u]));
  const p = (id) => { const u = users.get(String(id)); return u ? { _id: u._id, name: u.name, avatar: u.avatar, role: u.role, headline: u.headline, institution: u.institution } : { _id: id, name: 'Deleted user' }; };
  const counts = await ExperimentActivity.aggregate([{ $match: { experiment: exp._id } }, { $group: { _id: '$user', n: { $sum: 1 } } }]);
  const cmap = new Map(counts.map((c) => [String(c._id), c.n]));
  res.json({
    owner: { ...p(exp.owner), access: 'owner', contributions: cmap.get(String(exp.owner)) || 0 },
    collaborators: exp.collaborators.map((c) => ({ ...p(c.user), access: c.role, addedAt: c.addedAt, addedBy: c.addedBy ? p(c.addedBy).name : '', contributions: cmap.get(String(c.user)) || 0 })),
    myRole: req.role,
  });
}));
router.get('/lab/collaborator-candidates', wrap(async (req, res) => res.json(await candidates(req.user._id))));
router.post('/lab/experiments/:id/collaborators', wrap(async (req, res) => {
  const exp = await loadExperiment(req, res, 'owner');
  if (!exp) return;
  const r = await addCollaborator(exp, req.user, req.body?.userId, req.body?.role);
  if (r.error) return fail(res, 400, r.error);
  await exp.save({ timestamps: false });
  res.json({ ok: true });
}));
router.delete('/lab/experiments/:id/collaborators/:userId', wrap(async (req, res) => {
  const exp = await loadExperiment(req, res);
  if (!exp) return;
  const leaving = same(req.params.userId, req.user._id);
  if (!leaving && req.role !== 'owner') return fail(res, 403, 'Only the owner of this experiment can do this.');
  const c = exp.collaborators.find((x) => same(x.user, req.params.userId));
  if (!c) return fail(res, 404, 'This person is not a collaborator.');
  exp.collaborators = exp.collaborators.filter((x) => !same(x.user, req.params.userId));
  exp.pinnedBy = exp.pinnedBy.filter((u) => !same(u, req.params.userId));
  await exp.save({ timestamps: false });
  const u = await User.findById(req.params.userId).select('name').lean();
  log(exp, req.user, 'collaborator-removed', leaving ? `${u?.name || 'A collaborator'} left` : `${u?.name || 'A collaborator'} removed`);
  res.json({ ok: true });
}));

// Activity and PDF report
router.get('/lab/experiments/:id/activity', wrap(async (req, res) => {
  const exp = await loadExperiment(req, res);
  if (!exp) return;
  const list = await ExperimentActivity.find({ experiment: exp._id }).sort({ createdAt: -1 }).limit(200).populate('user', 'name avatar').lean();
  res.json(list.map((a) => ({ ...a, user: a.user ? { _id: a.user._id, name: a.user.name, avatar: a.user.avatar } : { name: 'Deleted user' } })));
}));
router.get('/lab/experiments/:id/report.pdf', wrap(async (req, res) => {
  const exp = await loadExperiment(req, res);
  if (!exp) return;
  await exp.populate([{ path: 'owner', select: 'name email' }, { path: 'collaborators.user', select: 'name' }, { path: 'project', select: 'title' }, { path: 'lastEditedBy', select: 'name' }]);
  const [entries, attachments] = await Promise.all([
    ExperimentEntry.find({ experiment: exp._id }).sort({ entryDate: 1 }).populate('author', 'name').populate('lastEditedBy', 'name').lean(),
    ExperimentAttachment.find({ experiment: exp._id }).sort({ createdAt: 1 }).populate('uploader', 'name').lean(),
  ]);
  const tz = req.query.tz !== undefined ? Number(req.query.tz) : Number(req.user.reminderSettings?.tzOffset) || 0;
  const pdf = experimentReport({ exp, entries, attachments, generatedBy: req.user, tz });
  log(exp, req.user, 'report', 'Exported the PDF report');
  res.set({
    'Content-Type': 'application/pdf', 'Content-Length': pdf.length, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store',
    'Content-Disposition': `attachment; filename="${exp.code}-report.pdf"`,
  });
  res.send(pdf);
}));

export default router;

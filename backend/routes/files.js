import express from 'express';
import multer from 'multer';
import { FileDoc, FileFolder, FileVersion, notify, recordActivity, Team } from '../models.js';
import { folderRoutes, ownFolder } from '../lib/folders.js';
import { escapeRegex, notFound, pick, same, wrap } from '../lib/http.js';

const router = express.Router();

folderRoutes(router, 'file-folders', FileFolder, FileDoc, 'files');

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 5 } });
const myTeamIds = async (userId) => (await Team.find({ 'members.user': userId }).select('_id')).map((t) => t._id);
export const fileView = (f, userId) => ({ ...f.toJSON(), pinnedBy: undefined, pinned: (f.pinnedBy || []).some((id) => same(id, userId)) });
const cleanName = (n) => Buffer.from(n, 'latin1').toString('utf8'); // multer decodes names as latin1
const sameNameRx = (name) => new RegExp(`^${escapeRegex(name)}$`, 'i');
// raw queries return BSON Binary instead of Buffer
const toBuffer = (d) => (Buffer.isBuffer(d) ? d : Buffer.from(d.buffer || d));

// Owner, or any member of the team the file is shared with
async function canOpenFile(f, userId) {
  if (same(f.owner, userId)) return true;
  return !!f.team && !!(await Team.exists({ _id: f.team, 'members.user': userId }));
}
// Owner, uploader, or an owner/admin of the file's team
async function canChangeFile(f, userId) {
  if (same(f.owner, userId)) return true;
  return !!f.team && !!(await Team.exists({ _id: f.team, members: { $elemMatch: { user: userId, role: { $in: ['owner', 'admin'] } } } }));
}

// A file with a single version keeps its bytes on the File document. When a second version
// is added, the original is first copied to FileVersion as version 1.
async function ensureFirstVersion(file) {
  if (await FileVersion.exists({ file: file._id })) return;
  const withData = await FileDoc.findById(file._id).select('+data');
  await FileVersion.create({
    file: file._id, version: 1, storageKey: `files/${file._id}/v1`, name: file.name, mimeType: file.mimeType,
    size: file.size, uploadedBy: file.owner, note: 'Original upload', data: withData.data, createdAt: file.createdAt,
  });
  await FileDoc.updateOne({ _id: file._id }, { $unset: { data: '' }, version: 1 });
}

// The version number is reserved with $inc so concurrent uploads never get the same number
async function addVersion(file, { buffer, size, mimeType, userId, note, restoredFrom }) {
  await ensureFirstVersion(file);
  const updated = await FileDoc.findByIdAndUpdate(file._id, { $inc: { version: 1 }, size, mimeType, lastUploadedBy: userId }, { new: true });
  await FileVersion.create({
    file: file._id, version: updated.version, storageKey: `files/${file._id}/v${updated.version}`, name: updated.name,
    mimeType, size, uploadedBy: userId, note: String(note || '').slice(0, 300), restoredFrom, data: buffer,
  });
  return updated;
}

async function versionBytes(file, version) {
  const v = await FileVersion.findOne({ file: file._id, version: version || file.version }).select('+data');
  if (v) return { data: v.data, mimeType: v.mimeType, name: v.name };
  if (!version || version === 1) {
    const withData = await FileDoc.findById(file._id).select('+data');
    if (withData?.data) return { data: withData.data, mimeType: file.mimeType, name: file.name };
  }
  return null;
}

function sendBytes(res, req, { data, mimeType, name }, suffix = '') {
  const dot = name.lastIndexOf('.');
  const fileName = suffix ? (dot > 0 ? `${name.slice(0, dot)}${suffix}${name.slice(dot)}` : `${name}${suffix}`) : name;
  res.set({
    'Content-Type': mimeType || 'application/octet-stream',
    'Content-Disposition': `${req.query.inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    'X-Content-Type-Options': 'nosniff',
  });
  res.send(toBuffer(data));
}

// scope=shared: team files only; scope=recent: own and team files, newest first. q also searches team files.
router.get('/files', wrap(async (req, res) => {
  const me = req.user._id;
  const filter = { owner: me, team: null };
  if (req.query.folder) filter.folder = req.query.folder === 'none' ? null : req.query.folder;
  if (req.query.scope === 'shared') { delete filter.owner; filter.team = { $in: await myTeamIds(me) }; }
  if (req.query.scope === 'recent') { delete filter.owner; delete filter.team; filter.$or = [{ owner: me, team: null }, { team: { $in: await myTeamIds(me) } }]; }
  if (req.query.q?.trim()) {
    delete filter.owner;
    delete filter.team;
    filter.$or = [{ owner: me, team: null }, { team: { $in: await myTeamIds(me) } }];
    filter.name = new RegExp(escapeRegex(req.query.q.trim()), 'i');
  }
  const [files, pinned, usage] = await Promise.all([
    FileDoc.find(filter).populate('folder', 'name').populate('team', 'name').populate('lastUploadedBy', 'name').sort({ updatedAt: -1 }).limit(req.query.scope === 'recent' ? 30 : 500),
    FileDoc.find({ $or: [{ owner: me, team: null }, { team: { $in: await myTeamIds(me) } }], pinnedBy: me }).populate('folder', 'name').populate('team', 'name').sort({ name: 1 }),
    FileDoc.aggregate([{ $match: { owner: me } }, { $group: { _id: null, bytes: { $sum: '$size' } } }]),
  ]);
  res.json({ files: files.map((f) => fileView(f, me)), pinned: pinned.map((f) => fileView(f, me)), usedBytes: usage[0]?.bytes || 0 });
}));

// Target: one of the user's folders (folderId) or a team (team).
// When a file with the same name exists, onDuplicate decides:
//   ask (default)  409 with the conflicting names
//   version        add as a new version of the existing file
//   copy           save as "name (2).ext"
router.post('/files', upload.array('files', 5), wrap(async (req, res) => {
  if (!req.files?.length) return res.status(400).json({ error: 'Choose at least one file.' });
  let team = null, folder = null;
  if (req.body.team) {
    if (!(await Team.exists({ _id: req.body.team, 'members.user': req.user._id }))) return res.status(403).json({ error: 'You are not a member of this team.' });
    team = req.body.team;
  } else {
    folder = await ownFolder(FileFolder, req.body.folderId, req.user._id);
  }
  const place = team ? { team } : { owner: req.user._id, team: null, folder };
  const mode = ['version', 'copy'].includes(req.body.onDuplicate) ? req.body.onDuplicate : 'ask';

  const incoming = req.files.map((f) => ({ ...f, name: cleanName(f.originalname) }));
  const clashes = [];
  for (const f of incoming) {
    const existing = await FileDoc.findOne({ ...place, name: sameNameRx(f.name) });
    if (existing) clashes.push({ upload: f, existing });
  }
  if (clashes.length && mode === 'ask') {
    return res.status(409).json({
      error: 'A file with this name is already here.',
      duplicates: clashes.map((c) => ({ name: c.upload.name, fileId: c.existing._id, currentVersion: c.existing.version || 1 })),
    });
  }

  const results = [];
  for (const f of incoming) {
    const clash = clashes.find((c) => c.upload === f);
    if (clash && mode === 'version') {
      if (!(await canChangeFile(clash.existing, req.user._id)) && !team) return res.status(403).json({ error: 'You cannot add versions to this file.' });
      const updated = await addVersion(clash.existing, { buffer: f.buffer, size: f.size, mimeType: f.mimetype, userId: req.user._id, note: req.body.note });
      await recordActivity(req.user, 'file-version', { target: updated._id, team, title: updated.name });
      results.push({ ...updated.toJSON(), newVersion: true });
      continue;
    }
    let name = f.name;
    if (clash) {
      const dot = name.lastIndexOf('.');
      const base = dot > 0 ? name.slice(0, dot) : name, ext = dot > 0 ? name.slice(dot) : '';
      for (let n = 2; await FileDoc.exists({ ...place, name: sameNameRx(`${base} (${n})${ext}`) }); n++) name = `${base} (${n + 1})${ext}`;
      if (name === f.name) name = `${base} (2)${ext}`;
    }
    const doc = await FileDoc.create({
      owner: req.user._id, name, folder, team, description: req.body.description || '',
      mimeType: f.mimetype, size: f.size, data: f.buffer, version: 1, lastUploadedBy: req.user._id,
    });
    await recordActivity(req.user, 'file-uploaded', { target: doc._id, team, title: doc.name });
    results.push({ ...doc.toJSON(), data: undefined });
  }
  if (team) {
    const t = await Team.findById(team).select('name members');
    const versions = results.filter((x) => x.newVersion).length;
    await notify(t.members.map((m) => m.user), {
      type: 'team', title: `${versions ? 'File updated' : 'New file'} in ${t.name}`,
      message: `${req.user.name} ${versions ? 'uploaded a new version of' : 'shared'} ${results.length === 1 ? results[0].name : `${results.length} files`}.`, link: `#/teams/${team}`,
    }, req.user._id);
  }
  res.status(201).json(results);
}));

router.put('/files/:id', wrap(async (req, res) => {
  const data = pick(req.body, ['name', 'folder', 'description']);
  if (data.name !== undefined && !String(data.name).trim()) return res.status(400).json({ error: 'File name cannot be empty.' });
  if (data.folder !== undefined) data.folder = await ownFolder(FileFolder, data.folder, req.user._id);
  const f = await FileDoc.findOneAndUpdate({ _id: req.params.id, owner: req.user._id }, data, { new: true }).populate('folder', 'name');
  f ? res.json(fileView(f, req.user._id)) : notFound(res, 'File');
}));

router.post('/files/:id/pin', wrap(async (req, res) => {
  const f = await FileDoc.findById(req.params.id);
  if (!f || !(await canOpenFile(f, req.user._id))) return notFound(res, 'File');
  const pinned = !(f.pinnedBy || []).some((id) => same(id, req.user._id));
  await FileDoc.updateOne({ _id: f._id }, pinned ? { $addToSet: { pinnedBy: req.user._id } } : { $pull: { pinnedBy: req.user._id } });
  res.json({ pinned });
}));

// removes the file with all of its versions
router.delete('/files/:id', wrap(async (req, res) => {
  const f = await FileDoc.findById(req.params.id);
  if (!f) return notFound(res, 'File');
  let allowed = same(f.owner, req.user._id);
  if (!allowed && f.team) allowed = !!(await Team.exists({ _id: f.team, members: { $elemMatch: { user: req.user._id, role: { $in: ['owner', 'admin'] } } } }));
  if (!allowed) return res.status(403).json({ error: 'Only the person who uploaded this file can delete it.' });
  await FileVersion.deleteMany({ file: f._id });
  await f.deleteOne();
  res.json({ ok: true });
}));

router.get('/files/:id/download', wrap(async (req, res) => {
  const f = await FileDoc.findById(req.params.id);
  if (!f || !(await canOpenFile(f, req.user._id))) return notFound(res, 'File');
  const bytes = await versionBytes(f);
  if (!bytes) return notFound(res, 'File content');
  sendBytes(res, req, bytes);
}));

// Version history
router.get('/files/:id/versions', wrap(async (req, res) => {
  const f = await FileDoc.findById(req.params.id).populate('owner', 'name');
  if (!f || !(await canOpenFile(f, req.user._id))) return notFound(res, 'File');
  let versions = await FileVersion.find({ file: f._id }).populate('uploadedBy', 'name').sort({ version: -1 });
  if (!versions.length)
    versions = [{ version: 1, name: f.name, size: f.size, mimeType: f.mimeType, uploadedBy: f.owner, note: 'Original upload', createdAt: f.createdAt }];
  res.json({
    file: { _id: f._id, name: f.name, version: f.version || 1 },
    canChange: await canChangeFile(f, req.user._id),
    versions: versions.map((v) => {
      const o = v.toJSON ? v.toJSON() : v;
      return { version: o.version, name: o.name, size: o.size, uploadedBy: o.uploadedBy?.name || 'Unknown', note: o.note || '', restoredFrom: o.restoredFrom, createdAt: o.createdAt, current: o.version === (f.version || 1) };
    }),
  });
}));

router.get('/files/:id/versions/:version/download', wrap(async (req, res) => {
  const f = await FileDoc.findById(req.params.id);
  if (!f || !(await canOpenFile(f, req.user._id))) return notFound(res, 'File');
  const n = Number(req.params.version);
  const bytes = Number.isInteger(n) && n > 0 && (await versionBytes(f, n));
  if (!bytes) return notFound(res, 'Version');
  sendBytes(res, req, bytes, n === f.version ? '' : ` (v${n})`);
}));

router.post('/files/:id/versions', upload.single('file'), wrap(async (req, res) => {
  const f = await FileDoc.findById(req.params.id);
  if (!f || !(await canOpenFile(f, req.user._id))) return notFound(res, 'File');
  if (!f.team && !(await canChangeFile(f, req.user._id))) return res.status(403).json({ error: 'You cannot add versions to this file.' });
  if (!req.file) return res.status(400).json({ error: 'Choose the new version of the file.' });
  const updated = await addVersion(f, { buffer: req.file.buffer, size: req.file.size, mimeType: req.file.mimetype, userId: req.user._id, note: req.body.note });
  await recordActivity(req.user, 'file-version', { target: updated._id, team: updated.team, title: updated.name });
  res.status(201).json(fileView(updated, req.user._id));
}));

// Restoring creates a new version from the old one; existing versions are never changed
router.post('/files/:id/versions/:version/restore', wrap(async (req, res) => {
  const f = await FileDoc.findById(req.params.id);
  if (!f || !(await canOpenFile(f, req.user._id))) return notFound(res, 'File');
  if (!(await canChangeFile(f, req.user._id))) return res.status(403).json({ error: 'Only the file owner or a team admin can restore versions.' });
  const n = Number(req.params.version);
  if (n === f.version) return res.status(400).json({ error: `Version ${n} is already the current version.` });
  const old = Number.isInteger(n) && n > 0 && (await versionBytes(f, n));
  if (!old) return notFound(res, 'Version');
  const bytes = toBuffer(old.data);
  const updated = await addVersion(f, { buffer: bytes, size: bytes.length, mimeType: old.mimeType, userId: req.user._id, note: `Restored from version ${n}`, restoredFrom: n });
  res.json(fileView(updated, req.user._id));
}));

export default router;

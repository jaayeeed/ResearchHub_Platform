import { nameKey } from '../models.js';
import { notFound, wrap } from './http.js';

// Folder routes shared by papers (PaperFolder) and files (FileFolder)
export function folderRoutes(router, path, Folder, Item, label) {
  router.get(`/${path}`, wrap(async (req, res) => {
    const [folders, counts] = await Promise.all([
      Folder.find({ owner: req.user._id }).sort({ nameKey: 1 }),
      Item.aggregate([{ $match: { owner: req.user._id, folder: { $ne: null } } }, { $group: { _id: '$folder', n: { $sum: 1 } } }]),
    ]);
    const n = new Map(counts.map((c) => [String(c._id), c.n]));
    res.json(folders.map((f) => ({ ...f.toJSON(), count: n.get(String(f._id)) || 0 })));
  }));
  router.post(`/${path}`, wrap(async (req, res) => {
    const name = String(req.body.name || '').trim().replace(/\s+/g, ' ');
    if (!name) return res.status(400).json({ error: 'Give the folder a name.' });
    if (name.length > 60) return res.status(400).json({ error: 'Folder names can be up to 60 characters.' });
    if (await Folder.exists({ owner: req.user._id, nameKey: nameKey(name) })) return res.status(409).json({ error: `You already have a folder called "${name}".` });
    res.status(201).json({ ...(await Folder.create({ owner: req.user._id, name, nameKey: nameKey(name) })).toJSON(), count: 0 });
  }));
  router.put(`/${path}/:id`, wrap(async (req, res) => {
    const name = String(req.body.name || '').trim().replace(/\s+/g, ' ');
    if (!name) return res.status(400).json({ error: 'Give the folder a name.' });
    if (await Folder.exists({ owner: req.user._id, nameKey: nameKey(name), _id: { $ne: req.params.id } })) return res.status(409).json({ error: `You already have a folder called "${name}".` });
    const f = await Folder.findOneAndUpdate({ _id: req.params.id, owner: req.user._id }, { name, nameKey: nameKey(name) }, { new: true });
    f ? res.json(f) : notFound(res, 'Folder');
  }));
  // Deleting a folder keeps its items; they are only moved out of it
  router.delete(`/${path}/:id`, wrap(async (req, res) => {
    const f = await Folder.findOneAndDelete({ _id: req.params.id, owner: req.user._id });
    if (!f) return notFound(res, 'Folder');
    const moved = await Item.updateMany({ owner: req.user._id, folder: f._id }, { folder: null });
    res.json({ ok: true, moved: moved.modifiedCount, label });
  }));
}
// Resolves a folder id owned by the user. Empty or null means no folder.
export async function ownFolder(Folder, id, userId) {
  if (!id || id === 'none') return null;
  const f = await Folder.findOne({ _id: id, owner: userId });
  if (!f) throw Object.assign(new Error('That folder does not exist.'), { status: 400 });
  return f._id;
}

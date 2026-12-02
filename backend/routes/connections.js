import express from 'express';
import { Connection, notify, pairKey, User } from '../models.js';
import { wrap } from '../lib/http.js';

const router = express.Router();

// Respects the target's privacy setting for incoming requests
export async function requestBlocked(target, me) {
  const rule = target.privacy?.connectionRequests || 'everyone';
  if (rule === 'nobody') return `${target.name} is not accepting connection requests.`;
  if (rule === 'same-institution' && (!target.orgKey || target.orgKey !== me.orgKey)) return `${target.name} only accepts connection requests from members of their own institution.`;
  return null;
}

// none | sent | received | connected
export async function connectionState(me, other) {
  if (String(me) === String(other)) return { state: 'self' };
  const c = await Connection.findOne({ pairKey: pairKey(me, other) });
  if (!c) return { state: 'none' };
  if (c.status === 'accepted') return { state: 'connected', id: c._id };
  return { state: String(c.requester) === String(me) ? 'sent' : 'received', id: c._id };
}

const CONNECTION_USER = 'name role avatar avatarRatio headline institution department';

router.get('/connections', wrap(async (req, res) => {
  const me = String(req.user._id);
  const list = await Connection.find({ $or: [{ requester: me }, { recipient: me }] })
    .populate('requester', CONNECTION_USER).populate('recipient', CONNECTION_USER).sort({ updatedAt: -1 });
  const other = (c) => (String(c.requester?._id) === me ? c.recipient : c.requester);
  const row = (c) => ({ id: c._id, user: other(c), since: c.acceptedAt || c.createdAt });
  const valid = list.filter((c) => c.requester && c.recipient); // skip connections to deleted accounts
  res.json({
    connected: valid.filter((c) => c.status === 'accepted').map(row),
    received: valid.filter((c) => c.status === 'pending' && String(c.recipient._id) === me).map(row),
    sent: valid.filter((c) => c.status === 'pending' && String(c.requester._id) === me).map(row),
  });
}));

// If the other person already sent a request, this accepts it
router.post('/connections', wrap(async (req, res) => {
  const me = req.user._id;
  const target = await User.findOne({ _id: req.body.userId, status: 'active', role: { $ne: 'admin' } }).select('name privacy orgKey');
  if (!target) return res.status(404).json({ error: 'Member not found.' });
  if (String(target._id) === String(me)) return res.status(400).json({ error: 'You cannot connect with yourself.' });

  const existing = await Connection.findOne({ pairKey: pairKey(me, target._id) });
  if (existing?.status === 'accepted') return res.status(409).json({ error: `You are already connected with ${target.name}.` });
  if (existing && String(existing.requester) === String(me)) return res.status(409).json({ error: 'Your request is already waiting for a reply.' });
  if (existing) {
    existing.status = 'accepted';
    existing.acceptedAt = new Date();
    await existing.save();
    await notify(target._id, { type: 'connection', title: 'You are now connected', message: `${req.user.name} accepted your connection request.`, link: '#/connections' });
    return res.json(await connectionState(me, target._id));
  }
  const blocked = await requestBlocked(target, req.user);
  if (blocked) return res.status(403).json({ error: blocked });
  await Connection.create({ requester: me, recipient: target._id, pairKey: pairKey(me, target._id) });
  await notify(target._id, { type: 'connection', title: 'New connection request', message: `${req.user.name} wants to get connected with you.`, link: '#/connections' });
  res.status(201).json(await connectionState(me, target._id));
}));

router.post('/connections/:id/accept', wrap(async (req, res) => {
  const c = await Connection.findOne({ _id: req.params.id, recipient: req.user._id, status: 'pending' });
  if (!c) return res.status(404).json({ error: 'This request no longer exists.' });
  c.status = 'accepted';
  c.acceptedAt = new Date();
  await c.save();
  await notify(c.requester, { type: 'connection', title: 'You are now connected', message: `${req.user.name} accepted your connection request.`, link: '#/connections' });
  res.json({ state: 'connected', id: c._id });
}));

// Declines, cancels or removes, depending on the state
router.delete('/connections/:id', wrap(async (req, res) => {
  const c = await Connection.findOneAndDelete({ _id: req.params.id, $or: [{ requester: req.user._id }, { recipient: req.user._id }] });
  if (!c) return res.status(404).json({ error: 'This connection no longer exists.' });
  res.json({ state: 'none' });
}));

export default router;

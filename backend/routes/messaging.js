import express from 'express';
import mongoose from 'mongoose';
import { audit, ChatDraft, ChatFile, Connection, Conversation, Message, pairKey, recordActivity, User } from '../models.js';
import { fail, same, validId, wrap } from '../lib/http.js';
import { CHAT_TYPES, checkFile, MB, sendStored, uploadParser } from '../lib/uploads.js';
import { EMAIL_FMT } from './profiles.js';

const router = express.Router();

// Direct Email: the member's address for a mailto: link
router.get('/users/:id/email', wrap(async (req, res) => {
  const u = await User.findOne({ _id: req.params.id, status: 'active', role: { $ne: 'admin' } }).select('email name');
  if (!u) return res.status(404).json({ error: 'Member not found.' });
  if (!u.email || !EMAIL_FMT.test(u.email) || /[\s<>"(),;:\\]/.test(u.email)) return res.status(422).json({ error: `${u.name} has no valid email address, so Direct Email is not available.` });
  res.json({ email: u.email, name: u.name });
}));

const PERSON = 'name avatar role headline institution';

// Chat between connected members.
// Only participants can read a conversation, its attachments or their own draft; others get 404.
export const connected = (a, b) => Connection.exists({ pairKey: pairKey(a, b), status: 'accepted' });
const ACTIVE_MS = 70 * 1000;

async function loadConversation(req, res) {
  if (!validId(req.params.id)) { fail(res, 404, 'Conversation not found.'); return null; }
  const c = await Conversation.findById(req.params.id);
  if (!c || !c.participants.some((p) => same(p, req.user._id))) { fail(res, 404, 'Conversation not found.'); return null; }
  return c;
}
const clearedAt = (c, userId) => c.cleared?.find((r) => same(r.user, userId))?.at || null;
// Messages visible to a user: after their own "clear" and not deleted for them
const visibleTo = (c, userId) => { const at = clearedAt(c, userId); return { conversation: c._id, hiddenFor: { $ne: userId }, ...(at ? { createdAt: { $gt: at } } : {}) }; };
const isVisible = (c, m, userId) => !!m && same(m.conversation, c._id) && !(m.hiddenFor || []).some((u) => same(u, userId)) && !(clearedAt(c, userId) && m.createdAt <= clearedAt(c, userId));
const unreadFor = (c, userId) => Message.countDocuments({ ...visibleTo(c, userId), sender: { $ne: userId }, readAt: null, unsentAt: null });

// Both people must allow "Show when I'm active"
function presenceOf(other, viewer) {
  if (!other || other.privacy?.showActiveStatus === false || viewer.privacy?.showActiveStatus === false) return null;
  const at = other.lastActiveAt ? new Date(other.lastActiveAt) : null;
  return { active: !!at && Date.now() - at < ACTIVE_MS, lastActiveAt: at };
}

async function markDelivered(userId) {
  const convs = await Conversation.find({ participants: userId }).select('_id');
  if (!convs.length) return;
  await Message.updateMany({ conversation: { $in: convs.map((c) => c._id) }, sender: { $ne: userId }, deliveredAt: null }, { $set: { deliveredAt: new Date() } });
}
async function markSeen(c, userId) {
  const base = { ...visibleTo(c, userId), sender: { $ne: userId }, readAt: null };
  const now = new Date();
  await Message.updateMany({ ...base, deliveredAt: null }, { $set: { deliveredAt: now, readAt: now } });
  await Message.updateMany(base, { $set: { readAt: now } });
}
const statusOf = (m) => (m.readAt ? 'seen' : m.deliveredAt ? 'delivered' : 'sent');
const messageView = (m, me, replies = new Map()) => ({
  _id: m._id, createdAt: m.createdAt, mine: same(m.sender, me), sender: m.sender,
  ...(m.unsentAt ? { text: '', attachments: [], unsent: true, unsentAt: m.unsentAt } : { text: m.text, attachments: m.attachments }),
  ...(m.replyTo && !m.unsentAt ? { replyTo: replies.get(String(m.replyTo)) || { _id: m.replyTo, available: false } } : {}),
  ...(same(m.sender, me) ? { status: statusOf(m), deliveredAt: m.deliveredAt, readAt: m.readAt } : {}),
});
// Previews of replied-to messages that the viewer can still see
async function replyPreviews(c, messages, me) {
  const ids = [...new Set(messages.filter((m) => m.replyTo).map((m) => String(m.replyTo)))];
  if (!ids.length) return new Map();
  const found = await Message.find({ _id: { $in: ids }, conversation: c._id });
  return new Map(found.map((r) => [String(r._id), isVisible(c, r, me)
    ? { _id: r._id, available: true, mine: same(r.sender, me), unsent: !!r.unsentAt, text: r.unsentAt ? '' : r.text.slice(0, 160), attachments: r.unsentAt ? 0 : r.attachments.length }
    : { _id: r._id, available: false }]));
}
const viewAll = async (c, messages, me) => { const replies = await replyPreviews(c, messages, me); return messages.map((m) => messageView(m, me, replies)); };

async function conversationView(c, viewer, drafts = new Map()) {
  const me = viewer._id;
  const otherId = c.participants.find((p) => !same(p, me));
  const other = await User.findById(otherId).select(`${PERSON} privacy lastActiveAt`);
  const mine = clearedAt(c, me);
  let lastVisible = c.lastMessage?.sender && (!mine || c.lastMessageAt > mine);
  let last = c.lastMessage;
  if (lastVisible && last.id && (await Message.exists({ _id: last.id, hiddenFor: me }))) {
    const m = await Message.findOne(visibleTo(c, me)).sort({ createdAt: -1 });
    lastVisible = !!m;
    if (m) last = { text: m.unsentAt ? '' : m.text.slice(0, 200), sender: m.sender, attachments: m.unsentAt ? 0 : m.attachments.length, unsent: !!m.unsentAt, at: m.createdAt };
  }
  return {
    _id: c._id,
    other: other ? { _id: other._id, name: other.name, avatar: other.avatar, role: other.role, headline: other.headline } : { _id: otherId, name: 'Deleted user' },
    presence: presenceOf(other, viewer),
    lastMessage: lastVisible ? { text: last.text, mine: same(last.sender, me), attachments: last.attachments, unsent: !!last.unsent } : null,
    lastMessageAt: lastVisible ? last.at || c.lastMessageAt : mine || c.createdAt,
    unread: await unreadFor(c, me),
    draft: drafts.get(String(c._id)) || '',
    canSend: !!(other && (await connected(me, otherId))),
  };
}

router.get('/chat/conversations', wrap(async (req, res) => {
  await markDelivered(req.user._id);
  const list = await Conversation.find({ participants: req.user._id, hiddenFor: { $ne: req.user._id } }).sort({ lastMessageAt: -1, updatedAt: -1 });
  const drafts = new Map((await ChatDraft.find({ user: req.user._id, conversation: { $in: list.map((c) => c._id) } })).filter((d) => d.text).map((d) => [String(d.conversation), d.text]));
  const views = await Promise.all(list.map((c) => conversationView(c, req.user, drafts)));
  views.sort((a, b) => new Date(b.lastMessageAt) - new Date(a.lastMessageAt));
  res.json(views);
}));

async function chatUnread(userId) {
  const list = await Conversation.find({ participants: userId, lastMessageAt: { $ne: null } });
  const counts = await Promise.all(list.map((c) => unreadFor(c, userId)));
  return { count: counts.reduce((s, n) => s + n, 0), conversations: counts.filter(Boolean).length };
}
router.get('/chat/unread-count', wrap(async (req, res) => {
  await markDelivered(req.user._id);
  res.json(await chatUnread(req.user._id));
}));

// Called every 30 s by an open tab; written at most every 25 s
router.post('/presence/heartbeat', wrap(async (req, res) => {
  const now = new Date();
  await User.updateOne({ _id: req.user._id, $or: [{ lastActiveAt: null }, { lastActiveAt: { $lt: new Date(now - 25000) } }] }, { $set: { lastActiveAt: now } });
  await markDelivered(req.user._id);
  res.json(await chatUnread(req.user._id));
}));

router.post('/chat/conversations', wrap(async (req, res) => {
  const { userId } = req.body;
  if (!validId(userId) || same(userId, req.user._id)) return fail(res, 400, 'Choose one of your connections.');
  if (!(await User.exists({ _id: userId }))) return fail(res, 404, 'Member not found.');
  if (!(await connected(req.user._id, userId))) return fail(res, 403, 'You can only message people you are connected with. Send a connection request first.');
  const key = pairKey(req.user._id, userId);
  let c = await Conversation.findOne({ pairKey: key });
  if (!c) {
    try {
      c = await Conversation.create({ participants: [req.user._id, userId], pairKey: key });
    } catch (e) {
      if (e.code !== 11000) throw e;
      c = await Conversation.findOne({ pairKey: key });
    }
  }
  if (c.hiddenFor?.some((u) => same(u, req.user._id))) { c.hiddenFor.pull(req.user._id); await c.save(); }
  res.json(await conversationView(c, req.user));
}));

// ?after=<ISO> for new messages and receipts, ?before=<ISO> for older pages
router.get('/chat/conversations/:id/messages', wrap(async (req, res) => {
  const c = await loadConversation(req, res);
  if (!c) return;
  const me = req.user._id;
  const limit = Math.min(Number(req.query.limit) || 50, 100);
  const after = req.query.after ? new Date(req.query.after) : null;
  const before = req.query.before ? new Date(req.query.before) : null;
  const visible = visibleTo(c, me);
  await markSeen(c, me);
  let messages;
  if (after && !isNaN(after)) messages = await Message.find({ ...visible, createdAt: { ...(visible.createdAt || {}), $gt: new Date(Math.max(after, visible.createdAt?.$gt || 0)) } }).sort({ createdAt: 1 }).limit(200);
  else {
    const filter = { ...visible };
    if (before && !isNaN(before)) filter.createdAt = { ...(visible.createdAt || {}), $lt: before };
    messages = (await Message.find(filter).sort({ createdAt: -1 }).limit(limit + 1)).reverse();
  }
  const hasMore = !after && messages.length > limit;
  if (hasMore) messages = messages.slice(1);
  const otherId = c.participants.find((p) => !same(p, me));
  const other = await User.findById(otherId).select('privacy lastActiveAt name');
  const mineRecent = await Message.find({ ...visible, sender: me }).sort({ createdAt: -1 }).limit(100).select('deliveredAt readAt');
  // ?changesSince returns messages unsent since the last poll
  const since = req.query.changesSince ? new Date(req.query.changesSince) : null;
  const changed = since && !isNaN(since) ? await Message.find({ ...visible, unsentAt: { $gt: since } }).limit(200) : [];
  res.json({
    serverTime: new Date(),
    messages: await viewAll(c, messages, me),
    changes: changed.map((m) => messageView(m, me)),
    receipts: mineRecent.map((m) => ({ _id: m._id, status: statusOf(m), deliveredAt: m.deliveredAt, readAt: m.readAt })),
    hasMore,
    presence: presenceOf(other, req.user),
    canSend: !!(await connected(me, otherId)),
  });
}));

const chatUpload = uploadParser('files', { maxFiles: 5, maxBytes: 10 * MB });
router.post('/chat/conversations/:id/messages', chatUpload, wrap(async (req, res) => {
  const c = await loadConversation(req, res);
  if (!c) return;
  const otherId = c.participants.find((p) => !same(p, req.user._id));
  if (!(await connected(req.user._id, otherId))) return fail(res, 403, 'You are no longer connected with this member, so you cannot send messages.');
  const text = String(req.body.text || '').trim();
  if (text.length > 4000) return fail(res, 400, 'A message can be 4000 characters at most.');
  const files = req.files || [];
  if (!text && !files.length) return fail(res, 400, 'Write a message or attach a file.');
  const checked = files.map((f) => checkFile(f, CHAT_TYPES, 10 * MB));
  const bad = checked.find((f) => f.error);
  if (bad) return fail(res, 400, bad.error);
  if (checked.reduce((s, f) => s + f.size, 0) > 25 * MB) return fail(res, 400, 'Attachments in one message can be 25 MB at most in total.');

  // The replied-to message must be in this conversation, visible and not unsent
  let replyTo = null;
  if (req.body.replyTo) {
    const r = validId(req.body.replyTo) ? await Message.findById(req.body.replyTo) : null;
    if (!r || !isVisible(c, r, req.user._id)) return fail(res, 400, 'The message you are replying to is no longer available.');
    if (r.unsentAt) return fail(res, 400, 'You cannot reply to a message that was unsent.');
    replyTo = r._id;
  }
  const messageId = new mongoose.Types.ObjectId();
  const stored = await ChatFile.insertMany(checked.map((f) => ({ conversation: c._id, message: messageId, uploader: req.user._id, name: f.name, ext: f.ext, mimeType: f.mimeType, size: f.size, data: f.data })));
  const message = await Message.create({
    _id: messageId, conversation: c._id, sender: req.user._id, text, replyTo,
    attachments: stored.map((f, i) => ({ id: f._id, name: f.name, ext: f.ext, mimeType: f.mimeType, size: f.size, image: checked[i].image })),
  });
  c.lastMessage = { id: message._id, text: text.slice(0, 200), sender: req.user._id, attachments: stored.length, unsent: false };
  c.lastMessageAt = message.createdAt;
  c.hiddenFor = []; // a new message restores the conversation for anyone who deleted it
  await c.save();
  await ChatDraft.deleteOne({ user: req.user._id, conversation: c._id });
  await recordActivity(req.user, 'chat-message', { target: c._id, title: 'Chat' });
  res.status(201).json((await viewAll(c, [message], req.user._id))[0]);
}));

// Unsend removes the text and attachments for both people (sender only).
// Delete for me hides the message for the current user only.
async function loadMessage(req, res, c) {
  const m = validId(req.params.messageId) ? await Message.findOne({ _id: req.params.messageId, conversation: c._id }) : null;
  if (!m || !isVisible(c, m, req.user._id)) { fail(res, 404, 'Message not found.'); return null; }
  return m;
}
router.post('/chat/conversations/:id/messages/:messageId/unsend', wrap(async (req, res) => {
  const c = await loadConversation(req, res);
  if (!c) return;
  const m = await loadMessage(req, res, c);
  if (!m) return;
  if (!same(m.sender, req.user._id)) return fail(res, 403, 'You can only unsend messages you sent.');
  if (!m.unsentAt) {
    const files = m.attachments.length;
    const hadText = !!m.text;
    await ChatFile.deleteMany({ conversation: c._id, message: m._id });
    m.unsentInfo = { hadText, attachments: files };
    m.text = '';
    m.attachments = [];
    m.unsentAt = new Date();
    await m.save();
    if (c.lastMessage?.id && same(c.lastMessage.id, m._id)) {
      c.lastMessage = { id: m._id, text: '', sender: m.sender, attachments: 0, unsent: true };
      await c.save();
    }
    await audit(req.user, 'chat-message-unsent', String(c._id), `message ${m._id}${files ? `, ${files} attachment(s) deleted` : ''}`);
  }
  res.json(messageView(m, req.user._id));
}));

router.delete('/chat/conversations/:id/messages/:messageId', wrap(async (req, res) => {
  const c = await loadConversation(req, res);
  if (!c) return;
  const m = await loadMessage(req, res, c);
  if (!m) return;
  const me = req.user._id;
  const otherId = c.participants.find((p) => !same(p, me));
  const otherCleared = clearedAt(c, otherId);
  const goneForOther = m.hiddenFor.some((u) => same(u, otherId)) || (otherCleared && m.createdAt <= otherCleared);
  if (goneForOther) {
    await ChatFile.deleteMany({ conversation: c._id, message: m._id });
    await Message.deleteOne({ _id: m._id });
    return res.json({ ok: true, removedFromDatabase: true });
  }
  await Message.updateOne({ _id: m._id }, { $addToSet: { hiddenFor: me } });
  res.json({ ok: true, removedFromDatabase: false });
}));

// Drafts are private and limited to one per conversation
router.get('/chat/conversations/:id/draft', wrap(async (req, res) => {
  const c = await loadConversation(req, res);
  if (!c) return;
  const d = await ChatDraft.findOne({ user: req.user._id, conversation: c._id });
  res.json({ text: d?.text || '', updatedAt: d?.updatedAt || null });
}));
router.put('/chat/conversations/:id/draft', wrap(async (req, res) => {
  const c = await loadConversation(req, res);
  if (!c) return;
  const text = String(req.body.text ?? '');
  if (text.length > 4000) return fail(res, 400, 'A draft can be 4000 characters at most.');
  if (!text.trim()) {
    await ChatDraft.deleteOne({ user: req.user._id, conversation: c._id });
    return res.json({ text: '', updatedAt: null });
  }
  const d = await ChatDraft.findOneAndUpdate({ user: req.user._id, conversation: c._id }, { $set: { text } }, { upsert: true, new: true, setDefaultsOnInsert: true });
  res.json({ text: d.text, updatedAt: d.updatedAt });
}));
router.delete('/chat/conversations/:id/draft', wrap(async (req, res) => {
  const c = await loadConversation(req, res);
  if (!c) return;
  await ChatDraft.deleteOne({ user: req.user._id, conversation: c._id });
  res.json({ ok: true });
}));

// mode=delete hides the conversation until a new message arrives; mode=clear empties it.
// Both only affect the current user.
router.delete('/chat/conversations/:id', wrap(async (req, res) => {
  const c = await loadConversation(req, res);
  if (!c) return;
  const me = req.user._id;
  const mode = req.query.mode === 'clear' ? 'clear' : 'delete';
  const now = new Date();
  const entry = c.cleared.find((r) => same(r.user, me));
  if (entry) entry.at = now;
  else c.cleared.push({ user: me, at: now });
  if (mode === 'delete' && !c.hiddenFor.some((u) => same(u, me))) c.hiddenFor.push(me);
  await c.save();
  if (mode === 'delete') await ChatDraft.deleteOne({ user: me, conversation: c._id });
  // Messages are removed from the database once both people have cleared them
  let removed = 0;
  const times = c.participants.map((p) => clearedAt(c, p));
  if (times.every(Boolean)) {
    const upTo = new Date(Math.min(...times.map((t) => new Date(t).getTime())));
    const gone = await Message.find({ conversation: c._id, createdAt: { $lte: upTo } }).select('_id');
    if (gone.length) {
      const ids = gone.map((m) => m._id);
      await ChatFile.deleteMany({ conversation: c._id, message: { $in: ids } });
      removed = (await Message.deleteMany({ _id: { $in: ids } })).deletedCount;
    }
  }
  res.json({ ok: true, mode, removedFromDatabase: removed });
}));

// Attachments are served while the message is still in the viewer's history; ?inline=1 for images
router.get('/chat/files/:fileId', wrap(async (req, res) => {
  if (!validId(req.params.fileId)) return fail(res, 404, 'File not found.');
  const f = await ChatFile.findById(req.params.fileId).select('+data');
  const c = f && (await Conversation.findById(f.conversation));
  if (!f || !c || !c.participants.some((p) => same(p, req.user._id))) return fail(res, 404, 'File not found.');
  const mine = clearedAt(c, req.user._id);
  if (mine && f.createdAt <= mine) return fail(res, 404, 'File not found.');
  if (f.message && (await Message.exists({ _id: f.message, hiddenFor: req.user._id }))) return fail(res, 404, 'File not found.');
  sendStored(res, f, { inline: req.query.inline === '1' });
}));

export default router;

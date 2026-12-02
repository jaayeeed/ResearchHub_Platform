import express from 'express';
import { User } from '../models.js';
import { recommendPeople } from '../lib/textAnalysis.js';
import { escapeRegex, wrap } from '../lib/http.js';
import { PUBLIC_FIELDS, publicView } from './profiles.js';

const router = express.Router();

// Saved researchers
router.get('/people/saved', wrap(async (req, res) => {
  const users = await User.find({ _id: { $in: req.user.savedPeople }, status: 'active' }).select(PUBLIC_FIELDS);
  const scores = new Map(recommendPeople(req.user, users, users.length).map((r) => [String(r.user._id), r]));
  res.json(users.map((u) => ({ user: publicView(u), score: scores.get(String(u._id))?.score || 0, reasons: scores.get(String(u._id))?.reasons || [] })));
}));

router.post('/people/:id/save', wrap(async (req, res) => {
  const target = await User.exists({ _id: req.params.id, status: 'active', role: { $ne: 'admin' } });
  if (!target || String(req.params.id) === String(req.user._id)) return res.status(404).json({ error: 'Member not found.' });
  const list = req.user.savedPeople;
  const i = list.findIndex((id) => String(id) === String(req.params.id));
  i >= 0 ? list.splice(i, 1) : list.push(req.params.id);
  await req.user.save();
  res.json({ saved: i < 0 });
}));

// Most used tags, for autocomplete
router.get('/meta/tags', wrap(async (_req, res) => {
  const top = async (field) =>
    (await User.aggregate([{ $unwind: `$${field}` }, { $group: { _id: `$${field}`, n: { $sum: 1 } } }, { $sort: { n: -1 } }, { $limit: 40 }])).map((x) => x._id);
  const [interests, domains, expertise, skills] = await Promise.all([top('interests'), top('domains'), top('expertise'), top('skills.name')]);
  const institutions = (await User.distinct('institution')).filter(Boolean);
  res.json({ interests, domains, expertise, skills, institutions });
}));

// Researcher search

router.get('/search', wrap(async (req, res) => {
  const { q = '', domain = '', skill = '', interest = '', institution = '', role = '' } = req.query;
  const filter = { status: 'active', role: { $ne: 'admin' }, _id: { $ne: req.user._id } };
  const rx = (s) => new RegExp(escapeRegex(String(s).trim()), 'i');

  if (q.trim())
    filter.$or = ['name', 'headline', 'bio', 'department', 'institution', 'skills.name', 'interests', 'expertise', 'domains'].map((f) => ({ [f]: rx(q) }));
  if (domain) filter.domains = rx(domain);
  if (skill) filter['skills.name'] = rx(skill);
  if (interest) filter.interests = rx(interest);
  if (institution) filter.institution = rx(institution);
  if (['student', 'professor', 'researcher'].includes(role)) filter.role = role;

  const users = await User.find(filter).select(PUBLIC_FIELDS).limit(60);
  // ranked by similarity to the searcher's own profile
  const scores = new Map(recommendPeople(req.user, users, 60).map((r) => [String(r.user._id), r]));
  const results = users
    .map((u) => ({ user: publicView(u), score: scores.get(String(u._id))?.score || 0, reasons: scores.get(String(u._id))?.reasons || [] }))
    .sort((a, b) => b.score - a.score);
  res.json(results);
}));

router.get('/recommendations/people', wrap(async (req, res) => {
  const candidates = await User.find({ status: 'active', role: { $ne: 'admin' }, _id: { $ne: req.user._id } }).select(PUBLIC_FIELDS).limit(500);
  const recs = recommendPeople(req.user, candidates, Number(req.query.limit) || 12);
  res.json(recs.map((r) => ({ ...r, user: publicView(r.user) })));
}));

export default router;

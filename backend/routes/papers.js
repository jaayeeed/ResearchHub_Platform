import express from 'express';
import { nameKey, Paper, PaperFolder, recordActivity } from '../models.js';
import { extractKeywords, suggestPapers, summarize, tokenize } from '../lib/textAnalysis.js';
import { folderRoutes, ownFolder } from '../lib/folders.js';
import { escapeRegex, notFound, pick, toList, wrap } from '../lib/http.js';
import { fromOpenAlex, openAlex } from '../lib/openAlex.js';

const router = express.Router();

folderRoutes(router, 'paper-folders', PaperFolder, Paper, 'papers');

const PAPER_FIELDS = ['title', 'authors', 'year', 'venue', 'doi', 'url', 'abstract', 'folder', 'tags', 'readingStatus', 'rating', 'notes', 'keywords', 'summary'];

async function preparePaper(body, ownerId) {
  const data = pick(body, PAPER_FIELDS);
  if (data.authors !== undefined) data.authors = toList(data.authors);
  if (data.tags !== undefined) data.tags = toList(data.tags);
  if (data.keywords !== undefined) data.keywords = toList(data.keywords);
  if (data.year === '' || data.year === null) delete data.year;
  if (data.folder !== undefined) data.folder = await ownFolder(PaperFolder, data.folder, ownerId);
  // keywords and summary are generated when an abstract is present and they are empty
  if (data.abstract && !data.keywords?.length) {
    const corpus = (await Paper.find({ owner: ownerId }).select('abstract').limit(200)).map((p) => p.abstract || '');
    data.keywords = extractKeywords(`${data.title || ''}. ${data.abstract}`, corpus);
  }
  if (data.abstract && !data.summary) data.summary = summarize(data.abstract, 2);
  return data;
}

// folder=<id> | none; sort=newest|updated|title|year; pinned=1
const PAPER_SORT = { newest: { createdAt: -1 }, updated: { updatedAt: -1 }, title: { title: 1 }, year: { year: -1, createdAt: -1 } };
router.get('/papers', wrap(async (req, res) => {
  const { q, folder, status, tag, sort, pinned, limit } = req.query;
  const me = req.user._id;
  const filter = { owner: me };
  if (folder) filter.folder = folder === 'none' ? null : folder;
  if (status) filter.readingStatus = status;
  if (tag) filter.tags = tag;
  if (pinned === '1') filter.pinned = true;
  if (q) {
    const rx = new RegExp(escapeRegex(q), 'i');
    filter.$or = [{ title: rx }, { authors: rx }, { abstract: rx }, { tags: rx }, { keywords: rx }, { venue: rx }];
  }
  let query = Paper.find(filter).sort(PAPER_SORT[sort] || PAPER_SORT.newest);
  if (Number(limit) > 0) query = query.limit(Math.min(Number(limit), 200));
  const [papers, total, pinnedCount, byStatus] = await Promise.all([
    query, Paper.countDocuments({ owner: me }), Paper.countDocuments({ owner: me, pinned: true }),
    Paper.aggregate([{ $match: { owner: me } }, { $group: { _id: '$readingStatus', n: { $sum: 1 } } }]),
  ]);
  res.json({ papers, total, pinned: pinnedCount, byStatus: Object.fromEntries(byStatus.map((x) => [x._id, x.n])) });
}));

router.post('/papers/:id/pin', wrap(async (req, res) => {
  const p = await Paper.findOne({ _id: req.params.id, owner: req.user._id });
  if (!p) return notFound(res, 'Paper');
  p.pinned = !p.pinned;
  await p.save({ timestamps: false });
  res.json({ pinned: p.pinned });
}));

// Papers saved by other members. Only bibliographic fields are returned, never the saver, notes or folders.
// Duplicates are merged with a count of how many members saved them.
router.get('/papers/community', wrap(async (req, res) => {
  const me = req.user._id;
  const filter = { owner: { $ne: me } };
  const q = String(req.query.q || '').trim();
  if (q) {
    const rx = new RegExp(escapeRegex(q), 'i');
    filter.$or = [{ title: rx }, { authors: rx }, { keywords: rx }, { venue: rx }, { abstract: rx }];
  }
  const [others, mine] = await Promise.all([
    Paper.find(filter).select('title authors year venue doi url abstract keywords createdAt').sort({ createdAt: -1 }).limit(600).lean(),
    Paper.find({ owner: me }).select('title doi').lean(),
  ]);
  const keyOf = (p) => (p.doi ? `doi:${p.doi.toLowerCase()}` : `t:${nameKey(p.title)}`);
  const myKeys = new Set(mine.map(keyOf));
  const groups = new Map();
  for (const p of others) {
    const k = keyOf(p);
    const g = groups.get(k);
    if (g) g.savedBy += 1;
    else groups.set(k, { title: p.title, authors: p.authors, year: p.year, venue: p.venue, doi: p.doi, url: p.url, abstract: (p.abstract || '').slice(0, 600), keywords: (p.keywords || []).slice(0, 6), savedBy: 1, inMyLibrary: myKeys.has(k), firstSaved: p.createdAt });
  }
  const list = [...groups.values()].sort((a, b) => b.savedBy - a.savedBy || new Date(b.firstSaved) - new Date(a.firstSaved));
  res.json({ papers: list.slice(0, 60), total: list.length });
}));

// Literature search (OpenAlex)
router.get('/papers/literature', wrap(async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (q.length < 3) return res.status(400).json({ error: 'Type at least 3 characters to search published literature.' });
  try {
    const data = await openAlex(`works?search=${encodeURIComponent(q)}&per-page=15&sort=relevance_score:desc`);
    const mine = new Set((await Paper.find({ owner: req.user._id }).select('doi').lean()).map((p) => (p.doi || '').toLowerCase()).filter(Boolean));
    res.json({ papers: data.results.map((w) => { const p = fromOpenAlex(w); return { ...p, abstract: (p.abstract || '').slice(0, 600), inMyLibrary: !!p.doi && mine.has(p.doi.toLowerCase()) }; }), total: data.meta?.count || 0 });
  } catch {
    res.status(502).json({ error: 'The published literature catalogue (OpenAlex) could not be reached. Check the internet connection and try again.' });
  }
}));

router.post('/papers', wrap(async (req, res) => {
  if (!req.body.title?.trim()) return res.status(400).json({ error: 'A paper needs a title.' });
  const paper = await Paper.create({ ...(await preparePaper(req.body, req.user._id)), owner: req.user._id });
  await recordActivity(req.user, 'paper-added', { target: paper._id, title: paper.title });
  res.status(201).json(paper);
}));

router.put('/papers/:id', wrap(async (req, res) => {
  const p = await Paper.findOneAndUpdate({ _id: req.params.id, owner: req.user._id }, await preparePaper(req.body, req.user._id), { new: true, runValidators: true });
  if (p) await recordActivity(req.user, 'paper-updated', { target: p._id, title: p.title });
  p ? res.json(p) : notFound(res, 'Paper');
}));

router.delete('/papers/:id', wrap(async (req, res) => {
  await Paper.deleteOne({ _id: req.params.id, owner: req.user._id });
  res.json({ ok: true });
}));

router.post('/papers/analyze', wrap(async (req, res) => {
  const { title = '', abstract = '' } = req.body;
  if (tokenize(abstract).length < 8) return res.status(400).json({ error: 'Paste a longer abstract (at least two sentences) to analyse.' });
  const corpus = (await Paper.find({ owner: req.user._id }).select('abstract').limit(200)).map((p) => p.abstract || '');
  res.json({ keywords: extractKeywords(`${title}. ${abstract}`, corpus), summary: summarize(abstract, 2) });
}));

router.get('/papers/lookup', wrap(async (req, res) => {
  const doi = String(req.query.doi || '').trim().replace(/^https?:\/\/(dx\.)?doi\.org\//, '');
  if (!/^10\.\S+\/\S+$/.test(doi)) return res.status(400).json({ error: 'Enter a DOI such as 10.1038/nature14539.' });
  try {
    res.json(fromOpenAlex(await openAlex(`works/doi:${encodeURIComponent(doi)}`)));
  } catch {
    res.status(404).json({ error: 'No paper found for this DOI. You can still fill the details by hand.' });
  }
}));

// Suggestions ranked by similarity to the user's interests and library
router.get('/papers/suggestions', wrap(async (req, res) => {
  const me = req.user;
  const myPapers = await Paper.find({ owner: me._id });
  const internal = (
    await Paper.find({ owner: { $ne: me._id } }).select('title authors year venue doi url abstract keywords -_id').limit(300).lean()
  ).map((p) => ({ ...p, source: 'Saved by members' }));

  // search topics: interests and domains first, then keywords of saved papers
  const topics = [...new Set([...me.interests, ...me.domains, ...myPapers.flatMap((p) => p.keywords || [])])].slice(0, 3);
  let external = [];
  let externalOk = topics.length > 0;
  if (topics.length) {
    const results = await Promise.allSettled(
      topics.map((t) => openAlex(`works?search=${encodeURIComponent(t)}&per-page=8&filter=has_abstract:true&sort=relevance_score:desc`))
    );
    externalOk = results.some((r) => r.status === 'fulfilled');
    external = results.flatMap((r) => (r.status === 'fulfilled' ? r.value.results.map((w) => ({ ...fromOpenAlex(w), source: 'OpenAlex' })) : []));
  }
  const ranked = suggestPapers(me, myPapers, [...internal, ...external], 12);
  res.json({ results: ranked, topics, externalOk });
}));

export default router;

import express from 'express';
import { Publication, recordActivity } from '../models.js';
import { fail, pick, toList, wrap } from '../lib/http.js';
import { fromOpenAlex, openAlex } from '../lib/openAlex.js';

const router = express.Router();

const PUB_FIELDS = ['title', 'authors', 'type', 'status', 'venue', 'year', 'volume', 'pages', 'doi', 'url', 'abstract', 'citations'];
const OPENALEX_TYPE = { article: 'journal', 'book-chapter': 'book-chapter', dissertation: 'thesis', preprint: 'preprint' };
const cleanDoi = (d) => String(d || '').trim().replace(/^https?:\/\/(dx\.)?doi\.org\//, '');

function preparePublication(body) {
  const data = pick(body, PUB_FIELDS);
  if (data.authors !== undefined) data.authors = toList(data.authors);
  if (data.year === '' || data.year === null) data.year = undefined;
  if (data.doi !== undefined) data.doi = cleanDoi(data.doi);
  if (data.citations !== undefined) data.citations = Math.max(0, Math.round(Number(data.citations) || 0));
  return data;
}

// h-index: largest h with at least h publications cited h times or more
export function citationStats(pubs) {
  const counts = pubs.map((p) => p.citations || 0).sort((a, b) => b - a);
  const hIndex = counts.filter((c, i) => c >= i + 1).length;
  const years = {};
  pubs.forEach((p) => {
    if (!p.year) return;
    years[p.year] ??= { year: p.year, publications: 0, citations: 0 };
    years[p.year].publications += 1;
    years[p.year].citations += p.citations || 0;
  });
  return {
    publications: pubs.length,
    published: pubs.filter((p) => p.status === 'published').length,
    citations: counts.reduce((s, c) => s + c, 0),
    hIndex,
    i10Index: counts.filter((c) => c >= 10).length,
    byYear: Object.values(years).sort((a, b) => a.year - b.year),
  };
}

router.get('/publications', wrap(async (req, res) => {
  const pubs = await Publication.find({ owner: req.user._id }).sort({ year: -1, createdAt: -1 });
  res.json({ publications: pubs, stats: citationStats(pubs) });
}));

router.post('/publications', wrap(async (req, res) => {
  const data = preparePublication(req.body);
  if (!data.title?.trim()) return fail(res, 400, 'A publication needs a title.');
  if (data.doi && (await Publication.exists({ owner: req.user._id, doi: data.doi }))) return fail(res, 409, 'You already added a publication with this DOI.');
  const pub = await Publication.create({
    ...data,
    owner: req.user._id,
    citationHistory: [{ date: new Date(), count: data.citations || 0, source: req.body.citationSource || 'manual' }],
    citationsUpdatedAt: new Date(),
  });
  await recordActivity(req.user, 'publication-added', { target: pub._id, title: pub.title });
  res.status(201).json(pub);
}));

router.put('/publications/:id', wrap(async (req, res) => {
  const pub = await Publication.findOne({ _id: req.params.id, owner: req.user._id });
  if (!pub) return fail(res, 404, 'Publication not found.');
  const data = preparePublication(req.body);
  if (data.doi && data.doi !== pub.doi && (await Publication.exists({ owner: req.user._id, doi: data.doi, _id: { $ne: pub._id } })))
    return fail(res, 409, 'You already added a publication with this DOI.');
  const changed = data.citations !== undefined && data.citations !== pub.citations;
  pub.set(data);
  if (changed) {
    pub.citationHistory.push({ date: new Date(), count: data.citations, source: 'manual' });
    pub.citationsUpdatedAt = new Date();
  }
  await pub.save();
  res.json(pub);
}));

router.delete('/publications/:id', wrap(async (req, res) => {
  await Publication.deleteOne({ _id: req.params.id, owner: req.user._id });
  res.json({ ok: true });
}));

router.get('/publications/lookup', wrap(async (req, res) => {
  const doi = cleanDoi(req.query.doi);
  if (!/^10\.\S+\/\S+$/.test(doi)) return fail(res, 400, 'Enter a DOI such as 10.1038/nature14539.');
  try {
    const work = await openAlex(`works/doi:${encodeURIComponent(doi)}`);
    res.json({ ...fromOpenAlex(work), type: OPENALEX_TYPE[work.type] || 'other', status: 'published' });
  } catch {
    fail(res, 404, 'No publication found for this DOI. You can still fill the details by hand.');
  }
}));

async function refreshCitations(pub) {
  const work = await openAlex(`works/doi:${encodeURIComponent(pub.doi)}`);
  const count = work.cited_by_count || 0;
  pub.citations = count;
  pub.citationHistory.push({ date: new Date(), count, source: 'OpenAlex' });
  pub.citationsUpdatedAt = new Date();
  await pub.save();
  return pub;
}

router.post('/publications/:id/refresh', wrap(async (req, res) => {
  const pub = await Publication.findOne({ _id: req.params.id, owner: req.user._id });
  if (!pub) return fail(res, 404, 'Publication not found.');
  if (!pub.doi) return fail(res, 400, 'Add a DOI to this publication to update its citations automatically.');
  try {
    res.json(await refreshCitations(pub));
  } catch {
    fail(res, 502, 'Could not reach OpenAlex right now. Check your internet connection and try again.');
  }
}));

router.post('/publications/refresh-all', wrap(async (req, res) => {
  const pubs = await Publication.find({ owner: req.user._id, doi: { $nin: [null, ''] } }).limit(50);
  let updated = 0, failed = 0;
  for (const p of pubs) {
    try { await refreshCitations(p); updated++; } catch { failed++; }
  }
  res.json({ updated, failed, withoutDoi: (await Publication.countDocuments({ owner: req.user._id })) - pubs.length });
}));

export default router;

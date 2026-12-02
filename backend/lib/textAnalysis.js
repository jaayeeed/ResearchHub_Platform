// Text matching used for recommendations, paper keywords, summaries and task priority.
// TF-IDF with cosine similarity, plus Jaccard overlap for tag lists. No external service is needed.

const STOP = new Set(
  ('a an and are as at be by for from has have in into is it its of on or that the this to was were will with we our ' +
    'their they which using use used based study paper approach method methods results result also can may new via ' +
    'between than these those such more most other over under within without about after before during per not but ' +
    'been being do does how what when where who why all any each both few some only own same so too very s t just ' +
    'propose proposed show shows present presents work research analysis data').split(' ')
);

export const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9+#]+/g, ' ').trim();

export function tokenize(text) {
  return norm(text)
    .split(' ')
    .filter((w) => w.length > 2 && !STOP.has(w) && !/^\d+$/.test(w))
    .map((w) => (w.length > 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w)); // light stemming
}

// TF-IDF vectors for a list of texts
export function tfidf(texts) {
  const docs = texts.map(tokenize);
  const df = new Map();
  docs.forEach((d) => new Set(d).forEach((w) => df.set(w, (df.get(w) || 0) + 1)));
  const N = docs.length;
  return docs.map((d) => {
    const tf = new Map();
    d.forEach((w) => tf.set(w, (tf.get(w) || 0) + 1));
    const vec = new Map();
    tf.forEach((count, w) => vec.set(w, (count / d.length) * (Math.log((N + 1) / (df.get(w) + 1)) + 1)));
    return vec;
  });
}

export function cosine(a, b) {
  let dot = 0, na = 0, nb = 0;
  a.forEach((v, k) => {
    na += v * v;
    if (b.has(k)) dot += v * b.get(k);
  });
  b.forEach((v) => (nb += v * v));
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

// Overlap between two tag lists; returns score (0..1) and the shared tags
export function overlap(listA = [], listB = []) {
  const a = new Map(listA.filter(Boolean).map((x) => [norm(x), x]));
  const b = new Set(listB.filter(Boolean).map(norm));
  const shared = [...a.keys()].filter((k) => k && b.has(k));
  const union = new Set([...a.keys(), ...b]).size;
  return { score: union ? shared.length / union : 0, shared: shared.map((k) => a.get(k)) };
}

const skillNames = (u) => (u.skills || []).map((s) => s.name);
export const profileText = (u) =>
  [u.headline, u.bio, u.department, ...(u.domains || []), ...(u.interests || []), ...(u.expertise || []), ...skillNames(u)].join(' ');

// Collaborator recommendation
export function recommendPeople(me, candidates, limit = 12) {
  const vectors = tfidf([profileText(me), ...candidates.map(profileText)]);
  const myVec = vectors[0];

  return candidates
    .map((u, i) => {
      const domains = overlap(me.domains, u.domains);
      const interests = overlap(me.interests, u.interests);
      const skills = overlap(skillNames(me), skillNames(u));
      const expertise = overlap(me.expertise, u.expertise);
      // Complementary skills: the candidate is strong in something the user is interested in
      const canHelp = overlap(me.interests, [...skillNames(u), ...(u.expertise || [])]);
      const text = cosine(myVec, vectors[i + 1]);

      let score =
        0.28 * domains.score + 0.24 * interests.score + 0.16 * skills.score + 0.08 * expertise.score +
        0.12 * Math.min(1, canHelp.shared.length / 2) + 0.12 * text;

      const reasons = [];
      if (domains.shared.length) reasons.push(`Same domain: ${domains.shared.slice(0, 3).join(', ')}`);
      if (interests.shared.length) reasons.push(`Shared interests: ${interests.shared.slice(0, 3).join(', ')}`);
      if (skills.shared.length) reasons.push(`Common skills: ${skills.shared.slice(0, 3).join(', ')}`);
      if (canHelp.shared.length) reasons.push(`Can help you with: ${canHelp.shared.slice(0, 3).join(', ')}`);
      if (me.role === 'student' && u.role === 'professor' && score > 0.05) {
        score += 0.05;
        reasons.push('Potential supervisor in your area');
      }
      if (!reasons.length && text > 0.05) reasons.push('Similar research profile');
      if (me.institution && norm(me.institution) === norm(u.institution) && score > 0) reasons.push('Same institution');

      return { user: u, score: Math.round(Math.min(1, score * 1.6) * 100), reasons };
    })
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

// Paper keywords, summary and suggestions
export function extractKeywords(text, corpus = [], k = 6) {
  const words = tokenize(text);
  if (!words.length) return [];
  const docs = [words, ...corpus.map(tokenize)];
  const idf = (term, isPhrase) => {
    const n = docs.filter((d) => (isPhrase ? d.join(' ').includes(term) : d.includes(term))).length;
    return Math.log((docs.length + 1) / n) + 1;
  };
  const counts = new Map();
  const add = (t, w) => counts.set(t, (counts.get(t) || 0) + w);
  words.forEach((w, i) => {
    add(w, 1);
    if (words[i + 1]) add(`${w} ${words[i + 1]}`, 1.6); // two-word phrases, e.g. "neural network"
  });
  const ranked = [...counts.entries()]
    .filter(([t, c]) => !t.includes(' ') || c >= 3.2) // a phrase must appear at least twice
    .map(([t, c]) => [t, c * idf(t, t.includes(' '))])
    .sort((a, b) => b[1] - a[1]);
  const picked = [];
  for (const [t] of ranked) {
    if (picked.length >= k) break;
    if (picked.some((p) => p.includes(t) || t.includes(p))) continue;
    picked.push(t);
  }
  return picked;
}

// Extractive summary: highest-scoring sentences, kept in their original order
export function summarize(text, maxSentences = 2) {
  const sentences = String(text || '').replace(/\s+/g, ' ').match(/[^.!?]+[.!?]+(\s|$)|[^.!?]+$/g) || [];
  const clean = sentences.map((s) => s.trim()).filter((s) => s.split(' ').length > 4);
  if (clean.length <= maxSentences) return clean.join(' ');
  const freq = new Map();
  tokenize(text).forEach((w) => freq.set(w, (freq.get(w) || 0) + 1));
  const scored = clean.map((s, i) => {
    const toks = tokenize(s);
    const base = toks.reduce((sum, w) => sum + (freq.get(w) || 0), 0) / Math.sqrt(toks.length || 1);
    return { s, i, score: base * (i === 0 ? 1.25 : 1) };
  });
  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, maxSentences)
    .sort((a, b) => a.i - b.i)
    .map((x) => x.s)
    .join(' ');
}

export function suggestPapers(me, myPapers, candidates, limit = 10) {
  const myTitles = new Set(myPapers.map((p) => norm(p.title)));
  const myDois = new Set(myPapers.map((p) => norm(p.doi)).filter(Boolean));
  const pool = candidates.filter((p) => !myTitles.has(norm(p.title)) && !(p.doi && myDois.has(norm(p.doi))));
  const seen = new Set();
  const unique = pool.filter((p) => !seen.has(norm(p.title)) && seen.add(norm(p.title)));
  if (!unique.length) return [];

  // Interest profile: the user's own research identity plus the topics of their saved papers
  const profile = [
    profileText(me), profileText(me), // weight the profile twice
    ...myPapers.map((p) => [p.title, ...(p.keywords || []), ...(p.tags || [])].join(' ')),
  ].join(' ');
  const paperText = (p) => [p.title, p.title, p.abstract, ...(p.keywords || []), ...(p.tags || [])].join(' ');
  const vectors = tfidf([profile, ...unique.map(paperText)]);
  const myTerms = new Set(tokenize(profile));

  return unique
    .map((p, i) => {
      const matched = [...new Set(tokenize(`${p.title} ${(p.keywords || []).join(' ')}`))].filter((w) => myTerms.has(w));
      return { paper: p, score: Math.round(Math.min(1, cosine(vectors[0], vectors[i + 1]) * 2.2) * 100), matched: matched.slice(0, 4) };
    })
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

// Task priority
const WEIGHT = { low: 1, medium: 2, high: 3, urgent: 4 };
export function taskUrgency(task, now = Date.now()) {
  if (task.status === 'done') return { score: 0, label: 'Done' };
  let score = WEIGHT[task.priority] * 10;
  let label = '';
  if (task.deadline) {
    const days = (new Date(task.deadline).getTime() - now) / 86400000;
    if (days < 0) [score, label] = [score + 50, 'Overdue'];
    else if (days <= 1) [score, label] = [score + 35, 'Due today'];
    else if (days <= 3) [score, label] = [score + 25, 'Due soon'];
    else if (days <= 7) score += 12;
  }
  if (task.status === 'in-progress') score += 5;
  if (task.status === 'review') score += 3;
  return { score, label };
}

// Profile completeness
export function profileCompleteness(u) {
  const checks = [
    ['Profile photo', !!u.avatar],
    ['Headline', !!u.headline],
    ['About you', (u.bio || '').length > 30],
    ['Institution', !!u.institution],
    ['Research domains', (u.domains || []).length > 0],
    ['Interests', (u.interests || []).length >= 2],
    ['Skills', (u.skills || []).length >= 2],
    ['Phone or address', (u.phones || []).length + (u.addresses || []).length > 0],
  ];
  return { percent: Math.round((checks.filter((c) => c[1]).length / checks.length) * 100), missing: checks.filter((c) => !c[1]).map((c) => c[0]) };
}

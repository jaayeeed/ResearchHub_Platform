

// OpenAlex API (free, no key): DOI lookup and literature search
const fromInverted = (inv) => {
  if (!inv) return '';
  const words = [];
  Object.entries(inv).forEach(([w, positions]) => positions.forEach((i) => (words[i] = w)));
  return words.join(' ');
};
export const fromOpenAlex = (w) => ({
  title: w.title || w.display_name,
  authors: (w.authorships || []).slice(0, 8).map((a) => a.author?.display_name).filter(Boolean),
  year: w.publication_year,
  venue: w.primary_location?.source?.display_name || '',
  doi: (w.doi || '').replace('https://doi.org/', ''),
  url: w.doi || w.primary_location?.landing_page_url || w.id,
  abstract: fromInverted(w.abstract_inverted_index),
  citations: w.cited_by_count,
});
export async function openAlex(path) {
  // OPENALEX_URL can point to a mirror
  const base = (process.env.OPENALEX_URL || 'https://api.openalex.org').replace(/\/+$/, '');
  const res = await fetch(`${base}/${path}`, { signal: AbortSignal.timeout(7000), headers: { 'User-Agent': 'ResearchHub/2.0' } });
  if (!res.ok) throw new Error('OpenAlex request failed');
  return res.json();
}

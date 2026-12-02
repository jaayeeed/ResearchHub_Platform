import React, { useState, useEffect } from 'react';
import { FolderSidebar } from '../components/FolderSidebar.jsx';
import { PinButton, togglePin } from '../components/PinButton.jsx';
import { api, confirmAction, Empty, Field, fmtDate, Icon, Modal, promptAction, ScoreRing, TagInput, toast, toastError, useLoad, ViewNav } from '../components/ui.jsx';

// Citation formats: BibTeX and APA 7
const lastName = (a) => a.trim().split(/\s+/).pop();

const initialsOf = (a) => a.trim().split(/\s+/).slice(0, -1).map((w) => `${w[0].toUpperCase()}.`).join(' ');

export function toApa(p) {
  const names = (p.authors || []).map((a) => `${lastName(a)}${initialsOf(a) ? `, ${initialsOf(a)}` : ''}`);
  const authors = names.length > 1 ? `${names.slice(0, -1).join(', ')}, & ${names.at(-1)}` : names[0] || 'Unknown author';
  const link = p.doi ? `https://doi.org/${p.doi}` : p.url || '';
  return `${authors} (${p.year || 'n.d.'}). ${p.title}.${p.venue ? ` ${p.venue}.` : ''}${link ? ` ${link}` : ''}`;
}

export function toBibtex(p) {
  const word = (p.title.split(/\s+/).find((w) => w.length > 3) || 'paper').replace(/\W/g, '').toLowerCase();
  const key = `${lastName(p.authors?.[0] || 'anon').replace(/\W/g, '').toLowerCase()}${p.year || ''}${word}`;
  const fields = [['title', p.title], ['author', (p.authors || []).join(' and ')], ['journal', p.venue], ['year', p.year], ['doi', p.doi], ['url', p.url]]
    .filter(([, v]) => v)
    .map(([k, v]) => `  ${k} = {${v}}`);
  return `@article{${key},\n${fields.join(',\n')}\n}`;
}

export const downloadText = (name, text) => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};

const READING = { 'to-read': 'To read', reading: 'Reading', read: 'Read' };

const PAPER_SORTS = [['newest', 'Newest first'], ['updated', 'Recently updated'], ['title', 'Title A–Z'], ['year', 'Publication year']];

const paperMeta = (p) => [p.authors?.slice(0, 3).join(', ') + (p.authors?.length > 3 ? ' et al.' : ''), p.venue, p.year].filter(Boolean).join(' · ');

function PaperRow({ p, folders, onOpen, onPin, onStatus, onMove }) {
  return (
    <li className={`paper ${p.pinned ? 'is-pinned' : ''}`}>
      <div className="paper-main" onClick={() => onOpen(p)} role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && onOpen(p)}>
        <div className="paper-title-row">
          <span className={`status-pill status-${p.readingStatus}`}>{READING[p.readingStatus]}</span>
          <h3>{p.title}</h3>
        </div>
        <p className="muted small">{paperMeta(p) || 'No authors added'}</p>
        {p.summary && <p className="paper-summary">{p.summary}</p>}
        <div className="chips">
          {(p.keywords || []).slice(0, 5).map((k) => <span className="chip keyword" key={k}>{k}</span>)}
          {(p.tags || []).map((t) => <span className="chip quiet" key={t}>{t}</span>)}
        </div>
        <p className="paper-dates"><Icon name="clock" size={13} />Updated {fmtDate(p.updatedAt)}{p.folder && folders?.length ? <><Icon name="folder" size={13} />{folders.find((f) => f._id === p.folder)?.name}</> : null}</p>
      </div>
      <div className="paper-side">
        <div className="paper-side-top">
          <PinButton pinned={p.pinned} onClick={() => onPin(p)} label={p.title} />
          {p.rating > 0 && <span className="stars" aria-label={`${p.rating} stars`}>{'★'.repeat(p.rating)}{'☆'.repeat(5 - p.rating)}</span>}
        </div>
        <select value={p.readingStatus} onChange={(e) => onStatus(p, e.target.value)} className={`status-select status-${p.readingStatus}`} aria-label="Reading status">
          <option value="to-read">To read</option><option value="reading">Reading</option><option value="read">Read</option>
        </select>
        {folders && (
          <select className="folder-select" value={p.folder || ''} onChange={(e) => onMove(p, e.target.value || null)} aria-label="Move to folder">
            <option value="">No folder</option>
            {folders.map((f) => <option key={f._id} value={f._id}>{f.name}</option>)}
          </select>
        )}
        <div className="btn-row tight">
          <button className="btn ghost small" onClick={() => navigator.clipboard?.writeText(toApa(p)).then(() => toast('APA citation copied'))} title="Copy APA citation"><Icon name="quote" size={14} />Cite</button>
          {p.url && <a href={p.url} target="_blank" rel="noreferrer" className="btn ghost small">Open</a>}
        </div>
      </div>
    </li>
  );
}

// A paper outside the library: saved by other members or found in published literature
function ExternalPaper({ p, badge, onSave, saved }) {
  return (
    <li className="paper external">
      <div className="paper-main">
        <h3>{p.title}</h3>
        <p className="muted small">{paperMeta(p)}{p.citations ? ` · cited ${p.citations} times` : ''}</p>
        {p.abstract && <p className="paper-summary clamp">{p.abstract}</p>}
        <div className="chips">{(p.keywords || []).slice(0, 5).map((k) => <span className="chip keyword" key={k}>{k}</span>)}{badge}</div>
      </div>
      <div className="paper-side">
        {p.inMyLibrary || saved ? <span className="badge ok"><Icon name="check" size={13} />In My Papers</span>
          : <button className="btn small primary" onClick={() => onSave(p)}><Icon name="plus" size={14} />Save to My Papers</button>}
        {p.url && <a className="btn ghost small" href={p.url} target="_blank" rel="noreferrer">Open</a>}
      </div>
    </li>
  );
}

const savePaper = async (p) => {
  const { source, citations, savedBy, inMyLibrary, firstSaved, ...paper } = p;
  await api('/papers', { method: 'POST', body: paper });
  toast('Saved to My Papers');
};

function PaperBrowser({ kind, onSaved }) {
  const [q, setQ] = useState('');
  const [query, setQuery] = useState(kind === 'community' ? ' ' : '');
  const [state, setState] = useState({ loading: false, data: null, error: '' });
  const [saved, setSaved] = useState({});
  useEffect(() => {
    if (kind === 'literature' && query.trim().length < 3) { setState({ loading: false, data: null, error: '' }); return; }
    setState((x) => ({ ...x, loading: true, error: '' }));
    api(`/papers/${kind}?q=${encodeURIComponent(query.trim())}`)
      .then((data) => setState({ loading: false, data, error: '' }))
      .catch((e) => setState({ loading: false, data: null, error: e.message }));
  }, [kind, query]);
  const save = async (p) => { try { await savePaper(p); setSaved({ ...saved, [p.title]: true }); onSaved(); } catch (e) { toastError(e); } };
  const isLit = kind === 'literature';
  return (
    <div>
      <form className="search-bar" onSubmit={(e) => { e.preventDefault(); setQuery(q || ' '); }}>
        <Icon name="search" size={18} />
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={isLit ? 'Search published research: topic, title or author' : 'Search papers saved on Research Hub'} aria-label={isLit ? 'Search published literature' : 'Search all research papers'} />
        <button className="btn primary">Search</button>
      </form>
      <p className="info-note"><Icon name={isLit ? 'globe' : 'users'} size={16} />
        {isLit ? 'Published papers from OpenAlex, a free catalogue of scholarly works. Save any result to My Papers.'
          : 'Papers that members of Research Hub have saved. Only public details are shown; never who saved them or their notes.'}
      </p>
      {state.loading ? <div className="page-loading">Searching…</div>
        : state.error ? <div className="alert">{state.error}</div>
          : !state.data ? <Empty title="Search the literature" text="Type a topic such as “graph neural networks” or an author’s name." />
            : state.data.papers.length ? (
              <>
                <p className="list-caption">{state.data.total} {isLit ? 'published works found' : `paper${state.data.total === 1 ? '' : 's'} on Research Hub`}{state.data.total > state.data.papers.length ? `, showing ${state.data.papers.length}` : ''}</p>
                <ul className="paper-list">
                  {state.data.papers.map((p) => (
                    <ExternalPaper key={p.doi || p.title} p={p} saved={saved[p.title]} onSave={save}
                      badge={isLit ? <span className="chip quiet">Published</span> : <span className="chip quiet"><Icon name="users" size={12} /> Saved by {p.savedBy} member{p.savedBy > 1 ? 's' : ''}</span>} />
                  ))}
                </ul>
              </>
            ) : <Empty title="Nothing found" text={isLit ? 'Try different words.' : query.trim() ? 'No member has saved a paper like this yet.' : 'No other member has saved papers yet.'} />}
    </div>
  );
}

export function PapersPage() {
  const [view, setView] = useState('mine');
  const [filters, setFilters] = useState({ q: '', folder: '', status: '', sort: 'newest' });
  const params = view === 'pinned' ? { pinned: '1', sort: 'updated' } : view === 'recent' ? { sort: 'updated', limit: '12' } : filters;
  const [data, reload] = useLoad(() => (['mine', 'pinned', 'recent'].includes(view) ? api(`/papers?${new URLSearchParams(params)}`) : Promise.resolve(null)), [view, JSON.stringify(params)]);
  const [stats, reloadStats] = useLoad(() => api('/papers?limit=1'));
  const [folders, reloadFolders] = useLoad(() => api('/paper-folders'));
  const [editing, setEditing] = useState(null);
  const refresh = () => { reload(); reloadFolders(); reloadStats(); };
  const folderName = folders?.find((f) => f._id === filters.folder)?.name;
  const filtering = filters.folder || filters.q || filters.status;

  const quickStatus = async (p, readingStatus) => {
    try { await api(`/papers/${p._id}`, { method: 'PUT', body: { readingStatus } }); toast(`Marked as ${READING[readingStatus].toLowerCase()}`); refresh(); } catch (e) { toastError(e); }
  };
  const moveTo = async (p, folder) => {
    try { await api(`/papers/${p._id}`, { method: 'PUT', body: { folder } }); toast(folder ? `Moved to ${folders.find((f) => f._id === folder)?.name}` : 'Removed from folder'); refresh(); } catch (e) { toastError(e); }
  };
  const pin = (p) => togglePin('papers', p, refresh);
  const rowProps = { folders, onOpen: setEditing, onPin: pin, onStatus: quickStatus, onMove: moveTo };
  const st = stats || {};

  return (
    <div className="page">
      <header className="page-head">
        <div><h1>Papers &amp; literature</h1><p className="lead">Your private library, papers saved across Research Hub, and published research.</p></div>
        <button className="btn primary" onClick={() => setEditing({ folder: filters.folder && filters.folder !== 'none' ? filters.folder : null })}><Icon name="plus" />New paper</button>
      </header>
      <ViewNav label="Paper sections" value={view} onChange={setView} items={[
        ['mine', 'My Papers', 'book', st.total], ['pinned', 'Pinned', 'pin', st.pinned], ['recent', 'Recently updated', 'clock'],
        ['community', 'All research papers', 'users'], ['library', 'Literature library', 'globe'], ['suggested', 'Suggested for you', 'generate'],
      ]} />

      {view === 'mine' && (
        <>
          <div className="stat-chips" role="group" aria-label="Filter by reading status">
            {[['', 'All', st.total], ['to-read', 'To read', st.byStatus?.['to-read']], ['reading', 'Reading', st.byStatus?.reading], ['read', 'Read', st.byStatus?.read]].map(([k, l, n]) => (
              <button key={k || 'all'} className={filters.status === k ? 'active' : ''} aria-pressed={filters.status === k} onClick={() => setFilters({ ...filters, status: k })}>{l}<b>{n || 0}</b></button>
            ))}
          </div>
          <div className="library">
            <FolderSidebar
              path="paper-folders" folders={folders} active={filters.folder} onSelect={(folder) => setFilters({ ...filters, folder })}
              onChanged={refresh} allLabel="My Papers" allCount={st.total} noneLabel="Not in a folder" itemWord="papers" title="My folders"
            />
            <div>
              <div className="toolbar">
                <input type="search" placeholder="Search title, author, keyword…" value={filters.q} onChange={(e) => setFilters({ ...filters, q: e.target.value })} aria-label="Search papers" />
                <select value={filters.sort} onChange={(e) => setFilters({ ...filters, sort: e.target.value })} aria-label="Sort papers">
                  {PAPER_SORTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
                <button className="btn" disabled={!data?.papers.length} onClick={() => downloadText('references.bib', data.papers.map(toBibtex).join('\n\n'))} title="Download these papers as a BibTeX file">
                  <Icon name="download" size={16} />BibTeX
                </button>
              </div>
              <p className="list-caption">{filters.folder === 'none' ? 'Papers that are not in any folder' : folderName ? <>Folder: <strong>{folderName}</strong></> : <><Icon name="lock" size={13} /> Your private library. Only you can see these papers.</>}</p>
              {!data ? <div className="page-loading">Loading…</div> : data.papers.length ? (
                <ul className="paper-list">{data.papers.map((p) => <PaperRow key={p._id} p={p} {...rowProps} />)}</ul>
              ) : filtering ? (
                <Empty title="No papers here" text={filters.folder && filters.folder !== 'none' ? 'Add a paper to this folder, or move one here from My Papers.' : 'Try another search or filter.'} />
              ) : <Empty title="Your library is empty" text="Add a paper by DOI or by hand, or save one from the Literature library." action={<button className="btn primary" onClick={() => setEditing({})}>New paper</button>} />}
            </div>
          </div>
        </>
      )}

      {(view === 'pinned' || view === 'recent') && (
        !data ? <div className="page-loading">Loading…</div> : data.papers.length ? (
          <>
            <p className="list-caption">{view === 'pinned' ? 'Papers you pinned stay here for quick access.' : 'Your 12 most recently changed papers.'}</p>
            <ul className="paper-list">{data.papers.map((p) => <PaperRow key={p._id} p={p} {...rowProps} />)}</ul>
          </>
        ) : view === 'pinned' ? <Empty title="No pinned papers" text="Use the pin on any paper in My Papers to keep it here." />
          : <Empty title="Nothing yet" text="Papers you add or change appear here." />
      )}

      {view === 'community' && <PaperBrowser kind="community" onSaved={refresh} />}
      {view === 'library' && <PaperBrowser kind="literature" onSaved={refresh} />}
      {view === 'suggested' && <PaperSuggestions onSaved={refresh} />}
      {editing && <PaperForm paper={editing} folders={folders || []} onFolderCreated={reloadFolders} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); refresh(); }} />}
    </div>
  );
}

function PaperForm({ paper, folders, onFolderCreated, onClose, onSaved }) {
  const [f, setF] = useState({
    title: '', year: '', venue: '', doi: '', url: '', abstract: '', tags: [], readingStatus: 'to-read', rating: 0, notes: '', keywords: [], summary: '',
    ...paper, folder: paper.folder || '', authors: (paper.authors || []).join(', '),
  });
  const [extraFolders, setExtraFolders] = useState([]);
  const [busy, setBusy] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const lookup = async () => {
    setBusy('lookup');
    try {
      const r = await api(`/papers/lookup?doi=${encodeURIComponent(f.doi)}`);
      const { citations, ...details } = r;
      setF((x) => ({ ...x, ...details, authors: r.authors.join(', '), keywords: [], summary: '' }));
      toast('Details filled from OpenAlex');
    } catch (e) { toastError(e); } finally { setBusy(''); }
  };
  const generate = async () => {
    setBusy('generate');
    try { const r = await api('/papers/analyze', { method: 'POST', body: { title: f.title, abstract: f.abstract } }); setF((x) => ({ ...x, ...r })); toast('Keywords and summary generated'); } catch (e) { toastError(e); } finally { setBusy(''); }
  };
  const newFolder = async () => {
    const name = await promptAction('Create a folder and put this paper in it.', { title: 'Create folder', placeholder: 'e.g. Literature review', confirmLabel: 'Create folder', icon: 'folderPlus' });
    if (!name) return;
    try {
      const folder = await api('/paper-folders', { method: 'POST', body: { name } });
      setExtraFolders((x) => [...x, folder]);
      setF((x) => ({ ...x, folder: folder._id }));
      onFolderCreated();
    } catch (e) { toastError(e); }
  };
  const save = async (e) => {
    e.preventDefault();
    const { _id, owner, createdAt, updatedAt, __v, ...body } = f;
    try {
      await api(paper._id ? `/papers/${paper._id}` : '/papers', { method: paper._id ? 'PUT' : 'POST', body: { ...body, folder: f.folder || null } });
      toast(paper._id ? 'Paper updated' : 'Paper saved to My Papers');
      onSaved();
    } catch (err) { toastError(err); }
  };
  const remove = async () => {
    if (!(await confirmAction('This paper and your notes on it will be removed from My Papers.', { title: 'Remove paper', confirmLabel: 'Remove', danger: true }))) return;
    try { await api(`/papers/${paper._id}`, { method: 'DELETE' }); toast('Paper removed'); onSaved(); } catch (e) { toastError(e); }
  };
  const allFolders = [...folders, ...extraFolders.filter((x) => !folders.some((y) => y._id === x._id))];

  return (
    <Modal title={paper._id ? 'Edit paper' : 'Add paper'} onClose={onClose} wide>
      <form onSubmit={save}>
        <div className="inline-add">
          <input value={f.doi} onChange={set('doi')} placeholder="DOI, e.g. 10.1038/nature14539" aria-label="DOI" />
          <button type="button" className="btn" onClick={lookup} disabled={!f.doi || busy}>{busy === 'lookup' ? 'Fetching…' : 'Fetch details'}</button>
        </div>
        <Field label="Title"><input required value={f.title} onChange={set('title')} /></Field>
        <div className="grid-3">
          <Field label="Authors" hint="Separate with commas"><input value={f.authors} onChange={set('authors')} /></Field>
          <Field label="Venue"><input value={f.venue} onChange={set('venue')} placeholder="Journal or conference" /></Field>
          <Field label="Year"><input type="number" value={f.year || ''} onChange={set('year')} /></Field>
        </div>
        <Field label="Link"><input type="url" value={f.url} onChange={set('url')} placeholder="https://" /></Field>
        <Field label="Abstract"><textarea rows={5} value={f.abstract} onChange={set('abstract')} /></Field>
        <div className="gen-box">
          <div className="row-between">
            <strong><Icon name="generate" size={16} /> Keywords and summary</strong>
            <button type="button" className="btn small" onClick={generate} disabled={busy || !f.abstract}><Icon name="generate" size={14} />{busy === 'generate' ? 'Generating…' : 'Generate'}</button>
          </div>
          <TagInput value={f.keywords} onChange={(v) => setF({ ...f, keywords: v })} placeholder="Generated from the abstract" />
          {f.summary ? <p className="paper-summary">{f.summary}</p> : <p className="muted small">Paste the abstract and press Generate. Saving also fills these automatically.</p>}
        </div>
        <div className="grid-3">
          <Field label="Folder">
            <div className="select-with-action">
              <select value={f.folder} onChange={set('folder')}>
                <option value="">No folder (My Papers only)</option>
                {allFolders.map((x) => <option key={x._id} value={x._id}>{x.name}</option>)}
              </select>
              <button type="button" className="icon-btn" onClick={newFolder} aria-label="Create folder" title="Create folder"><Icon name="folderPlus" size={16} /></button>
            </div>
          </Field>
          <Field label="Reading status">
            <select value={f.readingStatus} onChange={set('readingStatus')}><option value="to-read">To read</option><option value="reading">Reading</option><option value="read">Read</option></select>
          </Field>
          <Field label="Rating">
            <div className="star-input">{[1, 2, 3, 4, 5].map((n) => <button type="button" key={n} className={n <= f.rating ? 'on' : ''} onClick={() => setF({ ...f, rating: n === f.rating ? 0 : n })} aria-label={`${n} stars`}>★</button>)}</div>
          </Field>
        </div>
        <Field label="Tags"><TagInput value={f.tags} onChange={(v) => setF({ ...f, tags: v })} placeholder="methodology, baseline, cite-in-chapter-2…" /></Field>
        <Field label="Reading notes"><textarea rows={4} value={f.notes} onChange={set('notes')} placeholder="Key findings, limitations, how it relates to your work" /></Field>
        <div className="btn-row end">
          {paper._id && <button type="button" className="btn ghost danger-text" onClick={remove}>Remove</button>}
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary">Save paper</button>
        </div>
      </form>
    </Modal>
  );
}

function PaperSuggestions({ onSaved }) {
  const [data, reload, loading] = useLoad(() => api('/papers/suggestions'));
  const [saved, setSaved] = useState({});
  const save = async (p) => {
    const { source, citations, ...paper } = p;
    try { await api('/papers', { method: 'POST', body: paper }); setSaved({ ...saved, [p.title]: true }); toast('Saved to My Papers'); onSaved(); } catch (e) { toastError(e); }
  };
  if (loading) return <div className="page-loading">Finding related papers…</div>;
  if (!data) return null;
  return (
    <div>
      <p className="info-note"><Icon name="generate" size={16} />
        {data.topics.length ? <>Ranked by similarity to your interests and library. Searched for: {data.topics.join(', ')}.</> : 'Add research interests to your profile to get suggestions.'}
        <button className="link" onClick={reload}>Refresh</button>
      </p>
      {data.topics.length > 0 && !data.externalOk && <div className="alert info">The OpenAlex catalogue could not be reached, so suggestions only come from papers saved on this platform.</div>}
      {data.results.length ? (
        <ul className="paper-list">
          {data.results.map(({ paper: p, score, matched }) => (
            <li key={p.title} className="paper">
              <ScoreRing value={score} size={46} />
              <div className="paper-main">
                <h3>{p.title}</h3>
                <p className="muted small">{[p.authors?.slice(0, 3).join(', '), p.venue, p.year].filter(Boolean).join(', ')}{p.citations ? `, cited ${p.citations} times` : ''}</p>
                {p.abstract && <p className="paper-summary clamp">{p.abstract}</p>}
                <div className="chips">{matched.map((m) => <span className="chip keyword" key={m}>{m}</span>)}<span className="chip quiet">{p.source}</span></div>
              </div>
              <div className="paper-side">
                <button className="btn small" disabled={saved[p.title]} onClick={() => save(p)}>{saved[p.title] ? 'Saved' : 'Save'}</button>
                {p.url && <a className="btn ghost small" href={p.url} target="_blank" rel="noreferrer">Open</a>}
              </div>
            </li>
          ))}
        </ul>
      ) : <Empty title="No suggestions yet" text="Add interests to your profile or save a few papers with abstracts." />}
    </div>
  );
}

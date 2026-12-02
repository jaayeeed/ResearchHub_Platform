import React, { useState, useMemo } from 'react';
import { api, BarChart, confirmAction, Empty, Field, fmtDate, Icon, Modal, toast, toastError, useLoad } from '../components/ui.jsx';
import { downloadText, toApa, toBibtex } from './Papers.jsx';

const PUB_TYPES = { journal: 'Journal article', conference: 'Conference paper', 'book-chapter': 'Book chapter', thesis: 'Thesis', preprint: 'Preprint', other: 'Other' };

const PUB_STATUS = { published: 'Published', accepted: 'Accepted', 'under-review': 'Under review', draft: 'Draft' };

export function PublicationsPage() {
  const [data, reload] = useLoad(() => api('/publications'));
  const [editing, setEditing] = useState(null);
  const [filters, setFilters] = useState({ q: '', type: '', status: '' });
  const [refreshing, setRefreshing] = useState('');

  const list = useMemo(() => {
    const q = filters.q.trim().toLowerCase();
    return (data?.publications || []).filter((p) =>
      (!filters.type || p.type === filters.type) && (!filters.status || p.status === filters.status) &&
      (!q || [p.title, p.venue, ...(p.authors || [])].join(' ').toLowerCase().includes(q)));
  }, [data, filters]);

  const refreshOne = async (p) => {
    setRefreshing(p._id);
    try { const r = await api(`/publications/${p._id}/refresh`, { method: 'POST' }); toast(`Citations updated: ${r.citations}`); reload(); } catch (e) { toastError(e); } finally { setRefreshing(''); }
  };
  const refreshAll = async () => {
    setRefreshing('all');
    try {
      const r = await api('/publications/refresh-all', { method: 'POST' });
      toast(`Updated ${r.updated} publication${r.updated === 1 ? '' : 's'}${r.failed ? `, ${r.failed} could not be reached` : ''}${r.withoutDoi ? `. ${r.withoutDoi} without a DOI were skipped` : ''}`);
      reload();
    } catch (e) { toastError(e); } finally { setRefreshing(''); }
  };

  const stats = data?.stats;
  return (
    <div className="page">
      <header className="page-head">
        <div><h1>Publications</h1><p className="lead">Keep a record of your publications and track how often they are cited.</p></div>
        <div className="btn-row">
          <button className="btn" onClick={refreshAll} disabled={refreshing === 'all' || !data?.publications.some((p) => p.doi)}><Icon name="refresh" size={16} />{refreshing === 'all' ? 'Updating…' : 'Update citations'}</button>
          <button className="btn primary" onClick={() => setEditing({})}><Icon name="plus" />Add publication</button>
        </div>
      </header>

      {stats && (
        <section className="stat-strip">
          <div className="stat"><strong>{stats.publications}</strong><span>Publications ({stats.published} published)</span></div>
          <div className="stat"><strong>{stats.citations}</strong><span>Total citations</span></div>
          <div className="stat"><strong>{stats.hIndex}</strong><span>h-index</span></div>
          <div className="stat"><strong>{stats.i10Index}</strong><span>i10-index</span></div>
        </section>
      )}
      {stats?.byYear.length > 1 && (
        <section className="panel">
          <h3>Citations by publication year</h3>
          <BarChart data={stats.byYear.map((y) => ({ label: `${y.year}: ${y.publications} publication(s)`, value: y.citations }))} unit=" citations" />
          <div className="chart-axis"><span>{stats.byYear[0].year}</span><span>{stats.byYear.at(-1).year}</span></div>
        </section>
      )}

      <div className="toolbar">
        <input type="search" placeholder="Search title, author or venue" value={filters.q} onChange={(e) => setFilters({ ...filters, q: e.target.value })} aria-label="Search publications" />
        <select value={filters.type} onChange={(e) => setFilters({ ...filters, type: e.target.value })} aria-label="Type"><option value="">All types</option>{Object.entries(PUB_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <select value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })} aria-label="Status"><option value="">Any status</option>{Object.entries(PUB_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <button className="btn" disabled={!list.length} onClick={() => downloadText('publications.bib', list.map(toBibtex).join('\n\n'))}><Icon name="download" size={16} />Export BibTeX</button>
      </div>

      {!data ? <div className="page-loading">Loading…</div> : list.length ? (
        <ul className="paper-list">
          {list.map((p) => {
            const first = p.citationHistory?.[0]?.count ?? p.citations;
            const growth = p.citations - first;
            return (
              <li key={p._id} className="paper pub">
                <div className="cite-count" title="Citations"><strong>{p.citations}</strong><small>citations</small></div>
                <div className="paper-main" onClick={() => setEditing(p)} role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setEditing(p)}>
                  <h3>{p.title}</h3>
                  <p className="muted small">{[p.authors?.slice(0, 4).join(', '), p.venue, p.year].filter(Boolean).join(', ')}</p>
                  <div className="chips">
                    <span className="chip quiet">{PUB_TYPES[p.type]}</span>
                    <span className={`badge pub-${p.status}`}>{PUB_STATUS[p.status]}</span>
                    {growth > 0 && <span className="badge ok">+{growth} since {fmtDate(p.citationHistory[0].date)}</span>}
                  </div>
                  <p className="muted small">{p.doi ? `DOI ${p.doi}` : 'No DOI: citations are updated by hand'}{p.citationsUpdatedAt ? `. Citations checked ${fmtDate(p.citationsUpdatedAt)}` : ''}</p>
                </div>
                <div className="paper-side">
                  {p.doi && <button className="btn ghost small" disabled={refreshing === p._id} onClick={() => refreshOne(p)}><Icon name="refresh" size={14} />{refreshing === p._id ? 'Updating…' : 'Update'}</button>}
                  <button className="btn ghost small" onClick={() => navigator.clipboard?.writeText(toApa(p)).then(() => toast('APA citation copied'))}><Icon name="quote" size={14} />Cite</button>
                  {p.url && <a className="btn ghost small" href={p.url} target="_blank" rel="noreferrer">Open</a>}
                </div>
              </li>
            );
          })}
        </ul>
      ) : data.publications.length ? <Empty title="No publications match" text="Try another search or filter." />
        : <Empty title="No publications yet" text="Add your first publication by DOI, and its citation count is filled in for you." action={<button className="btn primary" onClick={() => setEditing({})}>Add publication</button>} />}

      {editing && <PublicationForm pub={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
    </div>
  );
}

function PublicationForm({ pub, onClose, onSaved }) {
  const [f, setF] = useState({
    title: '', type: 'journal', status: 'published', venue: '', year: '', volume: '', pages: '', doi: '', url: '', abstract: '', citations: 0,
    ...pub, authors: (pub.authors || []).join(', '),
  });
  const [source, setSource] = useState('manual');
  const [busy, setBusy] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const lookup = async () => {
    setBusy('lookup');
    try {
      const r = await api(`/publications/lookup?doi=${encodeURIComponent(f.doi)}`);
      setF((x) => ({ ...x, ...r, authors: r.authors.join(', '), citations: r.citations ?? x.citations }));
      setSource('OpenAlex');
      toast(`Details filled from OpenAlex, ${r.citations ?? 0} citations`);
    } catch (e) { toastError(e); } finally { setBusy(''); }
  };
  const save = async (e) => {
    e.preventDefault();
    setBusy('save');
    const { _id, owner, createdAt, updatedAt, __v, citationHistory, citationsUpdatedAt, ...body } = f;
    try {
      await api(pub._id ? `/publications/${pub._id}` : '/publications', { method: pub._id ? 'PUT' : 'POST', body: { ...body, citationSource: source } });
      toast(pub._id ? 'Publication updated' : 'Publication added');
      onSaved();
    } catch (err) { toastError(err); } finally { setBusy(''); }
  };
  const remove = async () => {
    if (!(await confirmAction(`"${pub.title}" and its citation history will be deleted.`, { title: 'Delete publication', confirmLabel: 'Delete', danger: true }))) return;
    try { await api(`/publications/${pub._id}`, { method: 'DELETE' }); toast('Publication deleted'); onSaved(); } catch (e) { toastError(e); }
  };

  return (
    <Modal title={pub._id ? 'Edit publication' : 'Add publication'} onClose={onClose} wide>
      <form onSubmit={save}>
        <div className="inline-add">
          <input value={f.doi} onChange={set('doi')} placeholder="DOI, e.g. 10.1109/CVPR.2016.90" aria-label="DOI" />
          <button type="button" className="btn" onClick={lookup} disabled={!f.doi || !!busy}>{busy === 'lookup' ? 'Fetching…' : 'Fetch details'}</button>
        </div>
        <Field label="Title"><input required value={f.title} onChange={set('title')} /></Field>
        <Field label="Authors" hint="Separate with commas, in the order they appear on the paper"><input value={f.authors} onChange={set('authors')} /></Field>
        <div className="grid-3">
          <Field label="Type"><select value={f.type} onChange={set('type')}>{Object.entries(PUB_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
          <Field label="Status"><select value={f.status} onChange={set('status')}>{Object.entries(PUB_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
          <Field label="Year"><input type="number" value={f.year || ''} onChange={set('year')} /></Field>
        </div>
        <div className="grid-3">
          <Field label="Journal or conference"><input value={f.venue} onChange={set('venue')} /></Field>
          <Field label="Volume / issue"><input value={f.volume || ''} onChange={set('volume')} /></Field>
          <Field label="Pages"><input value={f.pages || ''} onChange={set('pages')} placeholder="e.g. 770-778" /></Field>
        </div>
        <div className="grid-2 tight">
          <Field label="Link"><input type="url" value={f.url} onChange={set('url')} placeholder="https://" /></Field>
          <Field label="Citations" hint={f.doi ? 'Updated from OpenAlex when you press Update' : 'Enter the count from Google Scholar, or add a DOI'}>
            <input type="number" min="0" value={f.citations} onChange={(e) => { set('citations')(e); setSource('manual'); }} />
          </Field>
        </div>
        <Field label="Abstract"><textarea rows={4} value={f.abstract} onChange={set('abstract')} /></Field>
        <div className="btn-row end">
          {pub._id && <button type="button" className="btn ghost danger-text" onClick={remove}>Delete</button>}
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy === 'save'}>{busy === 'save' ? 'Saving…' : 'Save publication'}</button>
        </div>
      </form>
    </Modal>
  );
}

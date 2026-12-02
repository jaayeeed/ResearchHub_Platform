import React, { useState } from 'react';
import { api, Avatar, Empty, Icon, roleLabel, ScoreRing, Tabs, toastError, useLoad } from '../components/ui.jsx';
import { PersonModal } from './Profile.jsx';

export function DiscoverPage({ me }) {
  const [tab, setTab] = useState('recommended');
  const [person, setPerson] = useState(null);
  const [recs, , loadingRecs] = useLoad(() => api('/recommendations/people?limit=18'));
  const [tags] = useLoad(() => api('/meta/tags'));
  const [filters, setFilters] = useState({ q: '', domain: '', skill: '', interest: '', institution: '', role: '' });
  const [results, setResults] = useState(null);
  const [searching, setSearching] = useState(false);
  const [savedKey, setSavedKey] = useState(0);
  const setF = (k) => (e) => setFilters({ ...filters, [k]: e.target.value });

  const search = async (e) => {
    e?.preventDefault();
    setSearching(true);
    try { setResults(await api(`/search?${new URLSearchParams(filters)}`)); } catch (err) { toastError(err); } finally { setSearching(false); }
  };
  const profileThin = !me.domains?.length && !me.interests?.length;

  return (
    <div className="page">
      <header className="page-head">
        <div><h1>Find collaborators</h1><p className="lead">Discover students, professors and researchers who work on what you care about.</p></div>
      </header>
      <Tabs tabs={[['recommended', 'Recommended for you'], ['search', 'Search researchers'], ['saved', 'Saved']]} value={tab} onChange={setTab} />

      {tab === 'recommended' && (
        <>
          <p className="ai-note"><Icon name="generate" size={16} />Matches are ranked by overlap in research domains, interests, skills and expertise, plus text similarity of your profiles.</p>
          {profileThin && <div className="alert info">Add research domains and interests in your profile to get better matches.</div>}
          {loadingRecs ? <div className="page-loading">Finding matches…</div> : recs?.length ? (
            <div className="card-grid">{recs.map((r) => <PersonCard key={r.user._id} r={r} onOpen={() => setPerson(r.user._id)} />)}</div>
          ) : <Empty title="No matches yet" text="As more members fill in their research profiles, suggestions will appear here." />}
        </>
      )}

      {tab === 'search' && (
        <>
          <form className="panel search-panel" onSubmit={search}>
            <div className="search-main">
              <input value={filters.q} onChange={setF('q')} placeholder="Search by name, topic, skill or keyword" aria-label="Search" />
              <button className="btn primary" disabled={searching}><Icon name="search" />{searching ? 'Searching…' : 'Search'}</button>
            </div>
            <div className="filter-row">
              <input list="f-domain" placeholder="Domain" value={filters.domain} onChange={setF('domain')} aria-label="Domain" />
              <input list="f-skill" placeholder="Skill" value={filters.skill} onChange={setF('skill')} aria-label="Skill" />
              <input list="f-interest" placeholder="Interest" value={filters.interest} onChange={setF('interest')} aria-label="Interest" />
              <input list="f-inst" placeholder="Institution" value={filters.institution} onChange={setF('institution')} aria-label="Institution" />
              <select value={filters.role} onChange={setF('role')} aria-label="Role">
                <option value="">Any role</option><option value="student">Students</option><option value="professor">Professors</option><option value="researcher">Researchers</option>
              </select>
            </div>
            {[['f-domain', 'domains'], ['f-skill', 'skills'], ['f-interest', 'interests'], ['f-inst', 'institutions']].map(([id, key]) => (
              <datalist key={id} id={id}>{(tags?.[key] || []).map((v) => <option key={v} value={v} />)}</datalist>
            ))}
          </form>
          {results === null ? <Empty title="Search the community" text="Leave everything empty and press Search to browse all members." />
            : results.length ? <div className="card-grid">{results.map((r) => <PersonCard key={r.user._id} r={r} onOpen={() => setPerson(r.user._id)} />)}</div>
              : <Empty title="No one matches these filters" text="Try fewer filters or a broader keyword." />}
        </>
      )}
      {tab === 'saved' && <SavedPeople key={savedKey} onOpen={setPerson} />}
      {person && <PersonModal id={person} onClose={() => { setPerson(null); setSavedKey((k) => k + 1); }} />}
    </div>
  );
}

function SavedPeople({ onOpen }) {
  const [list] = useLoad(() => api('/people/saved'));
  if (!list) return <div className="page-loading">Loading…</div>;
  return list.length ? (
    <div className="card-grid">{list.map((r) => <PersonCard key={r.user._id} r={r} onOpen={() => onOpen(r.user._id)} />)}</div>
  ) : <Empty title="No saved collaborators yet" text="Open someone's profile and choose Save to keep them here." />;
}

function PersonCard({ r, onOpen }) {
  const u = r.user;
  return (
    <button className="person-card" onClick={onOpen}>
      <div className="person-top">
        <Avatar user={u} size={48} />
        <div className="person-name"><strong>{u.name}</strong><small>{roleLabel[u.role]}{u.institution ? `, ${u.institution}` : ''}</small></div>
        {r.score > 0 && <ScoreRing value={r.score} size={46} />}
      </div>
      {u.headline && <p className="person-headline">{u.headline}</p>}
      <div className="chips">{[...(u.domains || []), ...(u.interests || [])].slice(0, 5).map((t) => <span className="chip quiet" key={t}>{t}</span>)}</div>
      {r.reasons?.length > 0 && <ul className="reasons">{r.reasons.slice(0, 3).map((x) => <li key={x}>{x}</li>)}</ul>}
    </button>
  );
}

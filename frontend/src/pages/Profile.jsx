import React, { useState, useEffect, useRef } from 'react';
import { api, Avatar, Field, fmtDate, Icon, Modal, Progress, roleLabel, TagInput, toast, toastError, useLoad } from '../components/ui.jsx';
import { ConnectButton } from './Connections.jsx';
import { DirectEmailButton, MessageButton } from './Messages.jsx';

const LABELS = {
  emails: ['Personal', 'Work', 'Academic', 'Other'],
  phones: ['Mobile', 'Office', 'Home', 'Other'],
  addresses: ['Office', 'Lab', 'Home', 'Mailing'],
};

const PROFILE_FIELDS = ['name', 'headline', 'bio', 'designation', 'department', 'institution', 'website', 'orcid', 'scholarUrl', 'showContact', 'emails', 'phones', 'addresses', 'skills', 'interests', 'expertise', 'domains',
  'academic', 'researchTopics', 'researchExperience', 'currentProjects', 'conferences', 'awards', 'certifications', 'scholarships', 'researchgateUrl', 'linkedinUrl', 'academicPrivacy'];

// Academic information options shared by the editor and the profile view
export const ACADEMIC_LEVELS = { undergraduate: 'Undergraduate', masters: "Master's", mphil: 'MPhil', phd: 'PhD', postdoc: 'Postdoctoral', faculty: 'Faculty member', researcher: 'Researcher', other: 'Other' };

const CONF_ROLES = { presenter: 'Presenter', speaker: 'Invited speaker', poster: 'Poster', attendee: 'Attendee', organizer: 'Organizer', reviewer: 'Reviewer' };

const PROJECT_STATUS = { planning: 'Planning', ongoing: 'Ongoing', paused: 'Paused' };

const VIS_LABEL = { everyone: 'Everyone', connections: 'Connections only', private: 'Only me' };

const GROUP_LABEL = { basic: 'Academic details', studentId: 'Student ID', topics: 'Research topics', experience: 'Research experience', projects: 'Current projects', publications: 'Publications', conferences: 'Conferences', awards: 'Awards', certifications: 'Certifications', scholarships: 'Scholarships', links: 'Academic links' };

const DEFAULT_PRIVACY = Object.fromEntries(Object.keys(GROUP_LABEL).map((g) => [g, g === 'studentId' ? 'private' : 'everyone']));

// [key, label, type, options]; the first field is the required title

export const ACADEMIC_LISTS = {
  researchExperience: { title: 'Research experience', add: 'Add experience', empty: 'Research assistantships, lab work, theses, fieldwork…', fields: [
    ['title', 'Position or work', 'text', { placeholder: 'Research assistant', required: true }], ['organization', 'Lab or organization', 'text', { placeholder: 'Bioinformatics Lab' }],
    ['startYear', 'From', 'year'], ['endYear', 'To', 'year'], ['current', 'I currently do this', 'check'], ['description', 'What you did', 'textarea', { max: 1000 }]] },
  currentProjects: { title: 'Current research projects', add: 'Add project', empty: 'Projects you are working on now.', fields: [
    ['title', 'Project title', 'text', { required: true }], ['role', 'Your role', 'text', { placeholder: 'Lead, co-investigator…' }],
    ['status', 'Status', 'select', { options: PROJECT_STATUS }], ['url', 'Project link', 'url'], ['description', 'Short description', 'textarea', { max: 1000 }]] },
  conferences: { title: 'Conference participation', add: 'Add conference', empty: 'Conferences, workshops and symposiums.', fields: [
    ['title', 'Conference name', 'text', { required: true }], ['role', 'Participation', 'select', { options: CONF_ROLES }], ['location', 'Location', 'text', { placeholder: 'City, country or online' }],
    ['year', 'Year', 'year'], ['url', 'Link', 'url']] },
  awards: { title: 'Academic awards', add: 'Add award', empty: "Dean's list, best paper, competitions…", fields: [
    ['title', 'Award', 'text', { required: true }], ['issuer', 'Awarded by', 'text'], ['year', 'Year', 'year'], ['description', 'Details', 'textarea', { max: 500 }]] },
  certifications: { title: 'Certifications', add: 'Add certification', empty: 'Courses and professional certificates.', fields: [
    ['title', 'Certification', 'text', { required: true }], ['issuer', 'Issued by', 'text'], ['year', 'Year', 'year'], ['url', 'Credential link', 'url']] },
  scholarships: { title: 'Scholarships', add: 'Add scholarship', empty: 'Scholarships, grants and fellowships.', fields: [
    ['title', 'Scholarship', 'text', { required: true }], ['provider', 'Provided by', 'text'], ['year', 'Year', 'year'], ['description', 'Details', 'textarea', { max: 500 }]] },
};

export function ProfilePage({ user, setUser }) {
  const [completeness, setCompleteness] = useState(null);
  const [cropOpen, setCropOpen] = useState(false);
  useEffect(() => { api('/profile').then((r) => setCompleteness(r.completeness)).catch(toastError); }, [user]);
  const removePhoto = async () => {
    try { setUser(await api('/profile/avatar', { method: 'DELETE' })); toast('Photo removed'); } catch (e) { toastError(e); }
  };
  const ratio = user.avatarRatio || 1;
  return (
    <div className="page profile-page">
      <section className="profile-hero">
        <div className="photo-frame" style={{ width: Math.round(140 * ratio), height: 140 }}>
          {user.avatar ? <img src={user.avatar} alt="Profile" /> : <Avatar user={user} size={120} square />}
        </div>
        <div className="profile-id">
          <span className={`badge role-${user.role}`}>{roleLabel[user.role]}</span>
          <h1>{user.name}</h1>
          <p className="lead">{user.headline || 'Add a headline that describes your research'}</p>
          <p className="muted">{[user.designation, user.department, user.institution].filter(Boolean).join(', ') || user.email}</p>
          <div className="btn-row">
            <button className="btn" onClick={() => setCropOpen(true)}><Icon name="upload" />{user.avatar ? 'Change photo' : 'Upload photo'}</button>
            {user.avatar && <button className="btn ghost" onClick={removePhoto}>Remove photo</button>}
          </div>
        </div>
        {completeness && (
          <div className="profile-meter">
            <strong>{completeness.percent}%</strong>
            <span>profile complete</span>
            <Progress value={completeness.percent} />
          </div>
        )}
      </section>
      <p className="settings-hint"><Icon name="settings" size={15} />Password, two-factor sign-in, privacy and account deletion are in <a href="#/settings/security">Settings</a>.</p>
      <ProfileEditor user={user} setUser={setUser} sections={['personal', 'academic']} />
      {cropOpen && <AvatarCropper onClose={() => setCropOpen(false)} onSaved={(u) => { setUser(u); setCropOpen(false); toast('Profile photo updated'); }} />}
    </div>
  );
}

// Profile editor (My profile and Settings -> Account). Validation matches the server rules.
const URL_OK = (v) => !v || /^https?:\/\/[^\s.]+\.[^\s]{2,}$/i.test(v.trim());

const hostOf = (v) => { try { return new URL(v.trim()).hostname; } catch { return ''; } };

const LINK_HOST = { scholarUrl: [/(^|\.)scholar\.google\./i, 'Google Scholar'], researchgateUrl: [/(^|\.)researchgate\.net$/i, 'ResearchGate'], linkedinUrl: [/(^|\.)linkedin\.com$/i, 'LinkedIn'] };

const orcidId = (v = '') => v.trim().replace(/^https?:\/\/(www\.)?orcid\.org\//i, '').replace(/\/$/, '');

function validateAcademic(f, e) {
  const year = new Date().getFullYear();
  const badYear = (y, max = year + 10) => y !== '' && y !== undefined && y !== null && !(Number.isInteger(Number(y)) && Number(y) >= 1950 && Number(y) <= max);
  if (badYear(f.academic.graduationYear, year + 15)) e['academic.graduationYear'] = `Enter a year between 1950 and ${year + 15}.`;
  [['faculty', 120], ['degree', 150], ['academicYear', 40], ['semester', 40]].forEach(([k, max]) => { if ((f.academic[k] || '').length > max) e[`academic.${k}`] = `Use at most ${max} characters.`; });
  ['researchgateUrl', 'linkedinUrl'].forEach((k) => { if (!URL_OK(f[k])) e[k] = 'Enter a full web address starting with https://'; });
  Object.entries(LINK_HOST).forEach(([k, [rx, name]]) => { if (!e[k] && f[k]?.trim() && !rx.test(hostOf(f[k]))) e[k] = `This does not look like a ${name} address.`; });
  Object.entries(ACADEMIC_LISTS).forEach(([list, def]) => f[list].forEach((it, i) => def.fields.forEach(([k, , type, o = {}]) => {
    const v = it[k];
    const key = `${list}.${i}.${k}`;
    if (o.required && !String(v || '').trim()) e[key] = 'This is required.';
    else if (type === 'year' && badYear(v)) e[key] = `Enter a year between 1950 and ${year + 10}.`;
    else if (type === 'url' && !URL_OK(v || '')) e[key] = 'Enter a full web address starting with https://';
    else if (o.max && String(v || '').length > o.max) e[key] = `Use at most ${o.max} characters.`;
    if (k === 'endYear' && !e[key] && it.startYear && v && Number(v) < Number(it.startYear)) e[key] = 'The end year is before the start year.';
  })));
}

const LIMITS = { name: 80, headline: 120, designation: 100, department: 120, institution: 150, website: 200, scholarUrl: 200, bio: 2000 };

function validateProfile(f) {
  const e = {};
  if (f.name.trim().length < 2) e.name = 'Enter your full name (at least 2 characters).';
  Object.entries(LIMITS).forEach(([k, max]) => { if (!e[k] && (f[k] || '').length > max) e[k] = `Use at most ${max} characters.`; });
  if (!URL_OK(f.website)) e.website = 'Enter a full web address starting with https://';
  if (!URL_OK(f.scholarUrl)) e.scholarUrl = 'Enter a full web address starting with https://';
  if (f.orcid && !/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/.test(orcidId(f.orcid))) e.orcid = 'An ORCID iD looks like 0000-0002-1825-0097 (you can also paste the orcid.org link).';
  if (f.academic) validateAcademic(f, e);
  f.emails.forEach((c, i) => { if (c.value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.value.trim())) e[`emails.${i}`] = 'Enter a valid email address.'; });
  f.phones.forEach((c, i) => { if (c.value && !/^[+()\d][\d\s()+-]{5,24}$/.test(c.value.trim())) e[`phones.${i}`] = 'Use digits, spaces, + ( ) and -.'; });
  return e;
}

function MField({ id, label, icon, error, hint, required, counter, children }) {
  const describedBy = error ? `${id}-err` : hint ? `${id}-hint` : undefined;
  return (
    <div className={`mf ${error ? 'has-error' : ''}`}>
      <label className="mf-label" htmlFor={id}>{label}{required && <span className="req" aria-hidden="true"> *</span>}{counter}</label>
      <div className={`mf-control ${icon ? 'with-icon' : ''}`}>
        {icon && <Icon name={icon} size={17} />}
        {React.cloneElement(children, { id, 'aria-invalid': !!error, 'aria-describedby': describedBy, 'aria-required': required || undefined })}
      </div>
      {error ? <span className="mf-error" id={`${id}-err`} role="alert"><Icon name="alert" size={13} />{error}</span> : hint && <span className="mf-hint" id={`${id}-hint`}>{hint}</span>}
    </div>
  );
}

const pickProfile = (user) => {
  const LISTS = ['emails', 'phones', 'addresses', 'skills', 'interests', 'expertise', 'domains', 'researchTopics', ...Object.keys(ACADEMIC_LISTS)];
  const out = Object.fromEntries(PROFILE_FIELDS.map((f) => [f, user[f] ?? (LISTS.includes(f) ? [] : f === 'showContact' ? true : '')]));
  const a = user.academic || {};
  out.academic = { faculty: a.faculty || '', degree: a.degree || '', level: a.level || '', academicYear: a.academicYear || '', semester: a.semester || '', graduationYear: a.graduationYear ?? '' };
  out.academicPrivacy = { ...DEFAULT_PRIVACY, ...(user.academicPrivacy || {}) };
  Object.keys(ACADEMIC_LISTS).forEach((k) => { out[k] = (out[k] || []).map((it) => ({ ...it })); });
  return out;
};

export function ProfileEditor({ user, setUser, sections = ['personal', 'academic', 'account'], onPhoto }) {
  const [saved, setSaved] = useState(() => pickProfile(user));
  const [form, setForm] = useState(saved);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [tags, setTags] = useState({});
  const [cropOpen, setCropOpen] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  useEffect(() => { api('/meta/tags').then(setTags).catch(() => {}); }, []);
  const dirty = JSON.stringify(form) !== JSON.stringify(saved);
  const set = (k, v) => {
    setForm((f) => ({ ...f, [k]: v }));
    setJustSaved(false);
    if (Object.keys(errors).some((e) => e === k || e.startsWith(`${k}.`))) setErrors((e) => Object.fromEntries(Object.entries(e).filter(([x]) => x !== k && !x.startsWith(`${k}.`))));
  };
  const text = (k) => ({ value: form[k] || '', onChange: (e) => set(k, e.target.value), onBlur: () => setErrors((e) => { const v = validateProfile({ ...form }); return v[k] ? { ...e, [k]: v[k] } : e; }) });
  const clearError = (key) => setErrors((e) => { if (!e[key]) return e; const n = { ...e }; delete n[key]; return n; });
  const setAcad = (k, v) => { setForm((f) => ({ ...f, academic: { ...f.academic, [k]: v } })); setJustSaved(false); clearError(`academic.${k}`); };
  const acad = (k) => ({ value: form.academic[k] ?? '', onChange: (e) => setAcad(k, e.target.value), onBlur: () => setErrors((e) => { const v = validateProfile({ ...form }); return v[`academic.${k}`] ? { ...e, [`academic.${k}`]: v[`academic.${k}`] } : e; }) });
  const setPrivacy = (g, v) => { setForm((f) => ({ ...f, academicPrivacy: { ...f.academicPrivacy, [g]: v } })); setJustSaved(false); };

  const save = async (e) => {
    e?.preventDefault();
    const found = validateProfile(form);
    setErrors(found);
    if (Object.keys(found).length) {
      toast('Please fix the highlighted fields.', 'warn');
      document.querySelector('.mf.has-error input, .mf.has-error textarea, [aria-invalid="true"]')?.focus();
      return;
    }
    setSaving(true);
    try {
      const r = await api('/profile', { method: 'PUT', body: form });
      setUser(r.user);
      const next = pickProfile(r.user);
      setSaved(next);
      setForm(next);
      setJustSaved(true);
      toast('Profile saved');
    } catch (err) {
      if (err.data?.fields) setErrors(err.data.fields);
      toastError(err);
    } finally { setSaving(false); }
  };
  const cancel = () => { setForm(saved); setErrors({}); setJustSaved(false); };
  const removePhoto = async () => { try { setUser(await api('/profile/avatar', { method: 'DELETE' })); toast('Photo removed'); } catch (e) { toastError(e); } };
  const has = (k) => sections.includes(k);

  return (
    <form className="profile-editor" onSubmit={save} noValidate>
      <div className="pe-main">
        {has('personal') && (
          <section className="pe-section" aria-labelledby="pe-personal">
            <header><span className="pe-icon"><Icon name="user" size={18} /></span><div><h2 id="pe-personal">Personal information</h2><p>How you appear to other researchers.</p></div></header>
            {has('account') && (
              <div className="pe-photo">
                <Avatar user={user} size={64} />
                <div className="btn-row">
                  <button type="button" className="btn small" onClick={() => setCropOpen(true)}><Icon name="upload" size={15} />{user.avatar ? 'Change photo' : 'Upload photo'}</button>
                  {user.avatar && <button type="button" className="btn ghost small" onClick={removePhoto}>Remove</button>}
                </div>
              </div>
            )}
            <div className="pe-grid">
              <MField id="pe-name" label="Full name" icon="user" required error={errors.name}><input {...text('name')} autoComplete="name" placeholder="e.g. Nadia Rahman" /></MField>
              <MField id="pe-headline" label="Headline" icon="edit" error={errors.headline} hint="One line about your research" counter={<small className="mf-count">{(form.headline || '').length}/120</small>}><input {...text('headline')} placeholder="PhD student in computational biology" /></MField>
            </div>
            <MField id="pe-bio" label="About your research" error={errors.bio} counter={<small className="mf-count">{(form.bio || '').length}/2000</small>}>
              <textarea rows={4} {...text('bio')} placeholder="What questions are you working on? What methods do you use?" />
            </MField>
            <div className="pe-sub">
              <div className="row-between wrap"><h3>Contact information</h3>
                <label className="toggle-inline"><input type="checkbox" className="switch" checked={form.showContact} onChange={(e) => set('showContact', e.target.checked)} /><span>Show to other members</span></label>
              </div>
              <ContactList title="Email addresses" field="emails" type="email" items={form.emails} labels={LABELS.emails} onChange={(v) => set('emails', v)} errors={errors} />
              <ContactList title="Phone numbers" field="phones" type="tel" items={form.phones} labels={LABELS.phones} onChange={(v) => set('phones', v)} errors={errors} />
              <ContactList title="Addresses" field="addresses" multiline items={form.addresses} labels={LABELS.addresses} onChange={(v) => set('addresses', v)} errors={errors} />
            </div>
          </section>
        )}

        {has('academic') && (
          <>
          <section className="pe-section" aria-labelledby="pe-academic">
            <header><span className="pe-icon"><Icon name="building" size={18} /></span><div><h2 id="pe-academic">Academic information</h2><p>All fields are optional. University and department are used for search.</p></div>
              <Visibility group="basic" privacy={form.academicPrivacy} onChange={setPrivacy} note="Faculty, degree, level, year, semester and graduation. University and department are always shown." /></header>
            <div className="pe-grid">
              <MField id="pe-inst" label="University name" icon="building" error={errors.institution}><input {...text('institution')} list="pe-inst-list" placeholder="University of …" /></MField>
              <MField id="pe-faculty" label="Faculty" icon="building" error={errors['academic.faculty']}><input {...acad('faculty')} placeholder="Faculty of Science and Information Technology" /></MField>
              <MField id="pe-dept" label="Department" icon="book" error={errors.department}><input {...text('department')} placeholder="Computer Science" /></MField>
              <MField id="pe-degree" label="Degree / program" icon="student" error={errors['academic.degree']}><input {...acad('degree')} placeholder="BSc in Software Engineering" /></MField>
              <MField id="pe-level" label="Current academic level" icon="award" error={errors['academic.level']}>
                <select value={form.academic.level} onChange={(e) => setAcad('level', e.target.value)}><option value="">Not specified</option>{Object.entries(ACADEMIC_LEVELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
              </MField>
              <MField id="pe-desig" label="Academic role" icon="award" error={errors.designation} hint={`Account type: ${roleLabel[user.role]}`}><input {...text('designation')} placeholder="Lecturer, MSc student, Research assistant…" /></MField>
              <MField id="pe-ayear" label="Academic year" icon="calendar" error={errors['academic.academicYear']}><input {...acad('academicYear')} placeholder="3rd year or 2026-2027" /></MField>
              <MField id="pe-sem" label="Current semester" icon="calendar" error={errors['academic.semester']}><input {...acad('semester')} placeholder="Fall 2026" /></MField>
              <MField id="pe-grad" label="Expected graduation year" icon="student" error={errors['academic.graduationYear']}><input type="number" inputMode="numeric" min="1950" max={new Date().getFullYear() + 15} {...acad('graduationYear')} placeholder={String(new Date().getFullYear() + 2)} /></MField>
              {user.enrollmentNo && (
                <MField id="pe-sid" label="Student ID" icon="id" hint="Set when you registered and checked against your university. It cannot be changed here.">
                  <input value={user.enrollmentNo} readOnly />
                </MField>
              )}
            </div>
            {user.enrollmentNo && <div className="pe-inline-vis"><Visibility group="studentId" privacy={form.academicPrivacy} onChange={setPrivacy} note="Your student ID is hidden from everyone by default." /></div>}
            <datalist id="pe-inst-list">{(tags.institutions || []).map((i) => <option key={i} value={i} />)}</datalist>
          </section>

          <section className="pe-section" aria-labelledby="pe-research">
            <header><span className="pe-icon"><Icon name="researcher" size={18} /></span><div><h2 id="pe-research">Research information</h2><p>Areas, interests, expertise and skills are always shown, because they are used to match you with collaborators.</p></div></header>
            <p className="muted small">Press Enter after each item.</p>
            <Field label="Research areas" hint="Broad fields, e.g. Machine Learning"><TagInput value={form.domains} onChange={(v) => set('domains', v)} suggestions={tags.domains} placeholder="Add a research area" /></Field>
            <Field label="Research interests" hint="Specific topics you want to work on"><TagInput value={form.interests} onChange={(v) => set('interests', v)} suggestions={tags.interests} placeholder="Add an interest" /></Field>
            <div className="pe-sub-head"><span className="field-label">Research topics</span><Visibility group="topics" privacy={form.academicPrivacy} onChange={setPrivacy} compact /></div>
            <TagInput value={form.researchTopics} onChange={(v) => set('researchTopics', v)} placeholder="Add a topic you are studying, e.g. Federated learning for health data" />
            <Field label="Areas of expertise" hint="Topics you can guide others in"><TagInput value={form.expertise} onChange={(v) => set('expertise', v)} suggestions={tags.expertise} placeholder="Add expertise" /></Field>
            <SkillsEditor skills={form.skills} onChange={(v) => set('skills', v)} suggestions={tags.skills} />
            <RepeatableList list="researchExperience" items={form.researchExperience} onChange={(v) => set('researchExperience', v)} errors={errors} visibility={<Visibility group="experience" privacy={form.academicPrivacy} onChange={setPrivacy} compact />} />
            <RepeatableList list="currentProjects" items={form.currentProjects} onChange={(v) => set('currentProjects', v)} errors={errors} visibility={<Visibility group="projects" privacy={form.academicPrivacy} onChange={setPrivacy} compact />} />
          </section>

          <section className="pe-section" aria-labelledby="pe-achieve">
            <header><span className="pe-icon"><Icon name="award" size={18} /></span><div><h2 id="pe-achieve">Academic achievements</h2><p>Add as many as you like. Each list has its own visibility.</p></div></header>
            <ProfilePublications visibility={<Visibility group="publications" privacy={form.academicPrivacy} onChange={setPrivacy} compact />} />
            {['conferences', 'awards', 'certifications', 'scholarships'].map((k) => (
              <RepeatableList key={k} list={k} items={form[k]} onChange={(v) => set(k, v)} errors={errors} visibility={<Visibility group={k} privacy={form.academicPrivacy} onChange={setPrivacy} compact />} />
            ))}
            <p className="muted small">Research experience is listed once, under Research information.</p>
          </section>

          <section className="pe-section" aria-labelledby="pe-links">
            <header><span className="pe-icon"><Icon name="link" size={18} /></span><div><h2 id="pe-links">Academic links</h2><p>Links open in a new tab on your profile.</p></div>
              <Visibility group="links" privacy={form.academicPrivacy} onChange={setPrivacy} /></header>
            <div className="pe-grid">
              <MField id="pe-scholar" label="Google Scholar profile" icon="link" error={errors.scholarUrl}><input type="url" {...text('scholarUrl')} placeholder="https://scholar.google.com/citations?user=…" /></MField>
              <MField id="pe-orcid" label="ORCID iD" icon="id" error={errors.orcid} hint="The iD or the orcid.org link"><input {...text('orcid')} placeholder="0000-0000-0000-0000" /></MField>
              <MField id="pe-rg" label="ResearchGate profile" icon="link" error={errors.researchgateUrl}><input type="url" {...text('researchgateUrl')} placeholder="https://www.researchgate.net/profile/…" /></MField>
              <MField id="pe-li" label="LinkedIn profile" icon="link" error={errors.linkedinUrl}><input type="url" {...text('linkedinUrl')} placeholder="https://www.linkedin.com/in/…" /></MField>
              <MField id="pe-web" label="Personal academic website" icon="globe" error={errors.website}><input type="url" {...text('website')} placeholder="https://" /></MField>
            </div>
          </section>
          </>
        )}

        {has('account') && (
          <section className="pe-section" aria-labelledby="pe-account">
            <header><span className="pe-icon"><Icon name="lock" size={18} /></span><div><h2 id="pe-account">Account information</h2><p>Details of your sign-in account.</p></div></header>
            <div className="pe-grid">
              <MField id="pe-email" label="Sign-in email" icon="mail" hint="Your sign-in email proves your university and role, so it cannot be changed here. Ask an administrator if it must change.">
                <input value={user.email} readOnly />
              </MField>
              <div className="pe-facts">
                <p><span>Account type</span><strong>{roleLabel[user.role]}{user.isSystemAdmin ? ' (System Administrator)' : ''}</strong></p>
                <p><span>Status</span><strong className="ok-text">Active</strong></p>
                <p><span>Member since</span><strong>{fmtDate(user.createdAt)}</strong></p>
                <p><span>Last sign-in</span><strong>{fmtDate(user.lastLogin)}</strong></p>
                <p><span>Two-factor sign-in</span><strong>{user.twoFactorEnabled ? 'On' : 'Off'} · <a href="#/settings/security">Security settings</a></strong></p>
              </div>
            </div>
          </section>
        )}
      </div>

      <aside className={`pe-preview ${showPreview ? 'open' : ''}`} aria-label="Profile preview">
        <button type="button" className="btn ghost small pe-preview-toggle" onClick={() => setShowPreview(!showPreview)} aria-expanded={showPreview}><Icon name="eye" size={15} />{showPreview ? 'Hide preview' : 'Preview my profile'}</button>
        <div className="pe-card">
          <p className="pe-card-label">Preview: how others see you{dirty ? ' (unsaved)' : ''}</p>
          <div className="pe-card-head">
            <Avatar user={{ ...user, name: form.name || user.name }} size={56} />
            <div><strong>{form.name || 'Your name'}</strong><span className={`badge role-${user.role}`}>{roleLabel[user.role]}</span></div>
          </div>
          {form.headline && <p className="pe-card-headline">{form.headline}</p>}
          <p className="muted small">{[form.designation, form.department, form.institution].filter(Boolean).join(', ') || 'Add your university and department'}</p>
          {(form.academic.degree || form.academic.level) && form.academicPrivacy.basic !== 'private' && <p className="small">{[form.academic.degree, ACADEMIC_LEVELS[form.academic.level]].filter(Boolean).join(', ')}</p>}
          {form.bio && <p className="pe-card-bio">{form.bio}</p>}
          {[...form.domains, ...form.interests].length > 0 && <div className="chips">{[...form.domains, ...form.interests].slice(0, 6).map((t) => <span className="chip quiet" key={t}>{t}</span>)}</div>}
          {has('academic') && (
            <ul className="pe-card-vis" aria-label="Who can see your academic information">
              {Object.keys(GROUP_LABEL).filter((g) => g !== 'studentId' || user.enrollmentNo).map((g) => <li key={g}><span>{GROUP_LABEL[g]}</span><small className={`vis-${form.academicPrivacy[g]}`}>{VIS_LABEL[form.academicPrivacy[g]]}</small></li>)}
            </ul>
          )}
          <p className="muted small pe-card-contact"><Icon name={form.showContact ? 'eye' : 'eyeOff'} size={13} />{form.showContact ? `${form.emails.filter((c) => c.value).length + form.phones.filter((c) => c.value).length} contact detail(s) visible` : 'Contact details hidden'}</p>
        </div>
      </aside>

      <div className={`pe-savebar ${dirty || saving || justSaved ? 'show' : ''}`} role="region" aria-label="Save changes">
        <span className="pe-status" aria-live="polite">
          {saving ? <><span className="spinner" aria-hidden="true" />Saving…</> : justSaved && !dirty ? <><Icon name="check" size={15} />All changes saved</> : dirty ? 'You have unsaved changes' : ''}
        </span>
        <button type="button" className="btn ghost" onClick={cancel} disabled={!dirty || saving}>Cancel</button>
        <button className="btn primary" disabled={!dirty || saving}>{saving ? <><span className="spinner light" aria-hidden="true" />Saving…</> : 'Save changes'}</button>
      </div>
      {cropOpen && <AvatarCropper onClose={() => setCropOpen(false)} onSaved={(u) => { setUser(u); setCropOpen(false); toast('Profile photo updated'); }} />}
    </form>
  );
}

function ContactList({ title, items, labels, onChange, type = 'text', multiline, errors = {}, field }) {
  const update = (i, k, v) => onChange(items.map((it, j) => (j === i ? { ...it, [k]: v } : it)));
  return (
    <div className="contact-list">
      <h4>{title}</h4>
      {items.map((it, i) => (
        <div className="contact-row" key={i}>
          <select value={it.label} onChange={(e) => update(i, 'label', e.target.value)} aria-label="Label">
            {[...new Set([...labels, it.label].filter(Boolean))].map((l) => <option key={l}>{l}</option>)}
          </select>
          {multiline
            ? <textarea rows={2} value={it.value} onChange={(e) => update(i, 'value', e.target.value)} />
            : <input type={type} value={it.value} onChange={(e) => update(i, 'value', e.target.value)} aria-invalid={!!errors[`${field}.${i}`]} aria-label={`${title} ${i + 1}`} />}
          <button type="button" className="icon-btn" onClick={() => onChange(items.filter((_, j) => j !== i))} aria-label="Remove"><Icon name="trash" size={16} /></button>
          {errors[`${field}.${i}`] && <span className="field-error contact-error"><Icon name="alert" size={13} />{errors[`${field}.${i}`]}</span>}
        </div>
      ))}
      <button type="button" className="btn ghost small" onClick={() => onChange([...items, { label: labels[0], value: '' }])}><Icon name="plus" size={15} />Add</button>
    </div>
  );
}

function SkillsEditor({ skills, onChange, suggestions = [] }) {
  const [name, setName] = useState('');
  const [level, setLevel] = useState('intermediate');
  const add = () => {
    if (!name.trim() || skills.some((s) => s.name.toLowerCase() === name.trim().toLowerCase())) return;
    onChange([...skills, { name: name.trim(), level }]);
    setName('');
  };
  return (
    <div className="field">
      <span className="field-label">Research skills</span>
      <div className="skill-list">
        {skills.map((s, i) => (
          <div className="skill" key={s.name}>
            <strong>{s.name}</strong>
            <select value={s.level} onChange={(e) => onChange(skills.map((x, j) => (j === i ? { ...x, level: e.target.value } : x)))} aria-label={`${s.name} level`}>
              <option value="beginner">Beginner</option><option value="intermediate">Intermediate</option><option value="expert">Expert</option>
            </select>
            <button type="button" className="icon-btn" onClick={() => onChange(skills.filter((_, j) => j !== i))} aria-label={`Remove ${s.name}`}><Icon name="x" size={14} /></button>
          </div>
        ))}
      </div>
      <div className="inline-add">
        <input list="skill-sugg" value={name} onChange={(e) => setName(e.target.value)} placeholder="Python, SPSS, Survey design…" onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), add())} />
        <select value={level} onChange={(e) => setLevel(e.target.value)}><option value="beginner">Beginner</option><option value="intermediate">Intermediate</option><option value="expert">Expert</option></select>
        <button type="button" className="btn" onClick={add}>Add skill</button>
        <datalist id="skill-sugg">{suggestions.map((s) => <option key={s} value={s} />)}</datalist>
      </div>
    </div>
  );
}

// Visibility selector for one profile section
function Visibility({ group, privacy, onChange, note, compact }) {
  const value = privacy?.[group] || DEFAULT_PRIVACY[group];
  const id = `vis-${group}`;
  return (
    <span className={`vis-control ${compact ? 'compact' : ''} vis-${value}`} title={note}>
      <Icon name={value === 'private' ? 'lock' : value === 'connections' ? 'users' : 'globe'} size={14} />
      <label htmlFor={id} className="sr-only">Who can see {GROUP_LABEL[group]}</label>
      <select id={id} value={value} onChange={(e) => onChange(group, e.target.value)}>
        {Object.entries(VIS_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
      </select>
    </span>
  );
}

// Repeatable list editor (experience, projects, conferences, awards, certifications, scholarships)
function RepeatableList({ list, items, onChange, errors, visibility }) {
  const def = ACADEMIC_LISTS[list];
  const update = (i, k, v) => onChange(items.map((it, j) => (j === i ? { ...it, [k]: v } : it)));
  const move = (i, d) => { const n = [...items]; [n[i], n[i + d]] = [n[i + d], n[i]]; onChange(n); };
  const add = () => {
    onChange([...items, {}]);
    requestAnimationFrame(() => document.getElementById(`${list}-${items.length}-title`)?.focus());
  };
  return (
    <div className="rep-list" aria-labelledby={`${list}-h`}>
      <div className="pe-sub-head"><h3 id={`${list}-h`}>{def.title}{items.length > 0 && <small className="muted"> ({items.length})</small>}</h3>{visibility}</div>
      {!items.length && <p className="muted small rep-empty">{def.empty}</p>}
      {items.map((it, i) => (
        <fieldset className="rep-item" key={i}>
          <legend className="sr-only">{def.title} {i + 1}</legend>
          <div className="rep-grid">
            {def.fields.map(([k, label, type, o = {}]) => {
              const id = `${list}-${i}-${k}`;
              const err = errors[`${list}.${i}.${k}`];
              if (type === 'check') return (
                <label key={k} className="toggle-inline rep-check"><input type="checkbox" className="switch" checked={!!it[k]} onChange={(e) => update(i, k, e.target.checked)} /><span>{label}</span></label>
              );
              if (type === 'year' && k === 'endYear' && it.current) return <div key={k} className="mf"><span className="mf-label">{label}</span><p className="muted small rep-now">Present</p></div>;
              const input = type === 'textarea' ? <textarea rows={2} value={it[k] || ''} maxLength={o.max} onChange={(e) => update(i, k, e.target.value)} />
                : type === 'select' ? <select value={it[k] || ''} onChange={(e) => update(i, k, e.target.value)}><option value="">Not specified</option>{Object.entries(o.options).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
                : <input type={type === 'year' ? 'number' : type === 'url' ? 'url' : 'text'} inputMode={type === 'year' ? 'numeric' : undefined} value={it[k] ?? ''} placeholder={o.placeholder || (type === 'url' ? 'https://' : type === 'year' ? 'YYYY' : '')} onChange={(e) => update(i, k, e.target.value)} />;
              return <div key={k} className={type === 'textarea' ? 'rep-wide' : type === 'year' ? 'rep-year' : ''}><MField id={id} label={label} required={o.required} error={err}>{input}</MField></div>;
            })}
          </div>
          <div className="rep-actions">
            <button type="button" className="icon-btn" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move ${it.title || 'item'} up`} title="Move up"><Icon name="up" size={15} /></button>
            <button type="button" className="icon-btn" disabled={i === items.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${it.title || 'item'} down`} title="Move down"><Icon name="down" size={15} /></button>
            <button type="button" className="icon-btn danger-text" onClick={() => onChange(items.filter((_, j) => j !== i))} aria-label={`Remove ${it.title || 'item'}`} title="Remove"><Icon name="trash" size={15} /></button>
          </div>
        </fieldset>
      ))}
      <button type="button" className="btn ghost small" onClick={add}><Icon name="plus" size={15} />{def.add}</button>
    </div>
  );
}

// Publications are managed in the Publications page and only listed here
const PUB_TYPE = { journal: 'Journal article', conference: 'Conference paper', 'book-chapter': 'Book chapter', thesis: 'Thesis', preprint: 'Preprint', other: 'Other' };

function ProfilePublications({ visibility }) {
  const [data, reload] = useLoad(() => api('/publications'));
  const [adding, setAdding] = useState(false);
  const [f, setF] = useState({ title: '', type: 'journal', status: 'published', venue: '', year: '', doi: '' });
  const [busy, setBusy] = useState(false);
  const add = async () => {
    if (f.title.trim().length < 3) return toast('Write the publication title.', 'warn');
    if (f.year && !(Number(f.year) >= 1950 && Number(f.year) <= new Date().getFullYear() + 1)) return toast('Enter a valid publication year.', 'warn');
    setBusy(true);
    try {
      await api('/publications', { method: 'POST', body: { ...f, year: f.year ? Number(f.year) : undefined } });
      toast('Publication added');
      setF({ title: '', type: 'journal', status: 'published', venue: '', year: '', doi: '' });
      setAdding(false);
      reload();
    } catch (e) { toastError(e); } finally { setBusy(false); }
  };
  const pubs = data?.publications || [];
  return (
    <div className="rep-list">
      <div className="pe-sub-head"><h3>Publications{pubs.length > 0 && <small className="muted"> ({pubs.length})</small>}</h3>{visibility}</div>
      <p className="muted small">Saved straight to your Publications tracker. Drafts are never shown on your profile. <a href="#/publications">Manage publications</a></p>
      {pubs.length > 0 && (
        <ul className="pub-mini">
          {pubs.slice(0, 8).map((p) => <li key={p._id}><strong>{p.title}</strong><small className="muted">{[PUB_TYPE[p.type], p.venue, p.year, p.status === 'draft' ? 'draft, not shown' : ''].filter(Boolean).join(', ')}</small></li>)}
          {pubs.length > 8 && <li className="muted small">and {pubs.length - 8} more</li>}
        </ul>
      )}
      {adding ? (
        <div className="rep-item">
          <div className="rep-grid">
            <div className="rep-wide"><MField id="pub-q-title" label="Title" required><input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></MField></div>
            <MField id="pub-q-type" label="Type"><select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>{Object.entries(PUB_TYPE).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></MField>
            <MField id="pub-q-status" label="Status"><select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}><option value="published">Published</option><option value="accepted">Accepted</option><option value="under-review">Under review</option><option value="draft">Draft</option></select></MField>
            <MField id="pub-q-venue" label="Journal or conference"><input value={f.venue} onChange={(e) => setF({ ...f, venue: e.target.value })} /></MField>
            <div className="rep-year"><MField id="pub-q-year" label="Year"><input type="number" value={f.year} onChange={(e) => setF({ ...f, year: e.target.value })} placeholder="YYYY" /></MField></div>
            <MField id="pub-q-doi" label="DOI"><input value={f.doi} onChange={(e) => setF({ ...f, doi: e.target.value })} placeholder="10.xxxx/…" /></MField>
          </div>
          <div className="btn-row end"><button type="button" className="btn ghost small" onClick={() => setAdding(false)}>Cancel</button><button type="button" className="btn primary small" disabled={busy} onClick={add}>{busy ? 'Adding…' : 'Add publication'}</button></div>
        </div>
      ) : <button type="button" className="btn ghost small" onClick={() => setAdding(true)}><Icon name="plus" size={15} />Add publication</button>}
    </div>
  );
}

// Read-only academic sections; the API already removed what the viewer may not see
export function AcademicView({ u }) {
  const a = u.academic || {};
  const basic = [['Faculty', a.faculty], ['Degree / program', a.degree], ['Academic level', ACADEMIC_LEVELS[a.level]], ['Academic year', a.academicYear], ['Semester', a.semester], ['Expected graduation', a.graduationYear], ['Student ID', u.enrollmentNo]].filter(([, v]) => v);
  const links = [['Google Scholar', u.scholarUrl], ['ORCID', u.orcid && `https://orcid.org/${u.orcid}`], ['ResearchGate', u.researchgateUrl], ['LinkedIn', u.linkedinUrl], ['Website', u.website]].filter(([, v]) => v);
  const years = (it) => it.startYear ? `${it.startYear}–${it.current ? 'present' : it.endYear || ''}` : it.year || '';
  const lists = [
    ['Research experience', u.researchExperience, (it) => [it.organization, years(it)]],
    ['Current projects', u.currentProjects, (it) => [it.role, PROJECT_STATUS[it.status]]],
    ['Conferences', u.conferences, (it) => [CONF_ROLES[it.role], it.location, it.year]],
    ['Awards', u.awards, (it) => [it.issuer, it.year]],
    ['Certifications', u.certifications, (it) => [it.issuer, it.year]],
    ['Scholarships', u.scholarships, (it) => [it.provider, it.year]],
  ].filter(([, items]) => items?.length);
  if (!basic.length && !links.length && !lists.length && !u.researchTopics?.length && !u.publications?.length) return null;
  return (
    <div className="academic-view">
      {basic.length > 0 && <dl className="facts">{basic.map(([k, v]) => <React.Fragment key={k}><dt>{k}</dt><dd>{v}</dd></React.Fragment>)}</dl>}
      {u.researchTopics?.length > 0 && <dl className="facts"><dt>Research topics</dt><dd className="chips">{u.researchTopics.map((t) => <span className="chip quiet" key={t}>{t}</span>)}</dd></dl>}
      {lists.map(([title, items, meta]) => (
        <section key={title} className="av-list"><h4>{title}</h4>
          <ul>{items.map((it, i) => (
            <li key={i}><strong>{it.url ? <a href={it.url} target="_blank" rel="noreferrer">{it.title}</a> : it.title}</strong>
              {meta(it).filter(Boolean).length > 0 && <small className="muted">{meta(it).filter(Boolean).join(', ')}</small>}
              {it.description && <p>{it.description}</p>}</li>
          ))}</ul>
        </section>
      ))}
      {u.publications?.length > 0 && (
        <section className="av-list"><h4>Publications</h4>
          <ul>{u.publications.map((p) => (
            <li key={p._id}><strong>{p.url || p.doi ? <a href={p.url || `https://doi.org/${p.doi}`} target="_blank" rel="noreferrer">{p.title}</a> : p.title}</strong>
              <small className="muted">{[PUB_TYPE[p.type], p.venue, p.year, p.status !== 'published' ? p.status.replace('-', ' ') : ''].filter(Boolean).join(', ')}</small></li>
          ))}</ul>
        </section>
      )}
      {links.length > 0 && <div className="btn-row av-links">{links.map(([k, v]) => <a key={k} className="btn ghost small" href={v} target="_blank" rel="noreferrer"><Icon name="link" size={14} />{k}</a>)}</div>}
    </div>
  );
}

// Profile photo upload with crop
const RATIOS = [['Square 1:1', 1], ['Portrait 4:5', 0.8], ['Portrait 3:4', 0.75], ['Wide 16:9', 16 / 9]];

export function AvatarCropper({ onClose, onSaved }) {
  const [img, setImg] = useState(null);
  const [ratio, setRatio] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const [saving, setSaving] = useState(false);
  const drag = useRef(null);

  const VW = ratio >= 1 ? 340 : Math.round(360 * ratio);
  const VH = Math.round(VW / ratio);
  const base = img ? Math.max(VW / img.naturalWidth, VH / img.naturalHeight) : 1;
  const scale = base * zoom;
  const clamp = (p, s = scale) => ({
    x: Math.min(0, Math.max(VW - img.naturalWidth * s, p.x)),
    y: Math.min(0, Math.max(VH - img.naturalHeight * s, p.y)),
  });

  useEffect(() => {
    if (!img) return;
    setZoom(1);
    setPos({ x: (VW - img.naturalWidth * base) / 2, y: (VH - img.naturalHeight * base) / 2 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [img, ratio]);

  const pickFile = (file) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) return toast('Choose an image file', 'error');
    if (file.size > 15 * 1024 * 1024) return toast('Image must be under 15 MB', 'error');
    const image = new Image();
    image.onload = () => setImg(image);
    image.onerror = () => toast('This image format cannot be opened. Try JPG or PNG.', 'error');
    image.src = URL.createObjectURL(file);
  };

  const changeZoom = (z) => {
    const cx = (VW / 2 - pos.x) / scale, cy = (VH / 2 - pos.y) / scale;
    const s = base * z;
    setZoom(z);
    setPos(clamp({ x: VW / 2 - cx * s, y: VH / 2 - cy * s }, s));
  };

  const save = async () => {
    const outW = ratio >= 1 ? 720 : Math.round(720 * ratio);
    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = Math.round(outW / ratio);
    canvas.getContext('2d').drawImage(img, -pos.x / scale, -pos.y / scale, VW / scale, VH / scale, 0, 0, canvas.width, canvas.height);
    setSaving(true);
    try {
      onSaved(await api('/profile/avatar', { method: 'PUT', body: { image: canvas.toDataURL('image/jpeg', 0.86), ratio } }));
    } catch (e) {
      toastError(e);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title="Profile photo" onClose={onClose}>
      <div className="ratio-picker" role="radiogroup" aria-label="Photo ratio">
        {RATIOS.map(([label, r]) => (
          <button key={label} role="radio" aria-checked={ratio === r} className={ratio === r ? 'active' : ''} onClick={() => setRatio(r)}>
            <span className="ratio-shape" style={{ aspectRatio: r }} />{label}
          </button>
        ))}
      </div>

      {!img ? (
        <label className="dropzone" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); pickFile(e.dataTransfer.files[0]); }}>
          <Icon name="upload" size={26} />
          <strong>Choose a photo</strong>
          <span>or drag it here. JPG, PNG or WebP.</span>
          <input type="file" accept="image/*" hidden onChange={(e) => pickFile(e.target.files[0])} />
        </label>
      ) : (
        <>
          <div
            className="crop-window"
            style={{ width: VW, height: VH }}
            onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, start: pos }; }}
            onPointerMove={(e) => drag.current && setPos(clamp({ x: drag.current.start.x + e.clientX - drag.current.x, y: drag.current.start.y + e.clientY - drag.current.y }))}
            onPointerUp={() => (drag.current = null)}
            onWheel={(e) => changeZoom(Math.min(4, Math.max(1, zoom - e.deltaY * 0.001)))}
          >
            <img src={img.src} alt="" draggable={false} style={{ left: pos.x, top: pos.y, width: img.naturalWidth * scale, height: img.naturalHeight * scale }} />
          </div>
          <p className="muted center">Drag to position. Use the slider to zoom.</p>
          <input type="range" min="1" max="4" step="0.01" value={zoom} onChange={(e) => changeZoom(Number(e.target.value))} aria-label="Zoom" className="zoom" />
          <div className="btn-row end">
            <label className="btn ghost">Choose another<input type="file" accept="image/*" hidden onChange={(e) => pickFile(e.target.files[0])} /></label>
            <button className="btn primary" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save photo'}</button>
          </div>
        </>
      )}
    </Modal>
  );
}

export function PersonModal({ id, onClose }) {
  const [u, , , setU] = useLoad(() => api(`/users/${id}`), [id]);
  const toggleSave = async () => {
    try {
      const r = await api(`/people/${id}/save`, { method: 'POST' });
      setU({ ...u, isSaved: r.saved });
      toast(r.saved ? 'Saved to your collaborators' : 'Removed from saved');
    } catch (e) { toastError(e); }
  };
  return (
    <Modal title="Member profile" onClose={onClose} wide>
      {!u ? <div className="page-loading">Loading…</div> : (
        <div className="person-detail">
          <div className="person-detail-head">
            {u.avatar ? <img className="photo" src={u.avatar} style={{ aspectRatio: u.avatarRatio || 1 }} alt="" /> : <Avatar user={u} size={96} square />}
            <div>
              <span className={`badge role-${u.role}`}>{roleLabel[u.role]}</span>
              <h2>{u.name}</h2>
              {u.headline && <p className="lead">{u.headline}</p>}
              <p className="muted">{[u.designation, u.department, u.institution].filter(Boolean).join(', ')}</p>
              <div className="btn-row">
                <ConnectButton userId={id} name={u.name} connection={u.connection} blocked={u.requestsBlocked} onChange={(connection) => setU({ ...u, connection, requestsBlocked: null })} />
                {u.connection?.state === 'connected' && <MessageButton userId={id} className="btn small" />}
                <DirectEmailButton userId={id} />
                <button className={`btn small ${u.isSaved ? 'primary' : ''}`} onClick={toggleSave} aria-pressed={u.isSaved}><Icon name="bookmark" size={14} />{u.isSaved ? 'Saved' : 'Save'}</button>
              </div>
            </div>
          </div>
          {u.limited && <p className="info-note"><Icon name="lock" size={15} />{u.name} shares the full profile only with connections.</p>}
          {u.bio && <p className="bio">{u.bio}</p>}
          <dl className="facts">
            {[['Research areas', u.domains], ['Interests', u.interests], ['Expertise', u.expertise]].map(([k, v]) => v?.length > 0 && (
              <React.Fragment key={k}><dt>{k}</dt><dd className="chips">{v.map((t) => <span className="chip quiet" key={t}>{t}</span>)}</dd></React.Fragment>
            ))}
            {u.skills?.length > 0 && <><dt>Skills</dt><dd className="chips">{u.skills.map((s) => <span className="chip quiet" key={s.name}>{s.name} <small>{s.level}</small></span>)}</dd></>}
          </dl>
          {!u.limited && <AcademicView u={u} />}
          {u.showContact && (u.emails.length + u.phones.length + u.addresses.length > 0) && (
            <div className="contact-view">
              <h4>Contact</h4>
              {u.emails.map((c, i) => <p key={`e${i}`}><span>{c.label}</span><a href={`mailto:${c.value}`}>{c.value}</a></p>)}
              {u.phones.map((c, i) => <p key={`p${i}`}><span>{c.label}</span><a href={`tel:${c.value}`}>{c.value}</a></p>)}
              {u.addresses.map((c, i) => <p key={`a${i}`}><span>{c.label}</span>{c.value}</p>)}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

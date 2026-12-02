import express from 'express';
import { ACADEMIC_GROUPS, ACADEMIC_LEVELS, CONFERENCE_ROLES, Publication, User, VISIBILITY } from '../models.js';
import { norm, profileCompleteness } from '../lib/textAnalysis.js';
import { wrap } from '../lib/http.js';
import { connectionState, requestBlocked } from './connections.js';

const router = express.Router();

export const PUBLIC_FIELDS =
  'name role avatar avatarRatio headline bio designation department institution website orcid scholarUrl ' +
  'skills interests expertise domains showContact emails phones addresses createdAt academicPrivacy';
const DETAIL_FIELDS = `${PUBLIC_FIELDS} academic researchTopics researchExperience currentProjects conferences awards certifications scholarships researchgateUrl linkedinUrl enrollmentNo`;

const cleanList = (list) => [...new Map((Array.isArray(list) ? list : []).map((x) => String(x).trim()).filter(Boolean).map((x) => [norm(x), x])).values()].slice(0, 30);
const cleanContacts = (list) =>
  (Array.isArray(list) ? list : [])
    .map((c) => ({ label: String(c.label || '').trim().slice(0, 40), value: String(c.value || '').trim().slice(0, 300) }))
    .filter((c) => c.value)
    .slice(0, 10);

// Removes private contact details and the academic sections this viewer may not see
export const publicView = (u, relation = 'other') => {
  const obj = u.toJSON ? u.toJSON() : u;
  if (!obj.showContact) Object.assign(obj, { emails: [], phones: [], addresses: [] });
  return filterAcademic(obj, obj.academicPrivacy, relation);
};

router.get('/profile', (req, res) => res.json({ user: req.user, completeness: profileCompleteness(req.user) }));

// Returns { error, fields } so the form can show messages next to each field
const URL_RX = /^https?:\/\/[^\s.]+\.[^\s]{2,}$/i;
const ORCID_RX = /^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/;
export const EMAIL_FMT = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_FMT = /^[+()\d][\d\s()+-]{5,24}$/;
const LIMITS = { headline: 120, designation: 100, department: 120, institution: 150, website: 200, orcid: 19, scholarUrl: 200, bio: 2000 };
function validateProfile(b) {
  const f = {};
  if (b.name !== undefined) {
    const n = String(b.name).trim();
    if (n.length < 2) f.name = 'Enter your full name (at least 2 characters).';
    else if (n.length > 80) f.name = 'Use at most 80 characters.';
  }
  for (const [k, max] of Object.entries(LIMITS)) if (b[k] !== undefined && String(b[k]).length > max) f[k] = `Use at most ${max} characters.`;
  for (const k of ['website', 'scholarUrl']) if (b[k] && !f[k] && !URL_RX.test(String(b[k]).trim())) f[k] = 'Enter a full web address starting with https://';
  if (b.orcid && !f.orcid && !ORCID_RX.test(String(b.orcid).trim())) f.orcid = 'An ORCID iD looks like 0000-0002-1825-0097.';
  (Array.isArray(b.emails) ? b.emails : []).forEach((c, i) => { if (c?.value && !EMAIL_FMT.test(String(c.value).trim())) f[`emails.${i}`] = 'Enter a valid email address.'; });
  (Array.isArray(b.phones) ? b.phones : []).forEach((c, i) => { if (c?.value && !PHONE_FMT.test(String(c.value).trim())) f[`phones.${i}`] = 'Use digits, spaces, + ( ) and -.'; });
  Object.assign(f, validateAcademic(b));
  return f;
}

// Academic information: all optional. List items are validated one by one and errors use
// "<list>.<index>.<field>" keys.
const THIS_YEAR = () => new Date().getFullYear();
const ACADEMIC_TEXT = { faculty: 120, degree: 150, academicYear: 40, semester: 40 };
const LINK_HOSTS = { scholarUrl: /(^|\.)scholar\.google\./i, researchgateUrl: /(^|\.)researchgate\.net$/i, linkedinUrl: /(^|\.)linkedin\.com$/i };
const LINK_NAMES = { scholarUrl: 'Google Scholar', researchgateUrl: 'ResearchGate', linkedinUrl: 'LinkedIn' };
// [type, max length or range, required]
const LISTS = {
  researchExperience: { max: 20, fields: { title: ['text', 150, true], organization: ['text', 150], startYear: ['year'], endYear: ['year'], current: ['bool'], description: ['text', 1000] } },
  currentProjects: { max: 20, fields: { title: ['text', 150, true], role: ['text', 80], status: ['enum', ['planning', 'ongoing', 'paused']], url: ['url'], description: ['text', 1000] } },
  conferences: { max: 30, fields: { title: ['text', 200, true], role: ['enum', CONFERENCE_ROLES], location: ['text', 120], year: ['year'], url: ['url'] } },
  awards: { max: 30, fields: { title: ['text', 150, true], issuer: ['text', 150], year: ['year'], description: ['text', 500] } },
  certifications: { max: 30, fields: { title: ['text', 150, true], issuer: ['text', 150], year: ['year'], url: ['url'] } },
  scholarships: { max: 30, fields: { title: ['text', 150, true], provider: ['text', 150], year: ['year'], description: ['text', 500] } },
};
const hostOf = (v) => { try { return new URL(String(v).trim()).hostname; } catch { return ''; } };
const yearOk = (y, max = THIS_YEAR() + 10) => Number.isInteger(Number(y)) && Number(y) >= 1950 && Number(y) <= max;
export const orcidId = (v) => String(v || '').trim().replace(/^https?:\/\/(www\.)?orcid\.org\//i, '').replace(/\/$/, '');

function validateAcademic(b) {
  const f = {};
  const a = b.academic && typeof b.academic === 'object' ? b.academic : null;
  if (a) {
    for (const [k, max] of Object.entries(ACADEMIC_TEXT)) if (a[k] && String(a[k]).length > max) f[`academic.${k}`] = `Use at most ${max} characters.`;
    if (a.level && !ACADEMIC_LEVELS.includes(a.level)) f['academic.level'] = 'Choose a level from the list.';
    if (a.graduationYear !== undefined && a.graduationYear !== null && a.graduationYear !== '' && !yearOk(a.graduationYear, THIS_YEAR() + 15)) f['academic.graduationYear'] = `Enter a year between 1950 and ${THIS_YEAR() + 15}.`;
  }
  for (const k of ['researchgateUrl', 'linkedinUrl']) {
    if (b[k] === undefined || !String(b[k]).trim()) continue;
    if (String(b[k]).length > 200) f[k] = 'Use at most 200 characters.';
    else if (!URL_RX.test(String(b[k]).trim())) f[k] = 'Enter a full web address starting with https://';
  }
  for (const k of Object.keys(LINK_HOSTS)) {
    if (f[k] || !b[k] || !String(b[k]).trim() || !URL_RX.test(String(b[k]).trim())) continue;
    if (!LINK_HOSTS[k].test(hostOf(b[k]))) f[k] = `This does not look like a ${LINK_NAMES[k]} address.`;
  }
  for (const [list, def] of Object.entries(LISTS)) {
    if (b[list] === undefined) continue;
    if (!Array.isArray(b[list])) { f[list] = 'Send a list.'; continue; }
    if (b[list].length > def.max) { f[list] = `Add at most ${def.max} items.`; continue; }
    b[list].forEach((item, i) => {
      for (const [k, [type, opt, required]] of Object.entries(def.fields)) {
        const v = item?.[k];
        const key = `${list}.${i}.${k}`;
        const empty = v === undefined || v === null || String(v).trim() === '';
        if (empty) { if (required) f[key] = 'This is required.'; continue; }
        if (type === 'text' && String(v).length > opt) f[key] = `Use at most ${opt} characters.`;
        if (type === 'year' && !yearOk(v)) f[key] = `Enter a year between 1950 and ${THIS_YEAR() + 10}.`;
        if (type === 'url' && (String(v).length > 300 || !URL_RX.test(String(v).trim()))) f[key] = 'Enter a full web address starting with https://';
        if (type === 'enum' && !opt.includes(v)) f[key] = 'Choose an option from the list.';
      }
      const it = item || {};
      if (!f[`${list}.${i}.endYear`] && it.startYear && it.endYear && Number(it.endYear) < Number(it.startYear)) f[`${list}.${i}.endYear`] = 'The end year is before the start year.';
    });
  }
  if (b.academicPrivacy && typeof b.academicPrivacy === 'object') {
    for (const [k, v] of Object.entries(b.academicPrivacy)) if (!ACADEMIC_GROUPS.includes(k) || !VISIBILITY.includes(v)) f[`academicPrivacy.${k}`] = 'Unknown visibility setting.';
  }
  return f;
}

function cleanItems(list, def) {
  return list.slice(0, def.max).map((item) => {
    const out = {};
    for (const [k, [type]] of Object.entries(def.fields)) {
      const v = item?.[k];
      if (v === undefined || v === null || String(v).trim() === '') continue;
      out[k] = type === 'year' ? Number(v) : type === 'bool' ? !!v : String(v).trim();
    }
    if (out.current) delete out.endYear;
    return out;
  });
}

function applyAcademic(u, b) {
  if (b.academic && typeof b.academic === 'object') {
    const a = b.academic;
    for (const k of Object.keys(ACADEMIC_TEXT)) if (a[k] !== undefined) u.set(`academic.${k}`, String(a[k] || '').trim() || undefined);
    if (a.level !== undefined) u.set('academic.level', a.level || undefined);
    if (a.graduationYear !== undefined) u.set('academic.graduationYear', a.graduationYear === '' || a.graduationYear === null ? undefined : Number(a.graduationYear));
  }
  if (b.researchTopics !== undefined) u.researchTopics = cleanList(b.researchTopics);
  for (const [list, def] of Object.entries(LISTS)) if (Array.isArray(b[list])) u[list] = cleanItems(b[list], def);
  for (const k of ['researchgateUrl', 'linkedinUrl']) if (b[k] !== undefined) u[k] = String(b[k] || '').trim() || undefined;
  if (b.academicPrivacy && typeof b.academicPrivacy === 'object') for (const [k, v] of Object.entries(b.academicPrivacy)) u.set(`academicPrivacy.${k}`, v);
}

// relation: self | connected | other
const ACADEMIC_FIELDS_BY_GROUP = {
  basic: ['academic'],
  studentId: ['enrollmentNo'],
  topics: ['researchTopics'],
  experience: ['researchExperience'],
  projects: ['currentProjects'],
  conferences: ['conferences'],
  awards: ['awards'],
  certifications: ['certifications'],
  scholarships: ['scholarships'],
  links: ['website', 'scholarUrl', 'orcid', 'researchgateUrl', 'linkedinUrl'],
};
export function canSeeGroup(privacy, group, relation) {
  const v = privacy?.[group] || (group === 'studentId' ? 'private' : 'everyone');
  return relation === 'self' || v === 'everyone' || (v === 'connections' && relation === 'connected');
}
function filterAcademic(view, privacy, relation) {
  for (const [group, fields] of Object.entries(ACADEMIC_FIELDS_BY_GROUP)) if (!canSeeGroup(privacy, group, relation)) fields.forEach((k) => delete view[k]);
  if (relation !== 'self') delete view.academicPrivacy;
  return view;
}

router.put('/profile', wrap(async (req, res) => {
  const b = req.body;
  const u = req.user;
  if (b.orcid !== undefined && b.orcid !== null) b.orcid = orcidId(b.orcid);
  const fields = validateProfile(b);
  if (Object.keys(fields).length) return res.status(400).json({ error: 'Some fields need attention.', fields });
  if (b.name !== undefined) u.name = String(b.name).trim();
  for (const f of Object.keys(LIMITS)) if (b[f] !== undefined) u[f] = String(b[f]).trim();
  if (b.showContact !== undefined) u.showContact = !!b.showContact;
  for (const f of ['emails', 'phones', 'addresses']) if (b[f] !== undefined) u[f] = cleanContacts(b[f]);

  for (const f of ['interests', 'expertise', 'domains']) if (b[f] !== undefined) u[f] = cleanList(b[f]);
  applyAcademic(u, b);
  if (b.skills !== undefined)
    u.skills = (Array.isArray(b.skills) ? b.skills : [])
      .filter((s) => s?.name?.trim())
      .map((s) => ({ name: s.name.trim(), level: ['beginner', 'intermediate', 'expert'].includes(s.level) ? s.level : 'intermediate' }))
      .slice(0, 30);

  await u.save();
  res.json({ user: u, completeness: profileCompleteness(u) });
}));

// The browser sends an already cropped and compressed image
router.put('/profile/avatar', wrap(async (req, res) => {
  const { image, ratio } = req.body;
  if (!/^data:image\/(jpeg|png|webp);base64,/.test(image || '')) return res.status(400).json({ error: 'Upload a JPG, PNG or WebP image.' });
  if (image.length > 1_500_000) return res.status(400).json({ error: 'Image is too large. Try a smaller crop.' });
  req.user.avatar = image;
  req.user.avatarRatio = Number(ratio) > 0 ? Number(ratio) : 1;
  await req.user.save();
  res.json(req.user);
}));

router.delete('/profile/avatar', wrap(async (req, res) => {
  req.user.avatar = undefined;
  await req.user.save();
  res.json(req.user);
}));

const LIMITED_FIELDS = ['_id', 'name', 'role', 'avatar', 'avatarRatio', 'headline', 'institution', 'department'];

router.get('/users/:id', wrap(async (req, res) => {
  const u = await User.findOne({ _id: req.params.id, status: 'active', role: { $ne: 'admin' } }).select(`${DETAIL_FIELDS} privacy orgKey`);
  if (!u) return res.status(404).json({ error: 'Member not found.' });
  const connection = await connectionState(req.user._id, u._id);
  // "Only my connections": strangers get the name card only
  const limited = u.privacy?.profileVisibility === 'connections' && !['self', 'connected'].includes(connection.state);
  const relation = connection.state === 'self' ? 'self' : connection.state === 'connected' ? 'connected' : 'other';
  const view = publicView(u, relation);
  // published publications are shown when that section is visible
  if (!limited && canSeeGroup(u.academicPrivacy, 'publications', relation)) {
    view.publications = await Publication.find({ owner: u._id, status: { $ne: 'draft' } }).sort({ year: -1, createdAt: -1 }).limit(30)
      .select('title authors type status venue year doi url citations').lean();
  }
  delete view.privacy;
  delete view.orgKey;
  res.json({
    ...(limited ? Object.fromEntries(LIMITED_FIELDS.map((k) => [k, view[k]])) : view),
    limited,
    isSaved: req.user.savedPeople.some((id) => String(id) === String(u._id)),
    connection,
    requestsBlocked: connection.state === 'none' ? await requestBlocked(u, req.user) : null,
  });
}));

export default router;

import express from 'express';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import QRCode from 'qrcode';
import { audit, deleteUserCompletely, FacultyCode, getSettings, PasswordReset, User } from '../models.js';
import { EMAIL_RE, newTotpSecret, requireAuth, secret, signToken, strongPassword, verifyTotp } from '../lib/auth.js';
import { fail, wrap } from '../lib/http.js';
import { checkMail, mailConfigured, mailStatus, recordMailFailure, sendMail } from '../lib/mailer.js';

const router = express.Router();

// Student ID format differs per university; override with ENROLLMENT_PATTERN in .env
const enrollmentRegex = () => new RegExp(process.env.ENROLLMENT_PATTERN || '^[A-Za-z0-9][A-Za-z0-9/-]{3,19}$');

// Email domain classes:
//   academic  .edu, .edu.xx or .ac.xx
//   trusted   domains added by an admin
//   personal  free mail providers
//   unknown   anything else (allowed, but the account needs admin review)
export const PERSONAL_DOMAINS = [
  'gmail.com', 'googlemail.com', 'yahoo.com', 'ymail.com', 'outlook.com', 'hotmail.com', 'live.com', 'msn.com',
  'icloud.com', 'me.com', 'aol.com', 'proton.me', 'protonmail.com', 'gmx.com', 'mail.com', 'yandex.com', 'zoho.com',
];
export function classifyEmail(email, trusted = []) {
  const domain = String(email).split('@')[1]?.toLowerCase() || '';
  const labels = domain.split('.');
  const under = (d) => domain === d || domain.endsWith(`.${d}`);
  if (PERSONAL_DOMAINS.some(under) || /^yahoo\.|^hotmail\.|^outlook\./.test(domain)) return { domain, kind: 'personal' };
  if (trusted.some(under)) return { domain, kind: 'trusted' };
  if (labels.at(-1) === 'edu' || (labels.length >= 3 && ['edu', 'ac'].includes(labels.at(-2)))) return { domain, kind: 'academic' };
  return { domain, kind: 'unknown' };
}

router.get('/config', wrap(async (_req, res) => {
  const s = await getSettings();
  res.json({
    personalDomains: PERSONAL_DOMAINS,
    trustedDomains: s.trustedDomains,
    enrollmentPattern: enrollmentRegex().source,
    allowRegistration: s.allowRegistration,
    approval: { student: s.studentApproval, professor: s.professorApproval, researcher: s.researcherApproval },
  });
}));

// Registration rules per role:
//   professor   university email + faculty code; unknown domains wait for admin review
//   student     university or personal email + student ID (unique per university)
//   researcher  university or personal email; approval required by default
// With a personal email, students and researchers must enter their university name.
router.post('/register', wrap(async (req, res) => {
  const { role, name, password, enrollmentNo, facultyCode } = req.body;
  const institution = String(req.body.institution || '').trim().slice(0, 150);
  const email = String(req.body.email || '').trim().toLowerCase();
  const settings = await getSettings();

  if (!settings.allowRegistration) return fail(res, 403, 'New registrations are currently closed by the administrator.');
  if (!['student', 'professor', 'researcher'].includes(role)) return fail(res, 400, 'Choose student, professor or researcher.');
  if (!name?.trim()) return fail(res, 400, 'Enter your full name.');
  if (!EMAIL_RE.test(email)) return fail(res, 400, 'Enter a valid email address.');
  if (!strongPassword(password)) return fail(res, 400, 'Password needs at least 8 characters with letters and numbers.');
  if (await User.exists({ email })) return fail(res, 409, 'An account with this email already exists.');

  const { domain, kind } = classifyEmail(email, settings.trustedDomains);
  const universityEmail = kind === 'academic' || kind === 'trusted';
  if (role === 'professor' && kind === 'personal')
    return fail(res, 400, 'Professors must register with their university email. Personal addresses such as Gmail are not accepted.');
  if (role !== 'professor' && !universityEmail && institution.length < 3)
    return fail(res, 400, 'Enter the name of your university.');

  const user = new User({
    name: name.trim(), email, role, institution: institution || undefined,
    emailDomain: domain,
    personalEmail: kind === 'personal',
    domainVerified: kind !== 'unknown',
    // Student IDs are unique per university (email domain or typed university name)
    orgKey: kind === 'personal' ? `name:${institution.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()}` : domain,
    passwordHash: await bcrypt.hash(password, 10),
  });
  let codeDoc = null;

  if (role === 'student') {
    const no = String(enrollmentNo || '').trim();
    if (!enrollmentRegex().test(no)) return fail(res, 400, 'Enter your student ID as printed on your university ID card (4-20 letters or digits).');
    if (await User.exists({ enrollmentNo: no, orgKey: user.orgKey })) return fail(res, 409, 'This student ID is already registered at your university.');
    user.enrollmentNo = no;
    user.status = settings.studentApproval ? 'pending' : 'active';
  }

  if (role === 'professor') {
    const code = String(facultyCode || '').trim().toUpperCase();
    codeDoc = await FacultyCode.findOne({ code, usedBy: null, revoked: false });
    if (!codeDoc || (codeDoc.expiresAt && codeDoc.expiresAt < new Date()))
      return fail(res, 400, 'Faculty verification code is invalid, used or expired. Ask the administrator for a new one.');
    user.facultyCode = code;
    user.status = settings.professorApproval ? 'pending' : 'active';
  }

  if (role === 'researcher') user.status = settings.researcherApproval ? 'pending' : 'active';
  if (role === 'professor' && !user.domainVerified) user.status = 'pending'; // unrecognised university domain: admin review

  user.emails = [{ label: universityEmail ? 'University' : 'Personal', value: email }];
  await user.save();
  if (codeDoc) await FacultyCode.updateOne({ _id: codeDoc._id }, { usedBy: user._id, usedAt: new Date() });
  await audit(email, 'register', role, `status: ${user.status}`);

  if (user.status === 'pending')
    return res.status(201).json({
      pending: true,
      message: user.domainVerified || role !== 'professor'
        ? 'Account created. An administrator must approve it before you can sign in.'
        : `Account created. ${domain} is not on our list of universities yet, so an administrator will confirm it before you can sign in.`,
    });
  res.status(201).json({ token: signToken(user), user });
}));

// Login: password first, then the 2FA code when enabled
router.post('/login', wrap(async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const user = await User.findOne({ email });
  if (!user) return fail(res, 401, 'Email or password is incorrect.');

  if (user.lockUntil && user.lockUntil > new Date())
    return fail(res, 423, 'Too many failed attempts. Try again in a few minutes.');

  if (!(await bcrypt.compare(String(req.body.password || ''), user.passwordHash))) {
    user.failedLogins += 1;
    if (user.failedLogins >= 5) {
      user.lockUntil = new Date(Date.now() + 10 * 60 * 1000);
      user.failedLogins = 0;
    }
    await user.save();
    return fail(res, 401, 'Email or password is incorrect.');
  }

  if (user.status === 'pending') return fail(res, 403, 'Your account is waiting for administrator approval.');
  if (user.status === 'rejected') return fail(res, 403, 'Your registration was not approved. Contact the administrator.');
  if (user.status === 'blocked') return fail(res, 403, 'This account has been blocked by the administrator.');

  user.failedLogins = 0;
  user.lockUntil = undefined;
  await user.save();

  if (user.twoFactor?.enabled) {
    const tempToken = jwt.sign({ id: user._id, purpose: '2fa' }, secret(), { expiresIn: '5m' });
    return res.json({ twoFactorRequired: true, tempToken });
  }
  user.lastLogin = new Date();
  await user.save();
  await audit(user, 'login');
  res.json({ token: signToken(user), user });
}));

router.post('/login/2fa', wrap(async (req, res) => {
  let payload;
  try {
    payload = jwt.verify(req.body.tempToken, secret());
  } catch {
    return fail(res, 400, 'The sign-in step expired. Enter your password again.');
  }
  if (payload.purpose !== '2fa') return fail(res, 400, 'Invalid sign-in step.');
  const user = await User.findById(payload.id);
  if (!user || user.status !== 'active') return fail(res, 403, 'This account is not active.');
  if (!verifyTotp(user.twoFactor.secret, req.body.code)) return fail(res, 400, 'The 6-digit code is not correct.');
  user.lastLogin = new Date();
  await user.save();
  await audit(user, 'login', '', 'with 2FA');
  res.json({ token: signToken(user), user });
}));

// Password reset: a random token is emailed and only its SHA-256 hash is stored (30-minute expiry,
// single use). The response never reveals whether an email is registered.
const RESET_MINUTES = 30;
const hashToken = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
const clean = (u) => String(u || '').trim().replace(/\/+$/, '');
// The link uses the origin of the requesting page when it is a known address of this app
// (dev server, npm start or the deployed site). Other origins fall back to APP_URL.
export function siteUrl(req) {
  const known = [process.env.APP_URL, ...(process.env.APP_URLS || '').split(','), process.env.RENDER_EXTERNAL_URL].map(clean).filter(Boolean);
  const asked = clean(req?.body?.origin || req?.get?.('origin'));
  if (asked && (known.includes(asked) || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d{2,5})?$/.test(asked))) return asked;
  return known[0] || 'http://localhost:5173';
}
const MAIL_DOWN = 'The reset email could not be sent right now. Please try again in a few minutes, or ask the administrator to reset your password.';

router.post('/forgot', wrap(async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  if (!EMAIL_RE.test(email)) return fail(res, 400, 'Enter a valid email address.');
  const generic = { message: 'If an account uses this email, a password reset link has been sent to it. The link works for 30 minutes.' };
  // While the mail server is down, answer the same way for every address so registration is not revealed
  if (mailConfigured() && mailStatus.ok === false && (await checkMail()).ok === false) {
    console.error(`Password reset email cannot be sent: ${mailStatus.error}`);
    return fail(res, 503, MAIL_DOWN);
  }
  const user = await User.findOne({ email });
  if (!user || user.status === 'blocked' || user.status === 'rejected') return res.json(generic);
  // rate limit: 5 links per account per hour
  const recent = await PasswordReset.countDocuments({ user: user._id, createdAt: { $gt: new Date(Date.now() - 3600000) } });
  if (recent >= 5) return res.json(generic);
  const token = crypto.randomBytes(32).toString('hex');
  const reset = await PasswordReset.create({ user: user._id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + RESET_MINUTES * 60000) });
  const link = `${siteUrl(req)}/#/reset-password?token=${token}`;
  try {
    await sendMail({
      to: user.email,
      subject: 'Reset your Research Hub password',
      text: `Hello ${user.name},\n\nSomeone asked to reset the password for your Research Hub account. Open this link to choose a new password:\n\n${link}\n\nThe link works once and expires in ${RESET_MINUTES} minutes. If you did not ask for this, ignore this email; your password stays the same.\n\nResearch Hub`,
      html: `<p>Hello ${user.name.replace(/[<>&]/g, '')},</p><p>Someone asked to reset the password for your Research Hub account.</p><p><a href="${link}" style="background:#D9470A;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;display:inline-block">Choose a new password</a></p><p>If the button does not work, copy this address into your browser:<br>${link}</p><p>The link works once and expires in ${RESET_MINUTES} minutes. If you did not ask for this, ignore this email; your password stays the same.</p><p>Research Hub</p>`,
    });
    await audit(email, 'password-reset-link-sent', '', mailConfigured() ? 'email' : 'console (SMTP not set)');
  } catch (e) {
    // not delivered: discard the token but keep the request visible to admins
    await PasswordReset.deleteOne({ _id: reset._id });
    const reason = recordMailFailure(e);
    user.passwordResetRequestedAt = new Date();
    await user.save();
    console.error(`Password reset email failed: ${reason}`);
    await audit(email, 'password-reset-email-failed', '', reason);
    return fail(res, 503, MAIL_DOWN);
  }
  user.passwordResetRequestedAt = new Date();
  await user.save();
  res.json(generic);
}));

router.get('/reset-password/check', wrap(async (req, res) => {
  const r = await PasswordReset.findOne({ tokenHash: hashToken(req.query.token || '') });
  res.json({ valid: !!r && !r.usedAt && r.expiresAt > new Date() });
}));

router.post('/reset-password', wrap(async (req, res) => {
  const { token, password, confirm } = req.body;
  const bad = 'This reset link is invalid, already used or expired. Ask for a new one.';
  if (!token) return fail(res, 400, bad);
  if (confirm !== undefined && password !== confirm) return fail(res, 400, 'The two passwords do not match.');
  if (!strongPassword(password)) return fail(res, 400, 'Password needs at least 8 characters with letters and numbers.');
  // Marks the token as used atomically so it cannot be redeemed twice
  const claimed = await PasswordReset.findOneAndUpdate(
    { tokenHash: hashToken(token), usedAt: null, expiresAt: { $gt: new Date() } },
    { usedAt: new Date() },
    { new: true }
  );
  if (!claimed) return fail(res, 400, bad);
  const user = await User.findById(claimed.user);
  if (!user || user.status === 'blocked' || user.status === 'rejected') return fail(res, 400, bad);
  user.passwordHash = await bcrypt.hash(password, 10);
  user.failedLogins = 0;
  user.lockUntil = undefined;
  user.passwordResetRequestedAt = undefined;
  user.tokenVersion = (user.tokenVersion || 0) + 1; // ends all sessions
  await user.save();
  await PasswordReset.updateMany({ user: user._id, usedAt: null }, { usedAt: new Date() });
  await audit(user, 'password-reset-by-email');
  res.json({ message: 'Your password has been changed. Sign in with your new password.' });
}));

router.get('/me', requireAuth, (req, res) => res.json(req.user));

// Two-factor authentication
router.post('/2fa/setup', requireAuth, wrap(async (req, res) => {
  const pendingSecret = newTotpSecret();
  req.user.twoFactor.pendingSecret = pendingSecret;
  await req.user.save();
  const label = encodeURIComponent(`ResearchHub:${req.user.email}`);
  const otpauth = `otpauth://totp/${label}?secret=${pendingSecret}&issuer=ResearchHub&digits=6&period=30`;
  res.json({ secret: pendingSecret, qr: await QRCode.toDataURL(otpauth, { margin: 1, width: 220 }) });
}));

router.post('/2fa/enable', requireAuth, wrap(async (req, res) => {
  const pending = req.user.twoFactor?.pendingSecret;
  if (!verifyTotp(pending, req.body.code)) return fail(res, 400, 'The code does not match. Check the time on your phone and try again.');
  req.user.twoFactor = { enabled: true, secret: pending, pendingSecret: undefined };
  await req.user.save();
  await audit(req.user, '2fa-enabled');
  res.json(req.user);
}));

router.post('/2fa/disable', requireAuth, wrap(async (req, res) => {
  if (!(await bcrypt.compare(String(req.body.password || ''), req.user.passwordHash)))
    return fail(res, 400, 'Password is incorrect.');
  req.user.twoFactor = { enabled: false };
  await req.user.save();
  await audit(req.user, '2fa-disabled');
  res.json(req.user);
}));

// Password change and account deletion
router.post('/password', requireAuth, wrap(async (req, res) => {
  const { current, next } = req.body;
  if (!(await bcrypt.compare(String(current || ''), req.user.passwordHash))) return fail(res, 400, 'Current password is incorrect.');
  if (!strongPassword(next)) return fail(res, 400, 'New password needs at least 8 characters with letters and numbers.');
  req.user.passwordHash = await bcrypt.hash(next, 10);
  req.user.tokenVersion = (req.user.tokenVersion || 0) + 1;
  await req.user.save();
  await audit(req.user, 'password-changed');
  res.json({ ok: true, token: signToken(req.user) }); // keeps this device signed in
}));

router.delete('/account', requireAuth, wrap(async (req, res) => {
  if (!(await bcrypt.compare(String(req.body.password || ''), req.user.passwordHash)))
    return fail(res, 400, 'Password is incorrect.');
  if (req.user.isSystemAdmin) return fail(res, 403, 'The primary System Administrator account is protected and cannot be deleted.');
  if (req.user.role === 'admin' && (await User.countDocuments({ role: 'admin', status: 'active' })) <= 1)
    return fail(res, 400, 'The only administrator account cannot be deleted.');
  await deleteUserCompletely(req.user._id);
  await audit(req.user, 'account-deleted', req.user.email);
  res.json({ ok: true });
}));

// Sessions and preferences
// Signs out all other devices and returns a fresh token for this one
router.post('/sessions/revoke-others', requireAuth, wrap(async (req, res) => {
  req.user.tokenVersion = (req.user.tokenVersion || 0) + 1;
  await req.user.save();
  await audit(req.user, 'signed-out-other-devices');
  res.json({ token: signToken(req.user) });
}));

router.put('/preferences', requireAuth, wrap(async (req, res) => {
  const { notificationPrefs = {}, privacy = {}, showContact } = req.body;
  const u = req.user;
  for (const k of ['connections', 'teams', 'tasks', 'deadlines', 'reports'])
    if (typeof notificationPrefs[k] === 'boolean') u.set(`notificationPrefs.${k}`, notificationPrefs[k]);
  if (['everyone', 'connections'].includes(privacy.profileVisibility)) u.set('privacy.profileVisibility', privacy.profileVisibility);
  if (['everyone', 'same-institution', 'nobody'].includes(privacy.connectionRequests)) u.set('privacy.connectionRequests', privacy.connectionRequests);
  if (typeof showContact === 'boolean') u.showContact = showContact;
  if (typeof privacy.showActiveStatus === 'boolean') u.set('privacy.showActiveStatus', privacy.showActiveStatus);
  if (['light', 'dark', 'ocean', 'forest', 'purple', 'system'].includes(req.body.theme)) u.theme = req.body.theme;
  await u.save();
  res.json(u);
}));

export default router;

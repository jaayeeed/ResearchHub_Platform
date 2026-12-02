import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { User } from '../models.js';
import { fail, wrap } from './http.js';

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const strongPassword = (p) => typeof p === 'string' && p.length >= 8 && /[A-Za-z]/.test(p) && /\d/.test(p);

// TOTP (RFC 6238), compatible with Google and Microsoft Authenticator
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32Encode(buf) {
  let bits = '', out = '';
  for (const byte of buf) bits += byte.toString(2).padStart(8, '0');
  for (let i = 0; i < bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)];
  return out;
}
function base32Decode(str) {
  let bits = '';
  for (const ch of str.replace(/=+$/, '').toUpperCase()) bits += B32.indexOf(ch).toString(2).padStart(5, '0');
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}
export function totp(secret, time = Date.now(), step = 30) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(time / 1000 / step)));
  const hmac = crypto.createHmac('sha1', base32Decode(secret)).update(counter).digest();
  const offset = hmac[hmac.length - 1] & 0xf;
  const code = (hmac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return String(code).padStart(6, '0');
}
// Allows one step of clock drift in either direction
export const verifyTotp = (secret, token) =>
  !!secret && [-1, 0, 1].some((w) => totp(secret, Date.now() + w * 30000) === String(token || '').replace(/\s/g, ''));
export const newTotpSecret = () => base32Encode(crypto.randomBytes(20));

// Session tokens
export const secret = () => process.env.JWT_SECRET || 'dev-only-secret';
// tv = tokenVersion at issue time; incrementing it on the user invalidates all older tokens
export const signToken = (user) => jwt.sign({ id: user._id, tv: user.tokenVersion || 0 }, secret(), { expiresIn: '7d' });

export const requireAuth = wrap(async (req, res, next) => {
  if (req.user) return next();
  const token = (req.headers.authorization || '').replace('Bearer ', '');
  let payload;
  try {
    payload = jwt.verify(token, secret());
  } catch {
    return fail(res, 401, 'Your session has expired. Please sign in again.');
  }
  if (payload.purpose) return fail(res, 401, 'Invalid session token.');
  const user = await User.findById(payload.id);
  if (!user || user.status !== 'active') return fail(res, 401, 'This account is not active.');
  if ((payload.tv || 0) !== (user.tokenVersion || 0)) return fail(res, 401, 'You were signed out. Please sign in again.');
  req.user = user; // reloaded on every request so role and status changes apply immediately
  next();
});

export const requireAdmin = (req, res, next) =>
  req.user?.role === 'admin' ? next() : fail(res, 403, 'Only the administrator can do this.');

// Only the primary System Administrator (isSystemAdmin) may change admin roles
export const requireSystemAdmin = (req, res, next) =>
  req.user?.role === 'admin' && req.user.isSystemAdmin ? next() : fail(res, 403, 'Only the System Administrator can change admin roles.');

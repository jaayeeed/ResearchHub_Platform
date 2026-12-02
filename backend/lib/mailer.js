import crypto from 'crypto';
import net from 'net';
import tls from 'tls';
import os from 'os';

// Minimal SMTP client (net/tls only) used for password reset emails.
// Configured with SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS and SMTP_FROM in .env.
// Without SMTP_HOST the message is printed to the console instead.
export const mailConfigured = () => !!process.env.SMTP_HOST;

// A reply is complete when a line starts with the code followed by a space ("250 OK")
function smtpSession(socket) {
  let buffer = '';
  let waiting = null;
  const lines = [];
  const onData = (chunk) => {
    buffer += chunk.toString('utf8');
    let i;
    while ((i = buffer.indexOf('\r\n')) >= 0) {
      lines.push(buffer.slice(0, i));
      buffer = buffer.slice(i + 2);
    }
    flush();
  };
  const flush = () => {
    if (!waiting) return;
    const end = lines.findIndex((l) => /^\d{3} /.test(l));
    if (end < 0) return;
    const reply = lines.splice(0, end + 1);
    const w = waiting;
    waiting = null;
    w(reply);
  };
  const attach = (s) => s.on('data', onData);
  attach(socket);
  return {
    attach,
    read: () => new Promise((resolve) => { waiting = resolve; flush(); }),
  };
}

// Gmail displays app passwords in groups of four; the spaces are not part of the password
const smtpPass = () => {
  const p = process.env.SMTP_PASS || '';
  return /(^|\.)(gmail|googlemail)\.com$/i.test(process.env.SMTP_HOST || '') ? p.replace(/\s+/g, '') : p;
};

// Maps SMTP and network errors to a hint about which .env value to check
export function explainMailError(e) {
  const m = String(e?.message || e);
  const host = `${process.env.SMTP_HOST}:${process.env.SMTP_PORT || 587}`;
  if (/^SMTP error: 535|Username and Password not accepted|BadCredentials|authentication failed/i.test(m))
    return /gmail/i.test(process.env.SMTP_HOST || '')
      ? 'Gmail rejected the sign-in. SMTP_PASS must be a 16-letter Google App Password (Google Account → Security → 2-Step Verification → App passwords), not your normal Gmail password, and SMTP_USER must be the same Gmail address.'
      : 'The mail server rejected SMTP_USER / SMTP_PASS.';
  if (/ENOTFOUND|EAI_AGAIN/.test(m)) return `Cannot find the mail server ${host}. Check SMTP_HOST and the internet connection.`;
  if (/ECONNREFUSED|ECONNRESET|timed out|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH/i.test(m)) return `Cannot connect to ${host}. Check SMTP_PORT (465 for SSL, 587 for STARTTLS) and that the network or firewall allows it.`;
  if (/wrong version number|certificate|SSL|TLS/i.test(m)) return `The secure connection to ${host} failed. Use SMTP_PORT=465 for SSL or 587 for STARTTLS.`;
  if (/^SMTP error: 5\d\d/.test(m)) return `The mail server refused the message: ${m.replace(/^SMTP error: /, '')}`;
  return m;
}

// Connects, upgrades with STARTTLS when offered and authenticates with AUTH LOGIN
async function smtpOpen() {
  const host = process.env.SMTP_HOST;
  const port = Number(process.env.SMTP_PORT || 587);
  const secure = process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : port === 465;
  const user = (process.env.SMTP_USER || '').trim();
  const pass = smtpPass();
  let socket = await new Promise((resolve, reject) => {
    const s = secure ? tls.connect({ host, port, servername: host }, () => resolve(s)) : net.connect({ host, port }, () => resolve(s));
    s.setTimeout(20000, () => s.destroy(new Error('SMTP connection timed out')));
    s.once('error', reject);
  });
  let session = smtpSession(socket);
  const expect = async (code) => {
    const reply = await Promise.race([
      session.read(),
      new Promise((_, reject) => { socket.once('close', () => reject(new Error('SMTP connection closed by the server'))); }),
    ]);
    if (!reply.at(-1).startsWith(String(code))) throw new Error(`SMTP error: ${reply.join(' ')}`);
    return reply;
  };
  const cmd = async (line, code) => { socket.write(`${line}\r\n`); return expect(code); };
  const close = () => { try { socket.write('QUIT\r\n'); } catch { /* already closed */ } setTimeout(() => socket.destroy(), 200); };
  try {
    await expect(220);
    const name = os.hostname() || 'localhost';
    const ehlo = await cmd(`EHLO ${name}`, 250);
    if (!secure && ehlo.some((l) => /STARTTLS/i.test(l))) {
      await cmd('STARTTLS', 220);
      socket = await new Promise((resolve, reject) => {
        const t = tls.connect({ socket, servername: host }, () => resolve(t));
        t.once('error', reject);
      });
      session = smtpSession(socket);
      await cmd(`EHLO ${name}`, 250);
    }
    if (user && pass) {
      await cmd('AUTH LOGIN', 334);
      await cmd(Buffer.from(user).toString('base64'), 334);
      await cmd(Buffer.from(pass).toString('base64'), 235);
    }
    return { socket: () => socket, cmd, expect, close };
  } catch (e) {
    close();
    throw e;
  }
}

export async function sendMail({ to, subject, text, html }) {
  const from = process.env.SMTP_FROM || process.env.SMTP_USER || 'no-reply@researchhub.local';
  if (!process.env.SMTP_HOST) {
    console.log(`\n[email not sent: SMTP_HOST is not set]\nTo: ${to}\nSubject: ${subject}\n\n${text}\n`);
    return { logged: true };
  }
  const c = await smtpOpen();
  try {
    const address = (s) => (String(s).match(/<([^>]+)>/) || [null, s])[1].trim();
    await c.cmd(`MAIL FROM:<${address(from)}>`, 250);
    await c.cmd(`RCPT TO:<${address(to)}>`, 250);
    await c.cmd('DATA', 354);
    const boundary = `rh-${Date.now().toString(36)}`;
    const encode = (s) => Buffer.from(s, 'utf8').toString('base64').replace(/.{76}/g, '$&\r\n');
    const body = [
      `From: ${from}`,
      `To: ${to}`,
      `Subject: =?UTF-8?B?${Buffer.from(subject).toString('base64')}?=`,
      `Date: ${new Date().toUTCString()}`,
      `Message-ID: <${crypto.randomBytes(12).toString('hex')}@${address(from).split('@')[1] || 'researchhub.local'}>`,
      'MIME-Version: 1.0',
      `Content-Type: multipart/alternative; boundary="${boundary}"`,
      '',
      `--${boundary}`, 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', encode(text),
      `--${boundary}`, 'Content-Type: text/html; charset=utf-8', 'Content-Transfer-Encoding: base64', '', encode(html || text),
      `--${boundary}--`,
    ].join('\r\n');
    c.socket().write(`${body.replace(/^\./gm, '..')}\r\n.\r\n`);
    await c.expect(250);
    mailStatus = { ok: true, error: null, checkedAt: new Date() };
    return { sent: true };
  } finally {
    c.close();
  }
}

// Result of the last connection check or send attempt, shown in the admin console
export let mailStatus = { ok: null, error: null, checkedAt: null };
export async function checkMail() {
  if (!mailConfigured()) { mailStatus = { ok: null, error: null, checkedAt: new Date() }; return mailStatus; }
  try {
    const c = await smtpOpen();
    c.close();
    mailStatus = { ok: true, error: null, checkedAt: new Date() };
  } catch (e) {
    mailStatus = { ok: false, error: explainMailError(e), checkedAt: new Date() };
  }
  return mailStatus;
}

export function recordMailFailure(e) {
  mailStatus = { ok: false, error: explainMailError(e), checkedAt: new Date() };
  return mailStatus.error;
}

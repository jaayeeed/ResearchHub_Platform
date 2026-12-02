// API server: database connection, startup checks and route registration
import express from 'express';
import cors from 'cors';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import dns from 'node:dns';
import { User, Project, Paper, PaperFolder, FileDoc, FileFolder, Conversation, Message, getSettings, nameKey } from './models.js';
import { requireAuth } from './lib/auth.js';
import { checkMail, mailConfigured } from './lib/mailer.js';
import { APP_VERSION, environmentName } from './lib/version.js';
import accountRoutes from './routes/accounts.js';
import administrationRoutes from './routes/administration.js';
import profileRoutes from './routes/profiles.js';
import discoveryRoutes from './routes/discovery.js';
import connectionRoutes from './routes/connections.js';
import messagingRoutes from './routes/messaging.js';
import researchProgressRoutes from './routes/researchProgress.js';
import paperRoutes from './routes/papers.js';
import taskRoutes from './routes/tasks.js';
import fileRoutes from './routes/files.js';
import publicationRoutes from './routes/publications.js';
import teamRoutes from './routes/teams.js';
import dashboardRoutes from './routes/dashboard.js';
import calendarRoutes from './routes/calendar.js';
import notificationRoutes from './routes/notifications.js';
import supportRoutes from './routes/support.js';
import labNotebookRoutes from './routes/labNotebook.js';

const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(here, '.env') });

// Indexes are synced in start(), after the data upgrade
mongoose.set('autoIndex', false);

const app = express();
app.use(cors());
app.use(express.json({ limit: '3mb' })); // profile pictures are sent as data URLs

// On Vercel the app runs as a serverless function: there is no listen(), and the database
// is prepared on the first request of each instance.
const serverless = !!process.env.VERCEL;
if (serverless) {
  app.use(async (_req, res, next) => {
    try {
      await prepare();
      next();
    } catch (e) {
      console.error('Startup failed:', e.message);
      res.status(503).json({ error: 'The server cannot reach the database right now. Please try again in a moment.' });
    }
  });
}

app.get('/api/health', (_req, res) => res.json({ ok: true, database: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected' }));
app.get('/api/system/info', (_req, res) => res.json({
  ...APP_VERSION,
  environment: environmentName(),
  api: 'online',
  database: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
}));
// Sign-up, sign-in and password reset are public; the remaining account routes check the session
app.use('/api/auth', accountRoutes);
app.use('/api/admin', administrationRoutes);
app.use(
  '/api',
  requireAuth,
  profileRoutes,
  discoveryRoutes,
  connectionRoutes,
  messagingRoutes,
  researchProgressRoutes,
  paperRoutes,
  taskRoutes,
  fileRoutes,
  publicationRoutes,
  teamRoutes,
  dashboardRoutes,
  calendarRoutes,
  notificationRoutes,
  supportRoutes,
  labNotebookRoutes,
);
app.use('/api', (_req, res) => res.status(404).json({ error: 'API route not found.' }));

// Serves the built frontend (npm run build)
const dist = path.join(here, '..', 'frontend', 'dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get('*', (_req, res) => res.sendFile(path.join(dist, 'index.html')));
}

app.use((err, _req, res, _next) => {
  if (err.status && err.status < 500) return res.status(err.status).json({ error: err.message });
  if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: 'Each file must be 10 MB or smaller.' });
  if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') return res.status(400).json({ error: 'Upload up to 5 files at a time.' });
  if (err.name === 'CastError') return res.status(400).json({ error: 'Invalid ID.' });
  if (err.name === 'ValidationError') return res.status(400).json({ error: Object.values(err.errors)[0].message });
  if (err.code === 11000) {
    if (err.keyPattern?.titleKey) return res.status(409).json({ error: 'A project with this name already exists. Choose a different name.' });
    if (err.keyPattern?.nameKey) return res.status(409).json({ error: 'You already have a folder with this name.' });
    return res.status(409).json({ error: 'This value is already in use.' });
  }
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'The request is too large.' });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong on the server.' });
});

// Creates the primary System Administrator from .env on first start. The isSystemAdmin flag is set once
// and is not moved to another account if ADMIN_EMAIL changes later.
async function ensureAdmin() {
  const email = (process.env.ADMIN_EMAIL || 'admin@university.edu').toLowerCase();
  const current = await User.findOne({ isSystemAdmin: true });
  if (current) {
    if (current.role !== 'admin' || current.status !== 'active') await User.collection.updateOne({ _id: current._id }, { $set: { role: 'admin', status: 'active' } });
    if (current.email !== email) console.log(`Primary System Administrator: ${current.email} (ADMIN_EMAIL in .env is ignored once one exists)`);
    return;
  }
  if (await User.exists({ email })) {
    await User.updateOne({ email }, { role: 'admin', status: 'active', isSystemAdmin: true });
    return;
  }
  await User.create({
    isSystemAdmin: true,
    name: process.env.ADMIN_NAME || 'System Administrator',
    email,
    role: 'admin',
    status: 'active',
    passwordHash: await bcrypt.hash(process.env.ADMIN_PASSWORD || 'Admin@12345', 10),
    emails: [{ label: 'Official', value: email }],
    emailDomain: email.split('@')[1],
    orgKey: email.split('@')[1],
  });
  console.log(`Admin account created: ${email}`);
}

// Migrates data from older releases. Safe to run on every start.
async function upgradeData() {
  // unique project names: older duplicates get " (2)", " (3)" ...
  const used = new Set((await Project.find({ titleKey: { $type: 'string' } }).select('titleKey')).map((p) => p.titleKey));
  for (const p of await Project.find({ titleKey: { $not: { $type: 'string' } } }).sort({ createdAt: 1 })) {
    let title = p.title, n = 2;
    while (used.has(nameKey(title))) title = `${p.title} (${n++})`;
    used.add(nameKey(title));
    await Project.collection.updateOne({ _id: p._id }, { $set: { title, titleKey: nameKey(title) } });
  }

  // paper collections become folders
  const oldPapers = await Paper.collection.find({ $or: [{ collection: { $type: 'string' } }, { collectionName: { $type: 'string' } }] }).toArray();
  for (const p of oldPapers) {
    const name = String(p.collectionName || p.collection || '').trim();
    let folder = null;
    if (name && name.toLowerCase() !== 'general') {
      folder = (await PaperFolder.findOneAndUpdate({ owner: p.owner, nameKey: nameKey(name) }, { $setOnInsert: { name } }, { upsert: true, new: true }))._id;
    }
    await Paper.collection.updateOne({ _id: p._id }, { $set: { folder }, $unset: { collection: '', collectionName: '' } });
  }

  // file folder names become folder documents
  const oldFiles = await FileDoc.collection.find({ folder: { $type: 'string' } }).project({ data: 0 }).toArray();
  for (const f of oldFiles) {
    const name = f.folder.trim() || 'General';
    const folder = await FileFolder.findOneAndUpdate({ owner: f.owner, nameKey: nameKey(name) }, { $setOnInsert: { name } }, { upsert: true, new: true });
    await FileDoc.collection.updateOne({ _id: f._id }, { $set: { folder: folder._id } });
  }
  if (oldPapers.length || oldFiles.length) console.log(`Upgraded ${oldPapers.length} paper(s) and ${oldFiles.length} file(s) to the new folder system`);

  // messages read before receipts existed are marked as seen
  for (const c of await Conversation.find({ 'reads.0': { $exists: true } }).select('reads')) {
    for (const r of c.reads) {
      if (!r.at) continue;
      await Message.updateMany({ conversation: c._id, sender: { $ne: r.user }, createdAt: { $lte: r.at }, readAt: null }, { $set: { readAt: r.at, deliveredAt: r.at } });
    }
  }
}

function databaseName(uri) {
  const afterHost = uri.replace(/^mongodb(\+srv)?:\/\/[^/]+/, '');
  const name = afterHost.replace(/^\//, '').split('?')[0];
  return name || 'research_platform';
}

// Some routers reject the SRV lookup that mongodb+srv:// needs ("querySrv ECONNREFUSED");
// in that case retry with public DNS servers.
const PUBLIC_DNS = ['8.8.8.8', '1.1.1.1', '8.8.4.4', '1.0.0.1'];
const isDnsProblem = (e) => /querySrv|queryTxt|ENOTFOUND|ECONNREFUSED|ETIMEOUT|EREFUSED|ESERVFAIL/i.test(e?.message || '');

async function connectDatabase(uri) {
  const options = { dbName: databaseName(uri), serverSelectionTimeoutMS: 15000 };
  try {
    await mongoose.connect(uri, options);
  } catch (e) {
    if (!uri.startsWith('mongodb+srv://') || !isDnsProblem(e)) throw e;
    console.log('  Your network\'s DNS refused the Atlas lookup. Retrying with public DNS (Google / Cloudflare)…');
    dns.setServers([...PUBLIC_DNS, ...dns.getServers().filter((s) => !PUBLIC_DNS.includes(s))]);
    await mongoose.disconnect().catch(() => {});
    await mongoose.connect(uri, options);
  }
}

function uriProblem(uri) {
  if (!/^mongodb(\+srv)?:\/\//.test(uri)) return 'MongoDB URL is missing. Open backend/.env and paste your Atlas link after MONGO_URI= (on Vercel or Render, set MONGO_URI in the project environment variables).';
  if (/[<>]/.test(uri)) return 'The MongoDB URL still contains < > brackets. Put only the real password there, without < >.';
  return null;
}

// Connects once per process and prepares the data; later calls reuse the same promise
let ready = null;
function prepare() {
  if (!ready) ready = initialise().catch((e) => { ready = null; throw e; });
  return ready;
}

async function initialise() {
  const uri = (process.env.MONGO_URI || '').trim();
  const problem = uriProblem(uri);
  if (problem) throw Object.assign(new Error(problem), { config: true });
  await connectDatabase(uri);
  console.log(`Connected to MongoDB Atlas (database: ${mongoose.connection.name})`);
  await upgradeData();
  try {
    await mongoose.syncIndexes();
  } catch (e) {
    console.error('  Could not update database indexes:', e.message);
  }
  await ensureAdmin();
  await getSettings();
}

async function start() {
  try {
    await prepare();
  } catch (e) {
    if (e.config) {
      console.error(`\n  ${e.message}\n`);
      process.exit(1);
    }
    console.error('\n  Could not connect to MongoDB Atlas:', e.message);
    if (/auth|password/i.test(e.message)) {
      console.error('  The username or password in the link is wrong. If the password has @ # : / characters, change it in Atlas to letters and numbers only.');
    } else if (isDnsProblem(e)) {
      console.error('  Your network is blocking DNS lookups for Atlas, even through public DNS. Try one of these:');
      console.error('   1. Turn off any VPN, or the "web shield" in your antivirus, then run again.');
      console.error('   2. Connect to a different network (for example a mobile hotspot) to check.');
      console.error('   3. Windows: Settings > Network > your connection > DNS server assignment > Manual > IPv4: 8.8.8.8 and 1.1.1.1');
    } else {
      console.error('  In Atlas open Network Access and add your IP address (or 0.0.0.0/0 to allow all), then try again.');
    }
    console.error('');
    process.exit(1);
  }
  const port = process.env.PORT || 5000;
  app.listen(port, () => console.log(`API running on http://localhost:${port}`));
  if (!mailConfigured()) console.log('Password reset emails: SMTP_HOST is not set, so reset links are printed here in the terminal.');
  else checkMail().then((m) => console.log(m.ok
    ? `Password reset emails: ready (${process.env.SMTP_HOST}:${process.env.SMTP_PORT || 587}).`
    : `Password reset emails: NOT working. ${m.error}`));
}

if (!serverless) start();

export default app;

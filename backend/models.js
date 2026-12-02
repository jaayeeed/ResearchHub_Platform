// Mongoose schemas and shared data helpers
import mongoose from 'mongoose';

const { Schema, model, Types } = mongoose;
export const owner = { type: Types.ObjectId, ref: 'User', required: true, index: true };

// Users
const contactSchema = new Schema({ label: String, value: String }, { _id: false });
export const ACADEMIC_LEVELS = ['undergraduate', 'masters', 'mphil', 'phd', 'postdoc', 'faculty', 'researcher', 'other'];
export const CONFERENCE_ROLES = ['presenter', 'speaker', 'poster', 'attendee', 'organizer', 'reviewer'];
// Profile sections with their own visibility setting
export const ACADEMIC_GROUPS = ['basic', 'studentId', 'topics', 'experience', 'projects', 'publications', 'conferences', 'awards', 'certifications', 'scholarships', 'links'];
export const VISIBILITY = ['everyone', 'connections', 'private'];

const userSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
    role: { type: String, enum: ['student', 'professor', 'researcher', 'admin'], required: true },
    isSystemAdmin: { type: Boolean, default: false }, // primary admin from .env; the only account that can promote admins
    roleBeforeAdmin: String, // restored when an admin is demoted
    status: { type: String, enum: ['pending', 'active', 'blocked', 'rejected'], default: 'active' },
    statusNote: String,

    emailDomain: { type: String, index: true },
    domainVerified: { type: Boolean, default: true },
    personalEmail: { type: Boolean, default: false },
    orgKey: String, // email domain or typed university name; groups members of the same university
    enrollmentNo: { type: String, trim: true },
    facultyCode: String,

    // Two-factor authentication (TOTP)
    twoFactor: { enabled: { type: Boolean, default: false }, secret: String, pendingSecret: String },
    failedLogins: { type: Number, default: 0 },
    lockUntil: Date,
    lastLogin: Date,
    passwordResetRequestedAt: Date,

    avatar: String, // cropped image as a data URL
    avatarRatio: { type: Number, default: 1 },
    headline: String,
    bio: String,
    designation: String,
    department: String,
    institution: String,
    website: String,
    orcid: String,
    scholarUrl: String,
    showContact: { type: Boolean, default: true },
    emails: [contactSchema],
    phones: [contactSchema],
    addresses: [contactSchema],

    skills: [{ _id: false, name: String, level: { type: String, enum: ['beginner', 'intermediate', 'expert'], default: 'intermediate' } }],
    interests: [String],
    expertise: [String],
    domains: [String],

    // Academic details (all optional). University, department and student ID are stored on the top-level fields.
    academic: {
      faculty: { type: String, trim: true },
      degree: { type: String, trim: true },
      level: { type: String, enum: ACADEMIC_LEVELS },
      academicYear: { type: String, trim: true },
      semester: { type: String, trim: true },
      graduationYear: Number,
    },
    researchTopics: [String],
    researchExperience: [{ _id: false, title: String, organization: String, startYear: Number, endYear: Number, current: Boolean, description: String }],
    currentProjects: [{ _id: false, title: String, role: String, status: { type: String, enum: ['planning', 'ongoing', 'paused'] }, url: String, description: String }],
    conferences: [{ _id: false, title: String, role: { type: String, enum: CONFERENCE_ROLES }, location: String, year: Number, url: String }],
    awards: [{ _id: false, title: String, issuer: String, year: Number, description: String }],
    certifications: [{ _id: false, title: String, issuer: String, year: Number, url: String }],
    scholarships: [{ _id: false, title: String, provider: String, year: Number, description: String }],
    researchgateUrl: String,
    linkedinUrl: String,
    // everyone | connections | private
    academicPrivacy: Object.fromEntries(ACADEMIC_GROUPS.map((g) => [g, { type: String, enum: VISIBILITY, default: g === 'studentId' ? 'private' : 'everyone' }])),

    savedPeople: [{ type: Types.ObjectId, ref: 'User' }],

    // Deadline reminders
    reminderSettings: {
      leadHours: { type: Number, default: 24 },
      overdue: { type: Boolean, default: true },
      projects: { type: Boolean, default: true },
      tzOffset: { type: Number, default: 0 }, // browser offset in minutes (Date#getTimezoneOffset)
    },

    // Notification types the user wants (admin messages are always delivered)
    notificationPrefs: {
      connections: { type: Boolean, default: true },
      teams: { type: Boolean, default: true },
      tasks: { type: Boolean, default: true },
      deadlines: { type: Boolean, default: true },
      reports: { type: Boolean, default: true },
    },
    privacy: {
      profileVisibility: { type: String, enum: ['everyone', 'connections'], default: 'everyone' },
      connectionRequests: { type: String, enum: ['everyone', 'same-institution', 'nobody'], default: 'everyone' },
      showActiveStatus: { type: Boolean, default: true },
    },
    lastActiveAt: Date,
    // theme name or 'system'
    theme: { type: String, enum: ['light', 'dark', 'ocean', 'forest', 'purple', 'system'] },
    // Incremented to invalidate all existing sessions (see signToken)
    tokenVersion: { type: Number, default: 0 },
  },
  { timestamps: true }
);
// Student IDs are unique per university
userSchema.index({ orgKey: 1, enrollmentNo: 1 }, { unique: true, partialFilterExpression: { enrollmentNo: { $type: 'string' } } });

userSchema.set('toJSON', {
  transform(_doc, ret) {
    delete ret.passwordHash;
    delete ret.failedLogins;
    delete ret.lockUntil;
    ret.twoFactorEnabled = !!ret.twoFactor?.enabled;
    delete ret.twoFactor;
    delete ret.tokenVersion;
    delete ret.lastActiveAt;
    delete ret.__v;
    return ret;
  },
});
// The primary System Administrator (isSystemAdmin) cannot be deleted, blocked or demoted.
// Enforced in schema hooks so every write path is covered.
const protectedError = (msg = 'The primary System Administrator account is protected: it cannot be deleted, blocked or lose admin rights.') =>
  Object.assign(new Error(msg), { status: 403 });
userSchema.pre('save', function () {
  if (this.isNew) return;
  if (this.isModified('isSystemAdmin') && !this.isSystemAdmin) throw protectedError();
  if (this.isSystemAdmin && ((this.isModified('role') && this.role !== 'admin') || (this.isModified('status') && this.status !== 'active'))) throw protectedError();
});
async function guardProtectedUpdate() {
  const u = this.getUpdate() || {};
  const set = { ...u, ...(u.$set || {}) };
  const unset = u.$unset || {};
  const touches = ('role' in set && set.role !== 'admin') || ('status' in set && set.status !== 'active') ||
    ('isSystemAdmin' in set && !set.isSystemAdmin) || 'isSystemAdmin' in unset || 'role' in unset;
  if (touches && (await this.model.exists({ ...this.getFilter(), isSystemAdmin: true }))) throw protectedError();
}
userSchema.pre(['updateOne', 'updateMany', 'findOneAndUpdate'], { document: false, query: true }, guardProtectedUpdate);
userSchema.pre(['deleteOne', 'deleteMany', 'findOneAndDelete'], { document: false, query: true }, async function () {
  if (await this.model.exists({ ...this.getFilter(), isSystemAdmin: true })) throw protectedError();
});
userSchema.pre('deleteOne', { document: true, query: false }, function () {
  if (this.isSystemAdmin) throw protectedError();
});
export const isProtectedError = (e) => e?.status === 403 && /System Administrator/.test(e.message);

export const User = model('User', userSchema);

// Password reset tokens: only the SHA-256 hash is stored; single use with an expiry
export const PasswordReset = model(
  'PasswordReset',
  new Schema(
    {
      user: { type: Types.ObjectId, ref: 'User', required: true, index: true },
      tokenHash: { type: String, required: true, unique: true },
      expiresAt: { type: Date, required: true },
      usedAt: Date,
    },
    { timestamps: true }
  ).index({ expiresAt: 1 }, { expireAfterSeconds: 86400 }) // TTL index: removed a day after expiry
);

// Admin tools
export const FacultyCode = model(
  'FacultyCode',
  new Schema(
    {
      code: { type: String, unique: true, required: true },
      note: String,
      createdBy: { type: Types.ObjectId, ref: 'User' },
      usedBy: { type: Types.ObjectId, ref: 'User', default: null },
      usedAt: Date,
      expiresAt: Date,
      revoked: { type: Boolean, default: false },
    },
    { timestamps: true }
  )
);

export const Setting = model(
  'Setting',
  new Schema({
    key: { type: String, default: 'global', unique: true },
    allowRegistration: { type: Boolean, default: true },
    studentApproval: { type: Boolean, default: false },
    professorApproval: { type: Boolean, default: false },
    researcherApproval: { type: Boolean, default: true },
    trustedDomains: [String], // university domains that do not end in .edu or .ac.xx
  })
);
export const getSettings = async () =>
  (await Setting.findOne({ key: 'global' })) || (await Setting.create({ key: 'global' }));

const AuditLog = model(
  'AuditLog',
  new Schema({ actor: String, action: String, target: String, detail: String }, { timestamps: true })
);
export { AuditLog };
export const audit = (actor, action, target = '', detail = '') =>
  AuditLog.create({ actor: actor?.email || actor || 'system', action, target, detail }).catch(() => {});

// Research projects
export const Project = model(
  'Project',
  new Schema(
    {
      owner,
      title: { type: String, required: true, trim: true },
      titleKey: { type: String, unique: true }, // normalised title for the unique index
      description: String,
      domain: String,
      status: { type: String, enum: ['planning', 'active', 'on-hold', 'completed'], default: 'active' },
      startDate: Date,
      targetDate: Date,
      milestones: [{ title: String, done: { type: Boolean, default: false }, dueDate: Date }],
      logs: [{ date: { type: Date, default: Date.now }, note: String, hours: { type: Number, default: 0 } }],
    },
    { timestamps: true }
  )
);

// Progress of a project = finished milestones and tasks / all milestones and tasks.
// A project without either is 100% only when its status is "completed".
export function projectProgress(project, tasks = []) {
  const milestones = project.milestones || [];
  const doneMilestones = milestones.filter((m) => m.done).length;
  const completed = doneMilestones + tasks.filter((t) => t.status === 'done').length;
  const ongoing = tasks.filter((t) => t.status === 'in-progress' || t.status === 'review').length; // review counts as ongoing
  const total = milestones.length + tasks.length;
  return {
    completed, ongoing, pending: total - completed - ongoing, total,
    milestonesDone: doneMilestones, milestones: milestones.length, tasks: tasks.length,
    percent: total ? Math.round((completed / total) * 100) : project.status === 'completed' ? 100 : 0,
  };
}

// Normalised name for uniqueness checks: lower case, single spaces
export const nameKey = (s) => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();

// Paper folders
export const PaperFolder = model(
  'PaperFolder',
  new Schema({ owner, name: { type: String, required: true, trim: true }, nameKey: String }, { timestamps: true })
    .index({ owner: 1, nameKey: 1 }, { unique: true })
);

// Papers
export const Paper = model(
  'Paper',
  new Schema(
    {
      owner,
      title: { type: String, required: true, trim: true },
      authors: [String],
      year: Number,
      venue: String,
      doi: String,
      url: String,
      abstract: String,
      folder: { type: Types.ObjectId, ref: 'PaperFolder', default: null },
      tags: [String],
      readingStatus: { type: String, enum: ['to-read', 'reading', 'read'], default: 'to-read' },
      pinned: { type: Boolean, default: false },
      rating: { type: Number, min: 0, max: 5, default: 0 },
      notes: String,
      keywords: [String],
      summary: String,
    },
    { timestamps: true }
  )
);

// Tasks
export const Task = model(
  'Task',
  new Schema(
    {
      owner,
      title: { type: String, required: true, trim: true },
      description: String,
      priority: { type: String, enum: ['low', 'medium', 'high', 'urgent'], default: 'medium' },
      status: { type: String, enum: ['todo', 'in-progress', 'review', 'done'], default: 'todo' },
      deadline: Date,
      deadlineHasTime: { type: Boolean, default: false }, // false when only a date was chosen
      project: { type: Types.ObjectId, ref: 'Project', default: null },
      tags: [String],
      completedAt: Date,
      pinnedBy: [{ type: Types.ObjectId, ref: 'User' }], // per-user pins
      // team tasks: owner is the creator
      team: { type: Types.ObjectId, ref: 'Team', default: null, index: true },
      assignee: { type: Types.ObjectId, ref: 'User', default: null, index: true },
    },
    { timestamps: true }
  )
);

// File folders
export const FileFolder = model(
  'FileFolder',
  new Schema({ owner, name: { type: String, required: true, trim: true }, nameKey: String }, { timestamps: true })
    .index({ owner: 1, nameKey: 1 }, { unique: true })
);

// Files (content is stored in MongoDB)
export const FileDoc = model(
  'File',
  new Schema(
    {
      owner,
      name: { type: String, required: true },
      folder: { type: Types.ObjectId, ref: 'FileFolder', default: null },
      team: { type: Types.ObjectId, ref: 'Team', default: null, index: true },
      pinnedBy: [{ type: Types.ObjectId, ref: 'User' }],
      description: String,
      mimeType: String,
      size: Number,
      version: { type: Number, default: 1 }, // current version number
      lastUploadedBy: { type: Types.ObjectId, ref: 'User' },
      // Content of a file that has only one version; later versions are stored in FileVersion
      data: { type: Buffer, select: false },
    },
    { timestamps: true }
  )
);

// One record per file version; storageKey looks like files/<fileId>/v3
export const FileVersion = model(
  'FileVersion',
  new Schema(
    {
      file: { type: Types.ObjectId, ref: 'File', required: true, index: true },
      version: { type: Number, required: true },
      storageKey: { type: String, unique: true },
      name: String,
      mimeType: String,
      size: Number,
      uploadedBy: { type: Types.ObjectId, ref: 'User' },
      note: String,
      restoredFrom: Number,
      data: { type: Buffer, select: false },
    },
    { timestamps: true }
  ).index({ file: 1, version: 1 }, { unique: true })
);

// Connections
// pairKey is both ids sorted and joined, so only one connection can exist per pair
export const pairKey = (a, b) => [String(a), String(b)].sort().join(':');
export const Connection = model(
  'Connection',
  new Schema(
    {
      requester: { type: Types.ObjectId, ref: 'User', required: true, index: true },
      recipient: { type: Types.ObjectId, ref: 'User', required: true, index: true },
      pairKey: { type: String, unique: true },
      status: { type: String, enum: ['pending', 'accepted'], default: 'pending' },
      acceptedAt: Date,
    },
    { timestamps: true }
  )
);

// Publications
export const Publication = model(
  'Publication',
  new Schema(
    {
      owner,
      title: { type: String, required: true, trim: true },
      authors: [String],
      type: { type: String, enum: ['journal', 'conference', 'book-chapter', 'thesis', 'preprint', 'other'], default: 'journal' },
      status: { type: String, enum: ['published', 'accepted', 'under-review', 'draft'], default: 'published' },
      venue: String,
      year: Number,
      volume: String,
      pages: String,
      doi: String,
      url: String,
      abstract: String,
      citations: { type: Number, default: 0, min: 0 },
      citationHistory: [{ _id: false, date: { type: Date, default: Date.now }, count: Number, source: String }],
      citationsUpdatedAt: Date,
    },
    { timestamps: true }
  )
);

// Research teams
export const Team = model(
  'Team',
  new Schema(
    {
      name: { type: String, required: true, trim: true },
      description: String,
      owner: { type: Types.ObjectId, ref: 'User', required: true },
      members: [
        {
          _id: false,
          user: { type: Types.ObjectId, ref: 'User', required: true },
          role: { type: String, enum: ['owner', 'admin', 'member'], default: 'member' },
          joinedAt: { type: Date, default: Date.now },
        },
      ],
      inviteCode: { type: String, unique: true },
      // Team logo bytes are only sent by GET /teams/:id/logo
      logo: { mimeType: String, size: Number, updatedAt: Date, uploadedBy: { type: Types.ObjectId, ref: 'User' }, data: { type: Buffer, select: false } },
    },
    { timestamps: true }
  ).index({ 'members.user': 1 })
);

// Team discussion posts
export const TeamPost = model(
  'TeamPost',
  new Schema(
    { team: { type: Types.ObjectId, ref: 'Team', required: true, index: true }, author: { type: Types.ObjectId, ref: 'User' }, text: { type: String, required: true } },
    { timestamps: true }
  )
);

// Notifications
export const Notification = model(
  'Notification',
  new Schema(
    {
      user: { type: Types.ObjectId, ref: 'User', required: true, index: true },
      type: String,
      title: String,
      message: String,
      link: String, // e.g. "#/teams/<id>"
      read: { type: Boolean, default: false },
      key: String, // set for one-time notifications such as deadline reminders
      hidden: { type: Boolean, default: false }, // cleared reminders are hidden rather than deleted so they are not recreated
    },
    { timestamps: true }
  ).index({ user: 1, key: 1 }, { unique: true, partialFilterExpression: { key: { $type: 'string' } } })
);

// Chat
export const Conversation = model(
  'Conversation',
  new Schema(
    {
      participants: [{ type: Types.ObjectId, ref: 'User', required: true }],
      pairKey: { type: String, required: true, unique: true },
      lastMessageAt: Date,
      lastMessage: { id: { type: Types.ObjectId, ref: 'Message' }, text: String, sender: { type: Types.ObjectId, ref: 'User' }, attachments: { type: Number, default: 0 }, unsent: Boolean },
      reads: [{ _id: false, user: { type: Types.ObjectId, ref: 'User' }, at: Date }],
      // "Delete conversation" and "Clear chat" are per user:
      cleared: [{ _id: false, user: { type: Types.ObjectId, ref: 'User' }, at: Date }],
      hiddenFor: [{ type: Types.ObjectId, ref: 'User' }],
    },
    { timestamps: true }
  ).index({ participants: 1, lastMessageAt: -1 })
);
export const Message = model(
  'Message',
  new Schema(
    {
      conversation: { type: Types.ObjectId, ref: 'Conversation', required: true },
      sender: { type: Types.ObjectId, ref: 'User', required: true },
      text: { type: String, maxlength: 4000, default: '' },
      attachments: [{ _id: false, id: { type: Types.ObjectId, ref: 'ChatFile' }, name: String, ext: String, mimeType: String, size: Number, image: Boolean }],
      // Delivered = synced by the recipient's app; seen = conversation opened
      deliveredAt: { type: Date, default: null },
      readAt: { type: Date, default: null },
      replyTo: { type: Types.ObjectId, ref: 'Message', default: null },
      // Unsent messages keep their timestamp and a short audit note, but not the content
      unsentAt: { type: Date, default: null },
      unsentInfo: { _id: false, hadText: Boolean, attachments: Number },
      hiddenFor: [{ type: Types.ObjectId, ref: 'User' }],
    },
    { timestamps: true }
  ).index({ conversation: 1, createdAt: 1 })
);
// Attachment content, served only to the two participants
export const ChatFile = model(
  'ChatFile',
  new Schema(
    {
      conversation: { type: Types.ObjectId, ref: 'Conversation', required: true, index: true },
      message: { type: Types.ObjectId, ref: 'Message' },
      uploader: { type: Types.ObjectId, ref: 'User', required: true },
      name: String, ext: String, mimeType: String, size: Number,
      data: { type: Buffer, select: false },
    },
    { timestamps: true }
  )
);

// One draft per user and conversation
export const ChatDraft = model(
  'ChatDraft',
  new Schema(
    {
      user: { type: Types.ObjectId, ref: 'User', required: true },
      conversation: { type: Types.ObjectId, ref: 'Conversation', required: true },
      text: { type: String, maxlength: 4000, default: '' },
    },
    { timestamps: true }
  ).index({ user: 1, conversation: 1 }, { unique: true })
);

// Problem reports
export const REPORT_CATEGORIES = ['bug', 'technical', 'user', 'feature', 'feedback'];
export const REPORT_STATUSES = ['pending', 'in-review', 'resolved', 'rejected'];
export const Report = model(
  'Report',
  new Schema(
    {
      user: { type: Types.ObjectId, ref: 'User', required: true, index: true },
      category: { type: String, enum: REPORT_CATEGORIES, required: true },
      subject: { type: String, required: true, trim: true, maxlength: 150 },
      description: { type: String, required: true, maxlength: 5000 },
      aboutUser: { type: String, trim: true, maxlength: 150 },
      attachment: { name: String, ext: String, mimeType: String, size: Number, data: { type: Buffer, select: false } },
      status: { type: String, enum: REPORT_STATUSES, default: 'pending', index: true },
      response: { type: String, maxlength: 3000 },
      respondedBy: { type: Types.ObjectId, ref: 'User' },
      respondedAt: Date,
      history: [{ _id: false, status: String, note: String, by: { type: Types.ObjectId, ref: 'User' }, at: { type: Date, default: Date.now } }],
      // Reporters can delete a report until it has been reviewed; after that it is only hidden from them
      // (userDeletedAt). Admins archive first (archivedAt) and can then delete permanently.
      userDeletedAt: { type: Date, default: null },
      archivedAt: { type: Date, default: null },
      archivedBy: { type: Types.ObjectId, ref: 'User' },
    },
    { timestamps: true }
  )
);
export const reportUnreviewed = (r) => r.status === 'pending' && !r.response && !(r.history || []).some((h) => h.status !== 'pending' || h.note);

// Lab Notebook. Each saved change of an experiment creates an ExperimentVersion; versions are never
// edited or deleted while the experiment exists.
export const EXPERIMENT_STATUSES = ['draft', 'active', 'on-hold', 'completed', 'archived'];
export const EXPERIMENT_TEXT = {
  objective: 5000, researchQuestion: 2000, hypothesis: 3000, description: 10000, materials: 10000, procedure: 20000,
  expectedResults: 5000, observations: 20000, results: 20000, conclusion: 10000, challenges: 10000,
};
export const EXPERIMENT_VERSIONED = ['title', 'category', ...Object.keys(EXPERIMENT_TEXT), 'project', 'startDate', 'endDate', 'status', 'tags'];
// EXP-2026-0007 style ids, one counter per year
export const Counter = model('Counter', new Schema({ key: { type: String, unique: true, required: true }, seq: { type: Number, default: 0 } }));
export const Experiment = model(
  'Experiment',
  new Schema(
    {
      owner,
      code: { type: String, required: true, unique: true },
      title: { type: String, required: true, trim: true, maxlength: 200 },
      category: { type: String, trim: true, maxlength: 60, default: '' },
      ...Object.fromEntries(Object.entries(EXPERIMENT_TEXT).map(([k, max]) => [k, { type: String, maxlength: max, default: '' }])),
      project: { type: Types.ObjectId, ref: 'Project', default: null },
      startDate: { type: Date, default: null },
      endDate: { type: Date, default: null },
      status: { type: String, enum: EXPERIMENT_STATUSES, default: 'draft', index: true },
      tags: [{ type: String, trim: true, maxlength: 40 }],
      collaborators: [{ _id: false, user: { type: Types.ObjectId, ref: 'User', required: true }, role: { type: String, enum: ['editor', 'viewer'], default: 'viewer' }, addedBy: { type: Types.ObjectId, ref: 'User' }, addedAt: { type: Date, default: Date.now } }],
      pinnedBy: [{ type: Types.ObjectId, ref: 'User' }],
      version: { type: Number, default: 1 },
      lastEditedBy: { type: Types.ObjectId, ref: 'User' },
    },
    { timestamps: true }
  ).index({ owner: 1, updatedAt: -1 }).index({ 'collaborators.user': 1, updatedAt: -1 }).index({ tags: 1 }).index({ category: 1 })
);
export const ExperimentEntry = model(
  'ExperimentEntry',
  new Schema(
    {
      experiment: { type: Types.ObjectId, ref: 'Experiment', required: true },
      author: { type: Types.ObjectId, ref: 'User', required: true },
      entryDate: { type: Date, required: true },
      title: { type: String, trim: true, maxlength: 200, default: '' },
      objective: { type: String, maxlength: 5000, default: '' },
      procedure: { type: String, maxlength: 10000, default: '' },
      observations: { type: String, maxlength: 10000, default: '' },
      measurements: { type: String, maxlength: 10000, default: '' },
      unexpected: { type: String, maxlength: 5000, default: '' },
      challenges: { type: String, maxlength: 5000, default: '' },
      nextSteps: { type: String, maxlength: 5000, default: '' },
      lastEditedBy: { type: Types.ObjectId, ref: 'User' },
    },
    { timestamps: true }
  ).index({ experiment: 1, entryDate: -1 })
);
export const ExperimentAttachment = model(
  'ExperimentAttachment',
  new Schema(
    {
      experiment: { type: Types.ObjectId, ref: 'Experiment', required: true, index: true },
      entry: { type: Types.ObjectId, ref: 'ExperimentEntry', default: null },
      uploader: { type: Types.ObjectId, ref: 'User', required: true },
      name: String, ext: String, mimeType: String, size: Number, image: Boolean,
      data: { type: Buffer, select: false },
    },
    { timestamps: true }
  )
);
export const ExperimentVersion = model(
  'ExperimentVersion',
  new Schema(
    {
      experiment: { type: Types.ObjectId, ref: 'Experiment', required: true },
      version: { type: Number, required: true },
      action: { type: String, enum: ['created', 'edited', 'restored'], required: true },
      restoredFrom: Number,
      changed: [String],
      snapshot: { type: Schema.Types.Mixed, required: true },
      editedBy: { type: Types.ObjectId, ref: 'User', required: true },
    },
    { timestamps: true }
  ).index({ experiment: 1, version: -1 }, { unique: true })
);
export const ExperimentActivity = model(
  'ExperimentActivity',
  new Schema(
    {
      experiment: { type: Types.ObjectId, ref: 'Experiment', required: true },
      user: { type: Types.ObjectId, ref: 'User', required: true },
      action: { type: String, required: true },
      detail: { type: String, maxlength: 300, default: '' },
    },
    { timestamps: true }
  ).index({ experiment: 1, createdAt: -1 })
);

// Contributions for the team heatmap, written only by user actions. `key` is unique per user:
//   once    first time only (creating a paper, completing a task)
//   perDay  once per item per day
//   cap     every action up to a daily limit (discussion posts)
export const ACTIVITY_TYPES = {
  'project-created': { rule: 'once', label: 'Created a project' },
  'progress-updated': { rule: 'perDay', label: 'Updated project progress' },
  'paper-added': { rule: 'once', label: 'Added a paper to the library' },
  'paper-updated': { rule: 'perDay', label: 'Updated a paper' },
  'publication-added': { rule: 'once', label: 'Added a publication' },
  'file-uploaded': { rule: 'once', label: 'Uploaded a research file' },
  'file-version': { rule: 'perDay', label: 'Uploaded a new file version' },
  'task-created': { rule: 'once', label: 'Created a task' },
  'task-completed': { rule: 'once', label: 'Completed a task' },
  'team-post': { rule: 'cap', cap: 10, label: 'Posted in a team discussion' },
  'chat-message': { rule: 'perDay', label: 'Messaged a collaborator' },
};
export const Activity = model(
  'Activity',
  new Schema(
    {
      user: { type: Types.ObjectId, ref: 'User', required: true },
      team: { type: Types.ObjectId, ref: 'Team', default: null },
      type: { type: String, enum: Object.keys(ACTIVITY_TYPES), required: true },
      target: { type: Types.ObjectId, required: true },
      title: String,
      day: { type: String, required: true }, // YYYY-MM-DD in the user's time zone
      key: { type: String, required: true },
    },
    { timestamps: true }
  ).index({ user: 1, key: 1 }, { unique: true }).index({ user: 1, day: 1 }).index({ team: 1, day: 1 })
);
const localDayOf = (user, at = Date.now()) => new Date(at - (Number(user?.reminderSettings?.tzOffset) || 0) * 60000).toISOString().slice(0, 10);
// Never throws, so a failed or duplicate record cannot break the action itself
export async function recordActivity(user, type, { target, team = null, title = '' } = {}) {
  try {
    const def = ACTIVITY_TYPES[type];
    if (!def || !user?._id || !target) return;
    const day = localDayOf(user);
    if (def.rule === 'cap' && (await Activity.countDocuments({ user: user._id, type, day })) >= def.cap) return;
    const key = def.rule === 'perDay' ? `${type}:${target}:${day}` : `${type}:${target}`;
    await Activity.create({ user: user._id, team: team || null, type, target, title: String(title).slice(0, 140), day, key });
  } catch (e) {
    if (e?.code !== 11000) console.error('Could not record activity:', e.message);
  }
}

// Notification type -> preference that can turn it off (unlisted types are always sent)
const NOTIFY_PREF = { connection: 'connections', team: 'teams', post: 'teams', lab: 'teams', task: 'tasks', deadline: 'deadlines', report: 'reports' };

// Never notifies the user who triggered the event
export async function notify(userIds, data, actorId) {
  let ids = [...new Set([].concat(userIds).filter(Boolean).map(String))].filter((id) => id !== String(actorId || ''));
  const pref = NOTIFY_PREF[data.type];
  if (pref && ids.length) {
    const off = await User.find({ _id: { $in: ids }, [`notificationPrefs.${pref}`]: false }).select('_id');
    const skip = new Set(off.map((u) => String(u._id)));
    ids = ids.filter((id) => !skip.has(id));
  }
  if (!ids.length) return;
  await Notification.insertMany(ids.map((user) => ({ user, ...data })), { ordered: false }).catch(() => {});
}

// Deleting a user removes their experiments; they are removed as collaborator elsewhere and
// their records in other people's experiments are kept.
async function labCleanup(userId) {
  const mine = (await Experiment.find({ owner: userId }).select('_id')).map((e) => e._id);
  return [
    Experiment.deleteMany({ owner: userId }),
    ExperimentEntry.deleteMany({ experiment: { $in: mine } }),
    ExperimentAttachment.deleteMany({ experiment: { $in: mine } }),
    ExperimentVersion.deleteMany({ experiment: { $in: mine } }),
    ExperimentActivity.deleteMany({ experiment: { $in: mine } }),
    Experiment.updateMany({ 'collaborators.user': userId }, { $pull: { collaborators: { user: userId }, pinnedBy: userId } }),
  ];
}

export async function deleteUserCompletely(userId) {
  // check first so the protected account is never partially deleted
  if (await User.exists({ _id: userId, isSystemAdmin: true })) throw protectedError();
  const conversations = (await Conversation.find({ participants: userId }).select('_id')).map((c) => c._id);
  const ownedTeams = (await Team.find({ owner: userId }).select('_id')).map((t) => t._id);
  const ownedFileIds = (await FileDoc.find({ $or: [{ owner: userId }, { team: { $in: ownedTeams } }] }).select('_id')).map((f) => f._id);
  await Promise.all([
    Project.deleteMany({ owner: userId }),
    Paper.deleteMany({ owner: userId }),
    PaperFolder.deleteMany({ owner: userId }),
    Task.deleteMany({ $or: [{ owner: userId, team: null }, { team: { $in: ownedTeams } }] }),
    Task.updateMany({ assignee: userId }, { assignee: null }),
    FileDoc.deleteMany({ $or: [{ owner: userId }, { team: { $in: ownedTeams } }] }),
    FileVersion.deleteMany({ file: { $in: ownedFileIds } }),
    FileFolder.deleteMany({ owner: userId }),
    Publication.deleteMany({ owner: userId }),
    Connection.deleteMany({ $or: [{ requester: userId }, { recipient: userId }] }),
    Notification.deleteMany({ user: userId }),
    TeamPost.deleteMany({ team: { $in: ownedTeams } }),
    Team.deleteMany({ owner: userId }),
    Team.updateMany({}, { $pull: { members: { user: userId } } }),
    User.updateMany({ savedPeople: userId }, { $pull: { savedPeople: userId } }),
    Conversation.deleteMany({ _id: { $in: conversations } }),
    Message.deleteMany({ conversation: { $in: conversations } }),
    ChatFile.deleteMany({ conversation: { $in: conversations } }),
    ChatDraft.deleteMany({ $or: [{ user: userId }, { conversation: { $in: conversations } }] }),
    Report.deleteMany({ user: userId }),
    ...(await labCleanup(userId)),
    Activity.deleteMany({ user: userId }),
    PasswordReset.deleteMany({ user: userId }),
  ]);
  await User.deleteOne({ _id: userId });
}

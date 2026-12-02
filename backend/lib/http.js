import mongoose from 'mongoose';

// Forwards rejected promises from async handlers to the error middleware
export const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);

export const fail = (res, code, error) => res.status(code).json({ error });
export const notFound = (res, what) => res.status(404).json({ error: `${what} not found.` });

export const pick = (body, fields) => Object.fromEntries(fields.filter((f) => body[f] !== undefined).map((f) => [f, body[f]]));

// Accepts an array or a comma-separated string
export const toList = (v) => (Array.isArray(v) ? v : String(v || '').split(',')).map((s) => String(s).trim()).filter(Boolean);

// Works for ObjectIds and populated documents
export const same = (a, b) => String(a?._id ?? a) === String(b?._id ?? b);

export const validId = (id) => mongoose.isValidObjectId(id);

export const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

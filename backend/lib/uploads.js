import multer from 'multer';

// Upload validation shared by chat, lab attachments, problem reports and team logos.
// A file must have an allowed extension, a matching MIME type and matching leading bytes,
// so renamed executables or scripts are rejected.
const ole = (b) => b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])); // old Office files
const zip = (b) => b.length > 4 && b[0] === 0x50 && b[1] === 0x4b && [0x03, 0x05, 0x07].includes(b[2]); // ZIP, DOCX, XLSX, PPTX
export const pdf = (b) => b.subarray(0, 5).toString('latin1') === '%PDF-';
export const png = (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
export const jpeg = (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
export const webp = (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP';
// Plain text: no NUL bytes and not an executable or HTML document
export const text = (b) => {
  const head = b.subarray(0, 8192);
  if (head.includes(0)) return false;
  const start = head.toString('utf8').trimStart().slice(0, 64).toLowerCase();
  return !start.startsWith('mz') && !start.startsWith('#!') && !/^<(!doctype|html|script|svg)/.test(start);
};
const OCTET = 'application/octet-stream'; // sent by some systems for Office files; the content check still applies

export const FILE_TYPES = {
  pdf: { mime: 'application/pdf', accept: ['application/pdf'], check: pdf },
  doc: { mime: 'application/msword', accept: ['application/msword', OCTET], check: ole },
  docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', accept: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', OCTET, 'application/zip'], check: zip },
  xls: { mime: 'application/vnd.ms-excel', accept: ['application/vnd.ms-excel', OCTET], check: ole },
  xlsx: { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', accept: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', OCTET, 'application/zip'], check: zip },
  ppt: { mime: 'application/vnd.ms-powerpoint', accept: ['application/vnd.ms-powerpoint', OCTET], check: ole },
  pptx: { mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', accept: ['application/vnd.openxmlformats-officedocument.presentationml.presentation', OCTET, 'application/zip'], check: zip },
  txt: { mime: 'text/plain', accept: ['text/plain'], check: text },
  csv: { mime: 'text/csv', accept: ['text/csv', 'text/plain', 'application/csv', 'application/vnd.ms-excel', 'text/x-csv'], check: text },
  jpg: { mime: 'image/jpeg', accept: ['image/jpeg', 'image/pjpeg'], check: jpeg, image: true },
  jpeg: { mime: 'image/jpeg', accept: ['image/jpeg', 'image/pjpeg'], check: jpeg, image: true },
  png: { mime: 'image/png', accept: ['image/png'], check: png, image: true },
  webp: { mime: 'image/webp', accept: ['image/webp'], check: webp, image: true },
  zip: { mime: 'application/zip', accept: ['application/zip', 'application/x-zip-compressed', 'application/x-zip', OCTET], check: zip },
};
export const CHAT_TYPES = Object.keys(FILE_TYPES);
export const IMAGE_TYPES = ['png', 'jpg', 'jpeg', 'webp'];
export const REPORT_TYPES = ['png', 'jpg', 'jpeg', 'webp', 'pdf', 'txt'];

export const MB = 1024 * 1024;
export const fmtMB = (n) => `${Math.round((n / MB) * 10) / 10} MB`;

// Removes path parts, control characters and unusual symbols; max 120 characters
export const safeName = (name) =>
  String(name || 'file').replace(/^.*[\\/]/, '').replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '').replace(/\s+/g, ' ').trim().slice(-120) || 'file';

// Returns { name, ext, mimeType, size, image, data } or { error }
export function checkFile(file, allowed, maxBytes) {
  const name = safeName(file.originalname);
  const ext = (name.match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase();
  const type = FILE_TYPES[ext];
  if (!type || !allowed.includes(ext)) return { error: `"${name}" is not an allowed file type. Allowed: ${allowed.map((e) => e.toUpperCase()).join(', ')}.` };
  if (!file.size) return { error: `"${name}" is empty.` };
  if (file.size > maxBytes) return { error: `"${name}" is too large (${fmtMB(file.size)}). The limit is ${fmtMB(maxBytes)}.` };
  if (!type.accept.includes(String(file.mimetype).toLowerCase())) return { error: `"${name}" does not look like a real ${ext.toUpperCase()} file.` };
  if (!type.check(file.buffer)) return { error: `"${name}" does not look like a real ${ext.toUpperCase()} file.` };
  return { name, ext, mimeType: type.mime, size: file.size, image: !!type.image, data: file.buffer };
}

// Multer with in-memory storage; limit errors become 400 responses
export function uploadParser(field, { maxFiles = 1, maxBytes = 10 * MB } = {}) {
  const m = multer({ storage: multer.memoryStorage(), limits: { fileSize: maxBytes, files: maxFiles, fields: 20 } });
  const mw = maxFiles > 1 ? m.array(field, maxFiles) : m.single(field);
  return (req, res, next) =>
    mw(req, res, (err) => {
      if (!err) return next();
      const msg = {
        LIMIT_FILE_SIZE: `A file is too large. The limit is ${fmtMB(maxBytes)} per file.`,
        LIMIT_FILE_COUNT: `You can send up to ${maxFiles} files at once.`,
        LIMIT_UNEXPECTED_FILE: `You can send up to ${maxFiles} file${maxFiles > 1 ? 's' : ''} at once.`,
      }[err.code] || 'The upload could not be read.';
      res.status(400).json({ error: msg });
    });
}

// Only validated images are served inline; everything else is sent as an attachment
export function sendStored(res, file, { inline = false } = {}) {
  const ext = String(file.ext || file.name?.split('.').pop() || '').toLowerCase();
  const type = FILE_TYPES[ext];
  const mime = type?.mime || 'application/octet-stream';
  const showInline = inline && type?.image;
  const data = Buffer.isBuffer(file.data) ? file.data : Buffer.from(file.data.buffer || file.data);
  res.set({
    'Content-Type': mime,
    'Content-Length': data.length,
    'Content-Disposition': `${showInline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(safeName(file.name))}`,
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
    'Cache-Control': 'private, max-age=300',
  });
  res.send(data);
}

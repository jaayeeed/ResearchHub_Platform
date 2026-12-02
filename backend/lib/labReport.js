// PDF report for a Lab Notebook experiment, generated without a PDF library.
// Uses the built-in Helvetica fonts with WinAnsi encoding, so characters outside Latin-1 print as "?".
import zlib from 'zlib';

// Glyph widths (1/1000 em) of Helvetica and Helvetica-Bold for characters 32-126 (Adobe AFM)
const W_REG = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
const W_BOLD = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];
const WIN = { '€': 0x80, '‚': 0x82, 'ƒ': 0x83, '„': 0x84, '…': 0x85, '†': 0x86, '‡': 0x87, 'ˆ': 0x88, '‰': 0x89, 'Š': 0x8a, '‹': 0x8b, 'Œ': 0x8c, 'Ž': 0x8e, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '˜': 0x98, '™': 0x99, 'š': 0x9a, '›': 0x9b, 'œ': 0x9c, 'ž': 0x9e, 'Ÿ': 0x9f };
// Text → WinAnsi byte codes
export function encode(text) {
  const out = [];
  for (const ch of String(text).replace(/\t/g, '    ')) {
    const c = ch.codePointAt(0);
    if (c >= 32 && c <= 126) out.push(c);
    else if (WIN[ch]) out.push(WIN[ch]);
    else if (c >= 160 && c <= 255) out.push(c);
    else if (c === 0x2212) out.push(45); // minus sign
    else if (c === 0x2192) out.push(...[45, 62]); // →
    else out.push(63); // ?
  }
  return out;
}
export const width = (codes, size, bold) => codes.reduce((s, c) => s + (c >= 32 && c <= 126 ? (bold ? W_BOLD : W_REG)[c - 32] : 556), 0) * size / 1000;
const pdfString = (codes) => `(${codes.map((c) => (c === 40 || c === 41 || c === 92 ? `\\${String.fromCharCode(c)}` : c < 32 || c > 126 ? `\\${c.toString(8).padStart(3, '0')}` : String.fromCharCode(c))).join('')})`;

const PAGE = { w: 595.28, h: 841.89, margin: 54 };
const NAVY = [0.063, 0.114, 0.188], ORANGE = [0.851, 0.278, 0.039], MUTED = [0.36, 0.40, 0.47], INK = [0.12, 0.16, 0.24], LINE = [0.85, 0.88, 0.92];
const rgb = (c) => c.map((v) => v.toFixed(3)).join(' ');

class Layout {
  constructor() { this.pages = []; this.newPage(); }
  newPage() { this.ops = []; this.pages.push(this.ops); this.y = PAGE.h - PAGE.margin; }
  ensure(h) { if (this.y - h < PAGE.margin + 24) this.newPage(); }
  text(x, y, str, { size = 10.5, bold = false, color = INK } = {}) {
    this.ops.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${rgb(color)} rg ${x.toFixed(2)} ${y.toFixed(2)} Td ${pdfString(encode(str))} Tj ET`);
  }
  rect(x, y, w, h, color) { this.ops.push(`${rgb(color)} rg ${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`); }
  // Word-wraps a paragraph, splitting words that are wider than the line
  paragraph(str, { size = 10.5, bold = false, color = INK, indent = 0, lead = 1.42, gap = 6 } = {}) {
    const maxW = PAGE.w - PAGE.margin * 2 - indent;
    for (const para of String(str).replace(/\r/g, '').split('\n')) {
      const words = para.split(/ +/);
      let line = '';
      const flush = () => { this.ensure(size * lead); this.text(PAGE.margin + indent, this.y - size, line, { size, bold, color }); this.y -= size * lead; line = ''; };
      if (!para.trim()) { this.y -= size * 0.6; continue; }
      for (let w of words) {
        while (width(encode(w), size, bold) > maxW) {
          let cut = w.length;
          while (cut > 1 && width(encode(w.slice(0, cut)), size, bold) > maxW) cut--;
          if (line) flush();
          line = w.slice(0, cut); flush(); w = w.slice(cut);
        }
        const next = line ? `${line} ${w}` : w;
        if (width(encode(next), size, bold) > maxW && line) { flush(); line = w; } else line = next;
      }
      if (line) flush();
    }
    this.y -= gap;
  }
  heading(str) {
    this.ensure(42);
    this.y -= 10;
    this.text(PAGE.margin, this.y - 13, str, { size: 13, bold: true, color: NAVY });
    this.y -= 19;
    this.rect(PAGE.margin, this.y, 36, 2, ORANGE);
    this.y -= 10;
  }
  field(label, value) {
    if (!value || !String(value).trim()) return;
    this.ensure(30);
    this.text(PAGE.margin, this.y - 9, label.toUpperCase(), { size: 8, bold: true, color: MUTED });
    this.y -= 14;
    this.paragraph(value, { gap: 8 });
  }
  facts(rows) { // two-column key / value table
    for (const [k, v] of rows) {
      if (v === undefined || v === null || v === '') continue;
      const lines = [];
      const maxW = PAGE.w - PAGE.margin * 2 - 140;
      let line = '';
      for (const w of String(v).split(/ +/)) { const n = line ? `${line} ${w}` : w; if (width(encode(n), 10, false) > maxW && line) { lines.push(line); line = w; } else line = n; }
      if (line) lines.push(line);
      this.ensure(lines.length * 14 + 4);
      this.text(PAGE.margin, this.y - 10, k, { size: 9, bold: true, color: MUTED });
      lines.forEach((l, i) => this.text(PAGE.margin + 140, this.y - 10 - i * 14, l, { size: 10 }));
      this.y -= lines.length * 14 + 4;
    }
  }
}

// tz is the browser offset in minutes (Dhaka = -360)
let TZ = 0;
const zone = () => { const m = -TZ; const sign = m >= 0 ? '+' : '-'; const a = Math.abs(m); return `UTC${sign}${String(Math.floor(a / 60)).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}`; };
const fmt = (d, withTime = false) => {
  if (!d) return '';
  const local = withTime ? new Date(new Date(d).getTime() - TZ * 60000) : new Date(d);
  return local.toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}), timeZone: 'UTC' }) + (withTime ? ` (${zone()})` : '');
};
const STATUS = { draft: 'Draft', active: 'Active', 'on-hold': 'On hold', completed: 'Completed', archived: 'Archived' };

export function experimentReport({ exp, entries, attachments, generatedBy, tz = 0 }) {
  TZ = Number.isFinite(Number(tz)) && Math.abs(Number(tz)) <= 840 ? Number(tz) : 0;
  const L = new Layout();
  L.rect(0, PAGE.h - 128, PAGE.w, 128, NAVY);
  L.rect(0, PAGE.h - 132, PAGE.w, 4, ORANGE);
  L.text(PAGE.margin, PAGE.h - 46, 'RESEARCH HUB  ·  LAB NOTEBOOK REPORT', { size: 8.5, bold: true, color: [1, 0.6, 0.4] });
  let titleLine = '', titleLines = [];
  for (const w of exp.title.split(/ +/)) { const n = titleLine ? `${titleLine} ${w}` : w; if (width(encode(n), 18, true) > PAGE.w - PAGE.margin * 2 && titleLine) { titleLines.push(titleLine); titleLine = w; } else titleLine = n; }
  titleLines.push(titleLine);
  titleLines = titleLines.slice(0, 2);
  titleLines.forEach((t, i) => L.text(PAGE.margin, PAGE.h - 72 - i * 22, t, { size: 18, bold: true, color: [1, 1, 1] }));
  L.text(PAGE.margin, PAGE.h - 114, `${exp.code}   ·   ${STATUS[exp.status]}   ·   Version ${exp.version}`, { size: 10, color: [0.86, 0.89, 0.93] });
  L.y = PAGE.h - 150;

  L.facts([
    ['Experiment ID', exp.code],
    ['Owner', `${exp.owner?.name || 'Deleted user'}${exp.owner?.email ? ` (${exp.owner.email})` : ''}`],
    ['Collaborators', (exp.collaborators || []).map((c) => `${c.user?.name || 'Deleted user'} (${c.role})`).join(', ') || 'None'],
    ['Category', exp.category],
    ['Research project', exp.project?.title],
    ['Start date', fmt(exp.startDate)],
    ['End date', fmt(exp.endDate)],
    ['Created', fmt(exp.createdAt, true)],
    ['Last updated', `${fmt(exp.updatedAt, true)}${exp.lastEditedBy?.name ? ` by ${exp.lastEditedBy.name}` : ''}`],
    ['Tags', (exp.tags || []).join(', ')],
  ]);

  L.heading('Objectives and hypothesis');
  L.field('Objective', exp.objective);
  L.field('Research question', exp.researchQuestion);
  L.field('Hypothesis', exp.hypothesis);
  L.field('Description', exp.description);
  if (![exp.objective, exp.researchQuestion, exp.hypothesis, exp.description].some((x) => x?.trim())) L.paragraph('Not recorded.', { color: MUTED });

  L.heading('Materials and procedures');
  L.field('Materials and equipment', exp.materials);
  L.field('Experimental procedure', exp.procedure);
  if (![exp.materials, exp.procedure].some((x) => x?.trim())) L.paragraph('Not recorded.', { color: MUTED });

  L.heading(`Daily experiment records (${entries.length})`);
  if (!entries.length) L.paragraph('No daily records yet.', { color: MUTED });
  entries.forEach((e, i) => {
    L.ensure(110);
    L.rect(PAGE.margin, L.y - 20, PAGE.w - PAGE.margin * 2, 20, [0.94, 0.95, 0.97]);
    L.text(PAGE.margin + 8, L.y - 14, `${i + 1}. ${fmt(e.entryDate, true)}${e.title ? `  —  ${e.title}` : ''}`, { size: 10, bold: true, color: NAVY });
    L.y -= 26;
    L.paragraph(`Recorded by ${e.author?.name || 'Deleted user'}${e.lastEditedBy && String(e.lastEditedBy._id) !== String(e.author?._id) ? `, last edited by ${e.lastEditedBy.name}` : ''}`, { size: 8.5, color: MUTED, gap: 4 });
    L.field("Day's objective", e.objective);
    L.field('Procedure performed', e.procedure);
    L.field('Observations', e.observations);
    L.field('Measurements and results', e.measurements);
    L.field('Unexpected findings', e.unexpected);
    L.field('Challenges', e.challenges);
    L.field('Conclusions and next steps', e.nextSteps);
    const files = attachments.filter((a) => String(a.entry) === String(e._id));
    if (files.length) L.paragraph(`Attachments: ${files.map((a) => a.name).join(', ')}`, { size: 9, color: MUTED });
  });

  L.heading('Observations and results');
  L.field('Expected results', exp.expectedResults);
  L.field('Actual observations', exp.observations);
  L.field('Results and findings', exp.results);
  if (![exp.expectedResults, exp.observations, exp.results].some((x) => x?.trim())) L.paragraph('Not recorded.', { color: MUTED });

  L.heading('Conclusion');
  L.field('Conclusion', exp.conclusion);
  L.field('Challenges and limitations', exp.challenges);
  if (![exp.conclusion, exp.challenges].some((x) => x?.trim())) L.paragraph('Not recorded.', { color: MUTED });

  L.heading(`Attachments (${attachments.length})`);
  if (!attachments.length) L.paragraph('No attachments.', { color: MUTED });
  attachments.forEach((a) => L.paragraph(`• ${a.name}  (${(a.ext || '').toUpperCase()}, ${(a.size / 1024).toFixed(1)} KB) — uploaded by ${a.uploader?.name || 'Deleted user'} on ${fmt(a.createdAt)}${a.entry ? ', daily record' : ''}`, { size: 9.5, gap: 2 }));

  // Footer is drawn last because it needs the total page count
  const total = L.pages.length;
  L.pages.forEach((ops, i) => {
    ops.push(`${rgb(LINE)} RG 0.6 w ${PAGE.margin} 40 m ${PAGE.w - PAGE.margin} 40 l S`);
    ops.push(`BT /F1 8 Tf ${rgb(MUTED)} rg ${PAGE.margin} 28 Td ${pdfString(encode(`Research Hub · ${exp.code} · Generated ${fmt(new Date(), true)} by ${generatedBy?.name || ''}`))} Tj ET`);
    const p = encode(`Page ${i + 1} of ${total}`);
    ops.push(`BT /F1 8 Tf ${rgb(MUTED)} rg ${(PAGE.w - PAGE.margin - width(p, 8, false)).toFixed(2)} 28 Td ${pdfString(p)} Tj ET`);
  });
  return writePdf(L.pages, { title: `${exp.code} ${exp.title}`, author: generatedBy?.name || '' });
}

function writePdf(pages, { title, author }) {
  const objects = [];
  const add = (body) => { objects.push(body); return objects.length; };
  const catalog = add(null), pagesObj = add(null);
  const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const kids = [];
  for (const ops of pages) {
    const data = zlib.deflateSync(Buffer.from(ops.join('\n'), 'latin1'));
    const content = add({ stream: data });
    kids.push(add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${PAGE.w} ${PAGE.h}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${content} 0 R >>`));
  }
  objects[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
  objects[pagesObj - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
  const info = add(`<< /Title ${pdfString(encode(title))} /Author ${pdfString(encode(author))} /Creator (Research Hub) /CreationDate (D:${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}Z) >>`);
  const chunks = [Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1')];
  const offsets = [];
  let pos = chunks[0].length;
  objects.forEach((o, i) => {
    offsets.push(pos);
    const parts = o && o.stream
      ? [Buffer.from(`${i + 1} 0 obj\n<< /Length ${o.stream.length} /Filter /FlateDecode >>\nstream\n`, 'latin1'), o.stream, Buffer.from('\nendstream\nendobj\n', 'latin1')]
      : [Buffer.from(`${i + 1} 0 obj\n${o}\nendobj\n`, 'latin1')];
    parts.forEach((p) => { chunks.push(p); pos += p.length; });
  });
  const xref = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`, ...offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`)].join('');
  chunks.push(Buffer.from(`${xref}trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${pos}\n%%EOF\n`, 'latin1'));
  return Buffer.concat(chunks);
}

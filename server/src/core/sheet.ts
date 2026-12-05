/**
 * Reading and writing the two file kinds the import accepts, with no extra package:
 *  - CSV (UTF-8 with or without the byte order mark; comma, semicolon or tab between values; quotes as Excel writes them)
 *  - Excel .xlsx (the first sheet; shared strings, inline strings, numbers, booleans and dates)
 * An .xlsx file is a zip of XML files. The zip is read with Node's own zlib, the XML with a few patterns: only the parts
 * an Excel sheet uses are read. Formulas give the value Excel saved with them. Nothing in the file is ever run.
 */
import * as zlib from 'zlib';

export const MAX_ROWS = 50000;
export type Table = { headers: string[]; rows: string[][] };

// ---------- CSV
export function readCsv(buf: Buffer): string[][] {
  let text = buf.toString('utf8');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const first = text.split(/\r?\n/, 1)[0] ?? '';
  const count = (ch: string) => first.split(ch).length - 1;
  const sep = count('\t') > count(',') && count('\t') > count(';') ? '\t' : count(';') > count(',') ? ';' : ',';
  const rows: string[][] = []; let row: string[] = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

export function writeCsv(rows: (string | number | null | undefined)[][]): Buffer {
  const esc = (v: unknown) => { const s = v == null ? '' : String(v); return /[",;\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return Buffer.from('﻿' + rows.map((r) => r.map(esc).join(',')).join('\r\n') + '\r\n', 'utf8');
}

// ---------- zip
type ZipEntry = { name: string; data: Buffer };
function unzip(buf: Buffer, wanted: (name: string) => boolean): Map<string, Buffer> {
  // the central directory is found from the end record, so files with comments or data descriptors read correctly
  let end = -1; for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  if (end < 0) throw new Error('not a zip file');
  const count = buf.readUInt16LE(end + 10); let p = buf.readUInt32LE(end + 16); const out = new Map<string, Buffer>();
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('the zip directory is damaged');
    const method = buf.readUInt16LE(p + 10), size = buf.readUInt32LE(p + 20), full = buf.readUInt32LE(p + 24), nameLen = buf.readUInt16LE(p + 28), extra = buf.readUInt16LE(p + 30), comment = buf.readUInt16LE(p + 32), local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen); p += 46 + nameLen + extra + comment;
    if (!wanted(name)) continue;
    if (full > 200 * 1024 * 1024) throw new Error('a part of the file is too large');
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28), raw = buf.subarray(start, start + size);
    out.set(name, method === 0 ? Buffer.from(raw) : method === 8 ? zlib.inflateRawSync(raw, { maxOutputLength: 210 * 1024 * 1024 }) : (() => { throw new Error('this zip compression is not supported'); })());
  }
  return out;
}

function crc32(b: Buffer): number { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; }
function zip(entries: ZipEntry[]): Buffer {
  const parts: Buffer[] = [], dir: Buffer[] = []; let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8'), body = zlib.deflateRawSync(e.data), crc = crc32(e.data);
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(body.length, 18); local.writeUInt32LE(e.data.length, 22); local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(0x0800, 8); central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc, 16); central.writeUInt32LE(body.length, 20); central.writeUInt32LE(e.data.length, 24); central.writeUInt16LE(name.length, 28); central.writeUInt32LE(offset, 42);
    parts.push(local, name, body); dir.push(central, name); offset += local.length + name.length + body.length;
  }
  const dirBuf = Buffer.concat(dir), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(dirBuf.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, dirBuf, end]);
}

// ---------- xlsx
const XML_ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unxml = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : XML_ENT[e.toLowerCase()]));
const textOf = (xml: string) => [...xml.matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g)].map((m) => unxml(m[1])).join('');
const colIndex = (ref: string) => { let n = 0; for (const ch of ref.replace(/\d+$/, '')) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; };

/** An Excel date number (days since 30 December 1899) as YYYY-MM-DD, with the time if it has one. */
export function excelDate(serial: number): string {
  const ms = Math.round((serial - 25569) * 86400000), d = new Date(ms), day = d.toISOString().slice(0, 10);
  const secs = Math.round((serial % 1) * 86400); return secs ? `${day} ${d.toISOString().slice(11, 16)}` : day;
}

export function readXlsx(buf: Buffer): string[][] {
  const files = unzip(buf, (n) => /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|styles\.xml|worksheets\/[^/]+\.xml)$/.test(n));
  const str = (n: string) => files.get(n)?.toString('utf8') ?? '';
  // the first sheet in the workbook's own order, through its relation
  const wb = str('xl/workbook.xml'), firstRid = /<(?:\w+:)?sheet\b[^>]*\br:id="([^"]+)"/.exec(wb)?.[1] ?? /<(?:\w+:)?sheet\b[^>]*\bid="([^"]+)"/.exec(wb)?.[1];
  const rels = str('xl/_rels/workbook.xml.rels'), target = firstRid ? new RegExp(`<Relationship\\b[^>]*Id="${firstRid}"[^>]*Target="([^"]+)"`).exec(rels)?.[1] ?? new RegExp(`<Relationship\\b[^>]*Target="([^"]+)"[^>]*Id="${firstRid}"`).exec(rels)?.[1] : undefined;
  const sheetName = target ? `xl/${target.replace(/^\/?xl\//, '').replace(/^\.\//, '')}` : [...files.keys()].filter((n) => n.startsWith('xl/worksheets/')).sort()[0];
  const sheet = sheetName ? str(sheetName) : ''; if (!sheet) throw new Error('the workbook has no sheet');
  const shared = [...str('xl/sharedStrings.xml').matchAll(/<(?:\w+:)?si>([\s\S]*?)<\/(?:\w+:)?si>/g)].map((m) => textOf(m[1]));
  // which cell styles are dates: built in number formats 14 to 22 and 45 to 47, and custom formats with day, month or year letters
  const styles = str('xl/styles.xml'), custom = new Map<number, string>();
  for (const m of styles.matchAll(/<(?:\w+:)?numFmt\b[^>]*numFmtId="(\d+)"[^>]*formatCode="([^"]*)"/g)) custom.set(Number(m[1]), unxml(m[2]));
  const xfs = /<(?:\w+:)?cellXfs\b[^>]*>([\s\S]*?)<\/(?:\w+:)?cellXfs>/.exec(styles)?.[1] ?? '';
  const isDate = [...xfs.matchAll(/<(?:\w+:)?xf\b([^>]*)\/?>/g)].map((m) => { const id = Number(/numFmtId="(\d+)"/.exec(m[1])?.[1] ?? 0); return (id >= 14 && id <= 22) || (id >= 45 && id <= 47) || (custom.has(id) && /[dmy]/i.test(custom.get(id)!.replace(/"[^"]*"|\[[^\]]*\]/g, ''))); });
  const rows: string[][] = [];
  for (const rm of sheet.matchAll(/<(?:\w+:)?row\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?row>/g)) {
    const r = Number(/\br="(\d+)"/.exec(rm[1])?.[1] ?? rows.length + 1) - 1, out: string[] = [];
    let next = 0;
    for (const cm of rm[2].matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
      const attrs = cm[1], body = cm[2] ?? '', ref = /\br="([A-Z]+\d+)"/.exec(attrs)?.[1], at = ref ? colIndex(ref) : next; next = at + 1;
      const t = /\bt="(\w+)"/.exec(attrs)?.[1] ?? 'n', s = Number(/\bs="(\d+)"/.exec(attrs)?.[1] ?? -1), v = /<(?:\w+:)?v>([\s\S]*?)<\/(?:\w+:)?v>/.exec(body)?.[1];
      let val = '';
      if (t === 's') val = shared[Number(v)] ?? '';
      else if (t === 'inlineStr') val = textOf(body);
      else if (t === 'b') val = v === '1' ? 'TRUE' : 'FALSE';
      else if (t === 'str' || t === 'e') val = v != null ? unxml(v) : '';
      else if (v != null) { const num = Number(v); val = s >= 0 && isDate[s] && Number.isFinite(num) ? excelDate(num) : String(num); }
      out[at] = val;
    }
    if (rows.length > MAX_ROWS + 1) break;
    rows[r] = Array.from(out, (x) => x ?? '');
  }
  return Array.from(rows, (x) => x ?? []).filter((x) => x.some((c) => String(c).trim() !== ''));
}

/** A one sheet .xlsx file: the first row in bold as headings, text cells as inline strings, numbers as numbers. Used for the templates and the tests. */
export type XCell = string | number | null | undefined | { date: number };
export function writeXlsx(rows: XCell[][], sheetName = 'Sheet1'): Buffer {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const col = (i: number) => { let s = ''; i++; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
  const body = rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => { const ref = `${col(ci)}${ri + 1}`, st = ri === 0 ? ' s="1"' : ''; if (v == null || v === '') return ''; if (typeof v === 'object') return `<c r="${ref}" s="2"><v>${v.date}</v></c>`; return typeof v === 'number' ? `<c r="${ref}"${st}><v>${v}</v></c>` : `<c r="${ref}" t="inlineStr"${st}><is><t xml:space="preserve">${esc(String(v))}</t></is></c>`; }).join('')}</row>`).join('');
  const x = (s: string) => Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${s}`, 'utf8');
  return zip([
    { name: '[Content_Types].xml', data: x('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>') },
    { name: '_rels/.rels', data: x('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>') },
    { name: 'xl/workbook.xml', data: x(`<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${esc(sheetName)}" sheetId="1" r:id="rId1"/></sheets></workbook>`) },
    { name: 'xl/_rels/workbook.xml.rels', data: x('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>') },
    { name: 'xl/styles.xml', data: x('<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="1"><fill><patternFill patternType="none"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>') },
    { name: 'xl/worksheets/sheet1.xml', data: x(`<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${body}</sheetData></worksheet>`) },
  ]);
}

/** Either kind of file as headings plus rows. The kind is read from the file's first bytes, not its name. */
export function readTable(buf: Buffer): Table {
  if (!buf.length) throw new Error('the file is empty');
  const rows = buf[0] === 0x50 && buf[1] === 0x4b ? readXlsx(buf) : readCsv(buf);
  if (!rows.length) throw new Error('the file has no rows');
  const headers = rows[0].map((h) => String(h ?? '').trim()), body = rows.slice(1).map((r) => headers.map((_, i) => String(r[i] ?? '').trim()));
  return { headers, rows: body };
}

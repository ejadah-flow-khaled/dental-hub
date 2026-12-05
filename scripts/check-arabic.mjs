#!/usr/bin/env node
/**
 * Arabic check for Dental Hub. Run from the project folder: node scripts/check-arabic.mjs   (add --json for the raw result, --dead to list unused keys)
 * Ends with code 1 when it finds:
 *  1. a text the web app passes to a translation helper (t, tf, tr, ta, tm, ti, ts, td, their local wrappers, opts(), tab lists) that has no Arabic;
 *  2. an English text shown on screen that never goes through a helper (JSX text, and placeholder, title, aria-label, alt, label attributes
 *     and label, title, hint, placeholder fields), apart from the allowed names below;
 *  3. a sentence the server can send to a screen (the text of every thrown exception, the reasons returned as { error }, the password rules)
 *     that has no Arabic in web/src/ar_srv.ts or the dictionaries, or a sentence with variable parts that has no pattern in ar_srv.ts;
 *  4. an Arabic value that is empty or holds a long dash;
 *  5. a dictionary file in web/src that lib.ts does not load.
 * It also lists (without failing) keys defined in two files with different Arabic, and which one shows on screen.
 * The parser is the one that ships inside vite (a development package), so no package is added.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEB = path.join(ROOT, 'web', 'src'), SERVER = path.join(ROOT, 'server', 'src');
const { parseSync } = createRequire(path.join(ROOT, 'package.json'))('vite');

// Names that stay as they are on an Arabic screen: brands, units, standards, file kinds, sample values.
export const KEEP = new Set(['Dental Hub', 'Dental', 'Hub', 'CBCT', 'STL', 'QR', 'PDF', 'SMS', 'WhatsApp', 'SMTP', 'IMAP', 'TLS', 'STARTTLS', 'API', 'DICOM', 'FDI', 'ONNX', 'MIT', 'AGPL', 'OSCE',
  'IT', 'ID', 'mm', 'cm', 'ms', 's', 'px', 'kV', 'mA', 'EGP', 'HU', 'Whisper', 'Google Authenticator', 'Microsoft Authenticator', 'Aegis', 'Meta', 'OpenAI', 'Tauri', 'Steiner', 'Downs', 'McNamara',
  'A', 'B', 'L', 'R', 'x', 'y', 'z', 'OK', 'IOS', 'PNG', 'JPEG', 'WEBP', 'GLB', 'OBJ', 'PLY', 'ZIP', 'JSON', 'CSV', 'HTTPS', 'URL', 'v26.0', 'INBOX', 'English', 'العربية']);
const LETTERS = /[A-Za-z]{2,}/, ARABIC = /[\u0600-\u06FF]/, DASH = /[\u2014\u2013]/;
const isKeep = (s) => KEEP.has(s) || /^&[a-z]+;$/.test(s) || /^node scripts\//.test(s) || /^[\d\s.]*(mm|px|cm|ms|s|mm\/px|kV|mA)$/.test(s) || /^[a-z_]+(, [a-z_]+)+$/.test(s) || /^[A-Z0-9_.:/@#%+\-\s·()×]+$/.test(s) || /^https?:|^\/|@[a-z]|\.test\b|example\.com|^[a-z0-9_.-]+$/.test(s);

function each(n, f) { if (!n || typeof n !== 'object') return; if (Array.isArray(n)) { for (const x of n) each(x, f); return; } f(n); for (const k in n) if (k !== 'start' && k !== 'end') each(n[k], f); }
function files(dir, test) { const out = []; (function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) { if (e.name !== 'test' && e.name !== 'node_modules') walk(p); } else if (test(e.name)) out.push(p); } })(dir); return out; }
const parse = (file) => { const r = parseSync(file, fs.readFileSync(file, 'utf8')); if (r.errors?.length) throw new Error(`${file}: ${r.errors[0].message}`); return r.program; };
const strOf = (n) => (n?.type === 'Literal' && typeof n.value === 'string' ? n.value : n?.type === 'TemplateLiteral' && !n.expressions.length ? n.quasis[0].value.cooked : null);
const rel = (f) => path.relative(ROOT, f);

// ---------- 1. dictionaries
export function loadDicts() {
  const dicts = {};
  for (const name of fs.readdirSync(WEB).filter((f) => /^ar.*\.ts$/.test(f) || f === 'lib.ts')) {
    const file = path.join(WEB, name);
    each(parse(file), (n) => {
      if (n.type === 'VariableDeclarator' && n.id.type === 'Identifier' && /^ar(\d|_[a-z0-9]+)?$/.test(n.id.name) && n.init?.type === 'ObjectExpression') {
        const d = {};
        for (const p of n.init.properties) { if (p.type !== 'Property') continue; const k = p.key.type === 'Literal' ? p.key.value : p.key.name, v = strOf(p.value); if (v !== null) d[k] = v; }
        dicts[n.id.name] = { file: rel(file), d };
      }
    });
  }
  // the order of the spread in lib.ts decides which file wins (a later one overrides an earlier one)
  let order = [];
  each(parse(path.join(WEB, 'lib.ts')), (n) => { if (n.type === 'VariableDeclarator' && n.id?.name === 'AR' && n.init?.type === 'ObjectExpression') order = n.init.properties.filter((p) => p.type === 'SpreadElement').map((p) => p.argument.name); });
  const merged = {}; for (const name of order) Object.assign(merged, dicts[name]?.d ?? {});
  return { dicts, order, merged };
}

// server sentences with variable parts: the patterns in ar_srv.ts
export function loadPatterns() {
  const file = path.join(WEB, 'ar_srv.ts'); const pats = [];
  if (!fs.existsSync(file)) return pats;
  each(parse(file), (n) => {
    if (n.type === 'VariableDeclarator' && n.id?.name === 'AR_SRV_PATTERNS' && n.init?.type === 'ArrayExpression') for (const e of n.init.elements) { const [a, b] = e.elements.map(strOf); pats.push([a, b]); }
  });
  return pats;
}

// ---------- 2. web texts
const HELPERS = new Set(['t', 'tf', 'tr', 'ta', 'tm', 'ti', 'ts', 'td', 'tl', 'tx']);
const VISIBLE_ATTRS = new Set(['placeholder', 'title', 'aria-label', 'alt', 'label']);
const VISIBLE_PROPS = new Set(['label', 'title', 'hint', 'placeholder']);
export function scanWeb() {
  const need = new Map(), visible = new Map();
  const add = (m, s, where) => { if (s === null || s === undefined) return; const k = String(s); if (!k.trim() || !LETTERS.test(k) || ARABIC.test(k)) return; if (!m.has(k)) m.set(k, where); };
  const all = files(WEB, (n) => /\.(tsx?)$/.test(n) && !/^ar.*\.ts$/.test(n));
  // arrays of texts declared anywhere (STATUSES and the like), so opts(NAME, t) can be followed
  const arrays = {};
  const progs = all.map((f) => [f, parse(f)]);
  for (const [, prog] of progs) each(prog, (n) => { if (n.type === 'VariableDeclarator' && n.id?.type === 'Identifier') { let a = n.init; if (a?.type === 'TSAsExpression') a = a.expression; if (a?.type === 'ArrayExpression' && a.elements.length && a.elements.every((e) => strOf(e) !== null)) arrays[n.id.name] = a.elements.map(strOf); } });
  for (const [file, prog] of progs) {
    const where = rel(file), helpers = new Map([...HELPERS].map((h) => [h, 0]));
    // local wrappers: const inp = (k, label) => <Field label={t(label)} /> makes inp a helper on its second argument
    for (let round = 0; round < 3; round++) each(prog, (n) => {
      if (n.type !== 'VariableDeclarator' || n.id?.type !== 'Identifier' || !n.init || !/ArrowFunctionExpression|FunctionExpression/.test(n.init.type)) return;
      const params = n.init.params.map((p) => (p.type === 'Identifier' ? p.name : p.type === 'AssignmentPattern' ? p.left.name : null));
      each(n.init.body, (c) => { if (c.type === 'CallExpression' && c.callee.type === 'Identifier' && helpers.has(c.callee.name) && c.arguments[helpers.get(c.callee.name)]?.type === 'Identifier') { const i = params.indexOf(c.arguments[helpers.get(c.callee.name)].name); if (i >= 0 && !helpers.has(n.id.name)) helpers.set(n.id.name, i); } });
    });
    const texts = (n) => { const s = strOf(n); if (s !== null) return [s]; if (n?.type === 'ConditionalExpression') return [...texts(n.consequent), ...texts(n.alternate)]; if (n?.type === 'LogicalExpression') return texts(n.right); return []; };
    const inHelper = new Set();
    each(prog, (n) => {
      if (n.type === 'CallExpression' && n.callee.type === 'Identifier') {
        const name = n.callee.name;
        if (helpers.has(name)) { const a = n.arguments[helpers.get(name)]; for (const s of texts(a)) add(need, s, where); each(a, (x) => inHelper.add(x)); }
        if (name === 'opts') { const a = n.arguments[0]; if (a?.type === 'ArrayExpression') a.elements.forEach((e) => add(need, strOf(e), where)); else if (a?.type === 'Identifier' && arrays[a.name]) arrays[a.name].forEach((s) => add(need, s, where)); }
        if (name === 'useTabs' && n.arguments[0]?.type === 'ArrayExpression') for (const e of n.arguments[0].elements) add(need, strOf(e?.type === 'ArrayExpression' ? e.elements[0] : e), where);
      }
      // messages a screen sets for itself (setErr('...'), setMsg('...'), new Error('...')): they are shown through a helper, so they need Arabic too
      if (n.type === 'CallExpression' && n.callee.type === 'Identifier' && /^set(Err|Error|Msg|Message|Note|Hint|Bad|Status|Done|Info|Warn|Ok|Say|Notice|Result|Problem|Fail)/i.test(n.callee.name)) for (const s of texts(n.arguments[0])) add(need, s, where);
      if (n.type === 'NewExpression' && n.callee.name === 'Error') for (const s of texts(n.arguments[0])) add(need, s, where);
      // tab lists given to the tab components, and lists of tab names mapped through a helper later
      if (n.type === 'JSXAttribute' && n.name?.name === 'tabs' && n.value?.expression?.type === 'ArrayExpression') n.value.expression.elements.forEach((e) => add(need, strOf(e), where));
      if (n.type === 'VariableDeclarator' && /^tabs$/i.test(n.id?.name ?? '') && n.init?.type === 'ArrayExpression') n.init.elements.forEach((e) => add(need, strOf(e?.type === 'ArrayExpression' ? e.elements[0] : e), where));
    });
    // visible texts that never go through a helper
    each(prog, (n) => {
      if (n.type === 'JSXText') { const s = n.value.replace(/\s+/g, ' ').trim(); if (s && LETTERS.test(s) && !isKeep(s)) add(visible, s, where); }
      if (n.type === 'JSXAttribute' && VISIBLE_ATTRS.has(n.name?.name) && n.value?.type === 'Literal') { const s = n.value.value; if (LETTERS.test(s) && !isKeep(s)) add(visible, s, where); }
      if (n.type === 'JSXAttribute' && VISIBLE_ATTRS.has(n.name?.name) && n.value?.type === 'JSXExpressionContainer' && !inHelper.has(n.value.expression)) for (const s of [strOf(n.value.expression)].filter(Boolean)) if (LETTERS.test(s) && !isKeep(s)) add(visible, s, where);
      if (n.type === 'Property' && VISIBLE_PROPS.has(n.key?.name ?? n.key?.value) && !inHelper.has(n.value)) { const s = strOf(n.value); if (s && LETTERS.test(s) && !isKeep(s) && /\s|^[A-Z][a-z]/.test(s)) add(visible, s, where); }
    });
  }
  return { need, visible };
}

// ---------- 3. server sentences
const DEFAULTS = { NotFoundException: 'Not Found', ForbiddenException: 'Forbidden resource', BadRequestException: 'Bad Request', UnauthorizedException: 'Unauthorized', ConflictException: 'Conflict', ServiceUnavailableException: 'Service Unavailable', PayloadTooLargeException: 'Payload Too Large' };
export function scanServer() {
  const out = new Map();
  for (const file of files(SERVER, (n) => n.endsWith('.ts'))) {
    const prog = parse(file), consts = {}, where = rel(file);
    each(prog, (n) => { if (n.type === 'VariableDeclarator' && n.id?.type === 'Identifier' && n.init) consts[n.id.name] = n.init; });
    const vals = (n, d = 0) => {
      if (!n || d > 6) return ['{}'];
      switch (n.type) {
        case 'Literal': return typeof n.value === 'string' ? [n.value] : ['{}'];
        case 'TemplateLiteral': { let parts = ['']; n.quasis.forEach((q, i) => { parts = parts.map((p) => p + q.value.cooked); if (i < n.expressions.length) { const e = n.expressions[i]; const v = e.type === 'Literal' || e.type === 'ConditionalExpression' || (e.type === 'Identifier' && consts[e.name] && /Literal/.test(consts[e.name].type)) ? vals(e, d + 1) : ['{}']; parts = parts.flatMap((p) => v.map((x) => p + x)); } }); return parts; }
        case 'ConditionalExpression': return [...vals(n.consequent, d + 1), ...vals(n.alternate, d + 1)];
        case 'LogicalExpression': return [...vals(n.left, d + 1), ...vals(n.right, d + 1)];
        case 'BinaryExpression': if (n.operator === '+') { const a = vals(n.left, d + 1), b = vals(n.right, d + 1); return a.flatMap((x) => b.map((y) => x + y)); } return ['{}'];
        case 'Identifier': return consts[n.name] ? vals(consts[n.name], d + 1) : ['{}'];
        case 'TSAsExpression': case 'ParenthesizedExpression': return vals(n.expression, d + 1);
        case 'ObjectExpression': { const m = n.properties.find((p) => p.type === 'Property' && (p.key?.name ?? p.key?.value) === 'message'); return m ? vals(m.value, d + 1) : ['{}']; }
        default: return ['{}'];
      }
    };
    const put = (s) => { if (s === '{}' || !LETTERS.test(s)) return; if (!out.has(s)) out.set(s, new Set()); out.get(s).add(where); };
    each(prog, (n) => {
      // what a thrown exception says
      if (n.type === 'NewExpression' && n.callee.type === 'Identifier' && /Exception$/.test(n.callee.name)) { const a = n.arguments[0]; (a ? vals(a) : [DEFAULTS[n.callee.name] ?? n.callee.name]).forEach(put); }
      // reasons handed back as { error: '...' } or { codeError: '...' } and turned into an exception by the caller
      if (n.type === 'Property' && /^(error|codeError)$/.test(n.key?.name ?? '') && n.value) vals(n.value).forEach(put);
      // the password rules, whose sentence becomes the error text
      if (/Function/.test(n.type) && n.id?.name && /Problem$/.test(n.id.name)) each(n.body, (r) => { if (r.type === 'ReturnStatement' && r.argument) vals(r.argument).forEach(put); });
      if (n.type === 'VariableDeclarator' && /Problem$/.test(n.id?.name ?? '') && n.init && /Function/.test(n.init.type)) each(n.init.body, (r) => { if (r.type === 'ReturnStatement' && r.argument) vals(r.argument).forEach(put); if (r === n.init.body && r.type !== 'BlockStatement') vals(r).forEach(put); });
    });
  }
  return out;
}

// Sentences in the server code that are not errors but still reach a screen (reasons, notes, states). Found by their shape:
// a sentence of three words or more that starts with a capital letter, outside SQL, logs and the audit trail.
// The sample data (server/src/db) and the permission names are data, not screen text, so they are left out, as are the texts below:
// they go into emails, which are written in Arabic and English together, into export files, or are English default templates
// that the settings screen shows beside the Arabic ones on purpose.
export const NOT_SCREEN_TEXT = new Set([
  'Thank you for visiting {clinic}, {first_name}. If you have a question after your visit, or something does not feel right, please call us.',
  'Happy birthday, {first_name}. Everyone at {clinic} wishes you a happy year.', 'Thank you for your visit', 'Time for a check up',
  'News from the clinic', 'Your treatment plan', 'To stop emails from the clinic, use this link', 'You get this message because you are a patient of {}.',
  'This is a test from {}. If you can read it, email sending works.', 'Test message from {}',
  'Your patient portal code at {}: {}', 'It is valid for {} hours and works once.{}', 'Your login code for the patient portal at {}: {}',
  'It is valid for {} minutes and works once. If you are not the one logging in, change your password.', 'Your code to set a new password for the patient portal at {}: {}',
  'It is valid for {} minutes and works once. If you did not ask for it, ignore this message: your password stays as it is.',
  'The password of your patient portal account at {} was just changed. If this was not you, call the clinic.',
  'Positive examples: accepted and edited. Negative examples: rejected. Boxes are fractions of the picture (0 to 1). Fetch each picture from /api/files/<file_id>.',
]);
export function scanServerTexts() {
  const out = new Map();
  const skipCall = (c) => { const k = c.callee; const name = k.type === 'Identifier' ? k.name : k.type === 'MemberExpression' ? `${k.object?.name ?? ''}.${k.property?.name ?? ''}` : ''; return /audit|query|log|note|warn|console|header|require|join|^q$|path\.|fs\./i.test(name); };
  for (const file of files(SERVER, (n) => n.endsWith('.ts'))) {
    const where = rel(file); if (/server\/src\/db\/|permissions\.ts$/.test(where)) continue;
    const visit = (n, skip) => {
      if (!n || typeof n !== 'object') return; if (Array.isArray(n)) { for (const x of n) visit(x, skip); return; }
      if (n.type === 'CallExpression' && skipCall(n)) skip = true;
      if (n.type === 'TaggedTemplateExpression' || n.type === 'ImportDeclaration' || /^TS/.test(n.type)) skip = true;
      const s = n.type === 'Literal' && typeof n.value === 'string' ? n.value : n.type === 'TemplateLiteral' ? n.quasis.map((q) => q.value.cooked).join('{}') : null;
      if (s && !skip && !ARABIC.test(s) && /^[A-Z][a-z']* [a-z]/.test(s) && s.split(' ').length >= 3 && !/\b(select|insert|update|delete)\b[\s\S]*\b(from|set|into|where)\b/i.test(s)) { const k = s.trim(); if (!out.has(k)) out.set(k, where); }
      for (const key in n) if (key !== 'start' && key !== 'end') visit(n[key], skip);
    };
    visit(parse(file), false);
  }
  return out;
}

// ---------- run
export function check() {
  const { dicts, order, merged } = loadDicts(), pats = loadPatterns();
  const findings = { missing: [], visible: [], server: [], serverPatterns: [], serverTexts: [], dashes: [], notLoaded: [], duplicates: [] };
  const { need, visible } = scanWeb();
  for (const [k, where] of need) if (!(k in merged) && !isKeep(k)) findings.missing.push({ text: k, where });
  for (const [k, where] of visible) if (!(k in merged)) findings.visible.push({ text: k, where });
  const known = new Set(pats.map(([en]) => en)), esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const rx = pats.map(([en]) => new RegExp(`^${en.split('{}').map(esc).join('(.+?)')}$`, 's')), byPattern = (s) => rx.some((r) => r.test(s));
  for (const [s, where] of scanServer()) {
    if (s.includes('{}')) { if (!known.has(s) && !(s.replace(/\{\}/g, '') in merged)) findings.serverPatterns.push({ text: s, where: [...where].join(', ') }); continue; }
    if (!(s in merged) && !byPattern(s) && !isKeep(s)) findings.server.push({ text: s, where: [...where].join(', ') });
  }
  for (const [s, where] of scanServerTexts()) { if (NOT_SCREEN_TEXT.has(s) || s in merged || known.has(s) || byPattern(s) || (!s.includes('{}') && isKeep(s))) continue; if (findings.server.some((x) => x.text === s) || findings.serverPatterns.some((x) => x.text === s)) continue; findings.serverTexts.push({ text: s, where }); }
  for (const [name, { file, d }] of Object.entries(dicts)) for (const [k, v] of Object.entries(d)) if (!String(v).trim() || DASH.test(v)) findings.dashes.push({ key: k, file, value: v });
  for (const [a, b] of pats) if (!b?.trim() || DASH.test(b)) findings.dashes.push({ key: a, file: 'web/src/ar_srv.ts', value: b });
  for (const name of Object.keys(dicts)) if (!order.includes(name)) findings.notLoaded.push(`${name} (${dicts[name].file})`);
  const seen = {};
  for (const name of order) for (const [k, v] of Object.entries(dicts[name]?.d ?? {})) { if (seen[k] && seen[k].v !== v) findings.duplicates.push({ key: k, first: seen[k].name, second: name, shows: name }); seen[k] = { v, name }; }
  return findings;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const f = check();
  if (process.argv.includes('--json')) { process.stdout.write(JSON.stringify(f, null, 1)); process.exit(0); }
  const fail = ['missing', 'visible', 'server', 'serverPatterns', 'serverTexts', 'dashes', 'notLoaded'];
  const say = (title, xs, fmt) => { console.log(`${title}: ${xs.length}`); for (const x of xs.slice(0, 400)) console.log(`  ${fmt(x)}`); };
  say('Texts given to a translation helper with no Arabic', f.missing, (x) => `${x.where}: ${x.text}`);
  say('English texts shown without a translation helper', f.visible, (x) => `${x.where}: ${x.text}`);
  say('Server sentences with no Arabic', f.server, (x) => `${x.where}: ${x.text}`);
  say('Server sentences with variable parts and no pattern in ar_srv.ts', f.serverPatterns, (x) => `${x.where}: ${x.text}`);
  say('Other server sentences that reach a screen with no Arabic', f.serverTexts, (x) => `${x.where}: ${x.text}`);
  say('Arabic values that are empty or hold a long dash', f.dashes, (x) => `${x.file}: ${x.key}`);
  say('Dictionary files that lib.ts does not load', f.notLoaded, (x) => x);
  console.log(`Keys defined twice with different Arabic (not an error; the later file in lib.ts shows): ${f.duplicates.length}`);
  if (process.argv.includes('--dup')) for (const x of f.duplicates) console.log(`  ${x.key}: ${x.first} then ${x.second}, ${x.shows} shows`);
  const bad = fail.reduce((n, k) => n + f[k].length, 0);
  console.log(bad ? `FAIL: ${bad} findings` : 'OK: no findings');
  process.exit(bad ? 1 : 0);
}

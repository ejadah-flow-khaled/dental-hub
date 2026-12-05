/**
 * Two factor login with an authenticator app (time based one time codes, RFC 6238), written with Node's own crypto.
 * The shared secret is stored encrypted and is shown to the user only once, while setting it up.
 */
import * as crypto from 'crypto';

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32(buf: Buffer): string { let bits = 0, value = 0, out = ''; for (const b of buf) { value = (value << 8) | b; bits += 8; while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; } } if (bits > 0) out += B32[(value << (5 - bits)) & 31]; return out; }
export function unbase32(s: string): Buffer { let bits = 0, value = 0; const out: number[] = []; for (const ch of s.replace(/[\s=-]/g, '').toUpperCase()) { const i = B32.indexOf(ch); if (i < 0) throw new Error('Bad secret'); value = (value << 5) | i; bits += 5; if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; } } return Buffer.from(out); }

/** The code for one counter value (RFC 4226). */
export function hotp(key: Buffer, counter: number, digits = 6): string {
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', key).update(msg).digest(), o = h[h.length - 1] & 15;
  const n = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 10 ** digits).padStart(digits, '0');
}
export const STEP = 30;
export const stepOf = (ms = Date.now()) => Math.floor(ms / 1000 / STEP);
/** Returns the time step the code belongs to (now, one before or one after, to forgive a slow clock), or null when the code is wrong. */
export function matchStep(key: Buffer, code: string, ms = Date.now()): number | null {
  const c = String(code ?? '').replace(/\s/g, ''); if (!/^\d{6}$/.test(c)) return null;
  for (const d of [0, -1, 1]) { const s = stepOf(ms) + d, want = hotp(key, s); if (crypto.timingSafeEqual(Buffer.from(want), Buffer.from(c))) return s; }
  return null;
}
export const newSecret = () => crypto.randomBytes(20);
export const otpauth = (secretB32: string, account: string, issuer = 'Dental Hub') => `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(account)}?secret=${secretB32}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=${STEP}`;

/** Recovery codes: ten codes shown once, stored only as hashes. Each works one time. */
export const newRecoveryCodes = () => Array.from({ length: 10 }, () => { const s = crypto.randomBytes(5).toString('hex'); return `${s.slice(0, 5)}-${s.slice(5)}`; });
export const hashCode = (code: string) => crypto.createHash('sha256').update(String(code).trim().toLowerCase().replace(/[^a-z0-9]/g, '')).digest('hex');

/** Encrypts a small secret with a key (AES 256 GCM). Output: iv, tag and data in one base64 text. */
export function seal(key: Buffer, data: Buffer): string { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key, iv), ct = Buffer.concat([c.update(data), c.final()]); return Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64'); }
export function open(key: Buffer, sealed: string): Buffer { const b = Buffer.from(sealed, 'base64'), d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]); }

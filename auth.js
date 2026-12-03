'use strict';
// Security helpers: password hashing, TOTP (MFA), CSRF tokens, breached-password check, Turnstile verification.
const crypto = require('node:crypto');

// ---------- password hashing: scrypt (OWASP profile N=2^15, r=8, p=3), self-describing hash, bounded concurrency ----------
const SCRYPT = { N: 1 << 15, r: 8, p: 3 };
const MAX_CONCURRENT = 2, MAX_QUEUE = 200;
let running = 0; const queue = [];
function kdf(pw, salt, N, r, p, len = 64) {
  return new Promise((resolve, reject) => {
    const task = () => {
      running++;
      crypto.scrypt(pw, salt, len, { N, r, p, maxmem: 128 * N * r * 2 + 128 * r * p }, (e, k) => {
        running--; const next = queue.shift(); if (next) next();
        e ? reject(e) : resolve(k);
      });
    };
    if (running < MAX_CONCURRENT) return task();
    if (queue.length >= MAX_QUEUE) return reject(Object.assign(new Error('busy'), { code: 'BUSY' }));
    queue.push(task);
  });
}
async function hashPw(pw) {
  const { N, r, p } = SCRYPT, salt = crypto.randomBytes(16);
  return `s2$${N}$${r}$${p}$${salt.toString('hex')}$${(await kdf(pw, salt, N, r, p)).toString('hex')}`;
}
async function verifyPw(pw, stored) {
  const t = String(stored).split('$'); let N, r, p, salt, key;
  if (t[0] === 's2' && t.length === 6) { N = +t[1]; r = +t[2]; p = +t[3]; salt = Buffer.from(t[4], 'hex'); key = Buffer.from(t[5], 'hex'); }
  else if (t[0] === 's1' && t.length === 3) { N = 16384; r = 8; p = 1; salt = Buffer.from(t[1], 'hex'); key = Buffer.from(t[2], 'hex'); } // legacy format from the old server.js
  else return false;
  if (!Number.isInteger(Math.log2(N)) || N > 1 << 17 || N < 1024 || r < 1 || r > 8 || p < 1 || p > 16 || !key.length) return false; // never trust parameters blindly
  const a = await kdf(pw, salt, N, r, p, key.length);
  return a.length === key.length && crypto.timingSafeEqual(a, key);
}
const needsRehash = (stored) => !String(stored).startsWith(`s2$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$`);

// ---------- misc ----------
const safeEq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const csrfToken = (secret, cookieValue) => crypto.createHmac('sha256', secret).update('csrf:' + cookieValue).digest('hex');

// ---------- TOTP (RFC 6238, SHA-1, 6 digits, 30 s) ----------
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function b32decode(s) {
  let bits = ''; const out = [];
  for (const ch of String(s).replace(/[\s=]+/g, '').toUpperCase()) { const v = B32.indexOf(ch); if (v < 0) throw new Error('Invalid base32'); bits += v.toString(2).padStart(5, '0'); }
  for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(out);
}
function b32encode(buf) {
  let bits = ''; for (const b of buf) bits += b.toString(2).padStart(8, '0');
  let out = ''; for (let i = 0; i < bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)];
  return out;
}
function hotp(key, counter) {
  const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', key).update(b).digest(), o = h[19] & 15;
  return String((((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1e6).padStart(6, '0');
}
// returns the matched time-step (truthy) or 0. Steps <= lastStep are rejected so a code can be used only once.
function verifyTotp(secret, code, lastStep = 0) {
  code = String(code || '').replace(/\s/g, ''); if (!/^\d{6}$/.test(code)) return 0;
  const key = b32decode(secret), now = Math.floor(Date.now() / 30000);
  for (let d = -1; d <= 1; d++) { const step = now + d; if (step > lastStep && safeEq(hotp(key, step), code)) return step; }
  return 0;
}

// ---------- breached-password check (Have I Been Pwned k-anonymity range API; fails open) ----------
async function pwned(pw) {
  if (process.env.HIBP_DISABLED === '1') return false;
  try {
    const sha = crypto.createHash('sha1').update(pw).digest('hex').toUpperCase(), pre = sha.slice(0, 5), suf = sha.slice(5);
    const r = await fetch('https://api.pwnedpasswords.com/range/' + pre, { headers: { 'Add-Padding': 'true', 'User-Agent': 'hacksitone-site' }, signal: AbortSignal.timeout(3000) });
    if (!r.ok) return false;
    return (await r.text()).split('\n').some((l) => { const [h, c] = l.trim().split(':'); return h === suf && Number(c) > 0; });
  } catch { return false; }
}

// ---------- Cloudflare Turnstile ----------
async function verifyTurnstile(secret, token, ip) {
  if (typeof token !== 'string' || !token || token.length > 2048) return false;
  try {
    const body = new URLSearchParams({ secret, response: token }); if (ip) body.set('remoteip', ip);
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body, signal: AbortSignal.timeout(5000) });
    return (await r.json()).success === true;
  } catch { return false; }
}

module.exports = { hashPw, verifyPw, needsRehash, safeEq, csrfToken, verifyTotp, pwned, verifyTurnstile, b32encode };

// CLI: `node auth.js totp you@example.com`  -> prints a new ADMIN_TOTP_SECRET and the otpauth:// URI for your authenticator app
if (require.main === module && process.argv[2] === 'totp') {
  const secret = b32encode(crypto.randomBytes(20)), label = encodeURIComponent('Hacksitone Admin:' + (process.argv[3] || 'admin'));
  console.log('ADMIN_TOTP_SECRET=' + secret);
  console.log(`otpauth://totp/${label}?secret=${secret}&issuer=Hacksitone&digits=6&period=30`);
  console.log('Add the secret to your authenticator app (manual entry, "time based"), then set ADMIN_TOTP_SECRET in Render.');
}

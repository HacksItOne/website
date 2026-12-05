'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { createClient } = require('@libsql/client');
const { layout, body, formPage, contactBody, eventsPage, eventDetail, homeEvents, fmtDate, antiBot, consentBox, PAGES, SITE, CO, TS_SITE, esc } = require('./views');
const { fetchCyberNews, warmNews } = require('./news');
const auth = require('./auth');

// ======================= configuration =======================
const env = (k, d = '') => String(process.env[k] === undefined ? d : process.env[k]).trim();
const PROD = env('NODE_ENV') === 'production';
const PORT = Number(env('PORT')) || 3000;
const TRUST_PROXY = env('TRUST_PROXY') === '1';
const PROXY_HOPS = Math.max(1, Number(env('TRUST_PROXY_HOPS', 1)) || 1); // 1 = Render only; 2 = Cloudflare in front of Render
const COOKIE = (PROD ? '__Host-' : '') + 'sid';
const CSRF_COOKIE = (PROD ? '__Host-' : '') + 'csrf';
const USER_IDLE_MS = 2 * 60 * 60 * 1000, ADMIN_IDLE_MS = 30 * 60 * 1000, ABS_MS = 12 * 60 * 60 * 1000;
const APP_SECRET = env('APP_SECRET') || crypto.randomBytes(32).toString('hex');
const ADMIN_EMAIL = env('ADMIN_EMAIL').toLowerCase();
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const ADMIN_NAME = env('ADMIN_NAME', 'admin');
const TOTP_SECRET = env('ADMIN_TOTP_SECRET');
const TS_SECRET = env('TURNSTILE_SECRET');
const CAPTCHA = !!(TS_SITE && TS_SECRET);
const PUBLIC = path.join(__dirname, 'public');
const BOOT_DAY = new Date().toISOString().slice(0, 10);
const MIME = {
  '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2',
};
const COMPRESSIBLE = /^(text\/|application\/(json|xml|manifest\+json|javascript)|image\/svg)/;
const TEXT = 'text/plain; charset=utf-8';

// ======================= response helpers =======================
function send(res, status, payload, type = 'text/html; charset=utf-8', cache = 'no-store', extra = {}) {
  let buf = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload));
  const h = { 'Content-Type': type, 'Cache-Control': cache, ...extra };
  const ae = String((res.req && res.req.headers['accept-encoding']) || '');
  if (buf.length > 1024 && COMPRESSIBLE.test(type)) {
    h.Vary = 'Accept-Encoding';
    if (/\bbr\b/.test(ae)) { buf = zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 } }); h['Content-Encoding'] = 'br'; }
    else if (/\bgzip\b/.test(ae)) { buf = zlib.gzipSync(buf); h['Content-Encoding'] = 'gzip'; }
  }
  h['Content-Length'] = buf.length;
  res.writeHead(status, h);
  res.end(res.req && res.req.method === 'HEAD' ? undefined : buf);
}
const redirect = (res, to) => { res.writeHead(303, { Location: to, 'Cache-Control': 'no-store' }); res.end(); };
function notFound(res) {
  send(res, 404, layout({ path: '/404', title: 'Page not found | Hacksitone', desc: 'Page not found.', noindex: true,
    body: '<section class="wrap notfound"><p class="big404">404</p><h1>Page not found</h1><p class="lead">The page you are looking for does not exist or has moved.</p><p class="nf-actions"><a class="btn" href="/">Go to Home</a> <a class="btn ghost" href="/services">Our Services</a> <a class="btn ghost" href="/contact">Contact</a></p></section>' }));
}

// ======================= database (Turso / libSQL, parameterized queries only) =======================
const db = createClient({ url: env('TURSO_DATABASE_URL') || 'file:data.db', authToken: env('TURSO_AUTH_TOKEN') || undefined });
const one = async (sql, args = []) => (await db.execute({ sql, args })).rows[0] || null;
const many = async (sql, args = []) => (await db.execute({ sql, args })).rows;
const run = (sql, args = []) => db.execute({ sql, args });
const qByEmail = (email) => one('SELECT * FROM users WHERE email = ?', [email]);
const qInsert = (name, email, hash, created, role = 'user') => run('INSERT INTO users(name,email,hash,created,role) VALUES(?,?,?,?,?)', [name, email, hash, created, role]);
const qFail = (fails, lockedUntil, id) => run('UPDATE users SET fails = ?, locked_until = ? WHERE id = ?', [fails, lockedUntil, id]);
const qJobInsert = (t, slug, d, r, l, type, status, created) => run('INSERT INTO jobs(title, slug, description, requirements, location, type, status, created) VALUES(?,?,?,?,?,?,?,?)', [t, slug, d, r, l, type, status, created]);
const qJobGet = (slug) => one('SELECT * FROM jobs WHERE slug = ?', [slug]);
const qJobGetAll = () => many('SELECT * FROM jobs ORDER BY created DESC');
const qJobUpdate = (t, d, r, l, type, status, slug) => run('UPDATE jobs SET title = ?, description = ?, requirements = ?, location = ?, type = ?, status = ? WHERE slug = ?', [t, d, r, l, type, status, slug]);
const qJobDelete = (slug) => run('DELETE FROM jobs WHERE slug = ?', [slug]);

async function initDb() {
  await db.batch([
    `CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
      hash TEXT NOT NULL, fails INTEGER NOT NULL DEFAULT 0, locked_until INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, role TEXT NOT NULL DEFAULT 'user')`,
    `CREATE TABLE IF NOT EXISTS jobs(
      id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, slug TEXT NOT NULL UNIQUE, description TEXT NOT NULL,
      requirements TEXT, location TEXT, type TEXT, status TEXT NOT NULL DEFAULT 'active', created INTEGER NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS applications(
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, email TEXT NOT NULL, phone TEXT,
      coverLetter TEXT, resumeUrl TEXT, jobSlug TEXT NOT NULL, created INTEGER NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS contacts(
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, email TEXT NOT NULL, phone TEXT, company TEXT,
      service TEXT, message TEXT NOT NULL, created INTEGER NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS posts(
      id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT NOT NULL UNIQUE, title TEXT NOT NULL, event_date TEXT, summary TEXT NOT NULL,
      body TEXT, link TEXT, image TEXT, status TEXT NOT NULL DEFAULT 'published', created INTEGER NOT NULL, updated INTEGER NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS sessions(
      id TEXT PRIMARY KEY, uid INTEGER NOT NULL, name TEXT NOT NULL, admin INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, exp INTEGER NOT NULL)`,
    `CREATE INDEX IF NOT EXISTS idx_sessions_exp ON sessions(exp)`,
    `CREATE TABLE IF NOT EXISTS audit(
      id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, action TEXT NOT NULL, actor TEXT, detail TEXT, ip TEXT)`,
  ], 'write');
  try { await run("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user'"); } catch { /* column already exists */ }
  await ensureAdmin();
}

// The environment variables are the source of truth for the admin account:
// the account is created/updated at every start, any other admin is demoted, and a changed ADMIN_PASSWORD takes effect.
async function ensureAdmin() {
  if (!ADMIN_EMAIL || !ADMIN_PASSWORD) { console.warn('ADMIN_EMAIL / ADMIN_PASSWORD not set: admin login is disabled.'); return; }
  const weak = passwordProblem(ADMIN_PASSWORD, ADMIN_EMAIL);
  if (weak) { console.error('ADMIN_PASSWORD rejected (' + weak + ') - admin login is disabled.'); return; }
  const u = await qByEmail(ADMIN_EMAIL);
  if (!u) { await qInsert(ADMIN_NAME, ADMIN_EMAIL, await auth.hashPw(ADMIN_PASSWORD), Date.now(), 'admin'); console.log('Admin user created'); }
  else {
    if (u.role !== 'admin') await run("UPDATE users SET role = 'admin' WHERE id = ?", [u.id]);
    if (!(await auth.verifyPw(ADMIN_PASSWORD, u.hash))) {
      await run('UPDATE users SET hash = ?, fails = 0, locked_until = 0 WHERE id = ?', [await auth.hashPw(ADMIN_PASSWORD), u.id]);
      await run('DELETE FROM sessions WHERE uid = ?', [u.id]);
      console.log('Admin password updated from environment');
    }
  }
  await run("UPDATE users SET role = 'user' WHERE role = 'admin' AND email <> ?", [ADMIN_EMAIL]);
  await run('DELETE FROM sessions WHERE admin = 1 AND uid NOT IN (SELECT id FROM users WHERE role = \'admin\')');
}

// ======================= audit log + notifications =======================
function audit(action, actor, detail, ip) {
  console.log(JSON.stringify({ t: new Date().toISOString(), audit: action, actor: actor || '', ip: ip || '', detail: detail || '' }));
  run('INSERT INTO audit(ts,action,actor,detail,ip) VALUES(?,?,?,?,?)', [Date.now(), action, String(actor || '').slice(0, 254), String(detail || '').slice(0, 500), String(ip || '').slice(0, 64)]).catch(() => {});
}
async function notify(subject, text, replyTo) {
  const key = env('RESEND_API_KEY'), to = env('NOTIFY_EMAIL') || CO.email;
  if (!key || !to) return;
  try {
    await fetch('https://api.resend.com/emails', {
      method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: env('MAIL_FROM', 'Hacksitone <onboarding@resend.dev>'), to: [to], subject: String(subject).replace(/[\r\n]+/g, ' ').slice(0, 200), text: String(text).slice(0, 10000), ...(replyTo ? { reply_to: replyTo } : {}) }),
      signal: AbortSignal.timeout(8000),
    });
  } catch (e) { console.warn('Email notification failed:', e.message); }
}

// ======================= cookies, sessions (stored in the database), CSRF =======================
const rnd = (n) => crypto.randomBytes(n).toString('hex');
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
const readCookie = (req, name) => { const m = (req.headers.cookie || '').split(/;\s*/).find((c) => c.startsWith(name + '=')); return m ? m.slice(name.length + 1) : ''; };
const cookieAttrs = `Path=/; HttpOnly; SameSite=Lax${PROD ? '; Secure' : ''}`;
function addCookie(res, value) { const prev = res.getHeader('Set-Cookie'); res.setHeader('Set-Cookie', prev ? [].concat(prev, value) : value); }

async function getSession(req) {
  const tok = readCookie(req, COOKIE);
  if (!/^[a-f0-9]{64}$/.test(tok)) return null;
  const row = await one('SELECT s.id, s.uid, s.name, s.admin, s.created, s.exp, u.role FROM sessions s JOIN users u ON u.id = s.uid WHERE s.id = ?', [sha(tok)]);
  if (!row) return null;
  const now = Date.now();
  if (row.exp < now || row.created + ABS_MS < now) { await run('DELETE FROM sessions WHERE id = ?', [row.id]); return null; }
  const isAdmin = Number(row.admin) === 1 && row.role === 'admin';
  const newExp = Math.min(now + (isAdmin ? ADMIN_IDLE_MS : USER_IDLE_MS), Number(row.created) + ABS_MS);
  if (newExp - Number(row.exp) > 60000) await run('UPDATE sessions SET exp = ? WHERE id = ?', [newExp, row.id]); // sliding expiry, written at most once a minute
  return { id: row.id, uid: Number(row.uid), name: row.name, isAdmin };
}
async function endSession(req, res) {
  const tok = readCookie(req, COOKIE);
  if (/^[a-f0-9]{64}$/.test(tok)) await run('DELETE FROM sessions WHERE id = ?', [sha(tok)]);
  if (res) addCookie(res, `${COOKIE}=; ${cookieAttrs}; Max-Age=0`);
}
// Sessions exist only after a successful login (so anonymous traffic can never fill the session store); a new ID is issued every time.
async function startSession(req, res, user, isAdmin) {
  await endSession(req);
  const tok = rnd(32), now = Date.now();
  await run('INSERT INTO sessions(id,uid,name,admin,created,exp) VALUES(?,?,?,?,?,?)', [sha(tok), user.id, user.name, isAdmin ? 1 : 0, now, now + (isAdmin ? ADMIN_IDLE_MS : USER_IDLE_MS)]);
  addCookie(res, `${COOKIE}=${tok}; ${cookieAttrs}; Max-Age=${ABS_MS / 1000}`);
}

// Stateless CSRF: a random cookie + an HMAC of it embedded in each form. No server-side storage needed.
function csrfFor(req, res) {
  let c = readCookie(req, CSRF_COOKIE);
  if (!/^[a-f0-9]{48}$/.test(c)) { c = rnd(24); addCookie(res, `${CSRF_COOKIE}=${c}; ${cookieAttrs}; Max-Age=86400`); }
  return auth.csrfToken(APP_SECRET, c);
}
function csrfOk(req, token) {
  const c = readCookie(req, CSRF_COOKIE);
  return /^[a-f0-9]{48}$/.test(c) && auth.safeEq(token || '', auth.csrfToken(APP_SECRET, c));
}
async function pageCtx(req, res, needCsrf) {
  const s = await getSession(req);
  return { s, user: s ? s.name : undefined, csrf: s || needCsrf ? csrfFor(req, res) : undefined };
}

// ======================= rate limiting =======================
const buckets = new Map();
function bump(key, windowMs) { const n = Date.now(); let b = buckets.get(key); if (!b || b.reset < n) { b = { c: 0, reset: n + windowMs }; buckets.set(key, b); } return ++b.c; }
function over(key, max) { const b = buckets.get(key); return !!b && b.reset > Date.now() && b.c >= max; }
setInterval(() => { const n = Date.now(); for (const [k, v] of buckets) if (v.reset < n) buckets.delete(k); }, 60000).unref();
function clientIp(req) {
  if (TRUST_PROXY) {
    const parts = String(req.headers['x-forwarded-for'] || '').split(',').map((x) => x.trim()).filter(Boolean);
    const ip = parts[parts.length - PROXY_HOPS];
    if (ip) return ip;
  }
  return req.socket.remoteAddress;
}
const ALLOWED_HOSTS = new Set([new URL(SITE).host]);
function sameOrigin(req) {
  const host = req.headers.host, o = req.headers.origin;
  if (o) { try { const h = new URL(o).host; return h === host || ALLOWED_HOSTS.has(h); } catch { return false; } }
  const sfs = req.headers['sec-fetch-site'];
  return !sfs || sfs === 'same-origin' || sfs === 'none';
}

// ======================= security headers =======================
const TSH = 'https://challenges.cloudflare.com';
const CSP = ["default-src 'self'", `script-src 'self'${CAPTCHA ? ' ' + TSH : ''}`, "style-src 'self'", "img-src 'self' data:", "font-src 'self'",
  `connect-src 'self'${CAPTCHA ? ' ' + TSH : ''}`, `frame-src ${CAPTCHA ? TSH : "'none'"}`, "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'"].join('; ');
function secHeaders(res) {
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  if (PROD) res.setHeader('Strict-Transport-Security', 'max-age=63072000; includeSubDomains; preload');
}

// ======================= form parsing & validation =======================
function readForm(req, limit = 65536) {
  return new Promise((resolve, reject) => {
    if (!/^application\/x-www-form-urlencoded/i.test(req.headers['content-type'] || '')) return reject(Object.assign(new Error('type'), { code: 415 }));
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(Object.assign(new Error('big'), { code: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { const o = {}; for (const [k, v] of new URLSearchParams(Buffer.concat(chunks).toString('utf8'))) if (!(k in o)) o[k] = v; resolve(o); });
    req.on('error', reject);
  });
}
const NAME_RE = /^[\p{L}][\p{L} .'-]{1,59}$/u;
const EMAIL_RE = /^[^\s@<>"']{1,64}@[^\s@<>"']{1,255}\.[A-Za-z]{2,}$/;
function passwordProblem(pw, email) {
  if (pw.length < 12 || pw.length > 128) return 'Use a password between 12 and 128 characters.';
  if (!/[a-z]/.test(pw) || !/[A-Z]/.test(pw) || !/\d/.test(pw) || !/[^A-Za-z0-9]/.test(pw)) return 'Include upper and lower case letters, a number and a symbol.';
  if (pw.toLowerCase().includes(email.split('@')[0].toLowerCase()) && email.split('@')[0].length > 3) return 'Your password must not contain your email name.';
  if (/^(password|12345678|qwerty)/i.test(pw)) return 'That password is too common. Choose another.';
  return '';
}
// Returns '' when OK, 'honeypot' for bots (silently pretend success), 'captcha' when the Turnstile check fails.
async function botCheck(f, ip) {
  if (f.hp_website) return 'honeypot';
  if (CAPTCHA && !(await auth.verifyTurnstile(TS_SECRET, f['cf-turnstile-response'], ip))) return 'captcha';
  return '';
}
const CAPTCHA_MSG = 'Please complete the verification challenge and try again.';
const dummy = auth.hashPw('dummy-password-for-timing'); // equalises timing for unknown emails

// ======================= auth handlers =======================
const REG = { path: '/register', heading: 'Create your account', action: '/register', cta: 'Create account', alt: 'Already registered? <a href="/login">Log in</a>.', bot: true, consent: true,
  fields: [['name', 'Full name', 'text', 'name', 'maxlength="60"'], ['email', 'Email address', 'email', 'email', 'maxlength="254"'],
    ['password', 'Password (12+ characters, mixed case, a number and a symbol)', 'password', 'new-password', "minlength='12' maxlength='128'"],
    ['confirm', 'Confirm password', 'password', 'new-password', "minlength='12' maxlength='128'"]] };
const LOGIN = { path: '/login', heading: 'Log in', action: '/login', cta: 'Log in', alt: 'New here? <a href="/register">Create an account</a>.',
  fields: [['email', 'Email address', 'email', 'email', 'maxlength="254"'], ['password', 'Password', 'password', 'current-password', 'maxlength="128"']] };
const adminLoginPage = () => ({ path: '/admin/login', heading: 'Admin Login', action: '/admin/login', cta: 'Sign in', alt: 'Not admin? <a href="/">Go to home</a>.',
  fields: [['email', 'Email address', 'email', 'email', 'maxlength="254"'], ['password', 'Password', 'password', 'current-password', 'maxlength="128"'],
    ...(TOTP_SECRET ? [['code', 'Authenticator code (6 digits)', 'text', 'one-time-code', 'inputmode="numeric" pattern="[0-9 ]{6,7}" maxlength="7"']] : [])] });
// One message for every failure (wrong password, unknown email, locked account) so nothing leaks which accounts exist.
const LOGIN_FAIL = 'Email or password is incorrect, or the account is temporarily locked. Please try again in a few minutes.';

async function register(req, res, { f, ip }) {
  const csrf = csrfFor(req, res);
  if (bump('reg:' + ip, 3600000) > 10) return send(res, 429, 'Too many registrations from this address. Try again later.', TEXT);
  const name = String(f.name || '').trim().replace(/\s+/g, ' '), email = String(f.email || '').trim().toLowerCase(), pw = String(f.password || ''), pw2 = String(f.confirm || '');
  const show = (error) => send(res, 400, formPage({ ...REG, csrf, error, fields: REG.fields.map((x) => (x[0] === 'name' ? [...x.slice(0, 5), name] : x[0] === 'email' ? [...x.slice(0, 5), email] : x)) }));
  if (f.hp_website) return redirect(res, '/login?registered=1');
  if (!NAME_RE.test(name)) return show('Enter your name using 2 to 60 letters.');
  if (email.length > 254 || !EMAIL_RE.test(email)) return show('Enter a valid email address.');
  if (f.consent !== 'yes') return show('Please accept the Privacy Policy to continue.');
  const prob = passwordProblem(pw, email); if (prob) return show(prob);
  if (!auth.safeEq(pw, pw2)) return show('Passwords do not match.');
  if ((await botCheck(f, ip)) === 'captcha') return show(CAPTCHA_MSG);
  if (await auth.pwned(pw)) return show('That password appears in a known data breach. Please choose a different one.');
  // Same response and similar timing whether or not the email exists (no account enumeration). The admin email can never be registered.
  if (email === ADMIN_EMAIL || (await qByEmail(email))) await auth.hashPw(pw);
  else { try { await qInsert(name, email, await auth.hashPw(pw), Date.now(), 'user'); audit('register', email, '', ip); } catch { /* duplicate race */ } }
  redirect(res, '/login?registered=1');
}

async function failInc(u, now, ip) {
  const n = Number(u.fails) + 1;
  await qFail(n >= 5 ? 0 : n, n >= 5 ? now + 15 * 60000 : 0, u.id);
  if (n >= 5) audit('account_locked', u.email, '15 minutes', ip);
}
async function login(req, res, { f, ip }) {
  const csrf = csrfFor(req, res);
  const email = String(f.email || '').trim().toLowerCase().slice(0, 254), pw = String(f.password || '').slice(0, 128);
  const bad = () => { bump('lf:' + ip, 15 * 60000); audit('login_fail', email, '', ip); return send(res, 401, formPage({ ...LOGIN, csrf, error: LOGIN_FAIL })); };
  if (over('lf:' + ip, 10)) return send(res, 429, 'Too many failed attempts. Try again in 15 minutes.', TEXT);
  const u = await qByEmail(email), now = Date.now();
  const ok = await auth.verifyPw(pw, u ? u.hash : await dummy);
  if (u && u.locked_until > now) return bad();
  if (!u || !ok) { if (u) await failInc(u, now, ip); return bad(); }
  await qFail(0, 0, u.id);
  if (auth.needsRehash(u.hash)) await run('UPDATE users SET hash = ? WHERE id = ?', [await auth.hashPw(pw), u.id]); // transparently upgrade old hashes
  await startSession(req, res, u, false);
  audit('login', email, '', ip);
  redirect(res, '/dashboard');
}
let lastTotpStep = 0;
async function adminLogin(req, res, { f, ip }) {
  const csrf = csrfFor(req, res);
  const email = String(f.email || '').trim().toLowerCase().slice(0, 254), pw = String(f.password || '').slice(0, 128);
  const bad = () => { bump('lf:' + ip, 15 * 60000); audit('admin_login_fail', email, '', ip); return send(res, 401, formPage({ ...adminLoginPage(), csrf, error: LOGIN_FAIL })); };
  if (over('lf:' + ip, 10)) return send(res, 429, 'Too many failed attempts. Try again in 15 minutes.', TEXT);
  const u = await qByEmail(email), now = Date.now();
  const ok = await auth.verifyPw(pw, u ? u.hash : await dummy);
  const isAdmin = !!u && u.role === 'admin';
  if (isAdmin && u.locked_until > now) return bad();
  if (!isAdmin || !ok) { if (isAdmin) await failInc(u, now, ip); return bad(); }
  if (TOTP_SECRET) {
    const step = auth.verifyTotp(TOTP_SECRET, f.code, lastTotpStep);
    if (!step) { await failInc(u, now, ip); return bad(); }
    lastTotpStep = step; // a code can be used once
  }
  await qFail(0, 0, u.id);
  await startSession(req, res, u, true); // fresh session ID at privilege change
  audit('admin_login', email, '', ip);
  redirect(res, '/admin');
}
async function logout(req, res, { ip, s }) {
  if (s) audit('logout', s.name, '', ip);
  await endSession(req, res);
  redirect(res, '/');
}
async function accountDelete(req, res, { f, s, ip }) {
  if (!s) return redirect(res, '/login');
  if (over('lf:' + ip, 10)) return send(res, 429, 'Too many failed attempts. Try again in 15 minutes.', TEXT);
  const u = await one('SELECT * FROM users WHERE id = ?', [s.uid]);
  if (!u || u.role === 'admin') return send(res, 400, 'This account cannot be deleted here.', TEXT);
  if (!(await auth.verifyPw(String(f.password || '').slice(0, 128), u.hash))) { bump('lf:' + ip, 15 * 60000); return send(res, 403, 'Password is incorrect. Go back and try again.', TEXT); }
  await run('DELETE FROM sessions WHERE uid = ?', [u.id]);
  await run('DELETE FROM users WHERE id = ?', [u.id]);
  audit('account_deleted', u.email, '', ip);
  addCookie(res, `${COOKIE}=; ${cookieAttrs}; Max-Age=0`);
  redirect(res, '/');
}

// ======================= contact + job applications =======================
const SERVICE_NAMES = ['General enquiry', 'Penetration testing', 'Managed detection and response', 'Secure code review', 'Incident response', 'Cloud security', 'Compliance support'];
async function contactSubmit(req, res, { f, s, ip }) {
  const csrf = csrfFor(req, res);
  if (bump('ct:' + ip, 3600000) > 5) return send(res, 429, 'Too many messages from this address. Please try again later.', TEXT);
  const v = { name: String(f.name || '').trim().slice(0, 100), email: String(f.email || '').trim().toLowerCase().slice(0, 254), phone: String(f.phone || '').trim().slice(0, 30),
    company: String(f.company || '').trim().slice(0, 120), service: SERVICE_NAMES.includes(f.service) ? f.service : 'General enquiry', message: String(f.message || '').trim().slice(0, 5000) };
  const show = (error) => send(res, 400, layout({ path: '/contact', user: s && s.name, csrf, noindex: true, body: contactBody({ csrf, error, v }) }));
  if (f.hp_website) return redirect(res, '/contact?sent=1');
  if (v.name.length < 2) return show('Please enter your name.');
  if (!EMAIL_RE.test(v.email)) return show('Please enter a valid email address.');
  if (v.message.length < 10) return show('Please tell us a little more (at least 10 characters).');
  if (f.consent !== 'yes') return show('Please accept the Privacy Policy so we can process your enquiry.');
  if ((await botCheck(f, ip)) === 'captcha') return show(CAPTCHA_MSG);
  await run('INSERT INTO contacts(name,email,phone,company,service,message,created) VALUES(?,?,?,?,?,?,?)', [v.name, v.email, v.phone, v.company, v.service, v.message, Date.now()]);
  audit('contact', v.email, v.service, ip);
  notify(`New enquiry: ${v.service}`, `Name: ${v.name}\nEmail: ${v.email}\nPhone: ${v.phone}\nCompany: ${v.company}\nService: ${v.service}\n\n${v.message}`, v.email);
  redirect(res, '/contact?sent=1');
}
async function submitApplication(req, res, { f, s, ip }) {
  if (bump('ap:' + ip, 3600000) > 5) return send(res, 429, 'Too many applications from this address. Please try again later.', TEXT);
  const jobSlug = String(f.jobSlug || '').trim().toLowerCase(), name = String(f.name || '').trim().slice(0, 100), email = String(f.email || '').trim().toLowerCase().slice(0, 254);
  const phone = String(f.phone || '').trim().slice(0, 30), resumeUrl = String(f.resumeUrl || '').trim().slice(0, 500), coverLetter = String(f.coverLetter || '').trim().slice(0, 5000);
  const job = await qJobGet(jobSlug);
  const done = (title) => send(res, 200, layout({ path: '/application', user: s && s.name, csrf: s ? csrfFor(req, res) : undefined, noindex: true, title: 'Application received | Hacksitone', desc: 'Application received.',
    body: `<section class="wrap narrow"><h1>Application received</h1><p class="msg ok">Thank you, ${esc(name)}. We have received your application for ${esc(title)}.</p><p><a class="btn ghost" href="/careers">Back to Careers</a></p></section>` }));
  if (f.hp_website) return done('this role');
  const urlOk = !resumeUrl || /^https?:\/\/[^\s]+$/i.test(resumeUrl);
  if (!job || job.status !== 'active' || name.length < 2 || !EMAIL_RE.test(email) || !urlOk || coverLetter.length < 10 || f.consent !== 'yes') {
    return send(res, 400, 'Please go back and check your details: name, a valid email, a valid http(s) resume link, a short cover letter, and the privacy consent box.', TEXT);
  }
  if ((await botCheck(f, ip)) === 'captcha') return send(res, 400, CAPTCHA_MSG + ' Go back and try again.', TEXT);
  await run('INSERT INTO applications(name,email,phone,coverLetter,resumeUrl,jobSlug,created) VALUES(?,?,?,?,?,?,?)', [name, email, phone, coverLetter, resumeUrl, jobSlug, Date.now()]);
  audit('application', email, jobSlug, ip);
  notify(`New application: ${job.title}`, `Name: ${name}\nEmail: ${email}\nPhone: ${phone}\nResume: ${resumeUrl}\n\n${coverLetter}`, email);
  return done(job.title);
}

// ======================= admin =======================
const adminLinks = '<a href="/admin/applications">Applications</a> · <a href="/admin/posts">Events</a> · <a href="/admin/contacts">Messages</a> · <a href="/admin/audit">Audit log</a>';
const jobCard = (job, csrf) => `<div class="job-card"><h2>${esc(job.title)} <span class="tag">${esc(job.status)}</span></h2><p>${esc(job.description.substring(0, 80))}...</p><div><a class="btn sm" href="/admin/jobs/edit/${encodeURIComponent(job.slug)}">Edit</a> <form method="post" action="/admin/jobs/delete" data-confirm="Delete this job?" class="inline-form"><input type="hidden" name="_csrf" value="${esc(csrf)}"><input type="hidden" name="slug" value="${esc(job.slug)}"><button class="btn sm ghost" type="submit">Delete</button></form></div></div>`;
const adminPage = (s, csrf, title, inner) => layout({ path: '/admin', user: s.name, csrf, noindex: true, title: `${title} | Hacksitone`, desc: 'Admin area.', body: `<section class="wrap">${inner}</section>` });
async function adminHome(res, s, csrf, error, code = 200) {
  const jobs = await qJobGetAll();
  send(res, code, adminPage(s, csrf, 'Admin Panel', `<h1>Admin Panel</h1><p>Manage job postings for the careers page. ${adminLinks}</p>${error ? `<p class="msg err" role="alert">${esc(error)}</p>` : ''}<div class="jobs-list">${jobs.map((j) => jobCard(j, csrf)).join('')}</div><form method="post" action="/admin/jobs/create"><input type="hidden" name="_csrf" value="${esc(csrf)}"><h2 class="h-sm">Create New Job Posting</h2><label>Title <input type="text" name="title" maxlength="160" required></label><label>Slug (letters, numbers, hyphens) <input type="text" name="slug" maxlength="80" required></label><label>Description <textarea name="description" rows="3" maxlength="10000" required></textarea></label><label>Requirements <textarea name="requirements" rows="3" maxlength="10000"></textarea></label><label>Location <input type="text" name="location" maxlength="200"></label><label>Type <input type="text" name="type" maxlength="80" value="Full-time"></label><button class="btn" type="submit">Create Job</button></form>`));
}
const needAdmin = (res, s) => { if (s && s.isAdmin) return true; redirect(res, '/admin/login'); return false; };
async function adminJobCreate(req, res, { f, s, ip }) {
  if (!needAdmin(res, s)) return;
  const csrf = csrfFor(req, res);
  const title = String(f.title || '').trim().slice(0, 160), slug = String(f.slug || '').trim().toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 80);
  const description = String(f.description || '').trim().slice(0, 10000), requirements = String(f.requirements || '').trim().slice(0, 10000);
  const location = String(f.location || '').trim().slice(0, 200), type = String(f.type || 'Full-time').trim().slice(0, 80);
  if (!title || !slug || !description) return adminHome(res, s, csrf, 'Title, slug, and description are required.', 400);
  try { await qJobInsert(title, slug, description, requirements, location, type, 'active', Date.now()); } catch { return adminHome(res, s, csrf, 'Slug already exists or database error.', 400); }
  audit('job_created', s.name, slug, ip); redirect(res, '/admin');
}
async function adminJobUpdate(req, res, { f, s, ip }) {
  if (!needAdmin(res, s)) return;
  const originalSlug = String(f.originalSlug || '').trim().toLowerCase(), title = String(f.title || '').trim().slice(0, 160);
  const description = String(f.description || '').trim().slice(0, 10000), requirements = String(f.requirements || '').trim().slice(0, 10000);
  const location = String(f.location || '').trim().slice(0, 200), type = String(f.type || 'Full-time').trim().slice(0, 80), status = String(f.status || 'active');
  if (!originalSlug || !title || !description || !['active', 'inactive', 'closed'].includes(status)) return send(res, 400, 'Invalid job details. Please go back and check the required fields and status.', TEXT);
  if (!(await qJobGet(originalSlug))) return send(res, 404, 'Job not found.', TEXT);
  await qJobUpdate(title, description, requirements, location, type, status, originalSlug);
  audit('job_updated', s.name, originalSlug, ip); redirect(res, '/admin');
}
async function adminJobDelete(req, res, { f, s, ip }) {
  if (!needAdmin(res, s)) return;
  const slug = String(f.slug || '').trim().toLowerCase();
  if (slug) { await qJobDelete(slug); audit('job_deleted', s.name, slug, ip); }
  redirect(res, '/admin');
}
async function adminRowDelete(table, back, req, res, { f, s, ip }) {
  if (!needAdmin(res, s)) return;
  const id = Number(f.id); if (Number.isInteger(id) && id > 0) { await run(`DELETE FROM ${table} WHERE id = ?`, [id]); audit(table + '_deleted', s.name, String(id), ip); }
  redirect(res, back);
}
const delForm = (action, id, csrf) => `<form method="post" action="${action}" data-confirm="Delete this record permanently?" class="inline-form"><input type="hidden" name="_csrf" value="${esc(csrf)}"><input type="hidden" name="id" value="${Number(id)}"><button class="btn sm ghost" type="submit">Delete</button></form>`;

// ======================= sponsored-event posts =======================
const POST_COLS = "id, slug, title, event_date, summary, body, link, status, created, updated, (image IS NOT NULL AND image <> '') AS has_image";
const qPostsPublic = (limit = 50) => many(`SELECT ${POST_COLS} FROM posts WHERE status = 'published' ORDER BY COALESCE(event_date, '') DESC, created DESC LIMIT ?`, [limit]);
const qPostsAll = () => many(`SELECT ${POST_COLS} FROM posts ORDER BY created DESC`);
const qPostGet = (slug) => one(`SELECT ${POST_COLS} FROM posts WHERE slug = ?`, [slug]);
const coverCache = new Map(); // small in-memory cache so repeated image requests do not re-read the database
const slugify = (t) => String(t).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 70);

// The browser sends a resized JPEG as a data URL. Verify it really is a JPEG and keep it small.
function parseImage(data) {
  if (!data) return { value: null };
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/.exec(data);
  if (!m) return { error: 'The cover image must be a JPEG (the page converts it automatically). Please choose the image again.' };
  const buf = Buffer.from(m[1], 'base64');
  if (buf.length > 400000) return { error: 'The cover image is too large. Choose a smaller picture.' };
  if (!(buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff)) return { error: 'That file is not a valid image.' };
  return { value: m[1] };
}
function parsePostForm(f) {
  const title = String(f.title || '').trim().slice(0, 160), summary = String(f.summary || '').trim().slice(0, 300), text = String(f.body || '').trim().slice(0, 10000);
  const link = String(f.link || '').trim().slice(0, 500), eventDate = String(f.event_date || '').trim(), status = f.status === 'draft' ? 'draft' : 'published';
  const img = parseImage(String(f.image_data || ''));
  let error = '';
  if (!title || !summary) error = 'A title and a short summary are required.';
  else if (link && !/^https:\/\/[^\s]+$/i.test(link)) error = 'The link must start with https://';
  else if (eventDate && (!/^\d{4}-\d{2}-\d{2}$/.test(eventDate) || isNaN(Date.parse(eventDate)))) error = 'Enter a valid event date.';
  else if (img.error) error = img.error;
  return { title, summary, text, link, eventDate, status, image: img.value, error };
}
const postRow = (e, csrf) => `<div class="job-card"><h2>${esc(e.title)} <span class="tag">${esc(e.status)}</span></h2><p>${esc(fmtDate(e.event_date) || 'No date')} · ${Number(e.has_image) === 1 ? 'has cover image' : 'no image'}</p><div><a class="btn sm" href="/events/${encodeURIComponent(e.slug)}">View</a> <a class="btn sm" href="/admin/posts/edit/${encodeURIComponent(e.slug)}">Edit</a> <form method="post" action="/admin/posts/delete" data-confirm="Delete this event post?" class="inline-form"><input type="hidden" name="_csrf" value="${esc(csrf)}"><input type="hidden" name="slug" value="${esc(e.slug)}"><button class="btn sm ghost" type="submit">Delete</button></form></div></div>`;
const imageField = '<label>Cover image (optional) <input type="file" accept="image/*" data-image-field="image_data"><span class="image-note"></span></label><input type="hidden" id="image_data" name="image_data" value="">';
const postFields = (e = {}) => `<label>Title <input type="text" name="title" maxlength="160" value="${esc(e.title || '')}" required></label><label>Event date <input type="date" name="event_date" value="${esc(e.event_date || '')}"></label><label>Short summary (shown on cards, up to 300 characters) <textarea name="summary" rows="2" maxlength="300" required>${esc(e.summary || '')}</textarea></label><label>Full post (optional) <textarea name="body" rows="8" maxlength="10000">${esc(e.body || '')}</textarea></label><label>Link to the original post, e.g. your LinkedIn or X post (optional) <input type="url" name="link" maxlength="500" placeholder="https://" value="${esc(e.link || '')}"></label>${imageField}<label>Status <select name="status"><option value="published"${e.status !== 'draft' ? ' selected' : ''}>Published (visible to everyone)</option><option value="draft"${e.status === 'draft' ? ' selected' : ''}>Draft (only you)</option></select></label>`;
async function adminPosts(res, s, csrf, error, code = 200) {
  const posts = await qPostsAll();
  send(res, code, adminPage(s, csrf, 'Sponsored events', `<h1>Sponsored events</h1><p><a class="btn ghost sm" href="/admin">Back to Admin</a></p>${error ? `<p class="msg err" role="alert">${esc(error)}</p>` : ''}<div class="jobs-list">${posts.map((e) => postRow(e, csrf)).join('') || '<p><em>No event posts yet.</em></p>'}</div><form method="post" action="/admin/posts/create"><input type="hidden" name="_csrf" value="${esc(csrf)}"><h2 class="h-sm">New event post</h2>${postFields()}<button class="btn" type="submit">Save post</button></form>`));
}
async function adminPostCreate(req, res, { f, s, ip }) {
  if (!needAdmin(res, s)) return;
  const csrf = csrfFor(req, res), p = parsePostForm(f);
  if (p.error) return adminPosts(res, s, csrf, p.error, 400);
  let slug = slugify(p.title) || 'event', now = Date.now();
  for (let i = 0; i < 4; i++) {
    try {
      await run('INSERT INTO posts(slug,title,event_date,summary,body,link,image,status,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?)', [slug, p.title, p.eventDate || null, p.summary, p.text, p.link || null, p.image, p.status, now, now]);
      audit('post_created', s.name, slug, ip); return redirect(res, '/admin/posts');
    } catch { slug = (slugify(p.title) || 'event').slice(0, 64) + '-' + rnd(2); } // slug already taken
  }
  return adminPosts(res, s, csrf, 'Could not save the post. Try a different title.', 400);
}
async function adminPostUpdate(req, res, { f, s, ip }) {
  if (!needAdmin(res, s)) return;
  const slug = String(f.originalSlug || '').trim().toLowerCase();
  if (!(await qPostGet(slug))) return send(res, 404, 'Post not found.', TEXT);
  const p = parsePostForm(f); if (p.error) return send(res, 400, p.error + ' Go back and fix it.', TEXT);
  const common = [p.title, p.eventDate || null, p.summary, p.text, p.link || null, p.status];
  if (p.image) await run('UPDATE posts SET title=?, event_date=?, summary=?, body=?, link=?, status=?, image=?, updated=? WHERE slug=?', [...common, p.image, Date.now(), slug]);
  else if (f.remove_image === '1') await run('UPDATE posts SET title=?, event_date=?, summary=?, body=?, link=?, status=?, image=NULL, updated=? WHERE slug=?', [...common, Date.now(), slug]);
  else await run('UPDATE posts SET title=?, event_date=?, summary=?, body=?, link=?, status=?, updated=? WHERE slug=?', [...common, Date.now(), slug]);
  audit('post_updated', s.name, slug, ip); redirect(res, '/admin/posts');
}
async function adminPostDelete(req, res, { f, s, ip }) {
  if (!needAdmin(res, s)) return;
  const slug = String(f.slug || '').trim().toLowerCase();
  if (slug) { await run('DELETE FROM posts WHERE slug = ?', [slug]); audit('post_deleted', s.name, slug, ip); }
  redirect(res, '/admin/posts');
}

// ======================= static files (whitelisted directory, compressed + cached in memory, ETag) =======================
const staticCache = new Map();
async function serveStatic(req, res, pathname, search) {
  let rel; try { rel = decodeURIComponent(pathname); } catch { return send(res, 400, 'Bad request', TEXT); }
  if (rel.includes('\0')) return notFound(res);
  const file = path.normalize(path.join(PUBLIC, rel)), ext = path.extname(file).toLowerCase();
  if (!file.startsWith(PUBLIC + path.sep) || !MIME[ext]) return notFound(res);
  let st; try { st = await fs.promises.stat(file); if (!st.isFile()) return notFound(res); } catch { return notFound(res); }
  let ent = staticCache.get(file);
  if (!ent || ent.mtime !== st.mtimeMs) {
    const raw = await fs.promises.readFile(file);
    ent = { mtime: st.mtimeMs, raw, etag: '"' + crypto.createHash('sha1').update(raw).digest('base64url').slice(0, 22) + '"' };
    if (COMPRESSIBLE.test(MIME[ext]) && raw.length > 1024) { ent.br = zlib.brotliCompressSync(raw); ent.gz = zlib.gzipSync(raw); }
    staticCache.set(file, ent);
  }
  const cache = /(?:^|[?&])v=/.test(search) ? 'public, max-age=31536000, immutable' : 'public, max-age=3600';
  const h = { ETag: ent.etag, Vary: 'Accept-Encoding', 'Content-Type': MIME[ext], 'Cache-Control': cache };
  if (req.headers['if-none-match'] === ent.etag) { res.writeHead(304, h); return res.end(); }
  const ae = String(req.headers['accept-encoding'] || ''); let buf = ent.raw;
  if (ent.br && /\bbr\b/.test(ae)) { buf = ent.br; h['Content-Encoding'] = 'br'; } else if (ent.gz && /\bgzip\b/.test(ae)) { buf = ent.gz; h['Content-Encoding'] = 'gzip'; }
  h['Content-Length'] = buf.length; res.writeHead(200, h); res.end(req.method === 'HEAD' ? undefined : buf);
}

// ======================= GET pages =======================
async function sitemapXml() {
  const urls = Object.entries(PAGES).filter(([, p]) => !p.noindex).map(([p, m]) => [p, m.pri]);
  for (const e of await qPostsPublic(200)) urls.push(['/events/' + encodeURIComponent(e.slug), '0.5']);
  for (const j of (await qJobGetAll()).filter((x) => x.status === 'active')) urls.push(['/job/' + encodeURIComponent(j.slug), '0.5']);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(([p, pri]) => `  <url><loc>${esc(SITE + (p === '/' ? '/' : p))}</loc><lastmod>${BOOT_DAY}</lastmod><priority>${pri}</priority></url>`).join('\n')}\n</urlset>\n`;
}
const securityTxt = () => `Contact: ${CO.email ? 'mailto:' + CO.email : SITE + '/contact'}\nExpires: ${new Date(Date.now() + 365 * 864e5).toISOString().replace(/\.\d+Z$/, 'Z')}\nPreferred-Languages: en\nCanonical: ${SITE}/.well-known/security.txt\nPolicy: ${SITE}/security\n`;

async function handleGet(req, res, u) {
  const pathname = u.pathname;
  if (pathname === '/robots.txt') return send(res, 200, `User-agent: *\nAllow: /\n\nSitemap: ${SITE}/sitemap.xml\n`, TEXT, 'public, max-age=3600');
  if (pathname === '/sitemap.xml') return send(res, 200, await sitemapXml(), MIME['.xml'], 'public, max-age=3600');
  if (pathname === '/.well-known/security.txt') return send(res, 200, securityTxt(), TEXT, 'public, max-age=3600');

  if (pathname === '/') {
    const c = await pageCtx(req, res, false);
    return send(res, 200, layout({ path: '/', body: body['/'](homeEvents(await qPostsPublic(3))), user: c.user, csrf: c.csrf }));
  }
  if (pathname === '/events') {
    const c = await pageCtx(req, res, false);
    return send(res, 200, layout({ path: '/events', user: c.user, csrf: c.csrf, body: eventsPage(await qPostsPublic(60)) }));
  }
  const ev = pathname.match(/^\/events\/([a-z0-9-]{1,80})(\/cover\.jpg)?$/);
  if (ev) {
    const row = await qPostGet(ev[1]), c = await pageCtx(req, res, false);
    if (!row || (row.status !== 'published' && !(c.s && c.s.isAdmin))) return notFound(res);
    if (ev[2]) { // cover image
      if (Number(row.has_image) !== 1) return notFound(res);
      const key = row.slug + ':' + row.updated; let buf = coverCache.get(key);
      if (!buf) { const r = await one('SELECT image FROM posts WHERE slug = ?', [row.slug]); buf = Buffer.from(r.image, 'base64'); coverCache.set(key, buf); if (coverCache.size > 30) coverCache.delete(coverCache.keys().next().value); }
      return send(res, 200, buf, 'image/jpeg', row.status === 'published' && /[?&]v=/.test(u.search) ? 'public, max-age=31536000, immutable' : 'private, no-cache');
    }
    return send(res, 200, layout({ path: '/events/' + row.slug, user: c.user, csrf: c.csrf, noindex: row.status !== 'published', title: `${row.title} | Hacksitone`, desc: row.summary, body: eventDetail(row) }));
  }

  if (Object.hasOwn(body, pathname)) { const c = await pageCtx(req, res, false); return send(res, 200, layout({ path: pathname, body: body[pathname](), user: c.user, csrf: c.csrf })); }

  if (pathname === '/login' || pathname === '/register') {
    const c = await pageCtx(req, res, true);
    if (c.s) return redirect(res, '/dashboard');
    const info = pathname === '/login' && u.searchParams.get('registered') ? 'Registration received. You can now log in.' : '';
    return send(res, 200, formPage({ ...(pathname === '/login' ? LOGIN : REG), csrf: c.csrf, info }));
  }
  if (pathname === '/contact') {
    const c = await pageCtx(req, res, true);
    const info = u.searchParams.get('sent') ? 'Thank you. We have received your message and will reply soon.' : '';
    return send(res, 200, layout({ path: '/contact', user: c.user, csrf: c.csrf, body: contactBody({ csrf: c.csrf, info }) }));
  }
  if (pathname === '/dashboard') {
    const c = await pageCtx(req, res, true); if (!c.s) return redirect(res, '/login');
    const row = await one('SELECT email, created FROM users WHERE id = ?', [c.s.uid]); if (!row) return redirect(res, '/login');
    return send(res, 200, layout({ path: '/dashboard', user: c.user, csrf: c.csrf, noindex: true, title: 'Dashboard | Hacksitone', desc: 'Your Hacksitone account.',
      body: `<section class="wrap"><h1>Welcome, ${esc(c.s.name)}</h1><p class="lead">You are signed in as ${esc(row.email)}. Member since ${new Date(Number(row.created)).toLocaleDateString('en-GB')}.</p><p>We will email you when Hacksitone products open for early access.</p>${c.s.isAdmin ? '<p><a class="btn" href="/admin">Admin panel</a></p>' : `<h2 class="h-sm">Delete your account</h2><p>This permanently removes your account and cannot be undone.</p><form method="post" action="/account/delete" data-confirm="Permanently delete your account?"><input type="hidden" name="_csrf" value="${esc(c.csrf)}"><label for="password">Confirm your password</label><input id="password" name="password" type="password" autocomplete="current-password" maxlength="128" required><button class="btn ghost" type="submit">Delete my account</button></form>`}</section>` }));
  }
  if (pathname.startsWith('/job/')) {
    let slug; try { slug = decodeURIComponent(pathname.slice(5)).toLowerCase(); } catch { return notFound(res); }
    const job = await qJobGet(slug), c = await pageCtx(req, res, false);
    if (!job || (job.status !== 'active' && !(c.s && c.s.isAdmin))) return notFound(res);
    return send(res, 200, layout({ path: '/job/' + encodeURIComponent(job.slug), user: c.user, csrf: c.csrf, title: `${job.title} | Hacksitone Careers`, desc: job.description.substring(0, 150),
      body: `<section class="wrap"><h1>${esc(job.title)}</h1><p class="lead">${esc(job.description)}</p><dl class="rules"><div><dt>Location</dt><dd>${esc(job.location || 'Not specified')}</dd><dt>Type</dt><dd>${esc(job.type || 'Full-time')}</dd>${job.requirements ? `<dt>Requirements</dt><dd class="pre">${esc(job.requirements)}</dd>` : ''}</div></dl><p>${job.status === 'active' ? `<a class="btn" href="/application?job=${encodeURIComponent(job.slug)}">Apply Now</a> ` : ''}<a class="btn ghost" href="/careers">Back to Careers</a></p></section>` }));
  }
  if (pathname === '/application') {
    const job = await qJobGet(String(u.searchParams.get('job') || '').toLowerCase());
    if (!job || job.status !== 'active') return notFound(res);
    const c = await pageCtx(req, res, true);
    return send(res, 200, layout({ path: '/application', user: c.user, csrf: c.csrf, noindex: true, title: `Apply: ${job.title} | Hacksitone`, desc: 'Apply for a role at Hacksitone.',
      body: `<section class="wrap narrow"><h1>Apply: ${esc(job.title)}</h1><form method="post" action="/application"><input type="hidden" name="_csrf" value="${esc(c.csrf)}"><input type="hidden" name="jobSlug" value="${esc(job.slug)}"><label for="name">Full name</label><input id="name" name="name" maxlength="100" required><label for="email">Email</label><input id="email" name="email" type="email" maxlength="254" required><label for="phone">Phone (optional)</label><input id="phone" name="phone" maxlength="30"><label for="resumeUrl">Resume link (Google Drive, LinkedIn, etc.)</label><input id="resumeUrl" name="resumeUrl" type="url" maxlength="500"><label for="coverLetter">Why do you want to join us?</label><textarea id="coverLetter" name="coverLetter" rows="6" maxlength="5000" required></textarea>${consentBox()}${antiBot()}<button class="btn" type="submit">Submit application</button></form></section>` }));
  }
  if (pathname === '/careers') {
    const jobs = (await qJobGetAll()).filter((j) => j.status === 'active'), c = await pageCtx(req, res, false);
    return send(res, 200, layout({ path: '/careers', user: c.user, csrf: c.csrf,
      body: `<section class="wrap"><h1>Careers at Hacksitone</h1><p class="lead">Help us secure what matters. We hire people who like understanding how things break and building them so they don't.</p><dl class="rules">${jobs.map((job) => `<div><dt><a href="/job/${encodeURIComponent(job.slug)}">${esc(job.title)}</a></dt><dd>${esc(job.description.substring(0, 200))}${job.description.length > 200 ? '…' : ''}</dd><dt>Location</dt><dd>${esc(job.location || 'Not specified')}</dd><dt>Type</dt><dd>${esc(job.type || 'Full-time')}</dd></div>`).join('')}</dl>${jobs.length === 0 ? '<p><em>No open positions right now. Please check back soon, or <a href="/contact">send us a message</a>.</em></p>' : ''}</section>` }));
  }
  if (pathname === '/news') {
    const c = await pageCtx(req, res, false), articles = await fetchCyberNews();
    return send(res, 200, layout({ path: '/news', user: c.user, csrf: c.csrf, desc: PAGES['/news'].desc,
      body: `<section class="wrap"><h1>Cybersecurity News</h1><p class="lead">Curated security news, vulnerability disclosures, and threat intelligence from trusted sources.</p><div class="news-grid">${articles.map((a) => `<article class="news-card" data-reveal><h2><a href="${esc(a.url)}" target="_blank" rel="noopener noreferrer">${esc(a.title)}</a></h2><p class="news-meta">${esc(a.source)} • ${new Date(a.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</p><p class="news-excerpt">${esc(a.excerpt)}</p><a class="news-link" href="${esc(a.url)}" target="_blank" rel="noopener noreferrer">Read more →</a></article>`).join('')}</div>${articles.length === 0 ? '<p class="lead">Unable to fetch news at this time. Please try again later.</p>' : ''}<p class="mt-lg"><a class="btn ghost" href="/">Back to Home</a></p></section>` }));
  }
  if (pathname === '/admin/login') {
    const c = await pageCtx(req, res, true); if (c.s && c.s.isAdmin) return redirect(res, '/admin');
    return send(res, 200, formPage({ ...adminLoginPage(), csrf: c.csrf }));
  }
  if (pathname.startsWith('/admin')) {
    const c = await pageCtx(req, res, true); if (!needAdmin(res, c.s)) return; const { s, csrf } = c;
    if (pathname === '/admin') return adminHome(res, s, csrf);
    if (pathname === '/admin/applications') {
      const apps = await many('SELECT * FROM applications ORDER BY created DESC LIMIT 200');
      return send(res, 200, adminPage(s, csrf, 'Applications', `<h1>Applications</h1><p><a class="btn ghost sm" href="/admin">Back to Admin</a></p>${apps.length === 0 ? '<p><em>No applications yet.</em></p>' : ''}<dl class="rules">${apps.map((a) => `<div><dt>${esc(a.name)} — ${esc(a.jobSlug)}</dt><dd>${esc(a.email)}${a.phone ? ' · ' + esc(a.phone) : ''} · ${new Date(Number(a.created)).toLocaleString('en-GB')}</dd>${a.resumeUrl ? `<dd><a href="${esc(a.resumeUrl)}" target="_blank" rel="noopener noreferrer">Resume link</a></dd>` : ''}<dd class="pre">${esc(a.coverLetter || '')}</dd><dd>${delForm('/admin/applications/delete', a.id, csrf)}</dd></div>`).join('')}</dl>`));
    }
    if (pathname === '/admin/contacts') {
      const rows = await many('SELECT * FROM contacts ORDER BY created DESC LIMIT 200');
      return send(res, 200, adminPage(s, csrf, 'Messages', `<h1>Messages</h1><p><a class="btn ghost sm" href="/admin">Back to Admin</a></p>${rows.length === 0 ? '<p><em>No messages yet.</em></p>' : ''}<dl class="rules">${rows.map((m) => `<div><dt>${esc(m.name)} — ${esc(m.service || '')}</dt><dd><a href="mailto:${esc(m.email)}">${esc(m.email)}</a>${m.phone ? ' · ' + esc(m.phone) : ''}${m.company ? ' · ' + esc(m.company) : ''} · ${new Date(Number(m.created)).toLocaleString('en-GB')}</dd><dd class="pre">${esc(m.message)}</dd><dd>${delForm('/admin/contacts/delete', m.id, csrf)}</dd></div>`).join('')}</dl>`));
    }
    if (pathname === '/admin/audit') {
      const rows = await many('SELECT * FROM audit ORDER BY id DESC LIMIT 200');
      return send(res, 200, adminPage(s, csrf, 'Audit log', `<h1>Audit log</h1><p><a class="btn ghost sm" href="/admin">Back to Admin</a></p><dl class="rules">${rows.map((r) => `<div><dt>${esc(r.action)}</dt><dd>${new Date(Number(r.ts)).toISOString()} · ${esc(r.actor || '')} · ${esc(r.ip || '')} ${esc(r.detail || '')}</dd></div>`).join('')}</dl>`));
    }
    if (pathname === '/admin/posts') return adminPosts(res, s, csrf);
    const pm = pathname.match(/^\/admin\/posts\/edit\/([a-z0-9-]+)$/);
    if (pm) {
      const e = await qPostGet(pm[1]); if (!e) return notFound(res);
      return send(res, 200, adminPage(s, csrf, 'Edit event post', `<h1>Edit event post</h1><form method="post" action="/admin/posts/update"><input type="hidden" name="_csrf" value="${esc(csrf)}"><input type="hidden" name="originalSlug" value="${esc(e.slug)}">${postFields(e)}${Number(e.has_image) === 1 ? `<p>Current cover image:</p><img class="thumb" src="/events/${encodeURIComponent(e.slug)}/cover.jpg?v=${Number(e.updated)}" alt=""><label class="check"><input type="checkbox" name="remove_image" value="1"><span>Remove the current image (ignored if you choose a new one above)</span></label>` : ''}<button class="btn" type="submit">Save changes</button> <a class="btn ghost" href="/admin/posts">Cancel</a></form>`));
    }
    const m = pathname.match(/^\/admin\/jobs\/edit\/([^/]+)$/);
    if (m) {
      let slug; try { slug = decodeURIComponent(m[1]).toLowerCase(); } catch { return notFound(res); }
      const job = await qJobGet(slug); if (!job) return notFound(res);
      return send(res, 200, adminPage(s, csrf, 'Edit Job', `<h1>Edit Job Posting</h1><form method="post" action="/admin/jobs/update"><input type="hidden" name="_csrf" value="${esc(csrf)}"><input type="hidden" name="originalSlug" value="${esc(job.slug)}"><label>Slug <input value="${esc(job.slug)}" disabled></label><label>Title <input type="text" name="title" maxlength="160" value="${esc(job.title)}" required></label><label>Description <textarea name="description" rows="5" maxlength="10000" required>${esc(job.description)}</textarea></label><label>Requirements <textarea name="requirements" rows="5" maxlength="10000">${esc(job.requirements || '')}</textarea></label><label>Location <input type="text" name="location" maxlength="200" value="${esc(job.location || '')}"></label><label>Type <input type="text" name="type" maxlength="80" value="${esc(job.type || 'Full-time')}"></label><label>Status <select name="status"><option value="active"${job.status === 'active' ? ' selected' : ''}>Active</option><option value="inactive"${job.status === 'inactive' ? ' selected' : ''}>Inactive</option><option value="closed"${job.status === 'closed' ? ' selected' : ''}>Closed</option></select></label><button class="btn" type="submit">Save Changes</button> <a class="btn ghost" href="/admin">Cancel</a></form>`));
    }
    return notFound(res);
  }
  return serveStatic(req, res, pathname, u.search);
}

// ======================= router =======================
const BIG_FORMS = new Set(['/admin/posts/create', '/admin/posts/update']); // carry a resized cover photo
const POST = {
  '/login': login, '/register': register, '/logout': logout, '/admin/login': adminLogin, '/account/delete': accountDelete,
  '/contact': contactSubmit, '/application': submitApplication,
  '/admin/posts/create': adminPostCreate, '/admin/posts/update': adminPostUpdate, '/admin/posts/delete': adminPostDelete,
  '/admin/jobs/create': adminJobCreate, '/admin/jobs/update': adminJobUpdate, '/admin/jobs/delete': adminJobDelete,
  '/admin/applications/delete': (...a) => adminRowDelete('applications', '/admin/applications', ...a),
  '/admin/contacts/delete': (...a) => adminRowDelete('contacts', '/admin/contacts', ...a),
};

const server = http.createServer(async (req, res) => {
  secHeaders(res);
  try {
    const ip = clientIp(req);
    if (req.url.length > 2048) return send(res, 414, 'URI too long', TEXT);
    const u = new URL(req.url, 'http://x'), pathname = u.pathname;

    // health checks (before rate limiting so the platform probe is never blocked)
    if ((req.method === 'GET' || req.method === 'HEAD') && pathname === '/health') return send(res, 200, JSON.stringify({ status: 'OK', message: 'HacksItOne server is running' }), 'application/json');
    if ((req.method === 'GET' || req.method === 'HEAD') && pathname === '/ready') {
      try { await one('SELECT 1 AS ok'); return send(res, 200, JSON.stringify({ status: 'ready' }), 'application/json'); }
      catch { return send(res, 503, JSON.stringify({ status: 'database unavailable' }), 'application/json'); }
    }
    if (bump('g:' + ip, 60000) > 300) return send(res, 429, 'Too many requests. Slow down.', TEXT);

    if (req.method === 'POST') {
      if (!Object.hasOwn(POST, pathname)) return send(res, 405, 'Method not allowed', TEXT);
      if (!sameOrigin(req)) return send(res, 403, 'Forbidden', TEXT);
      if ((pathname === '/login' || pathname === '/admin/login') && over('lf:' + ip, 10)) return send(res, 429, 'Too many failed attempts. Try again in 15 minutes.', TEXT);
      let s = null;
      if (BIG_FORMS.has(pathname)) { s = await getSession(req); if (!s || !s.isAdmin) return redirect(res, '/admin/login'); } // never buffer a large body for anonymous callers
      const f = await readForm(req, BIG_FORMS.has(pathname) ? 1600000 : 65536);
      if (!csrfOk(req, f._csrf)) return send(res, 403, 'Invalid or expired form. Go back, reload the page and try again.', TEXT);
      return await POST[pathname](req, res, { f, s: s || (await getSession(req)), ip });
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed', TEXT);
    return await handleGet(req, res, u);
  } catch (e) {
    if (e.code === 413 || e.code === 415) return send(res, e.code, 'Request rejected', TEXT);
    if (e.code === 'BUSY') return send(res, 503, 'Server busy. Please try again shortly.', TEXT);
    console.error(e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e);
    if (!res.headersSent) send(res, 500, 'Something went wrong. Please try again.', TEXT);
  }
});
// Render's proxy keeps connections open longer than Node's 5s default; mismatched timeouts cause random 502s.
server.keepAliveTimeout = 65000; server.headersTimeout = 66000; server.requestTimeout = 70000; server.maxHeadersCount = 50;

// ======================= retention, startup, shutdown =======================
async function purge() {
  const n = Date.now(), d = 864e5;
  await run('DELETE FROM sessions WHERE exp < ? OR created < ?', [n, n - ABS_MS]);
  await run('DELETE FROM applications WHERE created < ?', [n - CO.ret.app * d]);
  await run('DELETE FROM contacts WHERE created < ?', [n - CO.ret.contact * d]);
  await run('DELETE FROM audit WHERE ts < ?', [n - CO.ret.audit * d]);
}
process.on('unhandledRejection', (e) => console.error('unhandledRejection:', e && e.message ? e.message : e));
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => {
  console.log(sig + ' received, shutting down');
  server.close(() => process.exit(0)); if (server.closeIdleConnections) server.closeIdleConnections();
  setTimeout(() => process.exit(0), 10000).unref();
});

initDb().then(async () => {
  if (PROD && !TRUST_PROXY) console.warn('WARNING: TRUST_PROXY is not 1. Behind Render every visitor would share one IP and one rate-limit bucket.');
  if (PROD && !env('APP_SECRET')) console.warn('WARNING: APP_SECRET is not set; form tokens will be invalidated on every restart. Set a long random value.');
  if (PROD && ADMIN_EMAIL && !TOTP_SECRET) console.warn('WARNING: ADMIN_TOTP_SECRET is not set; admin login has no second factor. Run: node auth.js totp you@example.com');
  if (PROD && !CAPTCHA) console.warn('NOTE: Turnstile is not configured; forms rely on the honeypot and rate limits only.');
  purge().catch((e) => console.warn('purge failed:', e.message));
  setInterval(() => purge().catch((e) => console.warn('purge failed:', e.message)), 6 * 3600 * 1000).unref();
  warmNews();
  server.listen(PORT, () => console.log(`Hacksitone running on http://localhost:${PORT}${PROD ? '' : ' (development: set NODE_ENV=production behind HTTPS)'}`));
}).catch((e) => { console.error('Database startup failed:', e.message); process.exit(1); });

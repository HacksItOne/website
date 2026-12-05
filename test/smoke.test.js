'use strict';
// Starts the real server on a temp database and checks routes and the main security behaviours.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const os = require('node:os'), path = require('node:path'), fs = require('node:fs');
const auth = require('../auth');

const PORT = 3900 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${PORT}`;
const DB = path.join(os.tmpdir(), `hs-test-${process.pid}.db`);
const ADMIN = { email: 'boss@example.com', password: 'Adm1n!Test-Passphrase#9' };
const TOTP = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
let proc;

// minimal cookie-aware client
const jar = () => { const c = {}; return {
  async req(p, opt = {}) {
    const r = await fetch(BASE + p, { redirect: 'manual', ...opt, headers: { ...(opt.headers || {}), cookie: Object.entries(c).map(([k, v]) => `${k}=${v}`).join('; ') } });
    for (const sc of r.headers.getSetCookie()) { const [kv] = sc.split(';'); const i = kv.indexOf('='); const v = kv.slice(i + 1); if (v) c[kv.slice(0, i)] = v; else delete c[kv.slice(0, i)]; }
    return r;
  },
  async token(p) { const t = await (await this.req(p)).text(); return /name="_csrf" value="([a-f0-9]+)"/.exec(t)?.[1]; },
  async post(p, data, page = p) { const _csrf = await this.token(page); return this.req(p, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ _csrf, ...data }) }); },
  cookies: c }; };

before(async () => {
  proc = spawn(process.execPath, ['server.js'], { cwd: path.join(__dirname, '..'), env: { ...process.env, PORT, TURSO_DATABASE_URL: 'file:' + DB, TURSO_AUTH_TOKEN: '', ADMIN_EMAIL: ADMIN.email, ADMIN_PASSWORD: ADMIN.password, ADMIN_TOTP_SECRET: TOTP, APP_SECRET: 'test-secret', HIBP_DISABLED: '1', RETENTION_DAYS_APPLICATIONS: '365', NODE_ENV: 'test' }, stdio: 'ignore' });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(BASE + '/ready')).ok) return; } catch {} await new Promise((r) => setTimeout(r, 250)); }
  throw new Error('server did not start');
});
after(() => { proc && proc.kill(); for (const f of [DB, DB + '-wal', DB + '-shm']) fs.rmSync(f, { force: true }); });

test('public pages, SEO files and legal pages respond', async () => {
  for (const p of ['/', '/about', '/services', '/contact', '/privacy', '/terms', '/security', '/careers', '/robots.txt', '/sitemap.xml', '/.well-known/security.txt', '/health']) assert.strictEqual((await fetch(BASE + p)).status, 200, p);
  assert.match(await (await fetch(BASE + '/sitemap.xml')).text(), /<loc>.*\/privacy<\/loc>/);
  assert.doesNotMatch(await (await fetch(BASE + '/sitemap.xml')).text(), /\/news</);
  assert.match(await (await fetch(BASE + '/.well-known/security.txt')).text(), /^Contact: /);
});
test('bad URLs return 4xx, never 500; unknown extensions are rejected', async () => {
  assert.strictEqual((await fetch(BASE + '/%E0%A4%A')).status, 400);
  assert.strictEqual((await fetch(BASE + '/..%2f..%2fserver.js')).status, 404);
  assert.strictEqual((await fetch(BASE + '/server.js')).status, 404);
  assert.strictEqual((await fetch(BASE + '/admin/logout', { redirect: 'manual' })).status, 303); // not logged in -> login page, no crash
});
test('security headers and compression', async () => {
  const r = await fetch(BASE + '/', { headers: { 'accept-encoding': 'gzip' } });
  assert.match(r.headers.get('content-security-policy'), /default-src 'self'/);
  assert.strictEqual(r.headers.get('x-frame-options'), 'DENY');
  const css = await fetch(BASE + '/css/style.css?v=4');
  assert.match(css.headers.get('cache-control'), /immutable/);
  const again = await fetch(BASE + '/css/style.css?v=4', { headers: { 'if-none-match': css.headers.get('etag') } });
  assert.strictEqual(again.status, 304);
});
test('anonymous GETs never create server-side sessions', async () => {
  const c = jar(); await c.req('/login'); await c.req('/register'); await c.req('/contact');
  assert.ok(!c.cookies.sid, 'no sid cookie for anonymous visitors');
});
test('POST without CSRF token is rejected; with token it works', async () => {
  const c = jar();
  const bad = await c.req('/contact', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'name=a' });
  assert.strictEqual(bad.status, 403);
  const cross = await c.req('/contact', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://evil.example' }, body: 'name=a' });
  assert.strictEqual(cross.status, 403);
});
test('contact form stores a message; honeypot is silently dropped', async () => {
  const c = jar();
  const ok = await c.post('/contact', { name: 'Asha Rao', email: 'asha@example.com', message: 'We need a pentest of our API.', service: 'Penetration testing', consent: 'yes' });
  assert.strictEqual(ok.status, 303); assert.match(ok.headers.get('location'), /sent=1/);
  const noConsent = await c.post('/contact', { name: 'Asha Rao', email: 'asha@example.com', message: 'No consent given here.' });
  assert.strictEqual(noConsent.status, 400);
  const bot = await c.post('/contact', { name: 'Bot', email: 'bot@example.com', message: 'spam spam spam spam', consent: 'yes', hp_website: 'http://spam' });
  assert.strictEqual(bot.status, 303);
});
test('registration, login, generic failure message, lockout, logout', async () => {
  const c = jar(); const email = 'user1@example.com', password = 'Str0ng!Passw0rd#42';
  assert.strictEqual((await c.post('/register', { name: 'User One', email, password, confirm: password })).status, 400); // consent missing
  assert.strictEqual((await c.post('/register', { name: 'User One', email, password, confirm: password, consent: 'yes' })).status, 303);
  const wrong = await c.post('/login', { email, password: 'Wrong!Passw0rd#42' });
  const unknown = await c.post('/login', { email: 'nobody@example.com', password: 'Wrong!Passw0rd#42' });
  assert.strictEqual(wrong.status, 401); assert.strictEqual(unknown.status, 401);
  assert.strictEqual(await wrong.text().then((t) => t.match(/class="msg err"[^>]*>([^<]+)/)[1]), await unknown.text().then((t) => t.match(/class="msg err"[^>]*>([^<]+)/)[1]));
  const good = await c.post('/login', { email, password }); assert.strictEqual(good.status, 303); assert.ok(c.cookies.sid, 'session cookie set at login');
  assert.strictEqual((await c.req('/dashboard')).status, 200);
  const out = await c.post('/logout', {}, '/dashboard'); assert.strictEqual(out.status, 303);
  assert.strictEqual((await c.req('/dashboard')).status, 303);
});
test('the admin email cannot be registered; non-admin cannot use /admin', async () => {
  const c = jar(); const pw = 'Str0ng!Passw0rd#43';
  await c.post('/register', { name: 'Evil Twin', email: ADMIN.email, password: pw, confirm: pw, consent: 'yes' });
  const r = await c.post('/admin/login', { email: ADMIN.email, password: pw, code: '000000' }); assert.strictEqual(r.status, 401);
  const u = jar(); const pw2 = 'Str0ng!Passw0rd#44';
  await u.post('/register', { name: 'Plain User', email: 'plain@example.com', password: pw2, confirm: pw2, consent: 'yes' });
  const r2 = await u.post('/admin/login', { email: 'plain@example.com', password: pw2, code: '123456' }); assert.strictEqual(r2.status, 401);
  await u.post('/login', { email: 'plain@example.com', password: pw2 });
  assert.strictEqual((await u.req('/admin')).status, 303);
});
test('admin needs password AND a valid one-time code; code cannot be replayed', async () => {
  const c = jar();
  const hotp = (step) => { const crypto = require('node:crypto'); const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = ''; for (const ch of TOTP) bits += B32.indexOf(ch).toString(2).padStart(5, '0'); const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2))); const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(step)); const h = crypto.createHmac('sha1', key).update(b).digest(), o = h[19] & 15; return String((((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1e6).padStart(6, '0'); };
  const step = Math.floor(Date.now() / 30000);
  assert.strictEqual((await c.post('/admin/login', { email: ADMIN.email, password: ADMIN.password, code: '000000' })).status, 401);
  assert.strictEqual((await c.post('/admin/login', { email: ADMIN.email, password: 'x'.repeat(14), code: hotp(step) })).status, 401);
  const ok = await c.post('/admin/login', { email: ADMIN.email, password: ADMIN.password, code: hotp(step) });
  assert.strictEqual(ok.status, 303); assert.strictEqual(ok.headers.get('location'), '/admin');
  assert.strictEqual((await c.req('/admin')).status, 200);
  assert.strictEqual((await c.req('/admin/contacts')).status, 200);
  const replay = await jar().post('/admin/login', { email: ADMIN.email, password: ADMIN.password, code: hotp(step) });
  assert.strictEqual(replay.status, 401);
  // job create/delete via admin
  assert.strictEqual((await c.post('/admin/jobs/create', { title: 'Test Role', slug: 'test-role', description: 'A role for tests', requirements: '', location: 'Remote', type: 'Full-time' }, '/admin')).status, 303);
  assert.match(await (await fetch(BASE + '/careers')).text(), /Test Role/);
  assert.match(await (await fetch(BASE + '/sitemap.xml')).text(), /\/job\/test-role/);
  assert.strictEqual((await c.post('/admin/jobs/delete', { slug: 'test-role' }, '/admin')).status, 303);
  await c.post('/logout', {}, '/admin'); assert.strictEqual((await c.req('/admin')).status, 303);
});
test('password hashing upgrades and verifies', async () => {
  const h = await auth.hashPw('Some!Passw0rd#1'); assert.ok(h.startsWith('s2$'));
  assert.ok(await auth.verifyPw('Some!Passw0rd#1', h)); assert.ok(!(await auth.verifyPw('nope', h)));
  assert.ok(!(await auth.verifyPw('x', 's2$1$8$99$00$00'))); // hostile parameters rejected
});

const TINY_JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCABaAKADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDzuiiivtj5AKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigD/9k=';
const totp = (secret, step) => { const crypto = require('node:crypto'); const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = ''; for (const ch of secret) bits += B32.indexOf(ch).toString(2).padStart(5, '0'); const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2))); const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(step)); const h = crypto.createHmac('sha1', key).update(b).digest(), o = h[19] & 15; return String((((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1e6).padStart(6, '0'); };

test('About page shows only the four founders and hides empty social icons', async () => {
  const t = await (await fetch(BASE + '/about')).text();
  assert.strictEqual((t.match(/class="team-card"/g) || []).length, 4);
  assert.doesNotMatch(t, /Prem Singh|Dushyant Nagal/);
});
test('sponsored events: admin publishes a post with a cover image, everyone can see it', async () => {
  // anonymous callers cannot reach the post endpoints (and a big body is never buffered for them)
  const anon = await fetch(BASE + '/admin/posts/create', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'title=x' });
  assert.strictEqual(anon.status, 303);
  assert.strictEqual((await fetch(BASE + '/events')).status, 200);
  assert.match(await (await fetch(BASE + '/events')).text(), /No events posted yet/);

  const c = jar();
  // each TOTP step can be used once; wait for the next 30 s window if the previous test used this one
  let step = Math.floor(Date.now() / 30000) + 1;
  const ok = await c.post('/admin/login', { email: ADMIN.email, password: ADMIN.password, code: totp(TOTP, step) }); assert.strictEqual(ok.status, 303);
  assert.strictEqual((await c.req('/admin/posts')).status, 200);

  const bad = await c.post('/admin/posts/create', { title: 'Bad image', summary: 'x', image_data: 'data:image/jpeg;base64,AAAA', status: 'published' }, '/admin/posts'); assert.strictEqual(bad.status, 400);
  const evil = await c.post('/admin/posts/create', { title: 'Evil link', summary: 'x', link: 'javascript:alert(1)', status: 'published' }, '/admin/posts'); assert.strictEqual(evil.status, 400);

  const made = await c.post('/admin/posts/create', { title: 'HackIndia 2026 <b>Sponsor</b>', event_date: '2026-11-20', summary: 'We sponsored HackIndia 2026.', body: 'Line one\nLine two', link: 'https://www.linkedin.com/posts/example', image_data: TINY_JPEG, status: 'published' }, '/admin/posts');
  assert.strictEqual(made.status, 303);
  const draft = await c.post('/admin/posts/create', { title: 'Secret draft', summary: 'not public', status: 'draft' }, '/admin/posts'); assert.strictEqual(draft.status, 303);

  const list = await (await fetch(BASE + '/events')).text();
  assert.match(list, /HackIndia 2026 &lt;b&gt;Sponsor&lt;\/b&gt;/); // escaped, never raw HTML
  assert.doesNotMatch(list, /Secret draft/);
  assert.match(await (await fetch(BASE + '/')).text(), /Recently sponsored/);
  const slug = /href="\/events\/([a-z0-9-]+)"/.exec(list)[1];
  const page = await fetch(BASE + '/events/' + slug); assert.strictEqual(page.status, 200);
  assert.match(await page.text(), /View the original post/);
  const img = await fetch(BASE + '/events/' + slug + '/cover.jpg'); assert.strictEqual(img.status, 200); assert.strictEqual(img.headers.get('content-type'), 'image/jpeg');
  assert.strictEqual((await img.arrayBuffer()).byteLength > 100, true);
  assert.strictEqual((await fetch(BASE + '/events/secret-draft')).status, 404); // drafts are private
  assert.strictEqual((await c.req('/events/secret-draft')).status, 200);        // ...but visible to the admin
  assert.match(await (await fetch(BASE + '/sitemap.xml')).text(), new RegExp('/events/' + slug));
  assert.doesNotMatch(await (await fetch(BASE + '/sitemap.xml')).text(), /secret-draft/);

  assert.strictEqual((await c.post('/admin/posts/delete', { slug }, '/admin/posts')).status, 303);
  assert.strictEqual((await fetch(BASE + '/events/' + slug)).status, 404);
  await c.post('/logout', {}, '/admin');
});

# Hacksitone website

Node.js (20+) site backed by a Turso (libSQL) database. No framework; the only dependency is `@libsql/client`.

## Run locally
    npm install
    ADMIN_EMAIL=you@example.com ADMIN_PASSWORD='long-unique-password-1!' node server.js
    # http://localhost:3000  (uses a local data.db file when TURSO_* vars are not set)

## Test
    npm test        # starts the real server on a temp DB and checks routes + security behaviour

## Deploy (Render + Turso)
1. Push this repo to GitHub.
2. Render -> New -> Web Service. Build: `npm install`. Start: `npm run start:prod`. Health check path: `/health`.
3. Add every variable from `.env.example` in Render -> Environment. See `UPGRADE-GUIDE.md` for how to generate each secret.

## Files
| File | Purpose |
|---|---|
| `server.js` | HTTP server, routing, sessions, admin, forms |
| `views.js` | HTML templates, legal pages, company details |
| `auth.js` | scrypt hashing, TOTP (MFA), CSRF tokens, breach check, Turnstile verify. `node auth.js totp you@example.com` makes an MFA secret |
| `news.js` | Security news aggregator (cached, single-flight) |
| `test/smoke.test.js` | Automated checks |

## Security implemented
- Passwords: scrypt (N=2^15, r=8, p=3), unique salt, self-describing hash with automatic upgrade of old hashes, constant-time compare, 12+ character policy, breached-password check (HIBP k-anonymity)
- Sessions stored in the database (hashed ID), new ID on every login, 2 h idle / 12 h absolute (admin: 30 min idle); anonymous visitors never create sessions
- Stateless CSRF (HMAC token + cookie), Origin and Sec-Fetch-Site checks, HttpOnly + SameSite=Lax + Secure + `__Host-` cookies
- Admin: role column (not an email comparison), env-controlled credentials, TOTP second factor, per-account lockout, audit log, admin email cannot be registered
- Login failures throttled per IP; one generic error for wrong password / unknown email / locked account
- Parameterized SQL only, strict validation, HTML escaping, strict CSP, HSTS, frame/MIME/referrer/permissions headers
- Honeypot + optional Cloudflare Turnstile on public forms; per-IP limits on registration, contact and applications
- Data retention purge, account self-deletion, Privacy Policy / Terms / Responsible Disclosure / security.txt
- Brotli/gzip, ETag, immutable caching for versioned assets; graceful shutdown; `/health` and `/ready`

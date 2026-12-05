'use strict';
const SITE = (process.env.SITE_URL || 'https://hacksitone.in').replace(/\/$/, '');
const esc = (s) => {
  if (s == null) return '';
  s = String(s);
  return s.replace(/&/g, String.fromCharCode(38) + 'amp;').replace(/</g, String.fromCharCode(38) + 'lt;').replace(/>/g, String.fromCharCode(38) + 'gt;').replace(/"/g, String.fromCharCode(38) + 'quot;').replace(/'/g, String.fromCharCode(38) + '#39;');
};

const ASSET_V = '5'; // bump when css/js/img change: versioned URLs are cached for a year
const env = (k, d = '') => String(process.env[k] || d).trim();
// Company identity shown in the footer, Privacy Policy and security.txt. Set these in Render -> Environment.
const CO = {
  name: env('COMPANY_LEGAL_NAME', 'Hacksitone'), cin: env('COMPANY_CIN'), address: env('COMPANY_ADDRESS'),
  email: env('COMPANY_EMAIL'), phone: env('COMPANY_PHONE'), city: env('COMPANY_CITY'), grievance: env('GRIEVANCE_OFFICER_NAME'),
  ret: { app: Number(env('RETENTION_DAYS_APPLICATIONS', 365)), contact: Number(env('RETENTION_DAYS_CONTACTS', 730)), audit: Number(env('RETENTION_DAYS_AUDIT', 180)) },
};
const TS_SITE = env('TURNSTILE_SITE_KEY') && env('TURNSTILE_SECRET') ? env('TURNSTILE_SITE_KEY') : '';
const UPDATED = '2 December 2026';

const TEAM = [
  ['Vibhu Yadav', 'Founder and CEO', 'https://www.linkedin.com/in/vibhu-‎yadav-77b51b29a ', 'https://x.com/VibhuYadav60593'],
  ['Chirag Solanki', 'Co-founder and CTO', 'https://www.linkedin.com/in/chirag-solanki-sec/', 'https://x.com/chirag11sept'],
  ['Tanmay Jha', 'Co-founder and CIO', 'https://www.linkedin.com/in/tanmay-jha-761062286/', 'https://x.com/tanmay1130'],
  ['Harshit Goswami', 'Co-founder and COO', 'https://www.linkedin.com/in/harshit-goswami-2hg', 'https://x.com/goswami_ha49882'],
];
// Only real https links on the expected domains are rendered (a typo can never create a broken or unsafe link).
const socialUrl = (u, hosts) => { try { const x = new URL(String(u || '')); return x.protocol === 'https:' && hosts.some((h) => x.hostname === h || x.hostname.endsWith('.' + h)) ? x.href : ''; } catch { return ''; } };
const teamLinks = ([, , li, x]) => [socialUrl(li, ['linkedin.com']), socialUrl(x, ['x.com', 'twitter.com'])];

const NAV = [['/', 'Home'], ['/about', 'About Us'], ['/services', 'Services'], ['/upcoming-products', 'Upcoming Products'], ['/events', 'Events'], ['/news', 'News'], ['/careers', 'Careers'], ['/contact', 'Contact']];

const PAGES = {
  '/': { title: 'Hacksitone | Cybersecurity Services, Penetration Testing & Defense', desc: 'Hacksitone secures what matters: penetration testing, managed detection and response, secure code review, and incident response for modern organizations.', pri: '1.0' },
  '/about': { title: 'About Us and Founding Team | Hacksitone Cybersecurity', desc: 'Meet the Hacksitone founding team: Vibhu Yadav, Chirag Solanki, Tanmay Jha and Harshit Goswami, building defense-first cybersecurity.', pri: '0.8' },
  '/services': { title: 'Cybersecurity Services & Penetration Testing | Hacksitone', desc: 'Penetration testing, managed detection and response, secure code review, incident response, cloud security and compliance support from Hacksitone.', pri: '0.9' },
  '/upcoming-products': { title: 'Upcoming Products: StealthPhisher and Crypt_dir Pro | Hacksitone', desc: 'Upcoming Hacksitone products: StealthPhisher, a hybrid deep learning and GenAI defense against phishing, and Crypt_dir Pro, a drive encryption tool with a GUI.', pri: '0.8' },
  '/events': { title: 'Sponsored Events & Community | Hacksitone', desc: 'Events, hackathons and communities Hacksitone has recently sponsored and supported.', pri: '0.7' },
  '/news': { title: 'Cybersecurity News & Threat Intelligence | Hacksitone', desc: 'Latest cybersecurity news, threat intelligence, and security research curated by Hacksitone.', pri: '0.7', noindex: true },
  '/careers': { title: 'Careers in Cybersecurity | Join Hacksitone', desc: 'Build defensive security at Hacksitone. See open roles in security engineering, penetration testing, SOC operations, and research.', pri: '0.7' },
  '/contact': { title: 'Contact Hacksitone | Request a Security Assessment', desc: 'Talk to Hacksitone about penetration testing, managed detection and response, incident response or compliance support. Request a quote.', pri: '0.8' },
  '/privacy': { title: 'Privacy Policy | Hacksitone', desc: 'How Hacksitone collects, uses, stores and protects personal data, and how you can exercise your rights.', pri: '0.3' },
  '/terms': { title: 'Terms of Use | Hacksitone', desc: 'The terms that apply when you use the Hacksitone website.', pri: '0.3' },
  '/security': { title: 'Security & Responsible Disclosure | Hacksitone', desc: 'How to report a security vulnerability in Hacksitone systems, and what we commit to in return.', pri: '0.4' },
};

function layout({ path, title, desc, body, user, csrf, noindex }) {
  const p = PAGES[path] || {};
  title = title || p.title; desc = desc || p.desc; if (noindex === undefined) noindex = !!p.noindex;
  const url = SITE + path;
  const nav = NAV.map(([h, t]) => `<a href="${h}"${h === path ? ' aria-current="page"' : ''}>${t}</a>`).join('');
  const acct = user
    ? `<a href="/dashboard">${esc(user)}</a><form method="post" action="/logout"><input type="hidden" name="_csrf" value="${esc(csrf)}"><button class="link">Log out</button></form>`
    : '<a href="/login">Log in</a><a class="btn sm" href="/register">Register</a>';
  const ld = {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: 'Hacksitone',
    url: SITE,
    logo: SITE + '/img/logo.png?v=' + ASSET_V,
    slogan: 'Securing what matters.',
    areaServed: 'IN',
    ...(CO.email ? { email: CO.email } : {}), ...(CO.phone ? { telephone: CO.phone } : {}),
    knowsAbout: ['Cybersecurity', 'Penetration Testing', 'Managed Detection and Response', 'Phishing Detection', 'Incident Response', 'Cloud Security'],
    founder: TEAM.map((m) => ({ '@type': 'Person', name: m[0], jobTitle: m[1], ...(teamLinks(m).filter(Boolean).length ? { sameAs: teamLinks(m).filter(Boolean) } : {}) }))
  };
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<meta name="robots" content="${noindex ? 'noindex,nofollow' : 'index,follow,max-image-preview:large'}">
${noindex ? '' : `<link rel="canonical" href="${url}">`}
<meta name="theme-color" content="#25292d">
<meta property="og:type" content="website"><meta property="og:site_name" content="Hacksitone">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${url}"><meta property="og:image" content="${SITE}/img/banner.jpg?v=${ASSET_V}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(desc)}">
<meta name="twitter:image" content="${SITE}/img/banner.jpg?v=${ASSET_V}">
<link rel="icon" href="/img/favicon.png?v=${ASSET_V}" type="image/png">
<link rel="stylesheet" href="/css/style.css?v=${ASSET_V}">
<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>
</head><body>
<a class="skip" href="#main">Skip to content</a>
<header class="top"><a class="brand" href="/" aria-label="Hacksitone home"><img src="/img/mark.png?v=${ASSET_V}" alt="Hacksitone mark" width="44" height="44"><span>Hacksitone</span></a>
<button class="menu-toggle" type="button" aria-expanded="false" aria-controls="site-nav"><span class="menu-icon" aria-hidden="true"></span><span class="menu-label">Menu</span></button>
<nav id="site-nav" aria-label="Primary">${nav}</nav><div class="acct">${acct}</div></header>
<main id="main">${body}</main>
<footer><img src="/img/logo.png?v=${ASSET_V}" alt="Hacksitone" width="150" height="110"><p>Cybersecurity. Innovation. Defense.<br>© ${new Date().getFullYear()} ${esc(CO.name)}. All rights reserved.${CO.cin ? `<br>CIN: ${esc(CO.cin)}` : ''}${CO.address ? `<br>${esc(CO.address)}` : ''}${CO.email ? `<br><a href="mailto:${esc(CO.email)}">${esc(CO.email)}</a>` : ''}${CO.phone ? `<br><a href="tel:${esc(CO.phone.replace(/[^+\d]/g, ''))}">${esc(CO.phone)}</a>` : ''}</p>
<p>${NAV.map(([h, t]) => `<a href="${h}">${t}</a>`).join(' ')}</p><p><a href="/privacy">Privacy Policy</a> <a href="/terms">Terms of Use</a> <a href="/security">Security &amp; Disclosure</a></p></footer>
<script src="/js/app.js?v=${ASSET_V}" defer></script></body></html>`;
}

const services = [
  ['Penetration testing', 'Manual, scoped attacks on web apps, APIs, networks and mobile apps, with reproducible findings and fix guidance.'],
  ['Managed detection and response', 'Round-the-clock monitoring, triage and containment so real threats are handled before they spread.'],
  ['Secure code review', 'Line-by-line review of your code and dependencies for injection, broken access control and secrets exposure.'],
  ['Incident response', 'On-call responders for containment, forensics and recovery, plus a post-incident plan that prevents a repeat.'],
  ['Cloud security', 'Hardening of AWS, Azure and GCP accounts, identity policies and CI/CD pipelines.'],
  ['Compliance support', 'Gap assessments and evidence preparation for ISO 27001, SOC 2 and CERT-In requirements.'],
];

const body = {
 '/': (extra = '') => `<section class="hero" aria-labelledby="hero-title"><div class="hero-art" role="img" aria-label="Abstract network of secure connections"><div class="hero-grid"></div><div class="orbit orbit-a"></div><div class="orbit orbit-b"></div><span class="signal signal-a"></span><span class="signal signal-b"></span><span class="signal signal-c"></span><div class="hero-copy"><p class="eyebrow"><span class="pulse"></span> CYBERSECURITY & PENETRATION TESTING</p><h1 id="hero-title">The edge belongs to those who <span>see clearly.</span></h1><p class="lead">Defense-first penetration testing, managed detection, and incident response—find the gaps before attackers do.</p><div class="hero-actions"><a class="btn" href="/services">Explore our services <span aria-hidden="true">↗</span></a><a class="text-link" href="/about">Meet the team <span aria-hidden="true">→</span></a></div></div><div class="hero-stamp" aria-hidden="true"><span>H</span><small>DEFENSE<br>IN DEPTH</small></div></div></section>
<section class="intro wrap"><p class="eyebrow">BUILT FOR THE REAL WORLD</p><h2>Clarity under pressure.<br><span>Confidence by design.</span></h2><p class="lead">Hacksitone helps organizations find weaknesses before attackers do, detect threats as they happen, and recover quickly when something goes wrong.</p></section>
<section class="services-section wrap"><div class="section-head"><div><p class="eyebrow">CAPABILITIES</p><h2>Security that moves<br>with your business.</h2></div><a class="text-link" href="/services">All services <span aria-hidden="true">↗</span></a></div><div class="service-grid">${services.slice(0, 4).map(([t, d], i) => `<article class="service-card"><span class="card-index">0${i + 1}</span><span class="card-mark" aria-hidden="true">${['⌁', '◉', '⌘', '↗'][i]}</span><h3>${t}</h3><p>${d}</p><a href="/services" aria-label="Learn more about ${t}">Learn more <span aria-hidden="true">→</span></a></article>`).join('')}</div></section>
${extra}<section class="closing wrap"><p class="eyebrow">READY WHEN YOU ARE</p><h2>Make your next move<br>your strongest one.</h2><a class="btn" href="/contact">Start a conversation <span aria-hidden="true">↗</span></a></section>`,
  '/about': () => `<section class="wrap"><h1>About Hacksitone</h1>
<p class="lead">We are a security team that treats defense as an engineering discipline: measurable, repeatable and honest about risk.</p>
<h2>How we work</h2><dl class="rules">
<div><dt>Defense first</dt><dd>Every finding ships with a fix your team can apply, not only a description of the problem.</dd></div>
<div><dt>Plain reporting</dt><dd>Reports are written for engineers and executives alike, ranked by real business impact.</dd></div>
<div><dt>Continuous innovation</dt><dd>We build our own detection tooling so our clients are protected by current techniques.</dd></div>
<div><dt>Confidentiality</dt><dd>Client data is encrypted, access-controlled and deleted when an engagement ends.</dd></div></dl>
<h2>Founding team</h2><p>Hacksitone is led by four co-founders who share responsibility for strategy, technology, information systems and operations.</p>
<div class="team-grid">${TEAM.map((m, i) => { const [n, r] = m, [li, xx] = teamLinks(m); return `<article class="team-card"><div class="team-photo team-photo-${i + 1}" role="img" aria-label="Photo placeholder for ${esc(n)}"><span class="team-photo-mark" aria-hidden="true">${esc(n.split(/\s+/).map(part => part[0]).join('').slice(0, 2).toUpperCase())}</span><span class="team-photo-note">PHOTO COMING SOON</span></div><div class="team-info"><h3>${esc(n)}</h3><p>${esc(r)}</p>${li || xx ? `<div class="team-social">${li ? `<a class="ln" href="${esc(li)}" target="_blank" rel="noopener noreferrer me" aria-label="${esc(n)} on LinkedIn">in</a>` : ''}${xx ? `<a class="xx" href="${esc(xx)}" target="_blank" rel="noopener noreferrer me" aria-label="${esc(n)} on X">𝕏</a>` : ''}</div>` : ''}</div></article>`; }).join('')}</div></section>`,
  '/services': () => `<section class="wrap"><h1>Cybersecurity services</h1><p class="lead">End-to-end protection, from the first assessment to round-the-clock response.</p>
<dl class="rules">${services.map(([t, d]) => `<div><dt>${t}</dt><dd>${d}</dd></div>`).join('')}</dl>
<p><a class="btn" href="/contact">Request a quote</a></p></section>`,
  '/upcoming-products': () => `<section class="wrap"><h1>Upcoming products</h1><p class="lead">Two tools our team is building next. Create an account to hear first when they launch.</p>
<dl class="rules">
<div><dt>StealthPhisher <span class="tag">Upcoming</span></dt><dd>A defensive framework against phishing attacks, using hybrid deep learning and generative AI to detect and stop them.</dd></div>
<div><dt>Crypt_dir Pro <span class="tag">Upcoming</span></dt><dd>The upgraded, GUI version of Crypt_dir. It encrypts data on hard drives and decrypts it safely with a secret key, combining three encryption algorithms.</dd></div></dl>
<p><a class="btn" href="/register">Join the waitlist</a></p></section>`,
  '/privacy': () => legalPage('Privacy Policy', `<p>This policy explains what personal data ${esc(CO.name)} (“we”, “us”) collects through this website, why, how long we keep it, and the choices you have. It is written to align with India’s Digital Personal Data Protection Act, 2023.</p>
<h2>1. Who is responsible</h2><p>${esc(CO.name)}${CO.address ? `, ${esc(CO.address)}` : ''} is the data fiduciary for the data described below. ${contactLine()}</p>
<h2>2. What we collect</h2><ul>
<li><strong>Account:</strong> your name, email address and a salted, one-way hash of your password (we never store the password itself).</li>
<li><strong>Contact enquiries:</strong> name, email, optional phone and company, and the message you write.</li>
<li><strong>Job applications:</strong> name, email, optional phone, a link to your resume and your cover letter.</li>
<li><strong>Security and technical data:</strong> IP address, request details and sign-in events, kept in server and audit logs to prevent abuse and investigate incidents.</li></ul>
<h2>3. Why we use it</h2><ul><li>To reply to your enquiry or assess your application, based on the consent you give by ticking the box on the form.</li>
<li>To run your account and tell you when our products open for early access, based on your consent at registration.</li>
<li>To keep the site secure and prevent abuse (rate limiting, audit logs), which is a legitimate use under the Act.</li></ul>
<p>We do not sell personal data and we do not run advertising or analytics trackers.</p>
<h2>4. Cookies</h2><p>We use only strictly necessary cookies: a session cookie (<code>sid</code>) set when you sign in, and a security cookie (<code>csrf</code>) that protects forms from forgery. Neither tracks you across sites, so no cookie banner is needed.</p>
<h2>5. Who we share it with</h2><p>We use service providers to run the site: Render (hosting), Turso (database)${TS_SITE ? ', Cloudflare Turnstile (bot protection on forms)' : ''}${process.env.RESEND_API_KEY ? ' and Resend (email notifications to our team)' : ''}. When you register we also check your password against the Have I Been Pwned breach list using a partial hash only, so neither your password nor your email leaves our server. Some providers may process data outside India. We may disclose data where the law requires it.</p>
<h2>6. How long we keep it</h2><ul><li>Account data: until you delete your account (Dashboard → Delete account) or ask us to.</li>
<li>Contact enquiries: ${CO.ret.contact} days. Job applications: ${CO.ret.app} days. Security and audit logs: ${CO.ret.audit} days. After this period they are deleted automatically.</li></ul>
<h2>7. Your rights</h2><p>You may ask us to confirm what data we hold about you, correct or complete it, erase it, and you may withdraw consent at any time. You may also nominate another person to exercise these rights for you. ${contactLine()} We aim to respond within 30 days. If you are unhappy with our response you can complain to the Data Protection Board of India.</p>
${CO.grievance ? `<p><strong>Grievance officer:</strong> ${esc(CO.grievance)}. ${contactLine()}</p>` : ''}
<h2>8. How we protect data</h2><p>Traffic is encrypted with HTTPS, passwords are hashed with scrypt, access to the admin area is restricted and protected by multi-factor authentication, and we log and review sign-in activity. No system is perfectly secure; if a breach affects your data we will notify you and the authorities as the law requires.</p>
<h2>9. Children</h2><p>This website is not directed at anyone under 18 and we do not knowingly collect their data. If you believe a child has given us data, contact us and we will delete it.</p>
<h2>10. Changes</h2><p>We will post changes on this page and update the date below.</p>`),
  '/terms': () => legalPage('Terms of Use', `<p>By using this website you agree to these terms. If you do not agree, please do not use it.</p>
<h2>1. Use of the site</h2><p>You may use the site for lawful purposes only. You must not attempt to gain unauthorised access, disrupt the service, scrape it at a rate that harms other users, or probe it for vulnerabilities except as allowed by our <a href="/security">Responsible Disclosure policy</a>.</p>
<h2>2. Accounts</h2><p>You are responsible for keeping your password confidential and for activity under your account. Give accurate information. We may suspend accounts that are abused.</p>
<h2>3. Our content</h2><p>The text, logos, designs and software on this site belong to ${esc(CO.name)} or its licensors. You may not copy or reuse them without written permission.</p>
<h2>4. Third-party content</h2><p>The News page links to articles written by other publishers. We do not control or endorse their content.</p>
<h2>5. Services and products</h2><p>Information about services and upcoming products is for general information and is not an offer. Security engagements are governed by a separate written agreement.</p>
<h2>6. No warranty and limit of liability</h2><p>The site is provided “as is”. To the extent the law allows, ${esc(CO.name)} is not liable for indirect or consequential loss arising from use of the site.</p>
<h2>7. Governing law</h2><p>These terms are governed by the laws of India, and the courts at ${esc(CO.city || 'our registered office location')} have jurisdiction.</p>
<h2>8. Contact</h2><p>${contactLine()}</p>`),
  '/security': () => legalPage('Security and Responsible Disclosure', `<p>We take the security of our systems and our clients’ data seriously. If you believe you have found a vulnerability in <strong>${esc(SITE.replace(/^https?:\/\//, ''))}</strong>, please tell us and give us a reasonable time to fix it before sharing it publicly.</p>
<h2>How to report</h2><p>${contactLine()} Please include what you found, the URL or component affected, steps to reproduce, and the potential impact. Do not include other people’s personal data in your report.</p>
<h2>What we commit to</h2><ul><li>We will acknowledge your report within 3 business days.</li><li>We will keep you updated while we investigate and fix the issue.</li><li>We will not pursue legal action against researchers who follow this policy in good faith.</li><li>We will credit you if you wish once the issue is fixed.</li></ul>
<h2>Please do</h2><ul><li>Test only against your own account and data.</li><li>Stop and report as soon as you confirm an issue; do not access, change or keep other users’ data.</li><li>Keep details private until we confirm the fix.</li></ul>
<h2>Please do not</h2><ul><li>Run denial-of-service, spam or brute-force attacks, or use automated scanners at high volume.</li><li>Use social engineering, phishing or physical attacks against our team or clients.</li><li>Test third-party services we use (hosting, database, email, captcha); report those to the vendor.</li></ul>
<p>We do not currently run a paid bounty programme.</p>
<p>Machine-readable contact details are at <a href="/.well-known/security.txt">/.well-known/security.txt</a>.</p>`),
};

// ---------- shared form helpers ----------
const contactLine = () => CO.email ? `Email us at <a href="mailto:${esc(CO.email)}">${esc(CO.email)}</a> or use our <a href="/contact">contact form</a>.` : 'Please use our <a href="/contact">contact form</a>.';
function legalPage(title, inner) {
  return `<section class="wrap legal"><h1>${title}</h1><p class="legal-date">Last updated: ${UPDATED}</p>${inner}</section>`;
}
// Honeypot field (hidden from people, bots fill it) + optional Cloudflare Turnstile widget.
const antiBot = () => `<div class="hp" aria-hidden="true"><label>Leave this field empty<input type="text" name="hp_website" tabindex="-1" autocomplete="off"></label></div>${TS_SITE ? `<div class="cf-turnstile" data-sitekey="${esc(TS_SITE)}"></div><script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>` : ''}`;
const consentBox = (text) => `<label class="check"><input type="checkbox" name="consent" value="yes" required><span>${text || 'I have read the <a href="/privacy">Privacy Policy</a> and agree to my data being processed for this purpose.'}</span></label>`;

function formPage({ path, heading, action, fields, cta, alt, csrf, error, info, bot, consent }) {
  const f = fields.map(([n, l, t, ac, extra = '', v = '']) => `<label for="${n}">${l}</label><input id="${n}" name="${n}" type="${t}" autocomplete="${ac}" required ${extra} value="${esc(v)}">`).join('');
  return layout({ path, user: null, csrf, noindex: true, title: heading + ' | Hacksitone', desc: heading + ' to your Hacksitone account.',
    body: `<section class="wrap narrow"><h1>${heading}</h1>
${error ? `<p class="msg err" role="alert">${esc(error)}</p>` : ''}${info ? `<p class="msg ok" role="status">${esc(info)}</p>` : ''}
<form method="post" action="${action}"><input type="hidden" name="_csrf" value="${esc(csrf)}">${f}${consent ? consentBox() : ''}${bot ? antiBot() : ''}<button class="btn" type="submit">${cta}</button></form>
<p class="alt">${alt}</p></section>` });
}

function contactBody({ csrf, error, info, v = {} }) {
  const opts = ['General enquiry', ...services.map(([t]) => t)].map((t) => `<option${v.service === t ? ' selected' : ''}>${esc(t)}</option>`).join('');
  return `<section class="wrap narrow"><h1>Contact us</h1><p class="lead">Tell us what you need protected. We reply to every enquiry, usually within one business day.</p>
${error ? `<p class="msg err" role="alert">${esc(error)}</p>` : ''}${info ? `<p class="msg ok" role="status">${esc(info)}</p>` : ''}
<form method="post" action="/contact"><input type="hidden" name="_csrf" value="${esc(csrf)}">
<label for="name">Full name</label><input id="name" name="name" autocomplete="name" maxlength="100" required value="${esc(v.name)}">
<label for="email">Work email</label><input id="email" name="email" type="email" autocomplete="email" maxlength="254" required value="${esc(v.email)}">
<label for="phone">Phone (optional)</label><input id="phone" name="phone" type="tel" autocomplete="tel" maxlength="30" value="${esc(v.phone)}">
<label for="company">Company (optional)</label><input id="company" name="company" autocomplete="organization" maxlength="120" value="${esc(v.company)}">
<label for="service">I am interested in</label><select id="service" name="service">${opts}</select>
<label for="message">How can we help?</label><textarea id="message" name="message" rows="6" maxlength="5000" required>${esc(v.message)}</textarea>
${consentBox()}${antiBot()}<button class="btn" type="submit">Send message</button></form>
${CO.email || CO.phone || CO.address ? `<p class="alt">${CO.email ? `Email: <a href="mailto:${esc(CO.email)}">${esc(CO.email)}</a><br>` : ''}${CO.phone ? `Phone: ${esc(CO.phone)}<br>` : ''}${CO.address ? esc(CO.address) : ''}</p>` : ''}</section>`;
}


// ---------- sponsored-event posts ----------
const fmtDate = (d) => { const x = d ? new Date(d + 'T00:00:00Z') : null; return x && !isNaN(x) ? x.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) : ''; };
const eventCover = (p) => Number(p.has_image) === 1
  ? `<img class="event-cover" src="/events/${encodeURIComponent(p.slug)}/cover.jpg?v=${Number(p.updated)}" alt="${esc(p.title)}" loading="lazy">`
  : '<div class="event-cover event-cover-empty" aria-hidden="true"><span>SPONSORED</span></div>';
const eventCard = (p) => `<article class="event-card"><a href="/events/${encodeURIComponent(p.slug)}" tabindex="-1" aria-hidden="true">${eventCover(p)}</a><div class="event-body">${p.event_date ? `<p class="event-meta">${esc(fmtDate(p.event_date))}</p>` : ''}<h3><a href="/events/${encodeURIComponent(p.slug)}">${esc(p.title)}</a></h3><p>${esc(p.summary)}</p><a class="text-link" href="/events/${encodeURIComponent(p.slug)}">Read more <span aria-hidden="true">→</span></a></div></article>`;
const eventsPage = (posts) => `<section class="wrap"><p class="eyebrow">COMMUNITY</p><h1>Sponsored events</h1><p class="lead">Events, hackathons and communities Hacksitone has recently supported.</p>${posts.length ? `<div class="event-grid">${posts.map(eventCard).join('')}</div>` : '<p><em>No events posted yet. Please check back soon.</em></p>'}</section>`;
const homeEvents = (posts) => posts.length ? `<section class="events-section wrap"><div class="section-head"><div><p class="eyebrow">COMMUNITY</p><h2>Recently sponsored<br>events.</h2></div><a class="text-link" href="/events">All events <span aria-hidden="true">↗</span></a></div><div class="event-grid">${posts.map(eventCard).join('')}</div></section>` : '';
const eventDetail = (p) => `<article class="wrap event-detail"><p class="eyebrow">SPONSORED EVENT${p.status !== 'published' ? ' · DRAFT (only you can see this)' : ''}</p><h1>${esc(p.title)}</h1>${p.event_date ? `<p class="event-meta">${esc(fmtDate(p.event_date))}</p>` : ''}${eventCover(p)}<p class="lead">${esc(p.summary)}</p>${p.body ? `<div class="pre">${esc(p.body)}</div>` : ''}<p>${p.link ? `<a class="btn" href="${esc(p.link)}" target="_blank" rel="noopener noreferrer nofollow">View the original post <span aria-hidden="true">↗</span></a> ` : ''}<a class="btn ghost" href="/events">All events</a></p></article>`;

module.exports = { layout, body, formPage, contactBody, eventsPage, eventDetail, homeEvents, fmtDate, antiBot, consentBox, PAGES, SITE, CO, TS_SITE, ASSET_V, esc };

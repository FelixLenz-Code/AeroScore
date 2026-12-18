'use strict';
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const helmet = require('helmet');
const multer = require('multer');
const { rateLimit } = require('express-rate-limit');
const store = require('./lib/store');
const auth = require('./lib/auth');
const backup = require('./lib/backup');
const V = require('./lib/validate');
const S = require('./public/js/scoring.js');
const history = require('./lib/history');
const update = require('./lib/update');
const { shortNames, newPassword } = require('./public/js/privacy.js');
const { version } = require('./package.json');

const PORT = parseInt(process.env.PORT, 10) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const FORCE_HTTPS = process.env.FORCE_HTTPS === 'true';
const PUBLIC = path.join(__dirname, 'public');
const MB = 1024 * 1024;

const app = express();
app.disable('x-powered-by');

// Weitergeleitete Adressen nur von vertrauten Proxys annehmen, sonst ließe sich die Login-Sperre umgehen.
// Standard: Proxy auf demselben Rechner. Anderer Proxy: TRUST_PROXY=<IP oder Netz>.
app.set('trust proxy', (process.env.TRUST_PROXY || 'loopback').split(',').map(s => s.trim()).filter(Boolean));

app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: false,
    directives: {
      defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:', 'blob:'], objectSrc: ["'none'"], baseUri: ["'self'"],
      formAction: ["'self'"], frameAncestors: ["'none'"],
    },
  },
  strictTransportSecurity: false,
  crossOriginOpenerPolicy: false,
  originAgentCluster: false,
}));
app.use((req, res, next) => {
  if (req.secure || FORCE_HTTPS) res.set('Strict-Transport-Security', 'max-age=31536000');
  if (req.path.startsWith('/api/')) res.set('Cache-Control', 'no-store');
  next();
});

// ── Hilfen ────────────────────────────────────────────────────
const fail = (status, message, extra) => Object.assign(new Error(message), { status, extra });
const wrap = fn => (req, res, next) => Promise.resolve().then(() => fn(req, res, next)).catch(next);

// Nur Fehlversuche zählen: Besucher im selben WLAN teilen sich eine Adresse.
const limiter = (limit, message) => rateLimit({
  windowMs: 15 * 60 * 1000, limit, skipSuccessfulRequests: true, standardHeaders: true, legacyHeaders: false,
  message: { error: message },
});
const loginLimiter = limiter(20, 'Zu viele Anmeldeversuche. Bitte 15 Minuten warten.');
const viewerLimiter = limiter(40, 'Zu viele Passwortversuche. Bitte 15 Minuten warten.');
const setupLimiter = limiter(20, 'Zu viele Versuche. Bitte 15 Minuten warten.');

const upload = (field, size) => multer({ storage: multer.memoryStorage(), limits: { fileSize: size, files: 1, fields: 5 } }).single(field);

const requireRole = (...roles) => wrap((req, res, next) => {
  req.user = auth.getSession(req);
  if (!req.user) throw fail(401, 'Nicht angemeldet');
  if (roles.length && !roles.includes(req.user.role)) throw fail(403, 'Kein Zugriff');
  next();
});
const requireAdmin = requireRole('admin');
const requireLeader = requireRole('admin', 'user');

const isMember = (c, user) => !!user && (c.ownerId === user.userId || c.sharedWith.includes(user.userId));
// Gäste mit eigenem Link: Helfer dürfen in einem Wettbewerb werten, der Beamer darf ihn zeigen.
const LINKS = { helper: 'helperKey', beamer: 'beamerKey' };
const isGuest = (c, user, kind) => user?.role === kind && user.contestId === c.id && !!c[LINKS[kind]] && user.linkKey === auth.sha256(c[LINKS[kind]]);
const accessOf = (c, user) => (user && c.ownerId === user.userId ? 'owner' : isMember(c, user) ? 'member' : isGuest(c, user, 'helper') ? 'helper' : isGuest(c, user, 'beamer') ? 'beamer' : 'visitor');
const linkEnded = () => fail(401, 'Dieser Zugang wurde beendet');
const assertLink = (c, user) => { if (LINKS[user?.role] && !isGuest(c, user, user.role)) throw linkEnded(); };
const canRead = (c, req, user) => !c.viewerPassword || accessOf(c, user) !== 'visitor' || auth.checkViewerToken(c, req.get('x-viewer-token'));

const loadContest = wrap((req, res, next) => {
  req.db = store.readDb();
  req.contest = req.db.contests.find(c => c.id === Number(req.params.cid));
  if (!req.contest) throw fail(404, 'Wettbewerb nicht gefunden');
  req.wasDone = S.isContestDone(req.contest.settings, req.contest.participants, req.contest.entries);
  next();
});
const requireMember = [requireRole(), loadContest, wrap((req, res, next) => {
  if (!isMember(req.contest, req.user)) throw fail(403, 'Kein Zugriff auf diesen Wettbewerb');
  if (req.method !== 'GET') req.before = structuredClone(req.contest);
  next();
})];
const requireScorer = [requireRole(), loadContest, wrap((req, res, next) => {
  assertLink(req.contest, req.user);
  if (!isMember(req.contest, req.user) && !isGuest(req.contest, req.user, 'helper')) throw fail(403, 'Kein Zugriff auf diesen Wettbewerb');
  if (req.method !== 'GET') req.before = structuredClone(req.contest);
  next();
})];
const requireOwner = [...requireMember, wrap((req, res, next) => {
  if (req.contest.ownerId !== req.user.userId) throw fail(403, 'Das darf nur der Ersteller des Wettbewerbs');
  next();
})];

// ── Live-Updates (SSE) ────────────────────────────────────────
const clients = new Set();
function broadcast(event, contestId = null) {
  const msg = `event: update\ndata: ${JSON.stringify({ event, contestId })}\n\n`;
  for (const c of clients) c.write(msg);
}
setInterval(() => { for (const c of clients) c.write(':ka\n\n'); }, 25000).unref();

app.get('/api/events', (req, res) => {
  if (clients.size >= 1000) return res.status(503).json({ error: 'Zu viele Verbindungen' });
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  res.write('retry: 3000\nevent: hello\ndata: ok\n\n');
  clients.add(res);
  res.on('close', () => clients.delete(res));
  res.on('error', () => clients.delete(res));
});

// ── Seiten ────────────────────────────────────────────────────
app.get('/', (req, res, next) => (store.isFirstSetup() ? res.redirect('/setup') : next()));
app.get('/setup', (req, res) => res.sendFile(path.join(PUBLIC, 'setup.html')));
app.get(['/welcome', '/welcome.html'], (req, res) => res.redirect('/'));

const MIME = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml' };
function sendImage(res, img) {
  // SVG kann Skripte enthalten. Beim direkten Aufruf wird deshalb alles gesperrt.
  res.set({ 'Content-Type': MIME[img.ext], 'Cache-Control': 'no-cache', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" });
  res.sendFile(img.file, { dotfiles: 'allow' });
}
app.get('/app-icon', (req, res) => {
  const img = store.findImage('icon');
  if (img) return sendImage(res, img);
  res.set('Cache-Control', 'no-cache').sendFile(path.join(PUBLIC, 'icon-512.png'));
});
app.get('/manifest.json', (req, res) => {
  const img = store.findImage('icon');
  res.set('Cache-Control', 'no-cache').type('application/manifest+json').send(JSON.stringify({
    name: 'AeroScore', short_name: 'AeroScore', description: 'Wettbewerbsverwaltung für Modellflugvereine', lang: 'de',
    start_url: '/', display: 'standalone', background_color: '#f4f5f6', theme_color: '#ffffff',
    icons: img ? [{ src: '/app-icon', sizes: 'any', type: MIME[img.ext] }] : [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png' }, { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
  }));
});

const escapeHtml = s => s.replace(/[&<>"']/g, ch => `&#${ch.charCodeAt(0)};`);
const legalPage = (title, body) => `<!DOCTYPE html><html lang="de"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} – AeroScore</title>
<link rel="icon" href="/app-icon"><link rel="stylesheet" href="/fonts/fonts.css"><link rel="stylesheet" href="/css/app.css"></head>
<body class="legal"><a href="/">Zurück</a><h1>${title}</h1><div class="legal-text">${escapeHtml(body)}</div></body></html>`;
app.get('/impressum', (req, res) => {
  const c = store.readConfig();
  if (!c.imprintEnabled) return res.status(404).send(legalPage('Impressum', 'Kein Impressum hinterlegt.'));
  res.send(legalPage('Impressum', c.imprintText));
});
app.get('/datenschutz', (req, res) => {
  const c = store.readConfig();
  if (!c.privacyEnabled) return res.status(404).send(legalPage('Datenschutzerklärung', 'Keine Datenschutzerklärung hinterlegt.'));
  res.send(legalPage('Datenschutzerklärung', c.privacyText));
});

app.use(express.static(PUBLIC, { setHeaders: res => res.set('Cache-Control', 'no-cache') }));

// Importe enthalten alle Wertungen und dürfen größer sein als normale Anfragen.
app.use('/api/contests/import', requireLeader, express.json({ limit: '10mb' }));
app.use(express.json({ limit: '200kb' }));
app.use((req, res, next) => { if (!req.body || typeof req.body !== 'object') req.body = {}; next(); });

// Speichern, protokollieren und alle offenen Ansichten benachrichtigen.
function commit(req, event, action, note = '') {
  const c = req.contest, changes = history.diff(req.before, c);
  store.writeDb(req.db);
  const logId = changes || note ? history.add(req.user, action, { cid: c.id, changes, note }) : null;
  broadcast(event, c.id);
  return logId;
}
const purgeLog = db => history.purge(db.contests.map(c => c.id));

app.get('/api/health', (req, res) => {
  store.readDb(); store.readUsers(); store.readConfig();
  res.json({ ok: true, version });
});

// ── Ersteinrichtung ───────────────────────────────────────────
app.get('/api/setup/status', (req, res) => res.json({ firstSetup: store.isFirstSetup() }));

const requireSetup = wrap((req, res, next) => {
  if (!store.isFirstSetup()) throw fail(403, 'AeroScore ist bereits eingerichtet');
  const code = (req.get('x-setup-code') || '').trim().toUpperCase();
  if (!auth.safeEqual(code, store.setupCode())) throw fail(401, 'Einrichtungscode ist falsch');
  next();
});
app.post('/api/setup/init', setupLimiter, requireSetup, wrap(async (req, res) => {
  const username = V.text(req.body.username, 50);
  if (!username) throw fail(400, 'Benutzername fehlt');
  const problem = auth.passwordProblem(req.body.password);
  if (problem) throw fail(400, problem);
  const passwordHash = await auth.hashPassword(req.body.password);
  if (!store.isFirstSetup()) throw fail(403, 'AeroScore ist bereits eingerichtet');
  store.writeUsers({ users: [{ id: 1, username, passwordHash, role: 'admin' }], _nextId: 2, sessions: {} });
  store.clearSetupCode();
  res.json({ ok: true });
}));
app.post('/api/setup/restore', setupLimiter, requireSetup, upload('backup', 100 * MB), wrap((req, res) => {
  if (!req.file) throw fail(400, 'Keine Datei');
  const info = backup.restoreZip(req.file.buffer);
  store.clearSetupCode();
  broadcast('all');
  res.json({ ok: true, info });
}));

// ── Anmeldung ─────────────────────────────────────────────────
app.post('/api/auth/login', loginLimiter, wrap(async (req, res) => {
  const { username, password } = req.body;
  const name = V.text(username, 50);
  const user = store.readUsers().users.find(u => u.username === name);
  if (!(await auth.checkPassword(user, password))) throw fail(401, 'Benutzername oder Passwort falsch');
  if (!user.passwordHash.startsWith('$2')) {
    const passwordHash = await auth.hashPassword(password), users = store.readUsers();
    users.users.find(u => u.id === user.id).passwordHash = passwordHash;
    store.writeUsers(users);
  }
  res.json({ token: auth.createSession(user.id), role: user.role, username: user.username, userId: user.id });
}));
app.post('/api/auth/logout', (req, res) => { auth.destroySession(req); res.json({ ok: true }); });
app.get('/api/auth/me', (req, res) => {
  const { linkKey, ...user } = auth.getSession(req) || {};
  if (LINKS[user.role] && !store.readDb().contests.some(c => isGuest(c, { ...user, linkKey }, user.role))) return res.json({ loggedIn: false });
  res.json({ loggedIn: !!user.role, ...user });
});

// ── Benutzer ──────────────────────────────────────────────────
app.get('/api/users/list', requireLeader, (req, res) => {
  res.json(store.readUsers().users.filter(u => u.id !== req.user.userId).map(u => ({ id: u.id, username: u.username })));
});
app.get('/api/users', requireAdmin, (req, res) => {
  const { contests } = store.readDb();
  res.json(store.readUsers().users.map(u => ({
    id: u.id, username: u.username, role: u.role, contestCount: contests.filter(c => c.ownerId === u.id).length,
  })));
});
app.post('/api/users', requireAdmin, wrap(async (req, res) => {
  const username = V.text(req.body.username, 50);
  if (!username) throw fail(400, 'Benutzername fehlt');
  const problem = auth.passwordProblem(req.body.password);
  if (problem) throw fail(400, problem);
  const passwordHash = await auth.hashPassword(req.body.password);
  const users = store.readUsers();
  if (users.users.some(u => u.username.toLowerCase() === username.toLowerCase())) throw fail(409, 'Benutzername bereits vergeben');
  const id = users._nextId++;
  users.users.push({ id, username, passwordHash, role: 'user' });
  store.writeUsers(users);
  history.add(req.user, 'user.add', { note: username });
  res.json({ id, username, role: 'user' });
}));
app.put('/api/users/:id', requireAdmin, wrap(async (req, res) => {
  const id = Number(req.params.id), { password } = req.body;
  const username = V.text(req.body.username, 50);
  const problem = password ? auth.passwordProblem(password) : null;
  if (problem) throw fail(400, problem);
  const passwordHash = password ? await auth.hashPassword(password) : null;
  const users = store.readUsers(), user = users.users.find(u => u.id === id);
  if (!user) throw fail(404, 'Benutzer nicht gefunden');
  if (username && users.users.some(u => u.id !== id && u.username.toLowerCase() === username.toLowerCase())) throw fail(409, 'Benutzername bereits vergeben');
  if (username) user.username = username;
  if (passwordHash) { user.passwordHash = passwordHash; auth.dropSessionsOf(users, id); }
  store.writeUsers(users);
  history.add(req.user, passwordHash ? 'user.password' : 'user.edit', { note: user.username });
  res.json({ ok: true });
}));
app.delete('/api/users/:id', requireAdmin, wrap((req, res) => {
  const id = Number(req.params.id);
  if (id === 1) throw fail(400, 'Der Administrator kann nicht gelöscht werden');
  const users = store.readUsers(), gone = users.users.find(u => u.id === id);
  if (!gone) throw fail(404, 'Benutzer nicht gefunden');
  users.users = users.users.filter(u => u.id !== id);
  auth.dropSessionsOf(users, id);
  store.writeUsers(users);
  const db = store.readDb();
  db.contests = db.contests.filter(c => c.ownerId !== id);
  for (const c of db.contests) c.sharedWith = c.sharedWith.filter(u => u !== id);
  store.writeDb(db);
  purgeLog(db);
  history.add(req.user, 'user.delete', { note: gone.username });
  broadcast('all');
  res.json({ ok: true });
}));

// ── Einstellungen ─────────────────────────────────────────────
app.get('/api/config', (req, res) => {
  const c = store.readConfig();
  const isAdmin = auth.getSession(req)?.role === 'admin';
  res.json({
    ...c, announcements: isAdmin ? c.announcements : c.announcements.filter(a => a.active),
    hasLogo: !!store.findImage('logo'), hasIcon: !!store.findImage('icon'),
  });
});
const BUILTIN_SOUNDS = ['chiptune', 'goodresult', 'victory-chime', 'winner-game-sound'];
const knownSound = s => BUILTIN_SOUNDS.includes(s) || (s.startsWith('custom:') && !!store.soundPath(s.slice(7)));
app.put('/api/config', requireAdmin, (req, res) => {
  const c = V.config(req.body, store.readConfig());
  if (!knownSound(c.fanfareStyle)) c.fanfareStyle = 'victory-chime';
  store.writeConfig(c);
  history.add(req.user, 'config');
  broadcast('config');
  res.json({ ok: true });
});

const IMAGE_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/svg+xml': 'svg' };
for (const kind of ['logo', 'icon']) {
  app.get(`/api/config/${kind}`, wrap((req, res) => {
    const img = store.findImage(kind);
    if (!img) throw fail(404, 'Kein Bild hinterlegt');
    sendImage(res, img);
  }));
  app.post(`/api/config/${kind}`, requireAdmin, upload(kind, 2 * MB), wrap((req, res) => {
    if (!req.file) throw fail(400, 'Keine Datei');
    const ext = IMAGE_TYPES[req.file.mimetype];
    if (!ext) throw fail(400, 'Ungültiges Format (PNG, JPG, GIF, WEBP oder SVG)');
    store.saveImage(kind, ext, req.file.buffer);
    broadcast('config');
    res.json({ ok: true });
  }));
  app.delete(`/api/config/${kind}`, requireAdmin, (req, res) => {
    store.removeImage(kind);
    broadcast('config');
    res.json({ ok: true });
  });
}

const SOUND_MIME = { mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav' };
app.get('/api/sounds', requireRole(), (req, res) => res.json(store.listSounds().map(filename => ({ filename }))));
app.get('/api/sounds/:name', wrap((req, res) => {
  const file = store.soundPath(req.params.name);
  if (!file) throw fail(404, 'Nicht gefunden');
  res.type(SOUND_MIME[path.extname(file).slice(1).toLowerCase()]).sendFile(file, { dotfiles: 'allow' });
}));
app.post('/api/sounds', requireAdmin, upload('sound', 10 * MB), wrap((req, res) => {
  if (!req.file) throw fail(400, 'Keine Datei');
  const original = Buffer.from(req.file.originalname, 'latin1').toString('utf8').normalize('NFC');
  const ext = path.extname(original).toLowerCase();
  if (!SOUND_MIME[ext.slice(1)]) throw fail(400, 'Ungültiges Format (MP3, OGG oder WAV)');
  const base = path.basename(original, path.extname(original)).replace(/[^\wäöüÄÖÜß-]+/g, '_').slice(0, 80) || 'sound';
  let filename = base + ext;
  for (let i = 1; store.soundPath(filename); i++) filename = `${base}_${i}${ext}`;
  store.saveSound(filename, req.file.buffer);
  res.json({ ok: true, filename });
}));
app.delete('/api/sounds/:name', requireAdmin, wrap((req, res) => {
  if (!store.soundPath(req.params.name)) throw fail(404, 'Nicht gefunden');
  store.removeSound(req.params.name);
  const c = store.readConfig();
  if (c.fanfareStyle === 'custom:' + req.params.name) { store.writeConfig({ ...c, fanfareStyle: 'victory-chime' }); broadcast('config'); }
  res.json({ ok: true });
}));

app.get('/api/update', requireAdmin, wrap(async (req, res) => res.json(await update.status())));

// ── Backup ────────────────────────────────────────────────────
app.get('/api/backup/status', requireAdmin, (req, res) => res.json(backup.status()));
app.post('/api/backup/now', requireAdmin, wrap(async (req, res) => {
  if (!backup.isConfigured()) throw fail(400, 'Kein Cloud-Speicher eingerichtet');
  await backup.upload();
  res.json({ ok: true });
}));
app.get('/api/backup/download', requireAdmin, (req, res) => {
  history.add(req.user, 'backup.download');
  res.attachment(`aeroscore-export-${new Date().toISOString().slice(0, 10)}.zip`).type('application/zip').send(backup.createZip());
});
app.post('/api/restore', requireAdmin, upload('backup', 100 * MB), wrap((req, res) => {
  if (!req.file) throw fail(400, 'Keine Datei');
  const info = backup.restoreZip(req.file.buffer);
  history.add(req.user, 'backup.restore');
  broadcast('all');
  res.json({ ok: true, info });
}));
app.delete('/api/reset', requireAdmin, (req, res) => {
  // IDs zählen weiter, damit alte Links nicht auf neue Wettbewerbe zeigen.
  store.writeDb({ contests: [], _nextId: store.readDb()._nextId });
  history.purge([]);
  history.add(req.user, 'reset');
  broadcast('all');
  res.json({ ok: true });
});

// ── Wettbewerbe ───────────────────────────────────────────────
function assertNameFree(db, name, exceptId) {
  const hit = db.contests.find(c => c.id !== exceptId && c.status !== 'archived' && c.name.toLowerCase() === name.toLowerCase());
  if (hit) throw fail(409, `Ein Wettbewerb mit dem Namen „${hit.name}“ existiert bereits.`);
}
function addContest(db, user, data) {
  const c = {
    id: db._nextId++, status: 'active', createdAt: new Date().toISOString(), date: '', location: '',
    ownerId: user.userId, sharedWith: [], viewerPassword: '', participants: [], entries: [], _nextId: { p: 1, e: 1 }, ...data,
  };
  db.contests.push(c);
  store.writeDb(db);
  history.add(user, 'contest.add', { cid: c.id, note: c.name });
  broadcast('contests', c.id);
  return c;
}
// Passwort und Benutzerlisten verlassen den Server nur über eigene, geschützte Abfragen.
function publicContest(contest, user) {
  const { viewerPassword, helperKey, beamerKey, sharedWith, ownerId, _nextId, clientId, ...c } = contest;
  return { ...c, hasViewerPassword: !!viewerPassword, access: accessOf(contest, user) };
}
// Was Besucher sehen: ohne Passwort nur gekürzte Namen, im Spannungsmodus keine Ergebnisse.
function visitorContest(contest, user) {
  const c = publicContest(contest, user);
  if (!['visitor', 'beamer'].includes(c.access)) return c;
  if (c.access === 'visitor' && !contest.viewerPassword) {
    const names = shortNames(c.participants);
    c.participants = c.participants.map(p => ({ ...p, name: names.get(p.id) }));
    c.shortNames = true;
  }
  c.entries = c.entries.map(({ clientId, ...e }) => e);
  if (S.isTense(c.settings, c.participants, c.entries)) {
    c.veiled = true;
    c.entries = c.entries.map(e => ({ id: e.id, pilotId: e.pilotId, discipline: S.discOf(e), total: 0, ...(S.hasWheel(e) && { ffWheelResult: 0 }) }));
  }
  return c;
}
const visitorPassword = v => (v === undefined ? newPassword() : V.text(v, 100));
const contestName = v => {
  const name = V.text(v, 100);
  if (!name) throw fail(400, 'Name erforderlich');
  return name;
};

app.get('/api/contests', wrap((req, res) => {
  const user = auth.getSession(req);
  let list = store.readDb().contests;
  if (LINKS[user?.role]) {
    list = list.filter(c => isGuest(c, user, user.role));
    if (!list.length) throw linkEnded();
  } else if (user) list = list.filter(c => isMember(c, user));
  if (!user) list = list.filter(c => c.status !== 'archived');
  res.json(list.map(c => ({
    id: c.id, name: c.name, status: c.status, createdAt: c.createdAt, date: c.date, location: c.location,
    participantCount: c.participants.length, entryCount: c.entries.length,
    hasViewerPassword: !!c.viewerPassword, access: accessOf(c, user),
  })));
}));

app.post('/api/contests', requireLeader, wrap((req, res) => {
  const db = store.readDb(), clientId = V.text(req.body.clientId, 64);
  // Wiederholung nach Verbindungsabbruch: denselben Wettbewerb zurückgeben statt doppelt anzulegen.
  const known = clientId && db.contests.find(c => c.clientId === clientId && c.ownerId === req.user.userId);
  if (known) return res.json(publicContest(known, req.user));
  const name = contestName(req.body.name);
  assertNameFree(db, name);
  const c = addContest(db, req.user, {
    name, date: V.text(req.body.date, 40), location: V.text(req.body.location, 100),
    settings: V.settings(req.body.settings), viewerPassword: visitorPassword(req.body.viewerPassword), ...(clientId && { clientId }),
  });
  res.json(publicContest(c, req.user));
}));

app.post('/api/contests/import', wrap((req, res) => {
  const db = store.readDb(), { contest, skipped } = V.contest(req.body.data);
  contest.name = contestName(req.body.name || contest.name);
  assertNameFree(db, contest.name);
  const c = addContest(db, req.user, { ...contest, viewerPassword: newPassword() });
  res.json({ ...publicContest(c, req.user), skipped });
}));

app.get('/api/contests/:cid', loadContest, wrap((req, res) => {
  const user = auth.getSession(req);
  assertLink(req.contest, user);
  if (!canRead(req.contest, req, user)) throw fail(401, 'Passwort erforderlich', { needsViewerAuth: true });
  res.json(visitorContest(req.contest, user));
}));

// Groß- und Kleinschreibung ist beim Abtippen egal.
const code = v => V.text(v, 100).toLowerCase();
// Code ohne Auswahl des Wettbewerbs eingeben. Passt er mehrfach, gewinnt der laufende und neueste.
app.post('/api/code', viewerLimiter, wrap((req, res) => {
  const typed = code(req.body.code);
  const hits = store.readDb().contests.filter(c => typed && c.viewerPassword && c.status !== 'archived' && auth.safeEqual(typed, code(c.viewerPassword)));
  const hit = hits.findLast(c => c.status === 'active') || hits.at(-1);
  if (!hit) throw fail(401, 'Zu diesem Code gibt es keinen Wettbewerb');
  res.json({ id: hit.id, token: auth.viewerToken(hit) });
}));
app.post('/api/contests/:cid/viewer-auth', viewerLimiter, loadContest, wrap((req, res) => {
  const c = req.contest;
  if (!c.viewerPassword) return res.json({ ok: true });
  if (!auth.safeEqual(code(req.body.password), code(c.viewerPassword))) throw fail(401, 'Dieser Code stimmt nicht');
  res.json({ ok: true, token: auth.viewerToken(c) });
}));
// Für den QR-Aushang, auf dem das Passwort im Klartext steht.
app.get('/api/contests/:cid/viewer-password', requireRole(), loadContest, wrap((req, res) => {
  if (!['owner', 'member', 'beamer'].includes(accessOf(req.contest, req.user))) throw fail(403, 'Kein Zugriff auf diesen Wettbewerb');
  res.json({ password: req.contest.viewerPassword });
}));

// Links für Helfer und Beamer: je ein Schlüssel. Ein neuer Schlüssel oder das Abschalten beendet alle bestehenden Zugänge.
const linkField = req => {
  if (!Object.hasOwn(LINKS, req.params.kind)) throw fail(404, 'Nicht gefunden');
  return LINKS[req.params.kind];
};
app.get('/api/contests/:cid/link/:kind', requireMember, wrap((req, res) => res.json({ key: req.contest[linkField(req)] || '' })));
app.post('/api/contests/:cid/link/:kind', requireMember, wrap((req, res) => {
  const key = req.contest[linkField(req)] = crypto.randomBytes(16).toString('hex');
  commit(req, 'contests', `${req.params.kind}.on`, 'Neuer Link');
  res.json({ key });
}));
app.delete('/api/contests/:cid/link/:kind', requireMember, wrap((req, res) => {
  delete req.contest[linkField(req)];
  commit(req, 'contests', `${req.params.kind}.off`, 'Beendet');
  res.json({ ok: true });
}));
app.post('/api/contests/:cid/join/:kind', viewerLimiter, loadContest, wrap((req, res) => {
  const key = req.contest[linkField(req)], { kind } = req.params;
  if (!key || !auth.safeEqual(V.text(req.body.key, 64), key)) throw fail(401, 'Dieser Link gilt nicht mehr. Bitte einen neuen geben lassen.');
  const name = kind === 'helper' ? V.text(req.body.name, 40) : 'Beamer';
  if (!name) throw fail(400, 'Bitte deinen Namen eingeben');
  const guest = { kind, cid: req.contest.id, name, key: auth.sha256(key) };
  res.json({ token: auth.createSession(null, { guest }), ...auth.guestUser(guest) });
}));

app.put('/api/contests/:cid', requireMember, wrap((req, res) => {
  const { contest: c, db, body } = req;
  if (body.name !== undefined) {
    const name = contestName(body.name);
    if (name !== c.name) assertNameFree(db, name, c.id);
    c.name = name;
  }
  if (body.date !== undefined) c.date = V.text(body.date, 40);
  if (body.location !== undefined) c.location = V.text(body.location, 100);
  if (body.viewerPassword !== undefined) c.viewerPassword = V.text(body.viewerPassword, 100);
  if (body.settings !== undefined) {
    const next = V.settings(body.settings, c.settings), discs = S.discs(next);
    const lost = c.entries.find(e => !discs.includes(S.discOf(e)));
    if (lost) throw fail(409, 'Eine Disziplin mit Einträgen kann nicht entfernt werden');
    c.settings = next;
    c.entries = S.recalc(c.settings, c.entries);
  }
  if (body.clubRenames && typeof body.clubRenames === 'object') {
    for (const p of c.participants) {
      if (Object.hasOwn(body.clubRenames, p.club)) p.club = V.text(body.clubRenames[p.club], 100);
    }
  }
  if (V.STATUS.includes(body.status)) setStatus(c, body.status);
  const pw = c.viewerPassword !== req.before.viewerPassword;
  res.json({ ok: true, logId: commit(req, 'contests', 'contest.edit', pw ? (c.viewerPassword ? 'Zugangscode geändert' : 'Für alle öffentlich gemacht') : '') });
}));

app.delete('/api/contests/:cid', requireOwner, (req, res) => {
  req.db.contests = req.db.contests.filter(c => c !== req.contest);
  store.writeDb(req.db);
  purgeLog(req.db);
  history.add(req.user, 'contest.delete', { note: req.contest.name });
  broadcast('contests', req.contest.id);
  res.json({ ok: true });
});

app.post('/api/contests/:cid/duplicate', requireMember, wrap((req, res) => {
  const src = req.contest, name = contestName(req.body.name);
  assertNameFree(req.db, name);
  const c = addContest(req.db, req.user, {
    name, date: src.date, location: src.location, settings: structuredClone(src.settings), viewerPassword: newPassword(),
    participants: src.participants.map(p => ({ ...p, lost: false })), _nextId: { p: src._nextId.p, e: 1 },
  });
  res.json(publicContest(c, req.user));
}));

app.get('/api/contests/:cid/export', requireMember, (req, res) => res.json(backup.exportContest(req.contest)));

app.get('/api/contests/:cid/access', requireMember, (req, res) => {
  const names = new Map(store.readUsers().users.map(u => [u.id, u.username]));
  res.json({ ownerId: req.contest.ownerId, sharedWith: req.contest.sharedWith.map(id => ({ id, username: names.get(id) || '?' })) });
});
app.post('/api/contests/:cid/access', requireOwner, wrap((req, res) => {
  const id = Number(req.body.userId), c = req.contest;
  if (!store.readUsers().users.some(u => u.id === id)) throw fail(404, 'Benutzer nicht gefunden');
  if (id !== c.ownerId && !c.sharedWith.includes(id)) c.sharedWith.push(id);
  commit(req, 'contests', 'access.add', store.readUsers().users.find(u => u.id === id).username);
  res.json({ ok: true });
}));
app.delete('/api/contests/:cid/access/:uid', requireOwner, (req, res) => {
  req.contest.sharedWith = req.contest.sharedWith.filter(u => u !== Number(req.params.uid));
  commit(req, 'contests', 'access.delete', store.readUsers().users.find(u => u.id === Number(req.params.uid))?.username || '?');
  res.json({ ok: true });
});

// ── Teilnehmer ────────────────────────────────────────────────
const findIn = (list, id, what) => {
  const i = list.findIndex(x => x.id === Number(id));
  if (i < 0) throw fail(404, `${what} nicht gefunden`);
  return i;
};
app.post('/api/contests/:cid/participants', requireMember, wrap((req, res) => {
  const c = req.contest, data = V.participant(req.body);
  const existing = c.participants.find(p => p.name === data.name);
  if (existing) throw fail(409, 'Name bereits vorhanden', { existing });
  const p = { id: c._nextId.p++, ...data };
  c.participants.push(p);
  res.json({ ...p, logId: commit(req, 'participants', 'participant.add') });
}));
// Startnummern gesammelt setzen: { numbers: { <id>: <nummer> } }
app.put('/api/contests/:cid/participants/numbers', requireMember, wrap((req, res) => {
  const numbers = req.body.numbers || {};
  for (const p of req.contest.participants) if (Object.hasOwn(numbers, p.id)) p.number = V.num(numbers[p.id], 0, 99999, p.number);
  res.json({ ok: true, logId: commit(req, 'participants', 'numbers') });
}));
app.put('/api/contests/:cid/participants/:id', requireMember, wrap((req, res) => {
  const c = req.contest, i = findIn(c.participants, req.params.id, 'Teilnehmer'), id = c.participants[i].id;
  const data = V.participant(req.body, c.participants[i]);
  if (c.participants.some(p => p.id !== id && p.name === data.name)) throw fail(409, 'Name bereits vorhanden');
  c.participants[i] = { id, ...data };
  res.json({ ...c.participants[i], logId: commit(req, 'participants', 'participant.edit') });
}));
app.delete('/api/contests/:cid/participants/:id', requireMember, wrap((req, res) => {
  const c = req.contest, i = findIn(c.participants, req.params.id, 'Teilnehmer'), [p] = c.participants.splice(i, 1);
  c.entries = c.entries.filter(e => e.pilotId !== p.id);
  res.json({ ok: true, logId: commit(req, 'participants', 'participant.delete') });
}));

// ── Einträge ──────────────────────────────────────────────────
function setStatus(c, status) {
  if (status === c.status) return;
  c.status = status;
  if (status === 'finished') c.finishedAt = new Date().toISOString();
  else delete c.finishedAt;
}
function saveEntries(req, res, id, action) {
  const c = req.contest;
  c.entries = S.recalc(c.settings, c.entries);
  const done = S.isContestDone(c.settings, c.participants, c.entries);
  // Letzte Wertung schließt den Wettbewerb ab, das Löschen einer nötigen Wertung öffnet ihn wieder.
  if (!req.wasDone && done && c.status === 'active') setStatus(c, 'finished');
  if (req.wasDone && !done && c.status === 'finished') setStatus(c, 'active');
  const logId = commit(req, 'entries', action);
  res.json({ ...c.entries.find(e => e.id === id), contestStatus: c.status, logId });
}
function checkEntry(c, e, id) {
  const pilot = c.participants.find(p => p.id === e.pilotId);
  if (!pilot) throw fail(404, 'Der Pilot existiert nicht mehr');
  if (['gluecksrad', 'ff'].includes(e.discipline) && c.entries.some(x => x.id !== id && x.pilotId === e.pilotId && x.discipline === e.discipline)) {
    throw fail(409, `${pilot.name} hat bereits einen Eintrag in dieser Disziplin`);
  }
}
app.post('/api/contests/:cid/entries', requireScorer, wrap((req, res) => {
  const c = req.contest, e = V.entry(req.body, c.settings);
  const known = e.clientId && c.entries.find(x => x.clientId === e.clientId);
  if (known) return res.json({ ...known, contestStatus: c.status });
  checkEntry(c, e);
  // Werten zwei Geräte denselben Piloten, fällt es hier auf: Die App schickt mit, wie viele Durchgänge sie kennt.
  const name = c.participants.find(p => p.id === e.pilotId).name, need = S.rounds(c.settings, e.discipline);
  const runs = c.entries.filter(x => x.pilotId === e.pilotId && S.discOf(x) === e.discipline).length;
  if (Number.isInteger(req.body.runs) && runs > req.body.runs) throw fail(409, `${name} wurde gerade auf einem anderen Gerät gewertet`, { stale: true });
  if (runs >= need && !req.body.extra) throw fail(409, `${name} hat schon alle ${need} Durchgänge`, { stale: true });
  const id = c._nextId.e++;
  c.entries.push({ id, ...e });
  saveEntries(req, res, id, 'entry.add');
}));
app.put('/api/contests/:cid/entries/:id', requireScorer, wrap((req, res) => {
  const c = req.contest, i = findIn(c.entries, req.params.id, 'Eintrag'), id = c.entries[i].id;
  const e = V.entry({ ...req.body, discipline: S.discOf(c.entries[i]) }, c.settings, c.entries[i]);
  checkEntry(c, e, id);
  c.entries[i] = { id, ...e };
  saveEntries(req, res, id, 'entry.edit');
}));
app.delete('/api/contests/:cid/entries/:id', requireScorer, wrap((req, res) => {
  req.contest.entries.splice(findIn(req.contest.entries, req.params.id, 'Eintrag'), 1);
  saveEntries(req, res, null, 'entry.delete');
}));

// ── Änderungsprotokoll ────────────────────────────────────────
app.get('/api/log', requireAdmin, (req, res) => res.json(history.system().reverse().slice(0, 500)));
app.get('/api/contests/:cid/log', requireMember, (req, res) => {
  res.json(history.forContest(req.contest.id).reverse().slice(0, 500).map(r => ({ ...r, canUndo: !!r.changes && !history.revert(req.contest, r.changes).problem })));
});
app.post('/api/contests/:cid/log/:id/undo', requireScorer, wrap((req, res) => {
  const rec = history.forContest(req.contest.id).find(r => r.id === req.params.id);
  if (!rec) throw fail(404, 'Vorgang nicht gefunden');
  // Helfer nehmen nur eigene Wertungen zurück.
  if (req.user.role === 'helper' && !(rec.user === req.user.username && rec.action.startsWith('entry.'))) throw fail(403, 'Das darf nur die Wettbewerbsleitung');
  const { contest, problem } = history.revert(req.contest, rec.changes);
  if (problem) throw fail(409, problem);
  if (contest.name !== req.contest.name) assertNameFree(req.db, contest.name, contest.id);
  const { status } = contest;
  contest.status = req.contest.status;
  setStatus(contest, status);
  req.db.contests[req.db.contests.indexOf(req.contest)] = contest;
  req.contest = contest;
  res.json({ ok: true, logId: commit(req, 'contests', 'undo') });
}));

// ── Fehler ────────────────────────────────────────────────────
app.use('/api', (req, res, next) => next(fail(404, 'Nicht gefunden')));
app.use((req, res) => res.status(404).send(legalPage('Seite nicht gefunden', 'Diese Adresse gibt es nicht.')));
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  let status = err.status || 500, message = err.message;
  if (err instanceof multer.MulterError) {
    status = 400;
    message = err.code === 'LIMIT_FILE_SIZE' ? 'Datei ist zu groß' : 'Upload ungültig';
  } else if (err.type) {
    message = err.type === 'entity.too.large' ? 'Anfrage ist zu groß' : 'Anfrage ist kein gültiges JSON';
  } else if (!err.status) {
    console.error(err);
    message = 'Interner Fehler. Details stehen im Server-Log.';
  }
  res.status(status).json({ error: message, ...err.extra });
});

// ── Start ─────────────────────────────────────────────────────
function autoArchive() {
  const db = store.readDb(), cutoff = Date.now() - 14 * 24 * 60 * 60 * 1000;
  const old = db.contests.filter(c => c.status === 'finished' && c.finishedAt && Date.parse(c.finishedAt) < cutoff);
  if (!old.length) return;
  for (const c of old) setStatus(c, 'archived');
  store.writeDb(db);
  broadcast('all');
}

let firstSetup;
try {
  store.readConfig();
  firstSetup = store.isFirstSetup();
  // Vor dem Start anlegen: Der Installer liest den Code, sobald der Server antwortet.
  if (firstSetup) store.setupCode();
  autoArchive();
} catch (e) {
  console.error(`Start abgebrochen: ${e.message}`);
  process.exit(1);
}
setInterval(() => { try { autoArchive(); } catch (e) { console.error(e.message); } }, 60 * 60 * 1000).unref();
backup.schedule();

const server = app.listen(PORT, HOST, () => {
  console.log(`AeroScore ${version} läuft auf http://localhost:${server.address().port}`);
  console.log(`Daten: ${store.DATA_DIR}`);
  if (firstSetup) console.log(`Ersteinrichtung unter /setup, Einrichtungscode: ${store.setupCode()}`);
});
server.on('error', e => { console.error(`Start fehlgeschlagen: ${e.message}`); process.exit(1); });
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    for (const c of clients) c.end();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  });
}

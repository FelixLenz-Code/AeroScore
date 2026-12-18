'use strict';
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const store = require('./store');

const SESSION_MS = 12 * 60 * 60 * 1000; // verlängert sich bei Benutzung
const VIEWER_MS = 7 * 24 * 60 * 60 * 1000;
const MIN_PASSWORD = 8;
const MAX_PASSWORD = 72; // mehr wertet bcrypt nicht aus

const sha256 = s => crypto.createHash('sha256').update(s).digest('hex');
const safeEqual = (a, b) => crypto.timingSafeEqual(Buffer.from(sha256(String(a))), Buffer.from(sha256(String(b))));

const hashPassword = pw => bcrypt.hash(pw, 12);
// Wird geprüft, wenn es den Benutzer nicht gibt, damit die Antwortzeit nichts verrät.
const DUMMY_HASH = bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), 12);

function passwordProblem(pw) {
  if (typeof pw !== 'string' || pw.length < MIN_PASSWORD) return `Passwort muss mindestens ${MIN_PASSWORD} Zeichen haben`;
  if (Buffer.byteLength(pw) > MAX_PASSWORD) return `Passwort darf höchstens ${MAX_PASSWORD} Zeichen haben`;
  return null;
}

async function checkPassword(user, pw) {
  const hash = user?.passwordHash || DUMMY_HASH;
  if (typeof pw !== 'string') return false;
  if (hash.startsWith('$2')) return (await bcrypt.compare(pw, hash)) && !!user;
  // Backups aus sehr alten Fassungen; der Hash wird beim ersten Login ersetzt.
  return safeEqual(hash, sha256(pw + 'modellflug_salt'));
}

// Gespeichert wird nur der Hash des Tokens, die Datei allein reicht also nicht zum Anmelden.
// Für Benutzer reicht die ID. Gäste (Helfer, Beamer) haben kein Konto: { guest: { kind, cid, name, key } }
function createSession(userId, extra = {}) {
  const token = crypto.randomBytes(32).toString('hex');
  const auth = store.readUsers(), now = Date.now();
  auth.sessions = Object.fromEntries(Object.entries(auth.sessions || {}).filter(([, s]) => s.expires > now));
  auth.sessions[sha256(token)] = { userId, ...extra, expires: now + SESSION_MS };
  store.writeUsers(auth, { sessionsOnly: true });
  return token;
}

const guestUser = ({ kind, cid, name }) => ({ userId: `${kind}:${cid}:${name}`, role: kind, username: kind === 'helper' ? `${name} (Helfer)` : 'Beamer' });

function getSession(req) {
  const token = req.get('x-session-token');
  if (!token) return null;
  const auth = store.readUsers(), key = sha256(token), s = auth.sessions?.[key];
  if (!s || s.expires <= Date.now()) return null;
  const user = s.guest ? null : auth.users.find(u => u.id === s.userId);
  if (!user && !s.guest) return null;
  if (s.expires - Date.now() < SESSION_MS / 2) {
    s.expires = Date.now() + SESSION_MS;
    store.writeUsers(auth, { sessionsOnly: true });
  }
  // Die ID ist Text und passt deshalb nie auf die eines Benutzers.
  if (s.guest) return { ...guestUser(s.guest), contestId: s.guest.cid, linkKey: s.guest.key };
  return { userId: user.id, role: user.role, username: user.username };
}

function destroySession(req) {
  const token = req.get('x-session-token');
  if (!token) return;
  const auth = store.readUsers(), key = sha256(token);
  if (!auth.sessions?.[key]) return;
  delete auth.sessions[key];
  store.writeUsers(auth, { sessionsOnly: true });
}

function dropSessionsOf(auth, userId) {
  auth.sessions = Object.fromEntries(Object.entries(auth.sessions || {}).filter(([, s]) => s.userId !== userId));
}

// Besucher-Token: signiert statt gespeichert. Ein neues Passwort macht alte Token ungültig.
const sign = (contest, exp) => crypto.createHmac('sha256', store.secret())
  .update(`${contest.id}|${contest.viewerPassword}|${exp}`).digest('hex');
function viewerToken(contest) {
  const exp = Date.now() + VIEWER_MS;
  return `${exp}.${sign(contest, exp)}`;
}
function checkViewerToken(contest, token) {
  const [exp, sig] = String(token || '').split('.');
  return !!sig && Number(exp) > Date.now() && safeEqual(sig, sign(contest, exp));
}

module.exports = {
  sha256, safeEqual, guestUser, hashPassword, passwordProblem, checkPassword, createSession, getSession, destroySession,
  dropSessionsOf, viewerToken, checkViewerToken,
};

'use strict';
// Prüft alles, was von außen kommt (Formulare, Importe, Backups).
// Unbekannte Felder werden verworfen, Punkte nie übernommen, sondern neu berechnet.
const S = require('../public/js/scoring.js');

class BadRequest extends Error { constructor(msg) { super(msg); this.status = 400; } }

const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);

// Steuerzeichen raus; Zeilenumbrüche nur in mehrzeiligen Texten.
function text(v, max, { multiline = false } = {}) {
  if (typeof v !== 'string' && typeof v !== 'number') return '';
  const s = String(v).replace(/\r\n?/g, '\n').replace(multiline ? /[\u0000-\u0009\u000b-\u001f\u007f]/g : /[\u0000-\u001f\u007f]/g, ' ');
  return (multiline ? s : s.replace(/ {2,}/g, ' ').trim()).slice(0, max);
}

function num(v, min, max, fallback, { int = true } = {}) {
  if (v === null || v === '' || typeof v === 'boolean' || typeof v === 'object') return fallback;
  const n = int ? Math.round(Number(v)) : Number(v);
  return Number.isFinite(n) && n >= min && n <= max ? n : fallback;
}

// Wie num(), aber ungültige Werte sind ein Fehler statt eines Ersatzwerts.
function need(v, min, max, label, opts) {
  const n = num(v, min, max, undefined, opts);
  if (n === undefined) throw new BadRequest(`${label}: Wert zwischen ${min} und ${max} erforderlich`);
  return n;
}

function settings(input, prev = {}) {
  const i = { ...S.DEFAULTS, ...prev, ...(isObj(input) ? input : {}) }, d = S.DEFAULTS;
  let disciplines = Array.isArray(i.disciplines) ? S.DISCIPLINES.filter(x => i.disciplines.includes(x)) : [];
  if (disciplines.includes('ff')) disciplines = ['ff'];
  if (!disciplines.length) disciplines = ['precision'];
  const levels = Array.isArray(i.limboLevels) ? i.limboLevels.slice(0, 50) : [];
  return {
    disciplines,
    wTime: num(i.wTime, 0, 10000, d.wTime), wDist: num(i.wDist, 0, 10000, d.wDist),
    limitMotor: num(i.limitMotor, 1, 7200, d.limitMotor), limitSail: num(i.limitSail, 1, 7200, d.limitSail),
    maxDist: num(i.maxDist, 1, 100000, d.maxDist), distStep: num(i.distStep, 1, 10000, d.distStep),
    rounds: num(i.rounds, 1, 50, d.rounds), dropWorst: !!i.dropWorst,
    limboRounds: num(i.limboRounds, 1, 50, d.limboRounds), dropWorstLimbo: !!i.dropWorstLimbo,
    limboLevels: levels.filter(isObj)
      .map(l => ({ height: num(l.height, 1, 10000, 0), points: num(l.points, 0, 10000, 0) }))
      .filter(l => l.height).sort((a, b) => b.height - a.height),
    ballonRounds: num(i.ballonRounds, 1, 50, d.ballonRounds), ballonAttempts: num(i.ballonAttempts, 1, 50, d.ballonAttempts),
    ballonMaxPts: num(i.ballonMaxPts, 1, 10000, d.ballonMaxPts), dropWorstBallon: !!i.dropWorstBallon,
    tensionMode: !!i.tensionMode, fanfareStyle: text(i.fanfareStyle, 120),
    clubsEnabled: !!i.clubsEnabled, clubAverage: !!i.clubAverage,
    clubs: Array.isArray(i.clubs) ? [...new Set(i.clubs.map(c => text(c, 100)).filter(Boolean))].slice(0, 200) : [],
    ffMinTeamSize: num(i.ffMinTeamSize, 1, 100, d.ffMinTeamSize),
    ffMissingPilotPenalty: num(i.ffMissingPilotPenalty, 0, 10000, d.ffMissingPilotPenalty),
  };
}

function participant(input, prev = {}) {
  if (!isObj(input)) throw new BadRequest('Ungültige Teilnehmerdaten');
  const i = { ...prev, ...input };
  const name = text(i.name, 100);
  if (!name) throw new BadRequest('Name fehlt');
  return {
    name, number: num(i.number, 0, 99999, 0), youth: !!i.youth, lost: !!i.lost,
    planeType: i.planeType === 'motor' ? 'motor' : 'sail', club: text(i.club, 100),
  };
}

function entry(input, s, prev = {}) {
  if (!isObj(input)) throw new BadRequest('Ungültiger Eintrag');
  const i = { ...prev, ...input };
  const discipline = prev.discipline || i.discipline || 'precision';
  if (!S.discs(s).includes(discipline)) throw new BadRequest('Diese Disziplin gehört nicht zum Wettbewerb');
  const out = { pilotId: num(i.pilotId, 1, 1e9, 0), discipline, ts: text(i.ts, 40) };
  if (i.clientId) out.clientId = text(i.clientId, 64);
  switch (discipline) {
    case 'precision':
      // Außenlandung oder Absturz: Der Durchgang zählt als geflogen, bringt aber keine Punkte.
      if (i.void) { Object.assign(out, { type: i.type === 'motor' ? 'motor' : 'sail', secs: 0, cm: 0, void: true }); break; }
      out.type = i.type === 'motor' ? 'motor' : 'sail';
      out.secs = need(i.secs, 0, 86400, 'Zeit');
      out.cm = need(i.cm, 0, 1000000, 'Abstand');
      break;
    case 'limbo': out.limboLevel = need(i.limboLevel, 0, 10000, 'Höhe'); break;
    case 'ballon': out.attempts = need(i.attempts, 0, s.ballonAttempts, 'Versuche'); break;
    case 'gluecksrad': out.multiplier = need(i.multiplier, 0, 1000, 'Multiplikator', { int: false }); break;
    case 'ff':
      out.ffLoopings = need(i.ffLoopings, 0, 4, 'Loopings');
      if (!Object.hasOwn(S.FF_BALLOON, i.ffBalloonResult)) throw new BadRequest('Ballon-Ergebnis fehlt');
      out.ffBalloonResult = i.ffBalloonResult;
      out.ffTimeSecs = need(i.ffTimeSecs, 0, 86400, 'Flugzeit');
      out.ffWheelResult = i.ffWheelResult === null || i.ffWheelResult === undefined ? null : need(i.ffWheelResult, 0, 9999, 'Rad-Wert');
  }
  return out;
}

const STATUS = ['active', 'finished', 'archived'];
const isoDate = v => (typeof v === 'string' && !isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);

// Kompletten Wettbewerb aus Export oder Backup aufbauen. Unbrauchbare Einträge werden gezählt, nicht verschwiegen.
function contest(input, { keepIds = false } = {}) {
  if (!isObj(input)) throw new BadRequest('Kein Wettbewerb-Format');
  const old = isObj(input.settings) ? input.settings : {};
  const c = {
    name: text(input.name, 100) || 'Wettbewerb', date: text(input.date, 40), location: text(input.location, 100),
    settings: settings(old), participants: [], entries: [], _nextId: { p: 1, e: 1 },
  };
  let skipped = 0;
  const ids = new Map(), names = new Set();
  for (const p of Array.isArray(input.participants) ? input.participants : []) {
    try {
      const clean = participant(p);
      if (names.has(clean.name)) { skipped++; continue; }
      names.add(clean.name);
      const id = keepIds ? need(p.id, 1, 1e9, 'ID') : c._nextId.p;
      ids.set(p.id, id);
      c.participants.push({ id, ...clean });
      c._nextId.p = Math.max(c._nextId.p, id + 1);
    } catch { skipped++; }
  }
  for (const e of Array.isArray(input.entries) ? input.entries : []) {
    try {
      const pilotId = ids.get(e.pilotId);
      if (!pilotId) { skipped++; continue; }
      const raw = { ...e, pilotId, discipline: e.discipline || 'precision' };
      if (raw.discipline === 'limbo' && raw.limboLevel == null) raw.limboLevel = 0;
      if (raw.discipline === 'ballon' && raw.attempts == null) raw.attempts = 0;
      const id = keepIds ? need(e.id, 1, 1e9, 'ID') : c._nextId.e;
      c.entries.push({ id, ...entry(raw, c.settings) });
      c._nextId.e = Math.max(c._nextId.e, id + 1);
    } catch { skipped++; }
  }
  c.entries = S.recalc(c.settings, c.entries);
  return { contest: c, skipped };
}

// Datenbank aus einem Backup, auch aus Fassungen vor 2.0.
function database(input) {
  if (!isObj(input) || !Array.isArray(input.contests)) throw new BadRequest('Backup enthält keine gültigen Wettbewerbe');
  let next = 1, skipped = 0;
  const contests = input.contests.filter(isObj).map(raw => {
    const r = contest(raw, { keepIds: true });
    skipped += r.skipped;
    const id = num(raw.id, 1, 1e9, 0) || next;
    next = Math.max(next, id + 1);
    const pw = raw.viewerPassword || raw.settings?.viewerPasswordPlain;
    return {
      id, ...r.contest,
      status: STATUS.includes(raw.status) ? raw.status : 'active',
      createdAt: isoDate(raw.createdAt) || new Date().toISOString(),
      ...(isoDate(raw.finishedAt) && { finishedAt: isoDate(raw.finishedAt) }),
      ownerId: num(raw.ownerId, 1, 1e9, 1),
      sharedWith: Array.isArray(raw.sharedWith) ? raw.sharedWith.filter(Number.isInteger) : [],
      viewerPassword: pw ? text(pw, 100) : '',
    };
  });
  return { db: { contests, _nextId: next }, skipped };
}

function users(input) {
  const list = isObj(input) && Array.isArray(input.users) ? input.users : [];
  const clean = list.filter(u => isObj(u) && Number.isInteger(u.id) && typeof u.passwordHash === 'string' && text(u.username, 50))
    .map(u => ({ id: u.id, username: text(u.username, 50), passwordHash: u.passwordHash, role: u.id === 1 ? 'admin' : 'user' }));
  if (!clean.some(u => u.id === 1)) throw new BadRequest('Backup enthält kein Administratorkonto');
  return { users: clean, _nextId: Math.max(...clean.map(u => u.id)) + 1, sessions: {} };
}

function announcements(input) {
  if (!Array.isArray(input)) return [];
  return input.filter(isObj).slice(0, 20).map(a => ({
    text: text(a.text, 500, { multiline: true }).trim(),
    type: ['info', 'warning', 'success'].includes(a.type) ? a.type : 'info', active: !!a.active,
  }));
}

function config(input, prev) {
  const i = { ...prev, ...(isObj(input) ? input : {}) };
  const url = text(i.baseUrl, 300).replace(/\/+$/, '');
  return {
    welcomeMessage: text(i.welcomeMessage, 500, { multiline: true }).trim(),
    announcements: announcements(i.announcements),
    fanfareStyle: text(i.fanfareStyle, 120) || 'victory-chime',
    freundschaftsfliegenEnabled: !!i.freundschaftsfliegenEnabled,
    imprintEnabled: !!i.imprintEnabled, imprintText: text(i.imprintText, 10000, { multiline: true }),
    privacyEnabled: !!i.privacyEnabled, privacyText: text(i.privacyText, 10000, { multiline: true }),
    baseUrl: /^https?:\/\/[^\s"'<>]+$/.test(url) ? url : '',
  };
}

module.exports = { BadRequest, STATUS, text, num, settings, participant, entry, contest, database, users, config };

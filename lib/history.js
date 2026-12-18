'use strict';
// Änderungsprotokoll: eine JSON-Zeile je Vorgang. Für Wettbewerbe steht dabei, was vorher und nachher galt,
// damit sich ein Vorgang zurücknehmen lässt.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const store = require('./store');
const V = require('./validate');
const S = require('../public/js/scoring.js');

const FILE = path.join(store.DATA_DIR, 'protokoll.jsonl');
const MAX_SYSTEM = 2000;

function readAll() {
  let text;
  try { text = fs.readFileSync(FILE, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  // Eine beim Stromausfall abgeschnittene Zeile darf das übrige Protokoll nicht unlesbar machen.
  return text.split('\n').flatMap(line => { try { return line ? [JSON.parse(line)] : []; } catch { return []; } });
}
const writeAll = list => store.writeFileAtomic(FILE, list.map(r => JSON.stringify(r) + '\n').join(''));

function add(user, action, { cid = null, changes = null, note = '' } = {}) {
  const rec = { id: crypto.randomBytes(8).toString('hex'), t: new Date().toISOString(), user: user?.username || 'System', action, cid, note, ...(changes && { changes }) };
  fs.appendFileSync(FILE, JSON.stringify(rec) + '\n', { mode: 0o600 });
  return rec.id;
}
const forContest = cid => readAll().filter(r => r.cid === cid);
const system = () => readAll().filter(r => r.cid === null).slice(-MAX_SYSTEM);
// Mit einem Wettbewerb verschwinden auch die Namen aus seinem Protokoll.
function purge(keepIds) {
  const keep = new Set(keepIds);
  writeAll([...system(), ...readAll().filter(r => keep.has(r.cid))].sort((a, b) => (a.t < b.t ? -1 : 1)));
}
function restore(text) {
  const str = v => typeof v === 'string';
  writeAll(String(text || '').split('\n').flatMap(line => {
    try {
      const r = JSON.parse(line);
      return str(r.id) && str(r.t) && !isNaN(Date.parse(r.t)) && str(r.user) && str(r.action) && (r.cid === null || Number.isInteger(r.cid)) ? [r] : [];
    } catch { return []; }
  }));
}

// ── Unterschiede ──
const DERIVED = ['timePoints', 'distPoints', 'total', 'baseScore'];
const META = ['name', 'date', 'location', 'status'];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const clean = o => o && Object.fromEntries(Object.entries(o).filter(([k]) => !DERIVED.includes(k)).sort(([a], [b]) => (a < b ? -1 : 1)));

function diffList(before, after) {
  const old = new Map(before.map(x => [x.id, clean(x)])), now = new Map(after.map(x => [x.id, clean(x)]));
  return [...new Set([...old.keys(), ...now.keys()])]
    .map(id => ({ id, before: old.get(id) || null, after: now.get(id) || null })).filter(c => !same(c.before, c.after));
}
function diffKeys(before, after, keys) {
  const changed = keys.filter(k => !same(before[k], after[k])), pick = o => Object.fromEntries(changed.map(k => [k, o[k] ?? null]));
  return changed.length ? { before: pick(before), after: pick(after) } : null;
}
function diff(a, b) {
  const d = {
    participants: diffList(a.participants, b.participants), entries: diffList(a.entries, b.entries),
    meta: diffKeys(a, b, META), settings: diffKeys(a.settings, b.settings, Object.keys(S.DEFAULTS)),
  };
  return d.participants.length || d.entries.length || d.meta || d.settings ? d : null;
}

// ── Zurücknehmen ──
// Liefert den Wettbewerb ohne den Vorgang oder den Grund, warum das nicht mehr geht.
function revert(contest, changes) {
  const stale = { problem: 'Das wurde inzwischen erneut geändert' };
  if (!changes) return { problem: 'Dieser Vorgang lässt sich nicht zurücknehmen' };
  const c = structuredClone(contest);
  for (const [target, d] of [[c, changes.meta], [c.settings, changes.settings]]) {
    if (!d) continue;
    for (const k of Object.keys(d.after)) if (!same(target[k] ?? null, d.after[k])) return stale;
    for (const k of Object.keys(d.before)) if (d.before[k] === null) delete target[k]; else target[k] = d.before[k];
  }
  c.settings = V.settings(c.settings);
  try {
    for (const [key, list] of [['participants', changes.participants], ['entries', changes.entries]]) {
      for (const x of list) {
        const i = c[key].findIndex(o => o.id === x.id), now = i < 0 ? null : clean(c[key][i]);
        if (!same(now, x.after)) return stale;
        if (i >= 0) c[key].splice(i, 1);
        if (x.before) c[key].push({ id: x.id, ...(key === 'participants' ? V.participant(x.before) : V.entry(x.before, c.settings)) });
      }
      c[key].sort((a, b) => a.id - b.id);
    }
  } catch { return stale; }
  const ids = new Set(c.participants.map(p => p.id)), discs = S.discs(c.settings), once = new Set();
  if (new Set(c.participants.map(p => p.name)).size < c.participants.length) return { problem: 'Der Name ist inzwischen wieder vergeben' };
  for (const e of c.entries) {
    if (!ids.has(e.pilotId)) return { problem: 'Für den Teilnehmer gibt es inzwischen Wertungen' };
    if (!discs.includes(S.discOf(e))) return { problem: 'Für die Disziplin gibt es inzwischen Wertungen' };
    if (!['gluecksrad', 'ff'].includes(e.discipline)) continue;
    const key = e.discipline + e.pilotId;
    if (once.has(key)) return { problem: 'Der Pilot hat inzwischen ein neues Ergebnis' };
    once.add(key);
  }
  c.entries = S.recalc(c.settings, c.entries);
  return { contest: c };
}

module.exports = { FILE, add, forContest, system, purge, restore, diff, revert };

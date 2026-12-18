'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const AdmZip = require('adm-zip');

const ROOT = path.join(__dirname, '..');
const servers = [];
test.after(() => servers.forEach(s => s.proc.kill('SIGKILL')));

async function start(dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aeroscore-test-')), env = { UPDATE_CHECK: 'false' }) {
  const port = 20000 + Math.floor(Math.random() * 40000);
  const proc = spawn(process.execPath, ['server.js'], {
    cwd: ROOT, env: { ...process.env, PORT: port, HOST: '127.0.0.1', DATA_DIR: dir, NODE_ENV: 'test', RCLONE_REMOTE: '', ...env },
  });
  const s = { proc, dir, out: '' };
  servers.push(s);
  await new Promise((resolve, reject) => {
    const on = d => { s.out += d; if (s.out.includes('Daten:')) setTimeout(resolve, 30); };
    proc.stdout.on('data', on); proc.stderr.on('data', on);
    proc.on('exit', code => reject(Object.assign(new Error('exit ' + code), { out: s.out })));
  });
  s.call = async (method, url, { token, body, headers = {}, raw } = {}) => {
    const res = await fetch(`http://127.0.0.1:${port}${url}`, {
      method, redirect: 'manual', body: raw || (body ? JSON.stringify(body) : undefined),
      headers: { ...(body && { 'Content-Type': 'application/json' }), ...(token && { 'x-session-token': token }), ...headers },
    });
    const text = await res.clone().text();
    let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, data, headers: res.headers, res };
  };
  s.code = () => fs.readFileSync(path.join(dir, 'setup-code.txt'), 'utf8').trim();
  s.login = async (username, password) => (await s.call('POST', '/api/auth/login', { body: { username, password } })).data.token;
  return s;
}

async function ready(env) {
  const s = await start(undefined, env);
  const r = await s.call('POST', '/api/setup/init', { body: { username: 'chef', password: 'geheim123' }, headers: { 'x-setup-code': s.code() } });
  assert.equal(r.status, 200);
  s.admin = await s.login('chef', 'geheim123');
  for (const n of ['anna', 'bert']) await s.call('POST', '/api/users', { token: s.admin, body: { username: n, password: 'passwort1' } });
  s.anna = await s.login('anna', 'passwort1');
  s.bert = await s.login('bert', 'passwort1');
  return s;
}

test('Ersteinrichtung braucht den Code, admin/admin gibt es nicht', async () => {
  const s = await start();
  assert.equal((await s.call('POST', '/api/auth/login', { body: { username: 'admin', password: 'admin' } })).status, 401);
  assert.equal((await s.call('POST', '/api/setup/init', { body: { username: 'x', password: 'geheim123' } })).status, 401);
  const headers = { 'x-setup-code': s.code() };
  assert.equal((await s.call('POST', '/api/setup/init', { body: { username: 'x', password: 'kurz' }, headers })).status, 400);
  assert.equal((await s.call('POST', '/api/setup/init', { body: { username: 'x', password: 'geheim123' }, headers })).status, 200);
  assert.equal((await s.call('POST', '/api/setup/init', { body: { username: 'y', password: 'geheim123' }, headers })).status, 403);
  assert.equal(fs.existsSync(path.join(s.dir, 'setup-code.txt')), false);
});

test('Beschädigte Datendatei verhindert den Start und bleibt erhalten', async () => {
  for (const f of ['wettbewerb.json', 'users.json']) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aeroscore-test-'));
    fs.writeFileSync(path.join(dir, f), '{"contests":[{"id":1');
    await assert.rejects(start(dir), e => /beschädigt/.test(e.out));
    assert.equal(fs.readFileSync(path.join(dir, f), 'utf8'), '{"contests":[{"id":1');
  }
});

test('Anmeldung: Sperre lässt sich nicht per Header umgehen, Erfolge zählen nicht, keine Interna in Fehlern', async () => {
  const s = await ready();
  for (let i = 0; i < 22; i++) assert.ok(await s.login('anna', 'passwort1'));
  const bad = await s.call('POST', '/api/auth/login', { body: { username: 'anna' } });
  assert.equal(bad.status, 401);
  const codes = [];
  // Die Adresse vor dem vertrauten lokalen Proxy zählt, nicht frei erfundene weiter links.
  for (let i = 0; i < 25; i++) {
    codes.push((await s.call('POST', '/api/auth/login', { body: { username: 'anna', password: 'x' }, headers: { 'x-forwarded-for': `9.9.9.${i}, 203.0.113.7` } })).status);
  }
  assert.equal(codes.at(-1), 429);
  const broken = await s.call('POST', '/api/auth/login', { raw: '{', headers: { 'Content-Type': 'application/json' } });
  assert.equal(broken.status, 400);
  assert.doesNotMatch(JSON.stringify(broken.data), /node_modules|at /);
});

test('Neues Passwort beendet bestehende Sitzungen, Tokens liegen nur gehasht auf der Platte', async () => {
  const s = await ready();
  assert.ok(!fs.readFileSync(path.join(s.dir, 'users.json'), 'utf8').includes(s.anna));
  await s.call('PUT', '/api/users/2', { token: s.admin, body: { password: 'neuespasswort' } });
  assert.equal((await s.call('GET', '/api/auth/me', { token: s.anna })).data.loggedIn, false);
  assert.equal((await s.call('GET', '/api/auth/me', { token: s.bert })).data.loggedIn, true);
});

test('Eingaben werden geprüft, Punkte rechnet der Server', async () => {
  const s = await ready(), o = { token: s.anna };
  const c = (await s.call('POST', '/api/contests', { ...o, body: { name: 'Cup', settings: { disciplines: ['precision', 'limbo', 'gluecksrad'], rounds: 1, limboRounds: 1, limboLevels: [{ height: 100, points: 100 }], viewerPasswordHash: 'x', evil: 1 } } })).data;
  assert.equal(c.settings.evil, undefined);
  const base = `/api/contests/${c.id}`;
  const p = (await s.call('POST', base + '/participants', { ...o, body: { name: 'Tim', number: '<img src=x>', planeType: '<b>', id: 99 } })).data;
  assert.deepEqual([p.id, p.number, p.planeType], [1, 0, 'sail']);
  const e = (await s.call('POST', base + '/entries', { ...o, body: { id: 777, pilotId: 1, discipline: 'precision', secs: 120, cm: 0, total: 1e9, clientId: 'a' } })).data;
  assert.deepEqual([e.id, e.total], [1, 100]);
  assert.equal((await s.call('POST', base + '/entries', { ...o, body: { pilotId: 1, discipline: 'precision', secs: 120, cm: 0, clientId: 'a' } })).data.id, 1);
  assert.equal((await s.call('POST', base + '/entries', { ...o, body: { pilotId: 1, discipline: 'limbo' } })).status, 400);
  await s.call('POST', base + '/entries', { ...o, body: { pilotId: 1, discipline: 'limbo', limboLevel: 100 } });
  const g = (await s.call('POST', base + '/entries', { ...o, body: { pilotId: 1, discipline: 'gluecksrad', multiplier: 2 } })).data;
  assert.deepEqual([g.total, g.contestStatus], [400, 'finished']);
  assert.equal((await s.call('POST', base + '/entries', { ...o, body: { pilotId: 1, discipline: 'gluecksrad', multiplier: 5 } })).status, 409);
  await s.call('PUT', base + '/entries/2', { ...o, body: { limboLevel: 0 } });
  const after = (await s.call('GET', base, o)).data;
  assert.deepEqual(after.entries.map(x => x.total), [100, 0, 200]);
  assert.equal((await s.call('DELETE', base + '/entries/2', o)).data.contestStatus, 'active');
  assert.equal((await s.call('PUT', base, { ...o, body: { settings: { disciplines: ['limbo'] } } })).status, 409);
});

test('Rechte: geteilter Zugriff darf bearbeiten, aber nicht löschen oder weitergeben', async () => {
  const s = await ready();
  const c = (await s.call('POST', '/api/contests', { token: s.anna, body: { name: 'Cup' } })).data, url = `/api/contests/${c.id}`;
  assert.equal((await s.call('PUT', url, { token: s.bert, body: { name: 'Meins' } })).status, 403);
  await s.call('POST', url + '/access', { token: s.anna, body: { userId: 3 } });
  assert.equal((await s.call('PUT', url, { token: s.bert, body: { location: 'Platz' } })).status, 200);
  assert.equal((await s.call('DELETE', url, { token: s.bert })).status, 403);
  assert.equal((await s.call('POST', url + '/access', { token: s.bert, body: { userId: 3 } })).status, 403);
  assert.equal((await s.call('DELETE', url)).status, 401);
  assert.equal((await s.call('DELETE', url, { token: s.anna })).status, 200);
  // Auch der Administrator sieht nur eigene und geteilte Wettbewerbe.
  await s.call('POST', '/api/contests', { token: s.anna, body: { name: 'Privat', viewerPassword: 'x1' } });
  assert.deepEqual((await s.call('GET', '/api/contests', { token: s.admin })).data, []);
  const own = (await s.call('POST', '/api/contests', { token: s.admin, body: { name: 'Vom Admin' } })).data;
  assert.equal(own.access, 'owner');
  const priv = (await s.call('GET', '/api/contests', { token: s.anna })).data[0].id;
  assert.equal((await s.call('GET', `/api/contests/${priv}`, { token: s.admin })).status, 401);
  assert.equal((await s.call('PUT', `/api/contests/${priv}`, { token: s.admin, body: { name: 'Y' } })).status, 403);
  for (const u of ['/api/users', '/api/backup/download', '/api/backup/status']) assert.equal((await s.call('GET', u, { token: s.anna })).status, 403);
});

test('Passwortgeschützte Wettbewerbe', async () => {
  const s = await ready();
  const auto = (await s.call('POST', '/api/contests', { token: s.anna, body: { name: 'Standard' } })).data;
  assert.equal(auto.hasViewerPassword, true, 'ohne Angabe wird ein Passwort vergeben');
  assert.match((await s.call('GET', `/api/contests/${auto.id}/viewer-password`, { token: s.anna })).data.password, /^[a-z]+\d{4}$/);
  assert.equal((await s.call('GET', `/api/contests/${auto.id}/viewer-password`, { token: s.bert })).status, 403);
  const c = (await s.call('POST', '/api/contests', { token: s.anna, body: { name: 'Geheim', viewerPassword: 'flug' } })).data, url = `/api/contests/${c.id}`;
  assert.equal((await s.call('GET', url)).data.needsViewerAuth, true);
  assert.equal((await s.call('GET', url, { token: s.bert })).status, 401);
  assert.equal((await s.call('POST', url + '/viewer-auth', { body: { password: 'falsch' } })).status, 401);
  const { token } = (await s.call('POST', url + '/viewer-auth', { body: { password: 'flug' } })).data;
  const seen = await s.call('GET', url, { headers: { 'x-viewer-token': token } });
  assert.equal(seen.status, 200);
  assert.doesNotMatch(JSON.stringify(seen.data), /flug|ownerId|sharedWith/);
  await s.call('PUT', url, { token: s.anna, body: { viewerPassword: 'neu' } });
  assert.equal((await s.call('GET', url, { headers: { 'x-viewer-token': token } })).status, 401);
  assert.doesNotMatch(JSON.stringify((await s.call('GET', '/api/contests')).data), /anna|owner[A-Z]?[a-z]*Id/);
});

test('Import meldet Ausgelassenes, Backup lässt sich vollständig zurückspielen', async () => {
  const s = await ready(), o = { token: s.anna };
  const imp = (await s.call('POST', '/api/contests/import', { ...o, body: { name: 'Alt', data: {
    name: 'Alt', settings: { disciplines: ['precision'] }, participants: [{ id: 7, name: 'Tim', number: 1 }, { id: 8, name: '' }],
    entries: [{ id: 5, pilotId: 7, secs: 120, cm: 5, total: 1, ts: '<script>' }, { id: 6, pilotId: 99, secs: 1, cm: 1 }],
  } } })).data;
  assert.deepEqual([imp.skipped, imp.entries[0].total, imp.entries[0].pilotId], [2, 100, 1]);
  const zip = Buffer.from(await (await s.call('GET', '/api/backup/download', { token: s.admin })).res.arrayBuffer());
  const users = JSON.parse(new AdmZip(zip).readAsText('data/users.json'));
  assert.deepEqual(users.sessions, {});
  const form = b => { const f = new FormData(); f.append('backup', new Blob([b]), 'b.zip'); return f; };

  const broken = new AdmZip(); broken.addFile('data/wettbewerb.json', Buffer.from('{"contests":[]}'));
  assert.equal((await s.call('POST', '/api/restore', { token: s.admin, raw: form(broken.toBuffer()) })).status, 400);
  assert.equal((await s.call('GET', '/api/contests', o)).data.length, 1);

  const n = await start();
  assert.equal((await n.call('POST', '/api/setup/restore', { raw: form(zip) })).status, 401);
  const r = await n.call('POST', '/api/setup/restore', { raw: form(zip), headers: { 'x-setup-code': n.code() } });
  assert.deepEqual([r.status, r.data.info.contestCount, r.data.info.userCount, r.data.info.skipped], [200, 1, 3, 0]);
  const t = await n.login('anna', 'passwort1');
  assert.equal((await n.call('GET', '/api/contests', { token: t })).data[0].entryCount, 1);
});

test('Altes Backup (1.x) wird übernommen', async () => {
  const s = await start(), zip = new AdmZip();
  const sha = require('crypto').createHash('sha256').update('altespw' + 'modellflug_salt').digest('hex');
  zip.addFile('data/wettbewerb.json', Buffer.from(JSON.stringify({ _nextId: { c: 4 }, contests: [{
    id: 3, name: 'Alt', status: 'finished', finishedAt: new Date().toISOString(), ownerId: 2, sharedWith: [],
    settings: { viewerPasswordPlain: 'pw', viewerPasswordHash: 'h', disciplines: ['precision'] },
    participants: [{ id: 1, name: 'Tim', number: 1 }], entries: [{ id: 1, pilotId: 1, secs: 120, cm: 5, total: 100 }] }] })));
  zip.addFile('data/users.json', Buffer.from(JSON.stringify({ users: [{ id: 1, username: 'admin', passwordHash: sha, role: 'admin' }, { id: 2, username: 'u', passwordHash: sha, role: 'user' }], sessions: { abc: {} } })));
  const f = new FormData(); f.append('backup', new Blob([zip.toBuffer()]), 'b.zip');
  assert.equal((await s.call('POST', '/api/setup/restore', { raw: f, headers: { 'x-setup-code': s.code() } })).status, 200);
  const t = await s.login('u', 'altespw');
  assert.ok(t);
  assert.ok(await s.login('u', 'altespw'), 'Login nach Hash-Umstellung');
  const [c] = (await s.call('GET', '/api/contests', { token: t })).data;
  assert.deepEqual([c.id, c.hasViewerPassword, c.entryCount], [3, true, 1]);
});

test('Uploads und Sicherheits-Header', async () => {
  const s = await ready();
  const send = (url, field, name, type, body = 'x') => { const f = new FormData(); f.append(field, new Blob([body], { type }), name); return s.call('POST', url, { token: s.admin, raw: f }); };
  assert.equal((await send('/api/config/logo', 'logo', 'a.html', 'text/html')).status, 400);
  assert.equal((await send('/api/config/logo', 'logo', 'a.svg', 'image/svg+xml', '<svg xmlns="http://www.w3.org/2000/svg"/>')).status, 200);
  assert.match((await s.call('GET', '/api/config/logo')).headers.get('content-security-policy'), /sandbox/);
  assert.equal((await send('/api/sounds', 'sound', 'a.html', 'audio/mpeg')).status, 400);
  assert.equal((await send('/api/sounds', 'sound', "Über'all.mp3", 'audio/mpeg')).data.filename, 'Über_all.mp3');
  assert.equal((await s.call('GET', '/api/sounds/' + encodeURIComponent('../users.json'))).status, 404);
  const home = await s.call('GET', '/');
  assert.match(home.headers.get('content-security-policy'), /script-src 'self';/);
  assert.equal(home.headers.get('x-powered-by'), null);
});

// Wettbewerb mit zwei Piloten und kurzen Wegen für Wertungen
async function contest(s, body = {}) {
  const c = (await s.call('POST', '/api/contests', { token: s.anna, body: { name: 'Cup', viewerPassword: '', ...body } })).data, url = `/api/contests/${c.id}`;
  for (const name of ['Tim Berger', 'Tim Brandt']) await s.call('POST', url + '/participants', { token: s.anna, body: { name, number: 1 } });
  return {
    url, seen: async (opts = { token: s.anna }) => (await s.call('GET', url, opts)).data,
    score: (pilotId, more = {}) => s.call('POST', url + '/entries', { token: s.anna, body: { pilotId, discipline: 'precision', secs: 120, cm: 0, ...more } }),
    log: async () => (await s.call('GET', url + '/log', { token: s.anna })).data,
    undo: id => s.call('POST', `${url}/log/${id}/undo`, { token: s.anna }),
  };
}

test('Öffentlich: Besucher sehen gekürzte Namen, Beteiligte volle', async () => {
  const s = await ready(), c = await contest(s);
  assert.deepEqual((await c.seen({})).participants.map(p => p.name), ['Tim Be.', 'Tim Br.']);
  assert.deepEqual((await c.seen({ token: s.bert })).participants.map(p => p.name), ['Tim Be.', 'Tim Br.']);
  assert.equal((await c.seen()).participants[0].name, 'Tim Berger');
  assert.doesNotMatch(JSON.stringify(await c.seen({})), /Berger|Brandt/);
});

test('Spannungsmodus: Besucher bekommen in der letzten Runde keine Ergebnisse', async () => {
  const s = await ready(), c = await contest(s, { settings: { rounds: 2, tensionMode: true } });
  await c.score(1, { cm: 77 });
  assert.equal((await c.seen({})).entries[0].cm, 77);
  await c.score(2, { cm: 88 });
  const v = await c.seen({});
  assert.equal(v.veiled, true);
  assert.deepEqual(v.entries.map(e => Object.keys(e).sort().join()), ['discipline,id,pilotId,total', 'discipline,id,pilotId,total']);
  assert.ok(v.entries.every(e => e.total === 0));
  assert.equal((await c.seen()).entries[0].cm, 77);
  await c.score(1); await c.score(2);
  assert.equal((await c.seen({})).entries[0].cm, 77, 'nach dem letzten Flug wieder sichtbar');
});

test('Zwei Geräte: doppelte und überzählige Durchgänge fallen auf', async () => {
  const s = await ready(), c = await contest(s, { settings: { rounds: 2 } });
  assert.equal((await c.score(1, { runs: 0 })).status, 200);
  const second = await c.score(1, { runs: 0 });
  assert.deepEqual([second.status, second.data.stale], [409, true]);
  assert.equal((await c.score(1, { runs: 1 })).status, 200);
  assert.equal((await c.score(1)).status, 409);
  assert.equal((await c.score(1, { runs: 2, extra: true })).status, 200);
});

test('Durchgang ohne Wertung zählt als geflogen und bringt 0 Punkte', async () => {
  const s = await ready(), c = await contest(s, { settings: { rounds: 1 } });
  const { data } = await c.score(1, { void: true, secs: undefined, cm: undefined });
  assert.deepEqual([data.total, data.void], [0, true]);
  const fixed = (await s.call('PUT', c.url + '/entries/1', { token: s.anna, body: { void: false, secs: 120, cm: 5 } })).data;
  assert.deepEqual([fixed.total, fixed.void], [100, undefined]);
  assert.equal((await c.score(2, { void: true })).data.contestStatus, 'finished');
});

test('Protokoll: nachvollziehen und zurücknehmen', async () => {
  const s = await ready(), c = await contest(s, { settings: { rounds: 1 } });
  await c.score(1);
  const last = (await c.score(2, { cm: 100 })).data;
  assert.equal(last.contestStatus, 'finished');
  // Die letzte Wertung zurücknehmen öffnet den Wettbewerb wieder.
  assert.equal((await c.undo(last.logId)).status, 200);
  let now = await c.seen();
  assert.deepEqual([now.status, now.entries.length], ['active', 1]);
  // Das Rückgängig-Machen lässt sich selbst zurücknehmen, ein Vorgang aber nicht zweimal.
  assert.equal((await c.undo(last.logId)).status, 409);
  const redo = (await c.log())[0];
  assert.deepEqual([redo.action, redo.user, redo.canUndo], ['undo', 'anna', true]);
  assert.equal((await c.undo(redo.id)).status, 200);
  assert.equal((await c.seen()).status, 'finished');
  // Gelöschter Teilnehmer kommt mit Wertung zurück.
  const del = (await s.call('DELETE', c.url + '/participants/1', { token: s.anna })).data;
  assert.equal((await c.undo(del.logId)).status, 200);
  now = await c.seen();
  assert.deepEqual([now.participants.length, now.entries.map(e => e.total)], [2, [100, 91]]);
  // Ein inzwischen überholter Vorgang bleibt stehen.
  const edit = (await s.call('PUT', c.url + '/entries/1', { token: s.anna, body: { cm: 200 } })).data;
  await s.call('PUT', c.url + '/entries/1', { token: s.anna, body: { cm: 300 } });
  assert.equal((await c.undo(edit.logId)).status, 409);
  // Regeln zurücknehmen rechnet alles neu.
  await s.call('PUT', c.url, { token: s.anna, body: { settings: { wTime: 100 } } });
  await c.undo((await c.log())[0].id);
  assert.equal((await c.seen()).settings.wTime, 50);
});

test('Protokoll: Rechte, Datenschutz, Backup', async () => {
  const s = await ready(), c = await contest(s);
  await s.call('PUT', c.url, { token: s.anna, body: { viewerPassword: 'streng-geheim' } });
  assert.equal((await s.call('GET', c.url + '/log', { token: s.bert })).status, 403);
  assert.equal((await s.call('GET', '/api/log', { token: s.anna })).status, 403);
  const file = () => fs.readFileSync(path.join(s.dir, 'protokoll.jsonl'), 'utf8');
  assert.doesNotMatch(file(), /streng-geheim|passwort1/);
  fs.appendFileSync(path.join(s.dir, 'protokoll.jsonl'), '{"abgeschnitten');
  assert.equal((await c.log())[0].note, 'Zugangscode geändert');
  const zip = Buffer.from(await (await s.call('GET', '/api/backup/download', { token: s.admin })).res.arrayBuffer());
  assert.match(new AdmZip(zip).readAsText('data/protokoll.jsonl'), /Tim Berger/);
  await s.call('DELETE', c.url, { token: s.anna });
  assert.doesNotMatch(file(), /Tim Berger/, 'mit dem Wettbewerb verschwinden die Namen');
  const sys = (await s.call('GET', '/api/log', { token: s.admin })).data;
  assert.deepEqual([sys[0].action, sys[0].note], ['contest.delete', 'Cup']);
});

test('Helferzugang: werten ja, alles andere nein, jederzeit beendbar', async () => {
  const s = await ready(), c = await contest(s, { viewerPassword: 'geheim' }), cid = c.url.split('/').pop();
  const { key } = (await s.call('POST', c.url + '/link/helper', { token: s.anna })).data;
  assert.equal((await s.call('GET', c.url + '/link/helper', { token: s.bert })).status, 403);
  const join = (k, name = 'Uli') => s.call('POST', c.url + '/join/helper', { body: { key: k, name } });
  assert.equal((await join('falsch')).status, 401);
  assert.equal((await join(key, ' ')).status, 400);
  const { token } = (await join(key)).data, h = { token };
  assert.equal((await s.call('GET', '/api/auth/me', h)).data.role, 'helper');
  const seen = await s.call('GET', c.url, h);
  assert.equal(seen.data.participants[0].name, 'Tim Berger');
  assert.ok(!JSON.stringify(seen.data).includes(key));
  const body = { pilotId: 1, discipline: 'precision', secs: 120, cm: 0 };
  const e = (await s.call('POST', c.url + '/entries', { ...h, body })).data;
  assert.equal(e.total, 100);
  assert.equal((await c.log())[0].user, 'Uli (Helfer)');
  const other = (await c.score(2)).data;
  assert.equal((await s.call('POST', `${c.url}/log/${other.logId}/undo`, h)).status, 403, 'fremde Wertung');
  assert.equal((await s.call('POST', `${c.url}/log/${e.logId}/undo`, h)).status, 200, 'eigene Wertung');
  // Alles außer Werten ist zu, auch andere Wettbewerbe.
  const second = (await s.call('POST', '/api/contests', { token: s.anna, body: { name: 'Anderer' } })).data.id;
  for (const [m, u] of [['PUT', c.url], ['DELETE', c.url], ['GET', c.url + '/log'], ['GET', c.url + '/link/helper'], ['GET', c.url + '/viewer-password'], ['GET', c.url + '/export'], ['POST', c.url + '/participants'],
    ['POST', '/api/contests'], ['POST', '/api/contests/import'], ['GET', '/api/users/list'], ['GET', '/api/users'], ['GET', '/api/backup/download'], ['POST', `/api/contests/${second}/entries`]]) {
    const r = await s.call(m, u, { ...h, body: m === 'GET' ? undefined : { name: 'X' } });
    assert.ok([401, 403].includes(r.status), `${m} ${u}: ${r.status}`);
  }
  assert.deepEqual((await s.call('GET', '/api/contests', h)).data.map(x => x.id), [Number(cid)]);
  assert.ok(!JSON.stringify((await s.call('GET', c.url + '/export', { token: s.anna })).data).includes(key));
  await s.call('DELETE', c.url + '/link/helper', { token: s.anna });
  assert.equal((await s.call('POST', c.url + '/entries', { ...h, body })).status, 401);
  assert.equal((await s.call('GET', '/api/auth/me', h)).data.loggedIn, false);
  assert.equal((await join(key)).status, 401);
});

test('Update-Hinweis: nur für den Administrator, fragt selten nach, hält ohne Internet still', async () => {
  let hits = 0, target = '/releases/tag/v99.0.0';
  const github = require('http').createServer((req, res) => { hits++; res.writeHead(302, { Location: target }).end(); });
  await new Promise(r => github.listen(0, '127.0.0.1', r));
  const s = await ready({ UPDATE_URL: `http://127.0.0.1:${github.address().port}/latest` });
  assert.equal((await s.call('GET', '/api/update', { token: s.anna })).status, 403);
  assert.equal(hits, 0);
  for (let i = 0; i < 3; i++) assert.deepEqual((await s.call('GET', '/api/update', { token: s.admin })).data, { version: require('../package.json').version, latest: '99.0.0', available: true });
  assert.equal(hits, 1);
  github.close();
  const offline = await ready({ UPDATE_URL: 'http://127.0.0.1:1/latest' });
  assert.equal((await offline.call('GET', '/api/update', { token: offline.admin })).data.available, false);
  const { isNewer } = require('../lib/update.js');
  assert.deepEqual([['2.10.0', '2.9.9'], ['3.0.0', '2.9.9'], ['2.4.0', '2.4.0'], ['2.3.9', '2.4.0']].map(([a, b]) => isNewer(a, b)), [true, true, false, false]);
});

test('Code ohne Auswahl des Wettbewerbs', async () => {
  const s = await ready(), o = { token: s.anna };
  const add = async (name, viewerPassword) => (await s.call('POST', '/api/contests', { ...o, body: { name, viewerPassword } })).data.id;
  const old = await add('Alt', 'Adler1'), now = await add('Neu', 'adler1');
  const open = code => s.call('POST', '/api/code', { body: { code } });
  const hit = (await open(' ADLER1 ')).data;
  assert.equal(hit.id, now);
  assert.equal((await s.call('GET', `/api/contests/${now}`, { headers: { 'x-viewer-token': hit.token } })).status, 200);
  assert.equal((await s.call('GET', `/api/contests/${old}`, { headers: { 'x-viewer-token': hit.token } })).status, 401, 'gilt nur für einen Wettbewerb');
  await s.call('PUT', `/api/contests/${now}`, { ...o, body: { status: 'finished' } });
  assert.equal((await open('adler1')).data.id, old, 'der laufende gewinnt');
  for (const c of ['', 'falsch', null]) assert.equal((await open(c)).status, 401);
  assert.ok((await s.call('GET', '/api/contests')).data.some(c => c.hasViewerPassword), 'geschützte bleiben in der Liste');
});

test('Beamer-Link: zeigt alles Nötige, kann nichts ändern', async () => {
  const s = await ready(), c = await contest(s, { settings: { rounds: 1, tensionMode: true }, viewerPassword: 'code1' });
  const { key } = (await s.call('POST', c.url + '/link/beamer', { token: s.anna })).data;
  assert.equal((await s.call('POST', c.url + '/join/helper', { body: { key, name: 'X' } })).status, 401, 'kein Helferlink');
  const b = (await s.call('POST', c.url + '/join/beamer', { body: { key } })).data, t = { token: b.token };
  assert.equal(b.role, 'beamer');
  const seen = (await s.call('GET', c.url, t)).data;
  assert.deepEqual([seen.access, seen.participants[0].name, seen.veiled], ['beamer', 'Tim Berger', true]);
  assert.ok(!JSON.stringify(seen).includes(key));
  assert.equal((await s.call('GET', c.url + '/viewer-password', t)).data.password, 'code1');
  for (const [m, u] of [['POST', '/entries'], ['PUT', ''], ['GET', '/log'], ['GET', '/export'], ['GET', '/link/beamer']]) {
    assert.equal((await s.call(m, c.url + u, { ...t, body: m === 'GET' ? undefined : { pilotId: 1, discipline: 'precision', secs: 1, cm: 1 } })).status, 403, m + u);
  }
  await s.call('POST', c.url + '/link/beamer', { token: s.anna });
  assert.equal((await s.call('GET', c.url, t)).status, 401, 'neuer Link beendet alte Zugänge');
  assert.equal((await s.call('GET', '/api/auth/me', t)).data.loggedIn, false);
});

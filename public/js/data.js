'use strict';
// Serverzugriff, Offline-Warteschlange und der gemeinsame Zustand der App.
const app = { user: null, config: {}, contests: [], base: null, contest: null, page: '', view: 'all' };

class ApiError extends Error {
  constructor(status, data) { super(data.error || `Fehler ${status}`); this.status = status; this.data = data; }
}
async function request(method, path, body, { form = false, raw = false } = {}) {
  const headers = {};
  if (body && !form) headers['Content-Type'] = 'application/json';
  if (app.user) headers['x-session-token'] = app.user.token;
  const cid = path.match(/^\/contests\/(\d+)/)?.[1];
  const viewer = cid && localStorage.getItem('viewer_' + cid);
  if (viewer) headers['x-viewer-token'] = viewer;
  let res;
  try {
    res = await fetch('/api' + path, { method, headers, body: form ? body : body && JSON.stringify(body), signal: form ? undefined : AbortSignal.timeout(15000) });
  } catch { throw new Error('Server nicht erreichbar'); }
  if (raw && res.ok) return res;
  const data = await res.json().catch(() => ({}));
  if (res.ok) return data;
  const err = new ApiError(res.status, data);
  // Ein falscher oder fehlender Besuchercode hat nichts mit der eigenen Anmeldung zu tun.
  const ownSession = !data.needsViewerAuth && !/^\/(auth\/|code$)|\/(viewer-auth|join\/\w+)$/.test(path);
  if (res.status === 401 && app.user && ownSession) { sessionLost(); err.message = 'Sitzung abgelaufen, bitte neu anmelden'; }
  throw err;
}
const get = path => request('GET', path);

// ── Anmeldung ──
async function setUser(user) {
  app.user = user;
  if (user) return localStorage.setItem('session', JSON.stringify(user));
  localStorage.removeItem('session');
  // Zwischengespeicherte Wettbewerbe gehören zum abgemeldeten Benutzer.
  if ('caches' in window) await caches.delete('aeroscore-data');
}
async function restoreSession() {
  let saved;
  try { saved = JSON.parse(localStorage.getItem('session')); } catch { /* unlesbar, dann eben neu anmelden */ }
  if (!saved?.token) return;
  app.user = saved;
  try {
    const me = await get('/auth/me');
    await setUser(me.loggedIn ? { token: saved.token, role: me.role, username: me.username, userId: me.userId } : null);
  } catch { /* offline: gespeicherte Sitzung gilt weiter, der Server prüft beim Übertragen */ }
}
function sessionLost() {
  const { role } = app.user, guest = role === 'helper' || role === 'beamer';
  setUser(null);
  renderShell();
  if (guest) {
    ask(role === 'beamer' ? { title: 'Beamer-Zugang beendet', text: 'Öffne den aktuellen Link aus der Übersicht des Wettbewerbs.' } : { title: 'Helferzugang beendet', text: 'Lass dir von der Wettbewerbsleitung den aktuellen QR-Code zeigen und scanne ihn neu. Nicht übertragene Wertungen bleiben auf diesem Gerät, wenn du denselben Namen eingibst.' });
    return;
  }
  $('login-error').textContent = 'Deine Sitzung ist abgelaufen. Nicht übertragene Änderungen bleiben gespeichert.';
  openDialog('dlg-login');
}

// ── Offline-Warteschlange ──
// Änderungen ohne Verbindung landen hier und werden in derselben Reihenfolge nachgeholt.
// Offline Angelegtes trägt eine negative ID, bis der Server die echte vergibt.
const loadQueue = () => { try { return JSON.parse(localStorage.getItem('queue')) || []; } catch { return []; } };
const saveQueue = q => localStorage.setItem('queue', JSON.stringify(q));
const myQueue = () => loadQueue().filter(op => op.userId === app.user?.userId);
const TEMP = /\/-\d+/;
const CAN_QUEUE = /^(POST \/contests|PUT \/contests\/-?\d+|(POST|PUT|DELETE) \/contests\/-?\d+\/(participants|entries)(\/[\w-]+)?)$/;

function newTempId() {
  const id = (parseInt(localStorage.getItem('tempId'), 10) || 0) - 1;
  localStorage.setItem('tempId', id);
  return id;
}
const usesTemp = (path, body) => TEMP.test(path) || body?.pilotId < 0 || Object.keys(body?.numbers || {}).some(k => k < 0);

// Ändernde Anfrage: direkt, wenn der Server erreichbar ist, sonst in die Warteschlange.
async function mutate(method, path, body) {
  if (method === 'POST' && (path === '/contests' || path.endsWith('/entries'))) {
    body = { ...body, clientId: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}` };
  }
  const queueable = CAN_QUEUE.test(`${method} ${path}`);
  if (!usesTemp(path, body) && (navigator.onLine || !queueable)) {
    try { return await request(method, path, body); } catch (e) { if (e.status || !queueable) throw e; }
  }
  return enqueue(method, path, body);
}
function enqueue(method, path, body) {
  // Der Abgleich mit anderen Geräten gilt nur für den Moment der Eingabe.
  if (body && 'runs' in body) { body = { ...body }; delete body.runs; }
  let q = loadQueue();
  const last = Number(path.split('/').pop());
  if (method === 'DELETE' && last < 0) {
    // Nie beim Server angekommen: Anlage und alles, was darauf aufbaut, verwerfen.
    q = q.filter(op => op.tempId !== last && op.body?.pilotId !== last && !op.path.endsWith('/' + last));
    saveQueue(q);
  } else {
    const tempId = method === 'POST' ? newTempId() : null;
    const contestId = path === '/contests' ? tempId : Number(path.split('/')[2]);
    q.push({ id: crypto.getRandomValues(new Uint32Array(2)).join('-'), userId: app.user.userId, method, path, body, tempId, contestId });
    saveQueue(q);
    renderOffline();
    setTimeout(sync, 3000);
    return { ...body, id: tempId, _offline: true };
  }
  renderOffline();
  return { ok: true, _offline: true };
}

// Nach dem Anlegen überall die vorläufige durch die echte ID ersetzen.
function replaceTemp(q, temp, real) {
  return q.map(op => {
    const path = op.path.split('/').map(s => (s === String(temp) ? real : s)).join('/');
    let body = op.body;
    if (body?.pilotId === temp) body = { ...body, pilotId: real };
    if (body?.numbers && temp in body.numbers) {
      const { [temp]: n, ...rest } = body.numbers;
      body = { ...body, numbers: { ...rest, [real]: n } };
    }
    return { ...op, path, body, contestId: op.contestId === temp ? real : op.contestId };
  });
}
let syncing = false;
async function sync() {
  if (syncing || !app.user || !navigator.onLine || !myQueue().some(op => !op.error)) return;
  syncing = true;
  let done = 0;
  try {
    for (;;) {
      const op = myQueue().find(o => !o.error);
      if (!op) break;
      const settle = patch => saveQueue(loadQueue().map(o => (o.id === op.id ? { ...o, ...patch } : o)));
      if (usesTemp(op.path, op.body)) { settle({ error: 'Gehört zu einer Änderung, die nicht übertragen werden konnte' }); continue; }
      let res;
      try { res = await request(op.method, op.path, op.body); } catch (e) {
        if (e.status === 409 && e.data.existing && op.tempId) res = e.data.existing;
        else if (!e.status || e.status === 401 || e.status === 429 || e.status >= 500) break; // später erneut versuchen
        else { settle({ error: e.message }); continue; }
      }
      // Sofort festhalten, damit ein Abbruch mittendrin nichts verliert.
      let q = loadQueue().filter(o => o.id !== op.id);
      if (op.tempId && res.id) {
        q = replaceTemp(q, op.tempId, res.id);
        if (app.contest?.id === op.tempId) app.contest.id = app.base.id = res.id;
      }
      saveQueue(q);
      done++;
    }
  } finally { syncing = false; }
  if (done) {
    await loadContests();
    await refresh();
    toast(plural(done, 'Änderung übertragen', 'Änderungen übertragen'));
  }
  renderOffline();
}
function renderOffline() {
  const el = $('offline'), q = myQueue(), failed = q.filter(o => o.error), waiting = q.length - failed.length;
  el.hidden = navigator.onLine && !q.length;
  const parts = [];
  if (!navigator.onLine) parts.push('<span>Offline. Eingaben werden auf diesem Gerät gespeichert.</span>');
  if (waiting) parts.push(`<span>${plural(waiting, 'Änderung wartet', 'Änderungen warten')} auf Übertragung</span>`);
  if (waiting && navigator.onLine) parts.push('<button data-click="syncNow">Jetzt übertragen</button>');
  if (failed.length) parts.push(`<span>${plural(failed.length, 'Änderung', 'Änderungen')} nicht übertragen: ${esc(failed[0].error)}</span><button data-click="syncRetry">Erneut versuchen</button><button data-click="syncDiscard">Verwerfen</button>`);
  el.innerHTML = parts.join('');
}
actions.syncNow = () => sync();
actions.syncRetry = () => { saveQueue(loadQueue().map(({ error, ...op }) => op)); return sync(); };
actions.syncDiscard = async () => {
  const failed = myQueue().filter(o => o.error);
  const text = failed.map(o => `${o.body?.name || DISC[o.body?.discipline] || 'Änderung'}: ${o.error}`).join('\n');
  if (!(await ask({ title: 'Nicht übertragene Änderungen verwerfen?', text, ok: 'Verwerfen', danger: true }))) return;
  const ids = new Set(failed.map(o => o.id));
  saveQueue(loadQueue().filter(o => !ids.has(o.id)));
  await loadContests();
  await refresh();
  renderOffline();
};

// Wartende Änderungen auf den letzten Serverstand anwenden.
function applyQueue(base) {
  const c = structuredClone(base);
  for (const op of myQueue()) {
    if (op.contestId !== c.id || op.tempId === c.id) continue;
    const [, , , what, ref] = op.path.split('/'), id = Number(ref);
    if (!what) {
      const { settings, name, date, location, status, clubRenames } = op.body;
      Object.assign(c, JSON.parse(JSON.stringify({ name, date, location, status })));
      if (settings) c.settings = { ...c.settings, ...settings };
      for (const p of c.participants) if (clubRenames && Object.hasOwn(clubRenames, p.club)) p.club = clubRenames[p.club];
      continue;
    }
    if (ref === 'numbers') { for (const p of c.participants) p.number = op.body.numbers[p.id] ?? p.number; continue; }
    const list = c[what];
    if (op.method === 'POST') list.push({ ...op.body, id: op.tempId, _offline: true });
    else {
      const i = list.findIndex(x => x.id === id);
      if (i < 0) continue;
      if (op.method === 'PUT') list[i] = { ...list[i], ...op.body, _offline: true };
      else {
        list.splice(i, 1);
        if (what === 'participants') c.entries = c.entries.filter(e => e.pilotId !== id);
      }
    }
  }
  c.entries = Scoring.recalc(c.settings, c.entries);
  return c;
}

// ── Wettbewerbe laden ──
const offlineContest = op => ({
  status: 'active', participants: [], entries: [], date: '', location: '', ...op.body, id: op.tempId,
  hasViewerPassword: !!op.body.viewerPassword, access: 'owner', participantCount: 0, entryCount: 0, _offline: true,
  settings: { ...Scoring.DEFAULTS, ...op.body.settings },
});
async function loadContests() {
  try { app.contests = await get('/contests'); } catch (e) { if (e.status) throw e; app.contests = app.contests.filter(c => c.id > 0); }
  app.contests.push(...myQueue().filter(op => op.path === '/contests').map(offlineContest));
}
async function openContest(id) {
  const offline = app.contests.find(c => c.id === id && c._offline);
  app.base = offline || await get('/contests/' + id);
  app.contest = applyQueue(app.base);
}
// Aktuellen Wettbewerb neu holen. Ohne Verbindung bleibt der letzte Stand plus eigene Änderungen.
async function refresh() {
  if (app.contest) {
    const id = app.contest.id;
    try { await openContest(id); } catch (e) {
      if (e.status === 404 || e.status === 403) { app.contest = app.base = null; } else if (e.data?.needsViewerAuth) return askViewer(id);
      else if (!e.status) app.contest = applyQueue(app.base);
    }
  }
  render();
}
// Speichern und danach alles neu zeichnen.
async function change(method, path, body) {
  const res = await mutate(method, path, body);
  await refresh();
  return res;
}
actions.undo = async (id, el) => {
  const what = el.parentElement.firstChild.textContent;
  if (!(await ask({ title: 'Wirklich rückgängig machen?', text: `Zurückgenommen wird: ${what}`, ok: 'Rückgängig machen', danger: true }))) return;
  await request('POST', `${contestPath()}/log/${id}/undo`);
  await loadContests();
  await refresh();
  toast('Rückgängig gemacht');
};
const contestPath = () => '/contests/' + app.contest.id;
const isOpen = () => app.contest?.status === 'active';
const pilotOf = id => app.contest.participants.find(p => p.id === id);
const byNumber = list => [...list].sort((a, b) => (a.number || 1e9) - (b.number || 1e9) || a.name.localeCompare(b.name, 'de'));

// ── Live-Updates ──
function connectLive() {
  const es = new EventSource('/api/events');
  let timer, kinds = new Set();
  const flush = async () => {
    const k = kinds;
    kinds = new Set();
    if (k.has('config') || k.has('all')) await loadConfig();
    if (k.has('contests') || k.has('all')) await loadContests().catch(() => {});
    await refresh();
  };
  es.addEventListener('update', ev => {
    const { event, contestId } = JSON.parse(ev.data);
    // Die Startseite zeigt Anzahl und Status, alle anderen Seiten nur den offenen Wettbewerb.
    if (app.page === 'home') kinds.add('contests');
    else if (['participants', 'entries'].includes(event) && contestId !== app.contest?.id) return;
    kinds.add(event);
    clearTimeout(timer);
    timer = setTimeout(flush, 150); // mehrere Änderungen kurz hintereinander zusammenfassen
  });
  // Kommt bei jedem Verbindungsaufbau: in der Zwischenzeit Verpasstes nachholen.
  let first = true;
  es.addEventListener('hello', () => { if (!first) { loadContests().catch(() => {}).then(refresh); } first = false; sync(); });
  es.onerror = () => { if (es.readyState === EventSource.CLOSED) setTimeout(connectLive, 5000); };
}
async function loadConfig() {
  try { app.config = await get('/config'); } catch { return; }
  footerLinks(app.config);
  $('brand-logo').src = app.config.hasLogo ? '/api/config/logo' : '/app-icon';
}

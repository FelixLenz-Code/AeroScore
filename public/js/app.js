'use strict';
// Start, Navigation und Anmeldung.
//
// Aufbau: Startseite → Wettbewerb mit Reitern. Die Verwaltung steht daneben und gehört dem Administrator.
// Welche Reiter es gibt, hängt davon ab, wie man im jeweiligen Wettbewerb beteiligt ist (access).
const PAGES = {
  home: { render: () => renderHome() },
  overview: { title: 'Übersicht', slug: 'uebersicht', area: 'contest', render: () => renderOverview() },
  entry: { title: 'Wertung', slug: 'wertung', area: 'contest', render: () => renderEntry() },
  participants: { title: 'Teilnehmer', slug: 'teilnehmer', area: 'contest', render: () => renderParticipants() },
  leaderboard: { title: 'Rangliste', slug: 'rangliste', area: 'contest', render: () => renderBoard() },
  settings: { title: 'Einstellungen', slug: 'einstellungen', area: 'contest', render: () => renderContestSettings() },
  screen: { title: 'Beamer', slug: 'beamer', area: 'contest', render: () => { $('screen-name').textContent = app.contest.name; } },
  users: { title: 'Benutzer', slug: 'benutzer', area: 'admin', render: () => renderUsers() },
  'admin-settings': { title: 'Einstellungen', slug: 'einstellungen', area: 'admin', render: () => renderSettings() },
  log: { title: 'Protokoll', slug: 'protokoll', area: 'admin', render: () => renderSystemLog() },
  backups: { title: 'Backups', slug: 'backups', area: 'admin', render: () => renderBackups() },
};
const TABS = {
  owner: ['overview', 'entry', 'participants', 'leaderboard', 'settings'], member: ['overview', 'entry', 'participants', 'leaderboard', 'settings'],
  helper: ['entry', 'leaderboard'], beamer: ['screen'], visitor: ['leaderboard'],
};
const ADMIN_TABS = ['users', 'admin-settings', 'log', 'backups'];
const tabsOf = page => {
  const { area } = PAGES[page] || {};
  if (area === 'contest') return app.contest ? TABS[app.contest.access] : [];
  return area === 'admin' && app.user?.role === 'admin' ? ADMIN_TABS : [];
};
const allowed = page => page === 'home' || tabsOf(page).includes(page);

function renderShell() {
  const { area } = PAGES[app.page], tabs = tabsOf(app.page), c = area === 'contest' ? app.contest : null;
  const guest = ['helper', 'beamer'].includes(app.user?.role);
  $('tabs').innerHTML = tabs.length > 1 ? tabs.map(p => `<button data-click="go" data-arg="${p}"${p === app.page ? ' aria-current="page"' : ''}>${PAGES[p].title}</button>`).join('') : '';
  $('ctx').hidden = !area;
  $('ctx').classList.toggle('plain-ctx', tabs.length < 2);
  $('ctx-back').hidden = guest;
  $('ctx-name').textContent = c ? c.name : 'Verwaltung';
  $('ctx-status').hidden = !c;
  if (c) { $('ctx-status').className = 'tag ' + STATUS_CLASS[c.status]; $('ctx-status').textContent = STATUS_TEXT[c.status]; }
  $('admin-btn').hidden = app.user?.role !== 'admin' || area === 'admin';
  $('account-btn').textContent = app.user ? (app.user.role === 'beamer' ? 'Trennen' : 'Abmelden') : 'Anmelden';
  $('account-btn').title = app.user ? `Angemeldet als ${app.user.username}` : '';
  for (const p of Object.keys(PAGES)) $('page-' + p).hidden = p !== app.page;
  if (area !== 'admin') $('update').hidden = true; else if (admin.update) $('update').hidden = false;
  document.title = c ? `${c.name} – AeroScore` : 'AeroScore';
}
const lastStatus = {};
function render() {
  if (!app.page) return;
  // Der Wettbewerb wurde gelöscht oder der Zugriff entzogen.
  if (!allowed(app.page)) app.page = app.contest ? TABS[app.contest.access][0] : 'home';
  renderShell();
  if (location.hash.replace('#', '') !== pageHash()) history.replaceState(null, '', location.pathname + '#' + pageHash());
  Promise.resolve(PAGES[app.page].render()).catch(e => toast(e.message, true));
  const c = app.contest, justFinished = c && lastStatus[c.id] === 'active' && c.status === 'finished';
  if (c) lastStatus[c.id] = c.status;
  if (beamer.on) {
    const keep = $('podium');
    renderBeamer();
    if (justFinished) showPodium(); else if (keep && beamer.podium && c?.status !== 'finished') actions.closePodium();
  }
}

// ── Adressen ──
// #w/<id>/<seite>, #verwaltung/<seite>, für Besucher #leaderboard/<id>/<code>, Gäste #helfer/… und #beamer/…
const pageHash = () => {
  const { area, slug } = PAGES[app.page];
  return area === 'contest' ? `w/${app.contest.id}/${slug}` : area === 'admin' ? `verwaltung/${slug}` : '';
};
const bySlug = (area, slug) => Object.keys(PAGES).find(p => PAGES[p].area === area && PAGES[p].slug === slug);
function parseHash() {
  const [kind, a, b] = location.hash.slice(1).split('/');
  if (kind === 'w' && /^-?\d+$/.test(a)) return { id: Number(a), page: bySlug('contest', b) };
  if (kind === 'leaderboard' && /^\d+$/.test(a)) return { id: Number(a), page: 'leaderboard', code: b && decodeURIComponent(b) };
  if (kind === 'verwaltung') return { page: bySlug('admin', a) || 'users' };
  return { page: 'home' };
}
async function leaveOk(page) {
  const dirty = (app.page === 'admin-settings' && admin.dirty) || (app.page === 'settings' && app.csDirty);
  if (!dirty || page === app.page) return true;
  if (!(await ask({ title: 'Einstellungen nicht gespeichert', text: 'Änderungen verwerfen und die Seite verlassen?', ok: 'Verwerfen', danger: true }))) return false;
  admin.dirty = app.csDirty = false;
  return true;
}
async function go(page, push = true) {
  // Gäste gehören fest zu ihrem Wettbewerb und haben keine Startseite.
  if (page === 'home' && ['helper', 'beamer'].includes(app.user?.role) && app.contest) page = TABS[app.contest.access][0];
  if (!(await leaveOk(page))) return;
  if (!PAGES[page]?.area || PAGES[page].area === 'admin') { app.contest = app.base = null; }
  if (!allowed(page)) page = app.contest ? TABS[app.contest.access][0] : 'home';
  if (page !== app.page) { people.selected = form.selected = null; window.scrollTo(0, 0); }
  if (page !== 'settings') app.editing = null;
  app.page = page;
  if (push && location.hash.replace('#', '') !== pageHash()) history.pushState(null, '', location.pathname + '#' + pageHash());
  render();
}
actions.go = async page => {
  await go(page);
  if (page === 'home') { await loadContests().catch(() => {}); if (app.page === 'home') render(); }
};

// ── Wettbewerb öffnen ──
async function enterContest(id, page, code, push = true) {
  if (!(await leaveOk(page))) return false;
  if (code) {
    // Code aus dem QR-Aushang einlösen. Aus der Adresszeile verschwindet er gleich danach.
    const { token } = await request('POST', `/contests/${id}/viewer-auth`, { password: code }).catch(() => ({}));
    if (token) localStorage.setItem('viewer_' + id, token);
  }
  try { await openContest(id); } catch (e) {
    if (e.data?.needsViewerAuth) { if (!app.page) await go('home', false); askViewer(id); return false; }
    if (![403, 404].includes(e.status)) throw e;
    toast('Diesen Wettbewerb gibt es nicht mehr', true);
    return false;
  }
  if (form.contest === undefined) watchRestore(); else if (form.contest !== id) { resetEntry(); form.disc = null; form.pilot = 0; }
  form.contest = id;
  app.view = 'all';
  app.editing = null;
  await go(page || TABS[app.contest.access][0], push);
  return true;
}
let viewerId = null;
function askViewer(id) {
  viewerId = id;
  $('viewer-title').textContent = app.contests.find(c => c.id === id)?.name || 'Geschützter Wettbewerb';
  $('viewer-error').textContent = $('viewer-pass').value = '';
  openDialog('dlg-viewer');
}
actions.viewerLogin = async () => {
  try {
    const { token } = await request('POST', `/contests/${viewerId}/viewer-auth`, { password: $('viewer-pass').value.trim() });
    localStorage.setItem('viewer_' + viewerId, token || '');
  } catch (e) { $('viewer-error').textContent = e.message; $('viewer-pass').select(); return; }
  closeDialog('dlg-viewer');
  await enterContest(viewerId);
};
window.addEventListener('popstate', async () => {
  const { id, page, code } = parseHash();
  if (id && id !== app.contest?.id) { if (!(await enterContest(id, page, code, false))) go('home', false); } else go(page || 'home', false);
});
window.addEventListener('beforeunload', e => { if (admin.dirty || app.csDirty) e.preventDefault(); });

// ── Anmelden ──
actions.account = async () => {
  if (!app.user) { $('login-error').textContent = ''; openDialog('dlg-login'); return; }
  const n = myQueue().length;
  const text = n ? `${plural(n, 'Änderung ist', 'Änderungen sind')} noch nicht übertragen. Sie bleiben auf diesem Gerät und werden nach der nächsten Anmeldung nachgeholt.` : '';
  if (!(await ask({ title: `${app.user.username} abmelden?`, text, ok: 'Abmelden' }))) return;
  await request('POST', '/auth/logout').catch(() => {});
  await setUser(null);
  reload();
};
// Vollständig neu laden, damit nichts vom vorigen Benutzer im Speicher bleibt.
function reload() { admin.dirty = app.csDirty = false; history.replaceState(null, '', '/'); location.reload(); }
actions.login = async () => {
  $('login-error').textContent = '';
  try { await setUser(await request('POST', '/auth/login', { username: $('login-user').value.trim(), password: $('login-pass').value })); } catch (e) {
    $('login-error').textContent = e.message;
    $('login-pass').select();
    return;
  }
  $('login-pass').value = '';
  // Erst schließen, wenn die eigene Startseite steht, sonst blitzt die Besucheransicht auf.
  await start();
  closeDialog('dlg-login');
  sync();
};

async function start() {
  await Promise.all([loadConfig(), loadContests().catch(e => toast(e.message, true))]);
  app.contest = app.base = null;
  renderOffline();
  let { id, page, code } = parseHash();
  if (['helper', 'beamer'].includes(app.user?.role) && !id) { id = app.contests[0]?.id; page = null; }
  // Ohne Verbindung gibt es vielleicht keine Kopie des Wettbewerbs, dann bleibt die Startseite.
  if (!id || !(await enterContest(id, page, code, false).catch(e => { toast(e.message, true); return false; }))) await go(id ? 'home' : page, false);
  if (app.user?.role === 'admin') checkUpdate();
}

// ── Helfer und Beamer über ihren Link ──
let invite = null;
async function join(kind, cid, key, name) {
  await setUser(null);
  await setUser(await request('POST', `/contests/${cid}/join/${kind}`, { key, name }));
  history.replaceState(null, '', '/');
  await start();
  connectLive();
  sync();
}
actions.helperLogin = async () => {
  const name = $('hl-name').value.trim();
  try { await join('helper', invite.cid, invite.key, name); } catch (e) { $('hl-error').textContent = e.message; return; }
  localStorage.setItem('helperName', name);
  closeDialog('dlg-helper');
};
(async () => {
  await restoreSession();
  window.addEventListener('online', () => { renderOffline(); sync(); });
  window.addEventListener('offline', renderOffline);
  const [, kind, cid, key] = location.hash.match(/^#(helfer|beamer)\/(\d+)\/(\w+)$/) || [];
  if (kind && isLeader()) {
    // Wer den Wettbewerb ohnehin leitet, braucht den Link nicht.
    await loadContests().catch(() => {});
    if (app.contests.some(c => c.id === Number(cid))) history.replaceState(null, '', `/#w/${cid}/uebersicht`);
    else if (!(await ask({ title: 'Link öffnen?', text: `Du bist als ${app.user.username} angemeldet. Für diesen Link wirst du abgemeldet.`, ok: 'Abmelden und öffnen' }))) history.replaceState(null, '', '/');
    else { await request('POST', '/auth/logout').catch(() => {}); await setUser(null); }
  }
  if (kind && !isLeader()) {
    if (kind === 'helfer') {
      invite = { cid, key };
      $('hl-name').value = localStorage.getItem('helperName') || '';
      openDialog('dlg-helper');
      $('dlg-helper').addEventListener('cancel', e => e.preventDefault());
      return;
    }
    try { await join('beamer', cid, key); return; } catch (e) { await ask({ title: 'Beamer verbinden', text: e.message }); history.replaceState(null, '', '/'); }
  }
  await start();
  connectLive();
})();

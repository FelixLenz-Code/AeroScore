'use strict';
// Start, Navigation und Anmeldung.
const PAGES = {
  leaderboard: { title: 'Rangliste', render: () => renderBoard() },
  entry: { title: 'Wertung', role: 'user', helper: true, render: () => renderEntry() },
  participants: { title: 'Teilnehmer', role: 'user', render: () => renderParticipants() },
  contests: { title: 'Wettbewerbe', role: 'user', render: () => renderContests() },
  'admin-settings': { title: 'Einstellungen', role: 'admin', render: () => renderSettings() },
  log: { title: 'Protokoll', role: 'admin', render: () => renderSystemLog() },
  users: { title: 'Benutzer', role: 'admin', render: () => renderUsers() },
  backups: { title: 'Backups', role: 'admin', render: () => renderBackups() },
};
const allowed = p => {
  const page = PAGES[p], role = app.user?.role;
  if (!page) return false;
  if (role === 'admin' || page.role === 'admin') return role === page.role;
  return !page.role || role === page.role || (role === 'helper' && !!page.helper);
};
const homePage = () => ({ admin: 'users', helper: 'entry' }[app.user?.role] || 'leaderboard');

function renderShell() {
  const tabs = app.user ? Object.keys(PAGES).filter(allowed) : [];
  $('tabs').innerHTML = tabs.map(p => `<button data-click="go" data-arg="${p}"${p === app.page ? ' aria-current="page"' : ''}>${PAGES[p].title}</button>`).join('');
  $('menu-btn').innerHTML = icon('menu');
  $('menu-btn').classList.toggle('has-tabs', tabs.length > 1);
  $('account-btn').textContent = app.user ? 'Abmelden' : 'Anmelden';
  $('account-btn').title = app.user ? `Angemeldet als ${app.user.username}` : '';
  for (const p of Object.keys(PAGES)) $('page-' + p).hidden = p !== app.page;
  const list = app.contests.filter(c => c.status !== 'archived' || c.id === app.contest?.id);
  $('picker').hidden = !PAGES[app.page]?.render || ['contests', 'admin-settings', 'users', 'backups', 'log'].includes(app.page) || !list.length || app.user?.role === 'helper';
  $('picker').classList.toggle('narrow', app.page === 'entry');
  $('contest-select').innerHTML = (app.contest ? '' : '<option value="">Wettbewerb wählen</option>') + options([...list].reverse().map(c => [c.id, c.name]), app.contest?.id);
  const st = app.contest?.status;
  $('contest-status').hidden = !st;
  $('contest-status').className = 'tag ' + (STATUS_CLASS[st] || '');
  $('contest-status').textContent = STATUS_TEXT[st] || '';
  document.title = app.contest && app.page === 'leaderboard' ? `${app.contest.name} – AeroScore` : 'AeroScore';
}
let lastStatus = {};
function render() {
  if (!app.page) return;
  renderShell();
  Promise.resolve(PAGES[app.page].render()).catch(e => toast(e.message, true));
  const c = app.contest, justFinished = c && lastStatus[c.id] === 'active' && c.status === 'finished';
  if (c) lastStatus[c.id] = c.status;
  if (beamer.on) {
    const keep = $('podium');
    renderBeamer();
    if (justFinished) showPodium(); else if (keep && beamer.podium && c?.status !== 'finished') actions.closePodium();
  }
}

// Adresse: #leaderboard/<id>, sonst #<seite>
const pageHash = () => '#' + app.page + (app.page === 'leaderboard' && app.contest?.id > 0 ? '/' + app.contest.id : '');
async function go(page, push = true) {
  if (!allowed(page)) page = homePage();
  if (app.page === 'admin-settings' && page !== app.page && admin.dirty) {
    if (!(await ask({ title: 'Einstellungen nicht gespeichert', text: 'Änderungen verwerfen und die Seite verlassen?', ok: 'Verwerfen', danger: true }))) return;
    admin.dirty = false;
  }
  if (page !== app.page) { people.selected = form.selected = null; window.scrollTo(0, 0); }
  app.page = page;
  $('tabs').classList.remove('open');
  $('menu-btn').setAttribute('aria-expanded', 'false');
  render();
  if (location.hash !== pageHash()) history[push ? 'pushState' : 'replaceState'](null, '', pageHash());
}
actions.go = p => go(p);
actions.toggleMenu = () => $('menu-btn').setAttribute('aria-expanded', $('tabs').classList.toggle('open'));
window.addEventListener('popstate', async () => {
  const [page, id, key] = location.hash.slice(1).split('/');
  if (Number(id) && Number(id) !== app.contest?.id) await tryOpen(Number(id), key);
  go(page, false);
});
window.addEventListener('beforeunload', e => { if (admin.dirty) e.preventDefault(); });

// ── Wettbewerb wählen ──
async function tryOpen(id, key) {
  // Passwort aus dem QR-Code einlösen. Aus der Adresszeile verschwindet es gleich danach.
  if (key && !app.user) {
    const { token } = await request('POST', `/contests/${id}/viewer-auth`, { password: decodeURIComponent(key) }).catch(() => ({}));
    if (token) localStorage.setItem('viewer_' + id, token);
  }
  try { await openContest(id); return true; } catch (e) {
    if (e.data?.needsViewerAuth) askViewer(id);
    else if (e.status !== 404 && e.status !== 403) toast(e.message, true);
    return false;
  }
}
async function openDefault() {
  const list = app.contests, saved = Number(localStorage.getItem('contest'));
  const c = list.find(x => x.id === saved) || list.findLast(x => x.status === 'active') || list.findLast(x => x.status === 'finished');
  if (c) await tryOpen(c.id);
}
actions.pickContest = async (_, el) => {
  if (!el.value) return;
  await tryOpen(Number(el.value));
  resetEntry();
  form.disc = null;
  go(app.page);
};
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
  } catch (e) { $('viewer-error').textContent = e.message; return; }
  closeDialog('dlg-viewer');
  await openContest(viewerId);
  go('leaderboard');
};

// ── Anmelden ──
actions.account = async () => {
  if (!app.user) { $('login-error').textContent = ''; openDialog('dlg-login'); return; }
  const n = myQueue().length;
  const text = n ? `${plural(n, 'Änderung ist', 'Änderungen sind')} noch nicht übertragen. Sie bleiben auf diesem Gerät und werden nach der nächsten Anmeldung nachgeholt.` : '';
  if (!(await ask({ title: `${app.user.username} abmelden?`, text, ok: 'Abmelden' }))) return;
  await request('POST', '/auth/logout').catch(() => {});
  await setUser(null);
  location.href = '/welcome';
};
actions.login = async () => {
  $('login-error').textContent = '';
  try { await setUser(await request('POST', '/auth/login', { username: $('login-user').value.trim(), password: $('login-pass').value })); } catch (e) {
    $('login-error').textContent = e.message;
    $('login-pass').select();
    return;
  }
  $('login-pass').value = '';
  closeDialog('dlg-login');
  await start();
  sync();
};

async function start() {
  await Promise.all([loadConfig(), loadContests().catch(e => toast(e.message, true))]);
  const [page, id, key] = location.hash.slice(1).split('/');
  app.contest = app.base = null;
  if (app.user?.role !== 'admin') { if (Number(id)) await tryOpen(Number(id), key); else await openDefault(); }
  watchRestore();
  renderOffline();
  await go(page || homePage(), false);
  if (app.user?.role === 'admin') checkUpdate();
  if (app.user?.role === 'user' && !app.contests.length && navigator.onLine) go('contests', false);
}
// ── Helfer ──
let invite = null;
actions.helperLogin = async () => {
  const [, cid, key] = invite;
  try { await setUser(await request('POST', `/contests/${cid}/helper-auth`, { key, name: $('hl-name').value.trim() })); } catch (e) { $('hl-error').textContent = e.message; return; }
  localStorage.setItem('helperName', $('hl-name').value.trim());
  closeDialog('dlg-helper');
  location.replace('/#entry');
  await start();
  connectLive();
  sync();
};
(async () => {
  await restoreSession();
  if (/^#helfer\/\d+\/\w+$/.test(location.hash) && !['user', 'admin'].includes(app.user?.role)) {
    invite = location.hash.slice(1).split('/');
    await setUser(null);
    $('hl-name').value = localStorage.getItem('helperName') || '';
    openDialog('dlg-helper');
    $('dlg-helper').addEventListener('cancel', e => e.preventDefault());
    window.addEventListener('online', () => { renderOffline(); sync(); });
    window.addEventListener('offline', renderOffline);
    return;
  }
  // Besucher ohne Link zu einem bestimmten Wettbewerb wählen ihn auf der Übersichtsseite.
  if (!app.user && !/^#leaderboard\/\d+/.test(location.hash)) { location.replace('/welcome'); return; }
  await start();
  connectLive();
  window.addEventListener('online', () => { renderOffline(); sync(); });
  window.addEventListener('offline', renderOffline);
})();

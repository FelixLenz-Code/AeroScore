'use strict';
// Besucherseite: Übersicht der Wettbewerbe.
let contests = [];
const getJson = async (url, opts) => {
  const res = await fetch(url, opts), data = await res.json();
  if (!res.ok) throw new Error(data.error);
  return data;
};
const post = (url, body) => getJson(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

async function load() {
  const [cfg, list] = await Promise.all([getJson('/api/config'), getJson('/api/contests')]);
  $('logo').hidden = !cfg.hasLogo;
  if (cfg.hasLogo) $('logo').src = '/api/config/logo';
  $('message').textContent = cfg.welcomeMessage;
  $('news').innerHTML = cfg.announcements.map(a => `<div class="note pre ${{ warning: 'accent', success: 'ok' }[a.type] || ''}">${esc(a.text)}</div>`).join('');
  footerLinks(cfg);
  // Nicht neu zeichnen, während jemand ein Passwort eintippt.
  if (document.querySelector('.pw-form')) return;
  contests = list;
  const order = { active: 0, finished: 1 };
  $('contests').innerHTML = [...list].reverse().sort((a, b) => order[a.status] - order[b.status]).map(c => `<div class="contest" data-click="open" data-arg="${c.id}" id="c${c.id}">
    <div class="grow"><div class="name">${esc(c.name)}</div><div class="hint">${esc([dateText(c.date), c.location, plural(c.participantCount, 'Teilnehmer', 'Teilnehmer')].filter(Boolean).join(' · '))}</div></div>
    ${c.hasViewerPassword ? `<span class="muted" title="Mit Passwort geschützt">${icon('lock')}</span>` : ''}<span class="tag ${c.status === 'active' ? 'ok' : ''}">${c.status === 'active' ? 'Läuft' : 'Abgeschlossen'}</span>
    <button class="btn sm" data-click="open" data-arg="${c.id}">Ansehen</button></div>`).join('') || '<p class="empty">Zurzeit gibt es keine Wettbewerbe</p>';
}
const show = id => { location.href = '/#leaderboard/' + id; };
actions.open = id => {
  const c = contests.find(x => x.id === Number(id));
  document.querySelector('.pw-form')?.remove();
  if (!c.hasViewerPassword || sessionStorage.getItem('viewer_' + id)) return show(id);
  $('c' + id).insertAdjacentHTML('afterend', `<div class="pw-form"><input class="grow" type="password" id="pw" data-enter="unlock" data-arg="${id}" placeholder="Passwort" aria-label="Passwort"><button class="btn primary" data-click="unlock" data-arg="${id}">Öffnen</button><div class="error" id="pw-error" role="alert"></div></div>`);
  $('pw').focus();
};
actions.unlock = async id => {
  try {
    const { token } = await post(`/api/contests/${id}/viewer-auth`, { password: $('pw').value.trim() });
    sessionStorage.setItem('viewer_' + id, token || '');
    show(id);
  } catch (e) { $('pw-error').textContent = e.message; $('pw').select(); }
};
actions.showLogin = () => {
  // Wer noch angemeldet ist, muss kein Passwort eingeben.
  if (localStorage.getItem('session')) { location.href = '/#leaderboard'; return; }
  $('login-error').textContent = '';
  openDialog('dlg-login');
};
actions.login = async () => {
  try {
    const user = await post('/api/auth/login', { username: $('login-user').value.trim(), password: $('login-pass').value });
    localStorage.setItem('session', JSON.stringify(user));
    location.href = '/#' + (user.role === 'admin' ? 'users' : 'leaderboard');
  } catch (e) { $('login-error').textContent = e.message; $('login-pass').select(); }
};

const reload = () => load().catch(() => { if (!contests.length) $('contests').innerHTML = '<p class="empty">Der Server ist nicht erreichbar</p>'; });
reload();
let timer;
new EventSource('/api/events').addEventListener('update', () => { clearTimeout(timer); timer = setTimeout(reload, 500); });

'use strict';
// Administration: Einstellungen, Benutzer, Backups.
const admin = { dirty: false, news: [], editing: null };
actions.cfgDirty = () => { admin.dirty = true; };

async function renderSettings() {
  if (admin.dirty) return; // laufende Eingaben nicht überschreiben
  await loadConfig();
  const c = app.config;
  for (const [id, v] of [['cfg-welcome', c.welcomeMessage], ['cfg-imprint-text', c.imprintText], ['cfg-privacy-text', c.privacyText]]) $(id).value = v;
  for (const [id, v] of [['cfg-ff', c.freundschaftsfliegenEnabled], ['cfg-imprint', c.imprintEnabled], ['cfg-privacy', c.privacyEnabled]]) $(id).checked = v;
  admin.news = structuredClone(c.announcements);
  renderNews();
  renderImages();
  await renderSounds();
}
actions.saveConfig = async () => {
  await request('PUT', '/config', {
    welcomeMessage: $('cfg-welcome').value, announcements: admin.news.filter(n => n.text.trim()), fanfareStyle: $('cfg-sound').value,
    freundschaftsfliegenEnabled: $('cfg-ff').checked, imprintEnabled: $('cfg-imprint').checked, imprintText: $('cfg-imprint-text').value,
    privacyEnabled: $('cfg-privacy').checked, privacyText: $('cfg-privacy-text').value,
  });
  admin.dirty = false;
  await renderSettings();
  toast('Einstellungen gespeichert');
};
function renderNews() {
  $('cfg-news').innerHTML = admin.news.map((n, i) => `<div class="stack" style="padding-bottom:16px;margin-bottom:16px;border-bottom:1px solid var(--line)">
    <textarea rows="2" maxlength="500" data-input="newsText" data-arg="${i}" aria-label="Text der Ankündigung">${esc(n.text)}</textarea>
    <div class="row" style="margin-top:8px"><select data-change="newsType" data-arg="${i}" aria-label="Art" style="width:auto">${options([['info', 'Information'], ['warning', 'Wichtig'], ['success', 'Gute Nachricht']], n.type)}</select>
    <label class="check"><input type="checkbox" data-change="newsActive" data-arg="${i}"${n.active ? ' checked' : ''}>Für Besucher sichtbar</label><span class="grow"></span>${iconBtn('trash-2', 'Ankündigung löschen', 'removeNews', i)}</div></div>`).join('');
}
actions.newsText = (i, el) => { admin.news[i].text = el.value; admin.dirty = true; };
actions.newsType = (i, el) => { admin.news[i].type = el.value; admin.dirty = true; };
actions.newsActive = (i, el) => { admin.news[i].active = el.checked; admin.dirty = true; };
actions.addNews = () => { admin.news.push({ text: '', type: 'info', active: true }); admin.dirty = true; renderNews(); $('cfg-news').querySelector('div:last-child textarea')?.focus(); };
actions.removeNews = i => { admin.news.splice(i, 1); admin.dirty = true; renderNews(); };

// ── Update-Hinweis ──
const UPDATE_COMMAND = 'curl -fsSL https://raw.githubusercontent.com/FelixLenz-Code/AeroScore/main/install.sh | sudo bash';
async function checkUpdate() {
  const u = await get('/update').catch(() => null);
  if (!u?.available || localStorage.getItem('skipUpdate') === u.latest) return;
  admin.update = u.latest;
  $('update').innerHTML = `<div class="note accent"><strong>AeroScore ${esc(u.latest)} ist verfügbar</strong> (installiert ist ${esc(u.version)}). Auf dem Server ausführen, am besten nicht während eines Wettbewerbs:
    <code>${UPDATE_COMMAND}</code><div class="row"><button class="btn sm" data-click="copyUpdate">Befehl kopieren</button><a class="btn sm" href="https://github.com/FelixLenz-Code/AeroScore/releases" target="_blank" rel="noopener">Was ist neu?</a><button class="btn sm quiet" data-click="skipUpdate">Diese Version ausblenden</button></div></div>`;
  $('update').hidden = false;
}
actions.copyUpdate = async () => {
  try { await navigator.clipboard.writeText(UPDATE_COMMAND); toast('Befehl kopiert'); } catch { await ask({ title: 'Befehl zum Kopieren', text: UPDATE_COMMAND }); }
};
actions.skipUpdate = () => { localStorage.setItem('skipUpdate', admin.update); $('update').hidden = true; };

// ── Bilder und Musik ──
function renderImages() {
  for (const [kind, has] of [['logo', app.config.hasLogo], ['icon', app.config.hasIcon]]) {
    $(kind + '-box').innerHTML = `${has ? `<img class="img-preview" src="/api/config/${kind}?t=${Date.now()}" alt="">` : ''}<div class="row">
      <label class="btn">${icon('upload')}${has ? 'Ersetzen' : 'Hochladen'}<input type="file" accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml" data-change="uploadImage" data-arg="${kind}"></label>
      ${has ? `<button class="btn danger" data-click="removeImage" data-arg="${kind}">Entfernen</button>` : ''}</div>`;
  }
}
async function uploadFile(path, field, file) {
  const fd = new FormData();
  fd.append(field, file);
  return request('POST', path, fd, { form: true });
}
async function imagesChanged() {
  await loadConfig();
  renderImages();
  $('brand-logo').src += '?t=' + Date.now();
  $('favicon').href = '/app-icon?t=' + Date.now();
}
actions.uploadImage = async (kind, el) => {
  const file = takeFile(el);
  if (!file) return;
  await uploadFile('/config/' + kind, kind, file);
  await imagesChanged();
  toast('Bild gespeichert');
};
actions.removeImage = async kind => { await request('DELETE', '/config/' + kind); await imagesChanged(); };

async function renderSounds() {
  await fillSounds('cfg-sound', admin.dirty ? $('cfg-sound').value : app.config.fanfareStyle);
  const list = await get('/sounds');
  $('sound-list').innerHTML = list.map(s => `<div><span class="name grow">${esc(s.filename)}</span>${iconBtn('trash-2', 'Löschen', 'deleteSound', s.filename)}</div>`).join('');
}
actions.uploadSound = async (_, el) => {
  const file = takeFile(el);
  if (!file) return;
  await uploadFile('/sounds', 'sound', file);
  await renderSounds();
  toast('Musik hochgeladen');
};
actions.deleteSound = async name => {
  if (!(await ask({ title: `„${name}“ löschen?`, ok: 'Löschen', danger: true }))) return;
  await request('DELETE', '/sounds/' + encodeURIComponent(name));
  await loadConfig();
  await renderSounds();
};

// ── Benutzer ──
async function renderUsers() {
  admin.users = await get('/users');
  $('user-list').innerHTML = admin.users.map(u => `<div><span class="grow"><span class="name">${esc(u.username)}</span><span class="hint" style="display:block">${u.role === 'admin' ? 'Administrator' : plural(u.contestCount, 'Wettbewerb', 'Wettbewerbe')}</span></span>
    <div class="acts">${iconBtn('pencil', 'Bearbeiten', 'editUser', u.id)}${u.role === 'admin' ? '' : iconBtn('trash-2', 'Löschen', 'deleteUser', u.id)}</div></div>`).join('');
}
const userById = id => admin.users.find(u => u.id === Number(id));
actions.addUser = async () => {
  await request('POST', '/users', { username: $('u-name').value.trim(), password: $('u-pass').value });
  $('u-name').value = $('u-pass').value = '';
  await renderUsers();
  toast('Benutzer angelegt');
};
actions.editUser = id => {
  admin.editing = userById(id);
  $('eu-name').value = admin.editing.username;
  $('eu-pass').value = '';
  openDialog('dlg-user');
};
actions.saveUser = async () => {
  const u = admin.editing, password = $('eu-pass').value, username = $('eu-name').value.trim();
  if (!username) throw new Error('Bitte einen Benutzernamen eingeben');
  await request('PUT', '/users/' + u.id, { username, password });
  closeDialog('dlg-user');
  if (password && u.id === app.user.userId) { await setUser(null); location.href = '/welcome'; return; }
  await renderUsers();
  toast(password ? 'Gespeichert, der Benutzer muss sich neu anmelden' : 'Benutzer gespeichert');
};
actions.deleteUser = async id => {
  const u = userById(id);
  const text = u.contestCount ? `${plural(u.contestCount, 'Wettbewerb dieses Benutzers wird', 'Wettbewerbe dieses Benutzers werden')} mit allen Ergebnissen ebenfalls gelöscht.` : '';
  if (!(await ask({ title: `„${u.username}“ löschen?`, text, ok: 'Löschen', danger: true }))) return;
  await request('DELETE', '/users/' + id);
  await renderUsers();
  toast('Benutzer gelöscht');
};
actions.resetAll = async () => {
  const answer = await ask({ title: 'Alle Wettbewerbe löschen?', text: 'Das lässt sich nicht rückgängig machen. Lade vorher am besten ein Backup herunter.\n\nZum Bestätigen LÖSCHEN eintippen:', ok: 'Endgültig löschen', danger: true, input: '' });
  if (answer === false) return;
  if (answer !== 'LÖSCHEN') throw new Error('Nicht gelöscht, die Bestätigung stimmt nicht');
  await request('DELETE', '/reset');
  app.contest = app.base = null;
  await loadContests();
  await renderUsers();
  toast('Alle Wettbewerbe gelöscht');
};

// ── Backups ──
async function renderBackups() {
  const s = await get('/backup/status'), time = t => new Date(t).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' });
  $('cloud-btn').hidden = !s.configured;
  $('cloud-status').innerHTML = s.configured
    ? `Cloud-Speicher ${esc(s.remote)}:${esc(s.path)}, die letzten ${s.keep} Backups bleiben erhalten. ${s.lastBackup ? `Zuletzt gesichert: ${time(s.lastBackup)}.` : 'Seit dem Start noch nicht gesichert.'}${s.lastError ? `<div class="error">Letzter Fehler: ${esc(s.lastError)}</div>` : ''}`
    : 'Automatische Sicherung in die Cloud ist nicht eingerichtet. Die Anleitung steht im README.';
}
actions.downloadBackup = async () => {
  const res = await request('GET', '/backup/download', null, { raw: true });
  saveFile(await res.blob(), res.headers.get('Content-Disposition')?.match(/filename="([^"]+)"/)?.[1] || 'aeroscore-backup.zip');
};
actions.cloudBackup = async () => {
  toast('Backup wird übertragen');
  try { await request('POST', '/backup/now'); toast('Backup in der Cloud gesichert'); } finally { await renderBackups(); }
};
actions.restoreBackup = async (_, el) => {
  const file = takeFile(el);
  if (!file || !(await ask({ title: 'Backup einspielen?', text: `Alle aktuellen Daten werden durch „${file.name}“ ersetzt.`, ok: 'Einspielen', danger: true }))) return;
  const { info } = await uploadFile('/restore', 'backup', file);
  await setUser(null);
  await ask({ title: 'Backup eingespielt', text: `${plural(info.contestCount, 'Wettbewerb', 'Wettbewerbe')} und ${info.userCount} Benutzer.${info.skipped ? ` ${info.skipped} unbrauchbare Datensätze wurden ausgelassen.` : ''} Bitte neu anmelden.`, ok: 'Zur Anmeldung' });
  location.href = '/welcome';
};

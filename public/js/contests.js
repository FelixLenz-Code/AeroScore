'use strict';
// Wettbewerbe: Liste, Anlegen, Importieren, Bearbeiten, Freigeben.
const STATUS_TEXT = { active: 'Läuft', finished: 'Abgeschlossen', archived: 'Archiviert' };
const STATUS_CLASS = { active: 'ok', finished: '', archived: '' };

function renderContests() {
  $('contest-list').innerHTML = [...app.contests].reverse().map(c => {
    const meta = [dateText(c.date), c.location, c._offline ? 'wartet auf Übertragung' : `${plural(c.participantCount, 'Teilnehmer', 'Teilnehmer')}, ${plural(c.entryCount, 'Eintrag', 'Einträge')}`].filter(Boolean);
    return `<div class="contest${c.id === app.contest?.id ? ' is-active' : ''}" data-click="useContest" data-arg="${c.id}">
      <div class="grow"><div class="name">${esc(c.name)}</div><div class="hint">${esc(meta.join(' · '))}</div></div>
      <span class="tag ${STATUS_CLASS[c.status]}">${STATUS_TEXT[c.status]}</span>
      <div class="acts">${c._offline ? iconBtn('trash-2', 'Verwerfen', 'discardOffline', c.id)
        : `<button class="btn sm" data-click="editContest" data-arg="${c.id}">Bearbeiten</button><button class="btn sm" data-click="contestMenu" data-arg="${c.id}">Mehr</button>`}</div></div>`;
  }).join('') || `<div class="empty" style="display:block">Noch keine Wettbewerbe<br><button class="btn primary" data-click="openWizard">Ersten Wettbewerb anlegen</button></div>`;
}
const listed = id => app.contests.find(c => c.id === Number(id));
actions.useContest = async id => { await openContest(Number(id)); resetEntry(); form.disc = null; go(isOpen() ? 'entry' : 'leaderboard'); };
actions.contestMenu = id => {
  const c = listed(id);
  const item = (name, text, action, cls = '') => `<button class="option ${cls}" data-click="menuPick" data-action="${action}" data-arg="${id}">${icon(name)}<strong>${text}</strong></button>`;
  $('menu-title').textContent = c.name;
  $('menu-body').innerHTML = item('qr-code', 'QR-Aushang drucken', 'printPoster') + item('users', 'Helfer einladen', 'helpers') + item('history', 'Änderungsprotokoll', 'contestLog') + item('copy', 'Duplizieren', 'duplicateContest')
    + item('download', 'Exportieren', 'exportContest') + (c.isOwner ? item('trash-2', 'Löschen', 'deleteContest', 'danger') : '');
  openDialog('dlg-menu');
};
// ── Helferzugang ──
const helperUrl = (c, key) => `${app.config.baseUrl || location.origin}/#helfer/${c.id}/${key}`;
actions.helpers = async id => {
  const c = listed(id);
  let { key } = await get(`/contests/${id}/helper`);
  if (!key) ({ key } = await request('POST', `/contests/${id}/helper`));
  app.helping = { c, key };
  $('helper-title').textContent = `Helfer für ${c.name}`;
  $('helper-qr').src = await qrImage(helperUrl(c, key), 480);
  openDialog('dlg-helpers');
};
actions.copyHelper = async () => {
  const url = helperUrl(app.helping.c, app.helping.key);
  try { await navigator.clipboard.writeText(url); toast('Link kopiert'); } catch { await ask({ title: 'Link für Helfer', text: url }); }
};
actions.printHelper = () => {
  const { c, key } = app.helping;
  return printDoc(`Helferzugang ${c.name}`, async () => `<div class="poster"><h1>Helferzugang</h1><p class="when">${esc(c.name)}</p><img class="qr" src="${await qrImage(helperUrl(c, key), 640)}" alt="QR-Code">
    <p class="call">Scannen, Namen eingeben, werten</p><p class="url">Nicht öffentlich aushängen. Wer den Code hat, kann Wertungen ändern.</p></div>`, POSTER_CSS);
};
actions.renewHelper = async () => {
  if (!(await ask({ title: 'Neuen Code erzeugen?', text: 'Alle bisherigen Helfer werden abgemeldet und müssen den neuen Code scannen.', ok: 'Neuer Code', danger: true }))) return;
  await request('POST', `/contests/${app.helping.c.id}/helper`);
  await actions.helpers(app.helping.c.id);
};
actions.stopHelper = async () => {
  if (!(await ask({ title: 'Helferzugang beenden?', text: 'Alle Helfer werden abgemeldet. Ihre Wertungen bleiben erhalten.', ok: 'Beenden', danger: true }))) return;
  await request('DELETE', `/contests/${app.helping.c.id}/helper`);
  closeDialog('dlg-helpers');
  toast('Helferzugang beendet');
};
actions.menuPick = (id, el) => { closeDialog('dlg-menu'); return actions[el.dataset.action](id); };
actions.exportContest = async id => saveJson(await get(`/contests/${id}/export`), `aeroscore-${fileSafe(listed(id).name)}-${fileStamp()}.json`);
actions.duplicateContest = async id => {
  const name = await ask({ title: 'Wettbewerb duplizieren', text: 'Einstellungen und Teilnehmer werden übernommen, Wertungen nicht. Für Besucher wird ein neues Passwort vergeben.', ok: 'Duplizieren', input: 'Kopie von ' + listed(id).name });
  if (!name) return;
  await request('POST', `/contests/${id}/duplicate`, { name });
  await loadContests();
  render();
  toast('Wettbewerb dupliziert');
};
async function afterRemoval(id) {
  if (app.contest?.id === Number(id)) { app.contest = app.base = null; localStorage.removeItem('contest'); }
  await loadContests();
  if (!app.contest) await openDefault();
  render();
}
actions.deleteContest = async id => {
  const c = listed(id);
  if (!(await ask({ title: `„${c.name}“ löschen?`, text: `${plural(c.participantCount, 'Teilnehmer', 'Teilnehmer')} und ${plural(c.entryCount, 'Eintrag', 'Einträge')} gehen endgültig verloren.`, ok: 'Löschen', danger: true }))) return;
  await request('DELETE', '/contests/' + id);
  await afterRemoval(id);
  toast('Wettbewerb gelöscht');
};
actions.discardOffline = async id => {
  if (!(await ask({ title: 'Wettbewerb verwerfen?', text: 'Er wurde noch nicht übertragen. Alle zugehörigen Eingaben gehen verloren.', ok: 'Verwerfen', danger: true }))) return;
  saveQueue(loadQueue().filter(op => op.contestId !== Number(id)));
  renderOffline();
  await afterRemoval(id);
};

// ── Anlegen ──
const wiz = { step: 0, participants: [] };
const WIZ_STEPS = ['Grunddaten', 'Disziplinen', 'Regeln', 'Teilnehmer'];
actions.openWizard = async () => {
  wiz.participants = [];
  showBase('wiz', { name: '', date: '', location: '', password: Privacy.newPassword() });
  renderDiscs('wiz', Scoring.DEFAULTS);
  seg('wp-cat', CATEGORY, 'senior');
  seg('wp-type', PLANE, 'sail');
  $('wp-name').value = '';
  wizStep(0);
  openDialog('dlg-wizard');
  await renderRules('wiz', Scoring.DEFAULTS);
  wizList();
};
function wizStep(n) {
  wiz.step = n;
  $$('#wiz-body > [data-step]').forEach(el => { el.hidden = Number(el.dataset.step) !== n; });
  $('wiz-steps').hidden = !n;
  $('wiz-steps').innerHTML = WIZ_STEPS.map((t, i) => `<li${i + 1 === n ? ' aria-current="step"' : i + 1 < n ? ' class="done"' : ''}>${t}</li>`).join('');
  $('wiz-back').hidden = $('wiz-next').hidden = !n;
  $('wiz-next').textContent = n === 4 ? 'Wettbewerb anlegen' : 'Weiter';
  $('wiz-body').scrollTop = 0;
  if (n === 4) { $('wp-type-field').hidden = !chosenDiscs('wiz').includes('precision'); wizClubs(); }
  $$(`#wiz-body > [data-step="${n}"] input[type=text]`)[0]?.focus();
}
actions.wizMode = () => wizStep(1);
actions.wizBack = () => wizStep(wiz.step - 1);
actions.wizCancel = async () => {
  if (wiz.step && !(await ask({ title: 'Anlegen abbrechen?', text: 'Die Eingaben gehen verloren.', ok: 'Abbrechen und verwerfen', danger: true }))) return;
  closeDialog('dlg-wizard');
};
$('dlg-wizard').addEventListener('cancel', ev => { ev.preventDefault(); runAction('wizCancel', $('wiz-next'), ev); });
actions.wizNext = async () => {
  if (wiz.step === 1 && !$('wiz-name').value.trim()) { $('wiz-name').focus(); throw new Error('Bitte einen Namen eingeben'); }
  if (wiz.step === 1) readPassword('wiz');
  if (wiz.step === 2) checkDiscs('wiz');
  if (wiz.step < 4) return wizStep(wiz.step + 1);
  const c = await mutate('POST', '/contests', {
    name: $('wiz-name').value.trim(), date: $('wiz-date').value.trim(), location: $('wiz-location').value.trim(),
    viewerPassword: readPassword('wiz'), settings: readRules('wiz'),
  });
  for (const [i, p] of wiz.participants.entries()) await mutate('POST', `/contests/${c.id}/participants`, { ...p, number: i + 1 });
  await showNew(c.id, 'participants', 'Wettbewerb angelegt');
};
async function showNew(id, page, text) {
  closeDialog('dlg-wizard');
  await loadContests();
  await openContest(id);
  resetEntry();
  go(page);
  toast(text);
}
actions.wizImport = async (_, el) => {
  const data = await readJsonFile(el);
  if (!data) return;
  if (!data.settings || !Array.isArray(data.participants)) throw new Error('Die Datei enthält keinen Wettbewerb');
  const name = await ask({
    title: 'Wettbewerb importieren', ok: 'Importieren', input: data.name || 'Import',
    text: `${plural(data.participants.length, 'Teilnehmer', 'Teilnehmer')}, ${plural((data.entries || []).length, 'Eintrag', 'Einträge')}. Punkte werden nach den Regeln des Wettbewerbs neu berechnet.`,
  });
  if (!name) return;
  const c = await request('POST', '/contests/import', { name, data });
  await showNew(c.id, 'leaderboard', c.skipped ? `Importiert, ${plural(c.skipped, 'unbrauchbarer Datensatz', 'unbrauchbare Datensätze')} ausgelassen` : 'Wettbewerb importiert');
};
function wizClubs() {
  const on = chosenDiscs('wiz').includes('ff') || $('wiz-clubsEnabled')?.checked, clubs = ruleState.wiz.clubs;
  $('wp-club-field').hidden = !on || !clubs.length;
  $('wp-club').innerHTML = options([['', 'Kein Verein'], ...clubs.map(c => [c, c])], $('wp-club').value);
}
function wizList() {
  $('wp-list').innerHTML = wiz.participants.map((p, i) => `<div>${plate(i + 1)}<span class="name grow">${esc(p.name)}</span>
    ${p.club ? `<span class="tag">${esc(p.club)}</span>` : ''}${p.youth ? '<span class="tag">Jugend</span>' : ''}${iconBtn('x', 'Entfernen', 'wizRemoveP', i)}</div>`).join('');
}
const wizHas = name => wiz.participants.some(p => p.name === name);
actions.wizAddP = () => {
  const name = $('wp-name').value.trim();
  if (!name) return;
  if (wizHas(name)) throw new Error('Der Name steht schon in der Liste');
  wiz.participants.push({ name, youth: segValue('wp-cat') === 'youth', planeType: segValue('wp-type'), club: $('wp-club-field').hidden ? '' : $('wp-club').value });
  $('wp-name').value = '';
  $('wp-name').focus();
  wizList();
};
actions.wizRemoveP = i => { wiz.participants.splice(i, 1); wizList(); };
actions.wizImportP = async (_, el) => {
  const list = participantsFrom(await readJsonFile(el)).filter(p => !wizHas(p.name));
  wiz.participants.push(...list.map(({ name, youth, planeType, club }) => ({ name, youth, planeType, club })));
  wizList();
  toast(plural(list.length, 'Teilnehmer übernommen', 'Teilnehmer übernommen'));
};

// ── Bearbeiten ──
actions.editContest = async id => {
  const [c, pw] = await Promise.all([get('/contests/' + id), get(`/contests/${id}/viewer-password`).catch(() => ({ password: null }))]);
  app.editing = c;
  showBase('cs', { ...c, password: pw.password });
  seg('cs-status', Object.entries(STATUS_TEXT), c.status);
  renderDiscs('cs', c.settings, c.entries);
  $('cs-share').hidden = !c.isOwner;
  openDialog('dlg-contest');
  $('dlg-contest').querySelector('.dlg-body').scrollTop = 0;
  await renderRules('cs', c.settings);
  if (c.isOwner) await renderAccess();
};
async function renderAccess() {
  const [access, users] = await Promise.all([get(`/contests/${app.editing.id}/access`), get('/users/list')]);
  const taken = [access.ownerId, ...access.sharedWith.map(u => u.id)];
  const free = users.filter(u => !taken.includes(u.id));
  $('cs-shared').innerHTML = access.sharedWith.map(u => `<div><span class="name grow">${esc(u.username)}</span>${iconBtn('x', 'Zugriff entziehen', 'revokeAccess', u.id)}</div>`).join('');
  $('cs-user').innerHTML = free.length ? options(free.map(u => [u.id, u.username])) : '<option value="">Keine weiteren Benutzer</option>';
  $('cs-user').disabled = !free.length;
}
actions.grantAccess = async () => {
  if (!$('cs-user').value) return;
  await request('POST', `/contests/${app.editing.id}/access`, { userId: Number($('cs-user').value) });
  await renderAccess();
};
actions.revokeAccess = async uid => { await request('DELETE', `/contests/${app.editing.id}/access/${uid}`); await renderAccess(); };
actions.saveContest = async () => {
  const id = app.editing.id;
  checkDiscs('cs');
  const body = {
    name: $('cs-name').value.trim() || app.editing.name, date: $('cs-date').value.trim(), location: $('cs-location').value.trim(),
    settings: readRules('cs'), clubRenames: ruleState.cs.renames,
  };
  // Nur mitschicken, wenn geändert: sonst überschreibt ein offener Dialog den Abschluss durch ein anderes Gerät.
  if (segValue('cs-status') !== app.editing.status) body.status = segValue('cs-status');
  body.viewerPassword = readPassword('cs');
  const res = await mutate('PUT', '/contests/' + id, body);
  closeDialog('dlg-contest');
  await loadContests();
  await refresh();
  toast('Wettbewerb gespeichert', false, id === app.contest?.id ? res.logId : null);
};

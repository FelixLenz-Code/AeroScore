'use strict';
// Wettbewerbe: Liste, Anlegen, Importieren, Bearbeiten, Freigeben.
const STATUS_TEXT = { active: 'Läuft', finished: 'Abgeschlossen', archived: 'Archiviert' };
const STATUS_CLASS = { active: 'ok', finished: '', archived: '' };

const isLeader = () => ['user', 'admin'].includes(app.user?.role);
const current = () => app.contest;

// ── Startseite ──
function renderHome() {
  const lead = isLeader(), cfg = app.config;
  $('home-logo').hidden = lead || !cfg.hasLogo;
  if (!lead && cfg.hasLogo) $('home-logo').src = '/api/config/logo';
  $('home-title').textContent = lead ? 'Meine Wettbewerbe' : 'Modellflug-Wettbewerbe';
  $('home-new').hidden = !lead;
  $('home-message').textContent = lead ? '' : cfg.welcomeMessage || '';
  $('home-news').innerHTML = lead ? '' : (cfg.announcements || []).map(a => `<div class="note pre ${{ warning: 'accent', success: 'ok' }[a.type] || ''}">${esc(a.text)}</div>`).join('');
  $('code-label').textContent = lead ? 'Anderen Wettbewerb ansehen: Code vom Aushang' : 'Code vom Aushang';
  const order = { active: 0, finished: 1, archived: 2 };
  $('contest-list').innerHTML = [...app.contests].reverse().sort((a, b) => order[a.status] - order[b.status]).map(c => {
    const counts = c._offline ? 'wartet auf Übertragung' : plural(c.participantCount, 'Teilnehmer', 'Teilnehmer') + (lead ? `, ${plural(c.entryCount, 'Eintrag', 'Einträge')}` : '');
    return `<div class="contest" data-click="enter" data-arg="${c.id}"><div class="grow"><button class="name link" data-click="enter" data-arg="${c.id}">${esc(c.name)}</button>
      <div class="hint">${esc([dateText(c.date), c.location, counts].filter(Boolean).join(' · '))}</div></div>
      ${!lead && c.hasViewerPassword ? `<span class="muted" title="Mit Code geschützt">${icon('lock')}</span>` : ''}${c.access === 'member' ? '<span class="tag">Geteilt</span>' : ''}<span class="tag ${STATUS_CLASS[c.status]}">${STATUS_TEXT[c.status]}</span>
      ${c._offline ? iconBtn('trash-2', 'Verwerfen', 'discardOffline', c.id) : `<span class="muted go-icon">${icon('arrow-right')}</span>`}</div>`;
  }).join('') || `<div class="empty">${lead ? 'Noch keine Wettbewerbe<br><button class="btn primary" data-click="openWizard">Ersten Wettbewerb anlegen</button>' : 'Zurzeit gibt es keine Wettbewerbe'}</div>`;
}
$('code-form').addEventListener('submit', e => e.preventDefault());
actions.openCode = async () => {
  $('code-error').textContent = '';
  if (!$('code').value.trim()) return $('code').focus();
  let hit;
  try { hit = await request('POST', '/code', { code: $('code').value.trim() }); } catch (e) { $('code-error').textContent = e.message; $('code').select(); return; }
  localStorage.setItem('viewer_' + hit.id, hit.token);
  $('code').value = '';
  await enterContest(hit.id);
};
actions.enter = id => enterContest(Number(id));

// ── Links für Helfer und Beamer ──
const LINK_TEXT = {
  helper: { title: 'Helfer einladen', text: 'Helfer scannen diesen Code mit dem Handy, geben ihren Namen ein und können sofort werten. Ein Konto brauchen sie nicht.',
    hint: 'Helfer dürfen Wertungen eintragen, ändern und löschen, sonst nichts. Alles steht mit ihrem Namen im Änderungsprotokoll.', stop: 'Alle Helfer werden abgemeldet. Ihre Wertungen bleiben erhalten.' },
  beamer: { title: 'Beamer verbinden', text: 'Öffne diesen Link auf dem Rechner am Beamer. Eine Anmeldung ist dort nicht nötig.',
    hint: 'Der Link zeigt nur die Rangliste mit vollen Namen und kann nichts ändern. Im Spannungsmodus bleibt sie auch hier verdeckt.', stop: 'Verbundene Beamer zeigen den Wettbewerb dann nicht mehr an.' },
};
const linkUrl = ({ c, kind, key }) => `${app.config.baseUrl || location.origin}/#${kind === 'helper' ? 'helfer' : 'beamer'}/${c.id}/${key}`;
actions.showLink = async kind => {
  const c = current(), path = `${contestPath()}/link/${kind}`;
  let { key } = await get(path);
  if (!key) ({ key } = await request('POST', path));
  app.link = { c, kind, key };
  const t = LINK_TEXT[kind];
  $('link-title').textContent = t.title;
  $('link-text').textContent = t.text;
  $('link-hint').textContent = t.hint;
  $('link-print').hidden = kind !== 'helper';
  $('link-qr').src = await qrImage(linkUrl(app.link), 480);
  openDialog('dlg-link');
};
async function copyText(text, title) {
  try { await navigator.clipboard.writeText(text); toast('Link kopiert'); } catch { await ask({ title, text }); }
}
actions.copyLink = () => copyText(linkUrl(app.link), 'Link zum Kopieren');
actions.copyVisitorLink = async () => copyText(visitorUrl(current(), (await visitorCode()) || ''), 'Link für Besucher');
actions.printLink = () => {
  const { c } = app.link;
  return printDoc(`Helferzugang ${c.name}`, async () => `<div class="poster"><h1>Helferzugang</h1><p class="when">${esc(c.name)}</p><img class="qr" src="${await qrImage(linkUrl(app.link), 640)}" alt="QR-Code">
    <p class="call">Scannen, Namen eingeben, werten</p><p class="url">Nicht öffentlich aushängen. Wer den Code hat, kann Wertungen ändern.</p></div>`, POSTER_CSS);
};
actions.renewLink = async () => {
  if (!(await ask({ title: 'Neuen Link erzeugen?', text: 'Der bisherige Link gilt dann nicht mehr. ' + LINK_TEXT[app.link.kind].stop, ok: 'Neuer Link', danger: true }))) return;
  await request('POST', `${contestPath()}/link/${app.link.kind}`);
  await actions.showLink(app.link.kind);
};
actions.stopLink = async () => {
  if (!(await ask({ title: 'Zugang beenden?', text: LINK_TEXT[app.link.kind].stop, ok: 'Beenden', danger: true }))) return;
  await request('DELETE', `${contestPath()}/link/${app.link.kind}`);
  closeDialog('dlg-link');
  toast('Zugang beendet');
};
const visitorCode = async () => (app.contest.hasViewerPassword ? (await get(contestPath() + '/viewer-password').catch(() => ({}))).password : '');

// ── Kopieren und Löschen ──
actions.exportContest = async () => saveJson(await get(contestPath() + '/export'), `aeroscore-${fileSafe(current().name)}-${fileStamp()}.json`);
actions.duplicateContest = async () => {
  const name = await ask({ title: 'Wettbewerb duplizieren', text: 'Einstellungen und Teilnehmer werden übernommen, Wertungen nicht. Für Besucher wird ein neuer Code vergeben.', ok: 'Duplizieren', input: 'Kopie von ' + current().name });
  if (!name) return;
  const c = await request('POST', contestPath() + '/duplicate', { name });
  await loadContests();
  await enterContest(c.id, 'overview');
  toast('Wettbewerb dupliziert');
};
actions.deleteContest = async () => {
  const c = current();
  if (!(await ask({ title: `„${c.name}“ löschen?`, text: `${plural(c.participants.length, 'Teilnehmer', 'Teilnehmer')} und ${plural(c.entries.length, 'Eintrag', 'Einträge')} gehen endgültig verloren.`, ok: 'Löschen', danger: true }))) return;
  await request('DELETE', contestPath());
  app.csDirty = false;
  await go('home');
  await loadContests();
  render();
  toast('Wettbewerb gelöscht');
};
actions.discardOffline = async id => {
  if (!(await ask({ title: 'Wettbewerb verwerfen?', text: 'Er wurde noch nicht übertragen. Alle zugehörigen Eingaben gehen verloren.', ok: 'Verwerfen', danger: true }))) return;
  saveQueue(loadQueue().filter(op => op.contestId !== Number(id)));
  renderOffline();
  await loadContests();
  render();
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
  await showNew(c.id, 'overview', 'Wettbewerb angelegt');
};
async function showNew(id, page, text) {
  closeDialog('dlg-wizard');
  await loadContests();
  await enterContest(id, page);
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
  await showNew(c.id, 'overview', c.skipped ? `Importiert, ${plural(c.skipped, 'unbrauchbarer Datensatz', 'unbrauchbare Datensätze')} ausgelassen` : 'Wettbewerb importiert');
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

// ── Einstellungen des Wettbewerbs ──
// Das Formular wird beim Betreten der Seite gefüllt. Änderungen anderer Geräte überschreiben es nicht.
async function renderContestSettings() {
  if (app.editing?.id === app.contest.id) return;
  const c = app.contest;
  app.editing = c;
  app.csDirty = false;
  showBase('cs', { ...c, password: c.hasViewerPassword ? (await visitorCode()) ?? null : '' });
  seg('cs-status', Object.entries(STATUS_TEXT), c.status);
  renderDiscs('cs', c.settings, c.entries);
  $('cs-share').hidden = $('cs-delete').hidden = c.access !== 'owner';
  await renderRules('cs', c.settings);
  if (c.access === 'owner') await renderAccess();
}
for (const type of ['input', 'change', 'click']) {
  $('page-settings').addEventListener(type, e => {
    if (type === 'click' ? e.target.closest('#cs-rules [data-click]:not([data-click=previewSound])') : !e.target.closest('#cs-share')) app.csDirty = true;
  });
}
async function renderAccess() {
  const [access, users] = await Promise.all([get(contestPath() + '/access'), get('/users/list')]);
  const taken = [access.ownerId, ...access.sharedWith.map(u => u.id)];
  const free = users.filter(u => !taken.includes(u.id));
  $('cs-shared').innerHTML = access.sharedWith.map(u => `<div><span class="name grow">${esc(u.username)}</span>${iconBtn('x', 'Zugriff entziehen', 'revokeAccess', u.id)}</div>`).join('');
  $('cs-user').innerHTML = free.length ? options(free.map(u => [u.id, u.username])) : '<option value="">Keine weiteren Benutzer</option>';
  $('cs-user').disabled = !free.length;
}
actions.grantAccess = async () => {
  if (!$('cs-user').value) return;
  await request('POST', contestPath() + '/access', { userId: Number($('cs-user').value) });
  await renderAccess();
};
actions.revokeAccess = async uid => { await request('DELETE', `${contestPath()}/access/${uid}`); await renderAccess(); };
actions.saveContest = async () => {
  checkDiscs('cs');
  const body = {
    name: $('cs-name').value.trim() || app.editing.name, date: $('cs-date').value.trim(), location: $('cs-location').value.trim(),
    settings: readRules('cs'), clubRenames: ruleState.cs.renames, viewerPassword: readPassword('cs'),
  };
  // Nur mitschicken, wenn geändert: sonst überschreibt ein offenes Formular den Abschluss durch ein anderes Gerät.
  if (segValue('cs-status') !== app.editing.status) body.status = segValue('cs-status');
  const res = await mutate('PUT', contestPath(), body);
  app.editing = null;
  app.csDirty = false;
  await loadContests();
  await refresh();
  toast('Einstellungen gespeichert', false, res.logId);
};

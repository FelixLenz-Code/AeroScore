'use strict';
actions.printMenu = () => {
  if (!app.contest?.participants.length) throw new Error('Noch keine Teilnehmer');
  const item = (name, text, hint, action) => `<button class="option" data-click="menuPick" data-action="${action}">${icon(name)}<span><strong>${text}</strong><span class="hint">${hint}</span></span></button>`;
  $('menu-title').textContent = 'Drucken';
  $('menu-body').innerHTML = item('printer', 'Startliste', 'Mit Feld für die Unterschrift', 'printStartList') + item('pencil', 'Wertungsbögen', 'Zum Eintragen und Zusammenrechnen von Hand, falls die Technik ausfällt', 'printSheets')
    + item('tag', 'Aufkleber', 'Startnummer und Name für Modell und Sender', 'labels');
  openDialog('dlg-menu');
};
const people = { selected: null, editing: null, dragging: null };
seg('p-cat', CATEGORY, 'senior');
seg('p-type', PLANE, 'sail');

const clubOptions = (current = '') => {
  const clubs = [...new Set([...app.contest.settings.clubs, current].filter(Boolean))];
  return options([['', 'Kein Verein'], ...clubs.map(c => [c, c])], current);
};
const hasPlanes = () => Scoring.discs(app.contest.settings).includes('precision');
const personTags = p => (hasPlanes() ? `<span class="tag">${p.planeType === 'motor' ? 'Motor' : 'Segler'}</span>` : '')
  + (p.youth ? '<span class="tag">Jugend</span>' : '') + (p.club && app.contest.settings.clubsEnabled ? `<span class="tag">${esc(p.club)}</span>` : '')
  + (p.lost ? '<span class="tag bad">Ausgeschieden</span>' : '');

function renderParticipants() {
  const c = app.contest, sel = people.selected;
  $('p-form').hidden = !c;
  if (!c) { $('p-list').innerHTML = '<p class="empty" style="display:block">Kein Wettbewerb ausgewählt</p>'; $('p-bulk').innerHTML = ''; return; }
  if (people.dragging) return;
  const list = byNumber(c.participants), locked = c.entries.length > 0;
  $('p-club-field').hidden = !c.settings.clubsEnabled;
  $('p-club').innerHTML = clubOptions($('p-club').value);
  $('p-type-field').hidden = !hasPlanes();
  $('p-count').textContent = list.length ? plural(list.length, 'Teilnehmer', 'Teilnehmer') : 'Teilnehmerliste';
  $('p-shuffle').disabled = locked || list.length < 2;
  $('p-shuffle').title = locked ? 'Nicht mehr möglich, es gibt bereits Wertungen' : '';
  $('p-bulk').innerHTML = bulkButtons('P', sel, list.length);
  $('p-list').innerHTML = list.map(p => sel
    ? `<label class="selectable"><input type="checkbox" data-change="selectP" data-arg="${p.id}"${sel.has(p.id) ? ' checked' : ''}>${plate(p.number)}<span class="name grow">${esc(p.name)}</span>${personTags(p)}</label>`
    : `<div class="${p.lost ? 'is-lost ' : ''}${p._offline ? 'is-pending' : ''}" data-pid="${p.id}">
      ${locked ? '' : `<span class="grip" title="Ziehen, um die Reihenfolge zu ändern">${icon('grip-vertical')}</span>`}${plate(p.number)}
      <span class="name grow">${esc(p.name)}</span>${personTags(p)}
      <div class="acts">${iconBtn('pencil', 'Bearbeiten', 'editParticipant', p.id)}${iconBtn('trash-2', 'Löschen', 'deleteParticipant', p.id)}</div></div>`).join('')
    || '<p class="empty" style="display:block">Noch keine Teilnehmer</p>';
}
// Mehrfachauswahl für Teilnehmer (P) und Einträge (E)
function bulkButtons(kind, sel, count) {
  if (!count) return '';
  if (!sel) return `<button class="btn sm" data-click="bulkStart" data-arg="${kind}">Mehrere löschen</button>`;
  return `<button class="btn sm" data-click="bulkAll" data-arg="${kind}">${sel.size === count ? 'Keine' : 'Alle'} auswählen</button>
    <button class="btn sm danger" data-click="bulkDelete" data-arg="${kind}"${sel.size ? '' : ' disabled'}>${sel.size || ''} löschen</button>
    <button class="btn sm" data-click="bulkEnd" data-arg="${kind}">Fertig</button>`;
}
const bulk = {
  P: { state: people, list: () => app.contest.participants, path: 'participants', one: 'Teilnehmer', many: 'Teilnehmer', draw: () => renderParticipants() },
  E: { state: null, list: () => app.contest.entries, path: 'entries', one: 'Eintrag', many: 'Einträge', draw: () => renderEntryList() },
};
actions.bulkStart = k => { bulk[k].state.selected = new Set(); bulk[k].draw(); };
actions.bulkEnd = k => { bulk[k].state.selected = null; bulk[k].draw(); };
actions.bulkAll = k => {
  const { state, list, draw } = bulk[k], ids = list().map(x => x.id);
  state.selected = new Set(state.selected.size === ids.length ? [] : ids);
  draw();
};
const select = k => (id, el) => { bulk[k].state.selected[el.checked ? 'add' : 'delete'](Number(id)); bulk[k].draw(); };
actions.selectP = select('P');
actions.selectE = select('E');
actions.bulkDelete = async k => {
  const { state, path, one, many } = bulk[k], ids = [...state.selected];
  const text = k === 'P' && app.contest.entries.some(e => state.selected.has(e.pilotId)) ? 'Ihre Wertungen werden ebenfalls gelöscht.' : '';
  if (!(await ask({ title: `${plural(ids.length, one, many)} löschen?`, text, ok: 'Löschen', danger: true }))) return;
  try { for (const id of ids) await mutate('DELETE', `${contestPath()}/${path}/${id}`); } finally { state.selected = null; await refresh(); }
  toast(`${plural(ids.length, one, many)} gelöscht`);
};

const nextNumber = () => Math.max(0, ...app.contest.participants.map(p => p.number || 0)) + 1;
actions.addParticipant = async () => {
  const name = $('p-name').value.trim();
  if (!name) { $('p-name').focus(); throw new Error('Bitte einen Namen eingeben'); }
  if (app.contest.participants.some(p => p.name === name)) throw new Error('Diesen Namen gibt es schon');
  const number = nextNumber();
  await change('POST', contestPath() + '/participants', {
    name, number, youth: segValue('p-cat') === 'youth', planeType: hasPlanes() ? segValue('p-type') : 'sail', club: $('p-club-field').hidden ? '' : $('p-club').value,
  });
  $('p-name').value = '';
  $('p-name').focus();
  toast(`${name} hat Startnummer ${number}`);
};
actions.editParticipant = id => {
  const p = pilotOf(Number(id));
  people.editing = p.id;
  $('ep-name').value = p.name;
  $('ep-number').value = p.number || '';
  $('ep-lost').checked = p.lost;
  seg('ep-cat', CATEGORY, p.youth ? 'youth' : 'senior');
  seg('ep-type', PLANE, p.planeType);
  $('ep-type-field').hidden = !hasPlanes();
  $('ep-club-field').hidden = !app.contest.settings.clubsEnabled;
  $('ep-club').innerHTML = clubOptions(p.club);
  openDialog('dlg-participant');
};
actions.saveParticipant = async () => {
  const id = people.editing, name = $('ep-name').value.trim(), number = int('ep-number') || 0;
  if (!name) throw new Error('Bitte einen Namen eingeben');
  const others = app.contest.participants.filter(p => p.id !== id);
  if (others.some(p => p.name === name)) throw new Error('Diesen Namen gibt es schon');
  if (number && others.some(p => p.number === number)) throw new Error(`Startnummer ${number} ist schon vergeben`);
  await change('PUT', `${contestPath()}/participants/${id}`, {
    name, number, youth: segValue('ep-cat') === 'youth', planeType: segValue('ep-type'), lost: $('ep-lost').checked, club: $('ep-club').value,
  });
  closeDialog('dlg-participant');
  toast('Teilnehmer gespeichert');
};
actions.deleteParticipant = async id => {
  const p = pilotOf(Number(id)), n = app.contest.entries.filter(e => e.pilotId === p.id).length;
  if (!(await ask({ title: `${p.name} löschen?`, text: n ? `${plural(n, 'Wertung wird', 'Wertungen werden')} ebenfalls gelöscht. Ist nur das Modell verloren, markiere den Piloten stattdessen als ausgeschieden.` : '', ok: 'Löschen', danger: true }))) return;
  const res = await change('DELETE', `${contestPath()}/participants/${id}`);
  toast('Teilnehmer gelöscht', false, res.logId);
};

// ── Startnummern ──
const setNumbers = list => change('PUT', contestPath() + '/participants/numbers', { numbers: Object.fromEntries(list.map((p, i) => [p.id, i + 1])) });
actions.shuffle = async () => {
  const list = [...app.contest.participants];
  if (!(await ask({ title: 'Startnummern mischen?', text: 'Alle Startnummern werden neu ausgelost.', ok: 'Mischen' }))) return;
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  const res = await setNumbers(list);
  toast('Startnummern neu vergeben', false, res.logId);
};
// Ziehen mit Maus, Stift oder Finger
$('p-list').addEventListener('pointerdown', ev => {
  const grip = ev.target.closest('.grip');
  if (!grip) return;
  ev.preventDefault();
  const row = grip.closest('[data-pid]'), list = $('p-list');
  let target = null, after = false;
  people.dragging = true;
  row.classList.add('dragging');
  const clear = () => $$('.drop-before, .drop-after', list).forEach(r => r.classList.remove('drop-before', 'drop-after'));
  const move = e => {
    clear();
    target = document.elementFromPoint(e.clientX, e.clientY)?.closest('#p-list [data-pid]');
    if (!target || target === row) { target = null; return; }
    const box = target.getBoundingClientRect();
    after = e.clientY > box.top + box.height / 2;
    target.classList.add(after ? 'drop-after' : 'drop-before');
  };
  const end = e => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    people.dragging = null;
    const id = Number(row.dataset.pid), to = target && Number(target.dataset.pid);
    if (e.type === 'pointerup' && to) {
      const order = byNumber(app.contest.participants), [moved] = order.splice(order.findIndex(p => p.id === id), 1);
      order.splice(order.findIndex(p => p.id === to) + (after ? 1 : 0), 0, moved);
      setNumbers(order).catch(err => toast(err.message, true));
    }
    renderParticipants();
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
});

// ── Export und Import ──
actions.exportParticipants = () => {
  if (!app.contest?.participants.length) throw new Error('Noch keine Teilnehmer');
  saveJson({ contestName: app.contest.name, participants: byNumber(app.contest.participants) }, `teilnehmer-${fileSafe(app.contest.name)}-${fileStamp()}.json`);
};
function participantsFrom(data) {
  const list = Array.isArray(data) ? data : data?.participants || [], seen = new Set();
  return byNumber(list.filter(p => typeof p?.name === 'string' && p.name.trim())
    .map(p => ({ name: p.name.trim(), number: parseInt(p.number, 10) || 0, youth: !!p.youth, planeType: p.planeType === 'motor' ? 'motor' : 'sail', club: p.club || '' }))
    .filter(p => !seen.has(p.name) && seen.add(p.name)));
}
actions.importParticipants = async (_, el) => {
  const data = await readJsonFile(el);
  if (!data || !app.contest) return;
  const all = participantsFrom(data), list = all.filter(p => !app.contest.participants.some(x => x.name === p.name));
  if (!list.length) throw new Error(all.length ? 'Alle Teilnehmer sind schon vorhanden' : 'Keine Teilnehmer in der Datei');
  if (!(await ask({ title: `${plural(list.length, 'Teilnehmer', 'Teilnehmer')} importieren?`, text: all.length > list.length ? `${all.length - list.length} sind schon vorhanden und werden ausgelassen.` : '', ok: 'Importieren' }))) return;
  let number = nextNumber();
  try { for (const p of list) await mutate('POST', contestPath() + '/participants', { ...p, number: number++ }); } finally { await refresh(); }
  toast(`${plural(list.length, 'Teilnehmer', 'Teilnehmer')} importiert`);
};

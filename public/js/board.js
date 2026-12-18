'use strict';
// Rangliste, Vereinswertung, Startreihenfolge, Einzelergebnis.
const viewPeople = (view = app.view) => app.contest.participants.filter(p => view !== 'youth' || p.youth);
const ranked = view => Scoring.ranking(app.contest.settings, viewPeople(view), app.contest.entries);
const isTense = () => Scoring.isTense(app.contest.settings, app.contest.participants, app.contest.entries);

// Spalten je Disziplin; das Freundschaftsfliegen zerfällt in Flug und Rad.
const boardColumns = () => Scoring.discs(app.contest.settings).flatMap(d => (d === 'ff' ? ['ff', 'ff-wheel'] : [d]));
function cell(row, col) {
  const r = row.results.find(x => x.disc === (col === 'ff-wheel' ? 'ff' : col)), e = r.best;
  if (!r.runs) return null;
  if (!e) return { value: points(r.total), sub: `${r.runs} von ${r.rounds}` };
  if (col === 'ff') return { value: points(Scoring.ffFlightScore(e.ffLoopings, e.ffBalloonResult, e.ffTimeSecs)), sub: entryText(e) };
  if (col === 'ff-wheel') return Scoring.hasWheel(e) ? { value: signed(e.ffWheelResult * 10), sub: `Wert ${e.ffWheelResult}` } : null;
  if (col === 'gluecksrad') return { value: '× ' + factor(e.multiplier), sub: `auf ${points(e.baseScore)}` };
  return { value: points(r.total), sub: r.rounds > 1 || r.runs > 1 ? `${r.runs} von ${r.rounds}` : entryText(e) };
}
const COL_TITLE = { ...DISC_SHORT, gluecksrad: 'Glücksrad', 'ff-wheel': 'Rad' };
const rankText = r => (r.rank ? r.rank + (r.tie ? '=' : '') : '–');
const rowClass = r => (!r.rank ? '' : r.rank === 1 ? 'top3 first' : r.rank <= 3 ? 'top3' : '');
const nameTags = p => (p.youth && app.view !== 'youth' ? '<span class="tag">Jugend</span>' : '') + (p.lost ? '<span class="tag bad">Ausgeschieden</span>' : '');

function boardRow(r, cols) {
  const cells = cols.map(c => cell(r, c));
  return `<tr class="${rowClass(r)}" data-click="openPilot" data-arg="${r.pilot.id}" data-key="p${r.pilot.id}" data-rank="${r.rank}">
    <td class="rank">${rankText(r)}</td>
    <td class="l${r.pilot.lost ? ' is-lost' : ''}"><div class="who">${plate(r.pilot.number)}<div><span class="name">${esc(r.pilot.name)}</span> ${nameTags(r.pilot)}
      ${cols.length > 1 ? `<span class="sub mobile-sub">${cols.map((c, i) => (cells[i] ? `${COL_TITLE[c]} ${cells[i].value}` : '')).filter(Boolean).join(', ')}</span>` : ''}</div></div></td>
    ${cells.map(x => `<td class="col-part">${x ? `<span class="part">${x.value}</span><span class="sub">${esc(x.sub)}</span>` : '<span class="muted">–</span>'}</td>`).join('')}
    <td class="total">${points(r.total)}</td></tr>`;
}
const boardHead = cols => `<thead><tr><th class="l rank" scope="col">Rang</th><th class="l" scope="col">Pilot</th>${cols.map(c => `<th class="col-part" scope="col">${COL_TITLE[c]}</th>`).join('')}<th scope="col">Punkte</th></tr></thead>`;

function boardNote() {
  const c = app.contest, s = c.settings;
  if (c.status === 'finished') return '<div class="note ok">Endergebnis, der Wettbewerb ist abgeschlossen.</div>';
  if (c.status === 'archived') return '<div class="note">Dieser Wettbewerb ist archiviert.</div>';
  const open = viewPeople().filter(p => !p.lost && !Scoring.isPilotDone(s, c.entries, p.id)).length;
  if (!open || !c.entries.length) return '';
  const drop = Scoring.discs(s).some(d => Scoring.dropActive(s, d)) ? ' Der schlechteste Durchgang wird gestrichen, sobald ein Pilot alle geflogen hat.' : '';
  return `<div class="note">Zwischenstand, ${plural(open, 'Pilot fliegt', 'Piloten fliegen')} noch.${drop}</div>`;
}
const seenRanks = {};
// Zeilen, deren Rang sich geändert hat, kurz hervorheben.
function markMoves(root, store) {
  $$('[data-key]', root).forEach(tr => {
    const { key, rank } = tr.dataset, id = `${app.contest.id}${app.view}${key}`;
    if (store[id] && store[id] !== rank) tr.classList.add('moved');
    store[id] = rank;
  });
}
function renderBoard() {
  const c = app.contest, el = $('board');
  if (app.view === 'clubs' && !c?.settings.clubsEnabled) app.view = 'all';
  $('board-view').value = app.view;
  $('board-view').querySelector('[value=clubs]').hidden = !c?.settings.clubsEnabled;
  $('board-view').querySelector('[value=clubs]').disabled = !c?.settings.clubsEnabled;
  $('board-print').disabled = !c || !!c.veiled;
  $('board-beamer').disabled = !c;
  $('board-certs').hidden = app.user?.role !== 'user' || !c?.entries.length;
  $('order-card').hidden = !c || c.status !== 'active' || !c.participants.some(p => !p.lost);
  if (!c) {
    el.innerHTML = `<div class="empty">Kein Wettbewerb ausgewählt<br>${app.user ? '<button class="btn" data-click="go" data-arg="contests">Zu den Wettbewerben</button>' : '<a class="btn" href="/welcome">Zur Übersicht</a>'}</div>`;
    return;
  }
  if (!viewPeople().length) { el.innerHTML = `<p class="empty">${app.view === 'youth' ? 'Keine Teilnehmer in der Jugendwertung' : 'Noch keine Teilnehmer'}</p>`; return renderOrder(); }
  if (c.veiled) {
    el.innerHTML = '<div class="empty"><h2>Es bleibt spannend</h2><p>Die Rangliste wird nach dem letzten Flug aufgedeckt.</p></div>';
    return renderOrder();
  }
  const tense = isTense(), cols = boardColumns();
  const table = app.view === 'clubs' ? clubTable() : `<table class="board">${boardHead(cols)}<tbody>${ranked().map(r => boardRow(r, cols)).join('')}</tbody></table>`;
  el.innerHTML = (tense ? '<div class="note accent">Spannungsmodus: Die Rangliste wird nach dem letzten Flug aufgedeckt.</div>' : boardNote())
    + `<div class="board-wrap${tense ? ' veiled' : ''}"${tense ? ' aria-hidden="true" inert' : ''}>${table}</div>` + (c.shortNames ? '<p class="hint" style="margin-top:12px">Öffentliche Ansicht mit gekürzten Namen</p>' : '');
  markMoves(el, seenRanks);
  renderOrder();
}
function clubTable() {
  const s = app.contest.settings, ff = Scoring.discs(s).includes('ff');
  return `<table class="board"><thead><tr><th class="l rank">Rang</th><th class="l">Verein</th><th>Piloten</th>${ff ? '<th>Abzug</th>' : ''}<th>${s.clubAverage ? 'Mittelwert' : 'Punkte'}</th></tr></thead><tbody>
    ${clubRows().map(r => `<tr class="${rowClass(r)}" data-click="openClub" data-arg="${esc(r.name)}" data-key="c${esc(r.name)}" data-rank="${r.rank}"><td class="rank">${rankText(r)}</td>
      <td class="l"><span class="name">${esc(r.name || 'Ohne Verein')}</span></td><td>${r.members.length}</td>${ff ? `<td>${r.penalty ? signed(-r.penalty) : '–'}</td>` : ''}<td class="total">${points(r.score)}</td></tr>`).join('')}</tbody></table>`;
}
const clubRows = () => Scoring.clubRanking(app.contest.settings, app.contest.participants, app.contest.entries);
actions.setView = (_, el) => { app.view = el.value; renderBoard(); };

// ── Startreihenfolge ──
function startOrder() {
  const c = app.contest, s = c.settings, disc = Scoring.activeDisc(s, c.participants, c.entries), need = Scoring.rounds(s, disc);
  const list = byNumber(c.participants.filter(p => !p.lost)).map(p => ({
    pilot: p, done: Scoring.isDiscDone(s, c.entries, p.id, disc),
    runs: disc === 'ff-wheel' ? Number(Scoring.isDiscDone(s, c.entries, p.id, disc)) : c.entries.filter(e => e.pilotId === p.id && Scoring.discOf(e) === disc).length,
  }));
  // Durchgang für Durchgang: Wer weniger Flüge hat, kommt zuerst dran.
  const open = list.filter(x => !x.done).sort((a, b) => a.runs - b.runs);
  return { disc, need, rows: [...open.map((x, i) => ({ ...x, pos: i })), ...list.filter(x => x.done)] };
}
function orderRows() {
  const { need, rows } = startOrder();
  return rows.map(x => `<div class="${x.pos === 0 ? 'is-current' : ''}${x.done ? 'is-done' : ''}">${plate(x.pilot.number)}<span class="name grow">${esc(x.pilot.name)}</span>
    ${x.pos === 0 ? '<span class="tag warn">Jetzt dran</span>' : x.pos === 1 ? '<span class="tag">Danach</span>' : ''}<span class="muted num">${x.done ? 'fertig' : `${x.runs} von ${need}`}</span></div>`).join('');
}
function renderOrder() {
  if ($('order-card').hidden) return;
  $('order-card').querySelector('h2').textContent = `Startreihenfolge ${DISC[startOrder().disc]}`;
  $('order').innerHTML = orderRows();
}

// ── Einzelergebnis ──
let openPilotId = null;
actions.openPilot = id => {
  const row = ranked(app.view === 'clubs' ? 'all' : app.view).find(r => r.pilot.id === Number(id));
  if (!row) return;
  const p = row.pilot, s = app.contest.settings;
  openPilotId = p.id;
  $('pd-share').hidden = false;
  $('pd-number').hidden = !p.number;
  $('pd-number').textContent = p.number;
  $('pd-name').textContent = p.name;
  $('pd-tags').innerHTML = personTags(p);
  $('pd-body').innerHTML = `<div class="stats"><div><b>${rankText(row)}</b><span>Rang${app.view === 'youth' ? ' Jugend' : ''}</span></div><div><b>${points(row.total)}</b><span>Punkte</span></div></div>`
    + row.results.map(r => `<div class="section"><div class="row spread"><h3>${DISC[r.disc]}</h3><span class="hint">${r.runs} von ${plural(r.rounds, 'Durchgang', 'Durchgängen')}</span></div><div class="list">
      ${r.all.map((e, i) => `<div class="${e === r.dropped ? 'is-done' : ''}"><span class="muted num">${i + 1}.</span><span class="grow">${esc(entryText(e))}
        <span class="hint" style="display:block">${[e === r.dropped ? 'gestrichen' : '', r.disc === 'precision' ? `Zeit ${e.timePoints}, Abstand ${e.distPoints}` : '', r.disc === 'ff' && Scoring.hasWheel(e) ? `Rad ${e.ffWheelResult} × 10` : '', esc(e.ts)].filter(Boolean).join(' · ')}</span></span>
        <span class="pts">${points(e.total)}</span></div>`).join('') || '<p class="hint">Noch nicht geflogen</p>'}</div></div>`).join('');
  openDialog('dlg-pilot');
};
actions.openClub = name => {
  const r = clubRows().find(x => x.name === name);
  $('pd-number').hidden = true;
  openPilotId = null;
  $('pd-share').hidden = true;
  $('pd-name').textContent = r.name || 'Ohne Verein';
  $('pd-tags').innerHTML = '';
  $('pd-body').innerHTML = `<div class="stats"><div><b>${rankText(r)}</b><span>Rang</span></div><div><b>${points(r.score)}</b><span>${app.contest.settings.clubAverage ? 'Mittelwert' : 'Punkte'}</span></div></div>
    ${r.penalty ? `<p class="hint">Abzug für fehlende Piloten: ${r.penalty} Punkte</p>` : ''}<div class="list">${r.members.map(m => `<div><span class="name grow">${esc(m.name)}</span>${m.youth ? '<span class="tag">Jugend</span>' : ''}<span class="pts">${points(m.total)}</span></div>`).join('')}</div>`;
  openDialog('dlg-pilot');
};

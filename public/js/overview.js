'use strict';
// Übersicht eines Wettbewerbs: was gerade ansteht, alle Ausdrucke, alle Zugänge.
const bigButton = (name, title, hint, action, arg = '') => `<button class="option" data-click="${action}" data-arg="${esc(arg)}">${icon(name)}<span><strong>${title}</strong><span class="hint">${hint}</span></span></button>`;

function renderOverview() {
  const c = app.contest;
  $('overview').innerHTML = `<div class="page-head"><h1>Übersicht</h1><p class="muted">${esc([dateText(c.date), c.location].filter(Boolean).join(' · '))}</p></div>
    <div class="over-cols"><div>${phaseCard(c)}<div class="card"><h2>Drucken</h2><div class="options two">${printOptions(c)}</div></div></div>
    <div><div class="card"><h2>Zugänge</h2>${accessCard(c)}</div><div class="card"><div class="card-head"><h2>Letzte Änderungen</h2><button class="btn sm" data-click="contestLog">Alle anzeigen</button></div><div class="list" id="over-log">${app.overLog?.cid === c.id ? app.overLog.html : ''}</div></div></div></div>`;
  return Promise.all([fillCode(c), fillLog(c)]);
}

// ── Vor, während und nach dem Wettbewerb ──
function phaseCard(c) {
  if (c.status === 'finished') {
    const top = ranked('all').filter(r => r.rank <= 3).slice(0, 3);
    return `<div class="card"><h2>Abgeschlossen</h2><div class="list" style="margin-bottom:16px">${top.map(r => `<div><span class="rank-big">${r.rank}.</span><span class="name grow">${esc(r.pilot.name)}</span><span class="pts">${points(r.total)}</span></div>`).join('')}</div>
      <div class="row"><button class="btn primary" data-click="openBeamer">${icon('maximize')}Siegerehrung starten</button><button class="btn" data-click="certificates">${icon('award')}Urkunden</button><button class="btn" data-click="reopen">Wieder öffnen</button></div></div>`;
  }
  if (c.status === 'archived') return `<div class="card"><h2>Archiviert</h2><p class="hint">Besucher sehen diesen Wettbewerb nicht mehr in der Liste.</p><div class="row" style="margin-top:16px"><button class="btn" data-click="go" data-arg="leaderboard">Rangliste ansehen</button><button class="btn" data-click="reopen">Wieder öffnen</button></div></div>`;
  const pilots = c.participants.filter(p => !p.lost);
  if (!c.entries.length) {
    const step = (done, title, hint, button, action, arg = '') => `<div class="step-row${done ? ' done' : ''}"><span class="step-mark">${done ? icon('check') : ''}</span><span class="grow"><strong>${title}</strong><span class="hint">${hint}</span></span><button class="btn sm${!done && action === 'go' && arg === 'participants' ? ' primary' : ''}" data-click="${action}" data-arg="${arg}">${button}</button></div>`;
    return `<div class="card"><h2>Vorbereiten</h2><div class="steps-list">
      ${step(pilots.length > 0, 'Teilnehmer eintragen', pilots.length ? `${plural(pilots.length, 'Teilnehmer', 'Teilnehmer')}, Startnummern auslosen oder ziehen` : 'Einzeln oder aus einer Datei', pilots.length ? 'Bearbeiten' : 'Eintragen', 'go', 'participants')}
      ${step(false, 'Regeln prüfen', Scoring.discs(c.settings).map(d => DISC[d]).join(', '), 'Ansehen', 'go', 'settings')}
      ${step(false, 'Ausdrucken', 'Startliste, Aufkleber und Wertungsbögen für den Notfall', 'Startliste', 'printStartList')}
      ${step(false, 'Aushängen', 'QR-Code, mit dem Besucher die Rangliste öffnen', 'Aushang', 'printPoster')}
      ${step(false, 'Helfer einladen', 'Werten per Handy, ohne Konto', 'Einladen', 'showLink', 'helper')}</div>
      <button class="btn block${pilots.length ? ' primary' : ''}" data-click="go" data-arg="entry"${pilots.length ? '' : ' disabled'}>Erste Wertung eintragen</button></div>`;
  }
  const { disc, rows } = startOrder(), [now, next] = rows.filter(r => !r.done);
  const bars = Scoring.discs(c.settings).flatMap(d => (d === 'ff' ? ['ff', 'ff-wheel'] : [d])).map(d => {
    const n = pilots.filter(p => Scoring.isDiscDone(c.settings, c.entries, p.id, d)).length;
    return `<div class="progress"><span>${DISC[d]}</span><span class="muted num">${n} von ${pilots.length} fertig</span><progress max="${pilots.length || 1}" value="${n}"></progress></div>`;
  }).join('');
  return `<div class="card"><h2>Läuft: ${DISC[disc]}</h2>${nowStrip(now, next)}${bars}
    <div class="row" style="margin-top:16px"><button class="btn primary" data-click="go" data-arg="entry">Wertung eintragen</button><button class="btn" data-click="go" data-arg="leaderboard">Rangliste</button><button class="btn" data-click="openBeamer">${icon('maximize')}Vollbild</button></div></div>`;
}
const nowStrip = (now, next) => (now ? `<div class="now"><div class="is-current"><span class="hint">Jetzt dran</span><div class="who">${plate(now.pilot.number)}<b>${esc(now.pilot.name)}</b></div></div>
  ${next ? `<div><span class="hint">Danach</span><div class="who">${plate(next.pilot.number)}<b>${esc(next.pilot.name)}</b></div></div>` : ''}</div>` : '');

const printOptions = c => [
  ['printer', 'Startliste', 'Mit Feld für die Unterschrift', 'printStartList'], ['tag', 'Aufkleber', 'Startnummer und Name', 'labels'],
  ['pencil', 'Wertungsbögen', 'Werten und rechnen von Hand', 'printSheets'], ['qr-code', 'QR-Aushang', 'Rangliste für Besucher', 'printPoster'],
  ['printer', 'Rangliste', c.entries.length ? 'Gesamtwertung, aktueller Stand' : 'Sobald es Wertungen gibt', 'printRanks'], ['award', 'Urkunden', c.entries.length ? 'Gesamt, Jugend oder Vereine' : 'Sobald es Wertungen gibt', 'certificates'],
].map(x => (!c.entries.length && ['printRanks', 'certificates'].includes(x[3]) ? bigButton(...x).replace('<button', '<button disabled') : bigButton(...x))).join('');
actions.printRanks = () => { app.view = 'all'; return printRanking(); };

const accessCard = c => `<div class="access"><h3>Besucher</h3><p>${c.hasViewerPassword ? `Code <b class="code" id="over-code">${esc(app.overCode?.cid === c.id ? app.overCode.code : '')}</b>` : 'Öffentlich, Namen werden gekürzt'}</p><div class="row"><button class="btn sm" data-click="printPoster">Aushang drucken</button><button class="btn sm" data-click="copyVisitorLink">Link kopieren</button></div></div>
  <div class="access"><h3>Helfer</h3><p class="hint">Werten per QR-Code, ohne Konto</p><div class="row"><button class="btn sm" data-click="showLink" data-arg="helper">Einladen</button></div></div>
  <div class="access"><h3>Beamer</h3><p class="hint">Rangliste, Startreihenfolge und Siegerehrung</p><div class="row"><button class="btn sm" data-click="openBeamer">Hier starten</button><button class="btn sm" data-click="showLink" data-arg="beamer">Anderen Rechner verbinden</button></div></div>`;
async function fillCode(c) {
  if (!c.hasViewerPassword) return;
  const code = await visitorCode();
  app.overCode = { cid: c.id, code: code || '' };
  if ($('over-code')) $('over-code').textContent = code || 'zurzeit nicht abrufbar';
}
async function fillLog(c) {
  const log = await get(`/contests/${c.id}/log`).catch(() => null);
  if (!log || app.contest?.id !== c.id) return;
  app.logContest = c;
  app.overLog = { cid: c.id, html: log.slice(0, 4).map(r => logRow(r, false)).join('') };
  if ($('over-log')) $('over-log').innerHTML = app.overLog.html;
}

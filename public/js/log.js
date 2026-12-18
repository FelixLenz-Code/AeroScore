'use strict';
// Änderungsprotokoll: je Wettbewerb mit Rückgängig, für den Administrator die Systemvorgänge.
const LOG_TEXT = {
  'contest.add': 'Wettbewerb angelegt', 'contest.edit': 'Wettbewerb geändert', 'contest.delete': 'Wettbewerb gelöscht', 'participant.add': 'Teilnehmer hinzugefügt', 'participant.edit': 'Teilnehmer geändert',
  'participant.delete': 'Teilnehmer gelöscht', numbers: 'Startnummern geändert', 'entry.add': 'Wertung eingetragen', 'entry.edit': 'Wertung geändert', 'entry.delete': 'Wertung gelöscht', undo: 'Rückgängig gemacht',
  'access.add': 'Zugriff gegeben', 'access.delete': 'Zugriff entzogen', 'helper.on': 'Helferzugang', 'helper.off': 'Helferzugang', 'beamer.on': 'Beamer-Zugang', 'beamer.off': 'Beamer-Zugang', 'user.add': 'Benutzer angelegt', 'user.edit': 'Benutzer geändert', 'user.password': 'Passwort geändert', 'user.delete': 'Benutzer gelöscht',
  config: 'Einstellungen gespeichert', 'backup.download': 'Backup heruntergeladen', 'backup.restore': 'Backup eingespielt', reset: 'Alle Wettbewerbe gelöscht',
};
const FIELD_TEXT = {
  name: 'Name', number: 'Startnummer', youth: 'Jugend', planeType: 'Flugzeugtyp', lost: 'Ausgeschieden', club: 'Verein', date: 'Datum', location: 'Ort', status: 'Status', disciplines: 'Disziplinen', wTime: 'Punkte für die Zeit', wDist: 'Punkte für den Abstand',
  limitMotor: 'Zeitlimit Motor', limitSail: 'Zeitlimit Segler', maxDist: 'Größter Abstand', distStep: 'Schrittweite', rounds: 'Durchgänge Präzision', dropWorst: 'Streichergebnis Präzision', limboRounds: 'Durchgänge Limbo', limboLevels: 'Limbo-Höhen',
  dropWorstLimbo: 'Streichergebnis Limbo', ballonRounds: 'Durchgänge Ballon', ballonAttempts: 'Versuche Ballon', ballonMaxPts: 'Punkte Ballon', dropWorstBallon: 'Streichergebnis Ballon', tensionMode: 'Spannungsmodus', fanfareStyle: 'Musik',
  clubsEnabled: 'Vereinswertung', clubs: 'Vereine', clubAverage: 'Vereinsergebnis als Mittelwert', ffMinTeamSize: 'Mindestzahl Piloten', ffMissingPilotPenalty: 'Abzug je fehlendem Piloten',
};
const VALUE_TEXT = { ...STATUS_TEXT, motor: 'Motor', sail: 'Segler', true: 'ja', false: 'nein' };
const logValue = v => (v === null || v === '' ? 'leer' : typeof v === 'object' ? '' : VALUE_TEXT[v] || String(v));
const logField = (k, a, b) => `${FIELD_TEXT[k] || k}${typeof (b ?? a) === 'object' ? ' geändert' : `: ${logValue(a)} → ${logValue(b)}`}`;

function logLines(rec) {
  const d = rec.changes, lines = rec.note ? [rec.note] : [];
  if (!d) return lines;
  const nameOf = id => { const x = d.participants.find(p => p.id === id); return (x && (x.before || x.after).name) || app.logContest.participants.find(p => p.id === id)?.name || 'Gelöschter Teilnehmer'; };
  if (rec.action === 'numbers' || d.participants.length > 3) lines.push(plural(d.participants.length, 'Teilnehmer', 'Teilnehmer'));
  else for (const { before: a, after: b } of d.participants) {
    if (a && b) lines.push(`${b.name}: ${Object.keys(b).filter(k => JSON.stringify(a[k]) !== JSON.stringify(b[k])).map(k => logField(k, a[k], b[k])).join(', ')}`);
    else lines.push((a || b).name);
  }
  if (d.entries.length > 3) lines.push(plural(d.entries.length, 'Wertung', 'Wertungen'));
  else for (const { before: a, after: b } of d.entries) {
    const who = a && b && a.pilotId !== b.pilotId ? `${nameOf(a.pilotId)} → ${nameOf(b.pilotId)}` : nameOf((b || a).pilotId);
    const show = e => entryText(e) + (Scoring.hasWheel(e) ? `, Rad ${e.ffWheelResult}` : '');
    const text = a && b ? (show(a) === show(b) ? show(b) : `${show(a)} → ${show(b)}`) : show(a || b);
    lines.push(`${who}, ${DISC[Scoring.discOf(b || a)]}: ${text}`);
  }
  for (const part of [d.meta, d.settings]) if (part) for (const k of Object.keys(part.after)) lines.push(logField(k, part.before[k], part.after[k]));
  return lines;
}
const logRow = (rec, undo) => {
  let lines;
  try { lines = logLines(rec); } catch { lines = ['Einzelheiten nicht lesbar']; } // etwa aus einem fremden Backup
  return `<div><span class="grow"><span class="name">${esc(LOG_TEXT[rec.action] || rec.action)}</span>${lines.map(l => `<span style="display:block">${esc(l)}</span>`).join('')}
    <span class="hint" style="display:block">${new Date(rec.t).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'medium' })}, ${esc(rec.user)}</span></span>
    ${undo && rec.canUndo ? `<button class="btn sm" data-click="undoLog" data-arg="${rec.id}">Rückgängig</button>` : ''}</div>`;
};
actions.contestLog = async () => {
  const { id } = app.contest;
  const [log, contest] = await Promise.all([get(`/contests/${id}/log`), get('/contests/' + id)]);
  app.logContest = contest;
  app.logRecords = log;
  $('log-title').textContent = `Änderungsprotokoll ${contest.name}`;
  $('log-list').innerHTML = log.map(r => logRow(r, true)).join('') || '<p class="empty">Noch keine Vorgänge</p>';
  openDialog('dlg-log');
};
actions.undoLog = async id => {
  const cid = app.logContest.id, rec = app.logRecords.find(r => r.id === id);
  if (!(await ask({ title: 'Wirklich rückgängig machen?', text: [LOG_TEXT[rec.action], ...logLines(rec)].join('\n'), ok: 'Rückgängig machen', danger: true }))) return;
  await request('POST', `/contests/${cid}/log/${id}/undo`);
  await loadContests();
  await refresh();
  await actions.contestLog();
  toast('Rückgängig gemacht');
};
async function renderSystemLog() {
  $('system-log').innerHTML = (await get('/log')).map(r => logRow(r, false)).join('') || '<p class="empty">Noch keine Vorgänge</p>';
}

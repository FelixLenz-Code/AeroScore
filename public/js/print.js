'use strict';
// Druckansichten (auch „Als PDF speichern“) und das Ergebnisbild zum Teilen.
const PRINT_CSS = `
  * { box-sizing: border-box; margin: 0; padding: 0; }
  @page { size: A4 portrait; margin: 16mm; }
  body { font: 400 10.5pt/1.4 'Barlow', Arial, sans-serif; color: #14181c; }
  h1 { font-size: 20pt; line-height: 1.2; font-weight: 600; }
  h2 { font-size: 13pt; font-weight: 600; margin: 8mm 0 2mm; }
  .meta { color: #47505a; margin: 1mm 0 6mm; }
  table { width: 100%; border-collapse: collapse; }
  th { text-align: right; font-weight: 500; font-size: 9pt; color: #47505a; border-bottom: 1.5pt solid #14181c; padding: 1.5mm 2mm; }
  td { text-align: right; border-bottom: .5pt solid #c3c9cf; padding: 1.8mm 2mm; font-variant-numeric: tabular-nums; }
  tr { break-inside: avoid; }
  .l { text-align: left; }
  .name { font-weight: 600; }
  .rank, .total { font-weight: 600; font-size: 12pt; }
  small { display: block; color: #59636d; font-size: 8pt; }
  .nr { display: inline-block; min-width: 9mm; text-align: center; border: 1pt solid #59636d; border-radius: 1mm; padding: 0 1.5mm; font-weight: 600; }
  .lost { text-decoration: line-through; color: #59636d; }
  footer { margin-top: 6mm; font-size: 8pt; color: #59636d; }
  section { break-inside: avoid; }`;

// Fenster sofort öffnen, sonst greift der Popup-Blocker. Der Inhalt darf danach nachgeladen werden.
async function printDoc(title, build, css = '') {
  const w = window.open('', '_blank');
  if (!w) throw new Error('Der Browser blockiert das Druckfenster. Bitte Popups für diese Seite erlauben.');
  let body;
  try { body = await build(); } catch (e) { w.close(); throw e; }
  w.document.write(`<!DOCTYPE html><html lang="de"><head><meta charset="UTF-8"><title>${esc(title)}</title>
    <link rel="stylesheet" href="${location.origin}/fonts/fonts.css"><style>${PRINT_CSS}${css}</style></head><body>${body}</body></html>`);
  w.document.close();
  await Promise.all([...w.document.querySelectorAll('link')].map(l => l.sheet || new Promise(r => { l.onload = l.onerror = r; })));
  await Promise.all([...w.document.images].map(i => i.decode().catch(() => {})));
  await w.document.fonts.ready;
  w.focus();
  w.print();
}
const printHead = sub => {
  const c = app.contest;
  return `<h1>${esc(c.name)}</h1><p class="meta">${esc([sub, dateText(c.date), c.location].filter(Boolean).join(' · '))}</p>`;
};
const nr = n => (n ? `<span class="nr">${n}</span>` : '');

actions.printBoard = () => (app.view === 'clubs' ? printClubs() : printRanking());
function printRanking() {
  const c = app.contest, cols = boardColumns(), clubs = c.settings.clubsEnabled;
  const title = app.view === 'youth' ? 'Jugendwertung' : 'Gesamtwertung';
  return printDoc(`${title} ${c.name}`, () => `${printHead(title)}<table><thead><tr><th class="l">Rang</th><th class="l">Nr.</th><th class="l">Pilot</th>${clubs ? '<th class="l">Verein</th>' : ''}${cols.map(x => `<th>${COL_TITLE[x]}</th>`).join('')}<th>Punkte</th></tr></thead><tbody>
    ${ranked().map(r => `<tr><td class="l rank">${rankText(r)}</td><td class="l">${nr(r.pilot.number)}</td><td class="l name${r.pilot.lost ? ' lost' : ''}">${esc(r.pilot.name)}${r.pilot.youth ? '<small>Jugend</small>' : ''}</td>
      ${clubs ? `<td class="l">${esc(r.pilot.club)}</td>` : ''}${cols.map(x => { const v = cell(r, x); return `<td>${v ? `${v.value}<small>${esc(v.sub)}</small>` : '–'}</td>`; }).join('')}<td class="total">${points(r.total)}</td></tr>`).join('')}
    </tbody></table>${printFoot()}`);
}
const printFoot = () => `<footer>${app.contest.status === 'active' ? 'Zwischenstand' : 'Endergebnis'} vom ${today()} · AeroScore</footer>`;
function printClubs() {
  const c = app.contest, label = c.settings.clubAverage ? 'Mittelwert' : 'Punkte';
  return printDoc(`Vereinswertung ${c.name}`, () => {
    const rows = clubRows();
    return `${printHead('Vereinswertung')}<table><thead><tr><th class="l">Rang</th><th class="l">Verein</th><th>Piloten</th><th>Abzug</th><th>${label}</th></tr></thead><tbody>
      ${rows.map(r => `<tr><td class="l rank">${rankText(r)}</td><td class="l name">${esc(r.name || 'Ohne Verein')}</td><td>${r.members.length}</td><td>${r.penalty ? signed(-r.penalty) : '–'}</td><td class="total">${points(r.score)}</td></tr>`).join('')}</tbody></table>
      ${rows.map(r => `<section><h2>${esc(r.name || 'Ohne Verein')}</h2><table><tbody>${r.members.map(m => `<tr><td class="l">${esc(m.name)}${m.youth ? ' (Jugend)' : ''}</td><td>${points(m.total)}</td></tr>`).join('')}</tbody></table></section>`).join('')}${printFoot()}`;
  });
}
actions.printStartList = () => {
  const c = app.contest;
  if (!c?.participants.length) throw new Error('Noch keine Teilnehmer');
  const planes = hasPlanes(), clubs = c.settings.clubsEnabled, discs = Scoring.discs(c.settings);
  return printDoc(`Startliste ${c.name}`, () => `${printHead('Startliste')}<p class="meta">${discs.map(d => DISC[d]).join(', ')}</p><table><thead><tr><th class="l">Nr.</th><th class="l">Name</th><th class="l">Wertung</th>${planes ? '<th class="l">Typ</th>' : ''}${clubs ? '<th class="l">Verein</th>' : ''}<th class="l" style="width:45mm">Unterschrift</th></tr></thead><tbody>
    ${byNumber(c.participants).map(p => `<tr><td class="l">${nr(p.number)}</td><td class="l name${p.lost ? ' lost' : ''}">${esc(p.name)}</td><td class="l">${p.youth ? 'Jugend' : 'Senior'}</td>${planes ? `<td class="l">${p.planeType === 'motor' ? 'Motor' : 'Segler'}</td>` : ''}${clubs ? `<td class="l">${esc(p.club)}</td>` : ''}<td></td></tr>`).join('')}
    </tbody></table><footer>${plural(c.participants.length, 'Teilnehmer', 'Teilnehmer')}, Stand ${today()} · AeroScore</footer>`);
};

// ── QR-Aushang ──
const POSTER_CSS = `.poster { text-align: center; padding-top: 10mm; } .logo { max-height: 28mm; max-width: 80mm; margin-bottom: 10mm; } .poster h1 { font-size: 36pt; overflow-wrap: anywhere; } .when { font-size: 16pt; color: #47505a; margin-top: 3mm; }
     .qr { width: 100mm; height: 100mm; margin: 14mm 0 8mm; } .call { font-size: 20pt; font-weight: 600; } .url { font-size: 14pt; color: #47505a; } .pw { display: inline-block; margin-top: 8mm; font-size: 16pt; border: 1.5pt solid #14181c; border-radius: 2mm; padding: 3mm 8mm; } .pw b { font-weight: 600; margin-left: 4mm; overflow-wrap: anywhere; }`;
const visitorUrl = (c, key) => `${app.config.baseUrl || location.origin}/#leaderboard/${c.id}${key ? '/' + encodeURIComponent(key) : ''}`;
async function qrImage(text, size) {
  const box = document.createElement('div');
  new QRCode(box, { text, width: size, height: size, correctLevel: QRCode.CorrectLevel.M });
  return box.querySelector('canvas').toDataURL('image/png');
}
actions.printPoster = () => {
  const c = app.contest;
  return printDoc(`Aushang ${c.name}`, async () => {
    const pw = c.hasViewerPassword ? await get(`/contests/${c.id}/viewer-password`) : null, qr = await qrImage(visitorUrl(c, pw?.password), 640);
    return `<div class="poster">${app.config.hasLogo ? `<img class="logo" src="${location.origin}/api/config/logo" alt="">` : ''}
      <h1>${esc(c.name)}</h1><p class="when">${esc([dateText(c.date), c.location].filter(Boolean).join(', '))}</p>
      <img class="qr" src="${qr}" alt="QR-Code"><p class="call">Rangliste live auf dem Handy</p><p class="url">${esc((app.config.baseUrl || location.origin).replace(/^https?:\/\//, ''))}</p>
      ${pw?.password ? `<p class="pw">Code <b>${esc(pw.password)}</b></p>` : ''}</div>`;
  }, POSTER_CSS);
};

// ── Wertungsbögen ──
// Alles, um einen Wettbewerb ohne Strom zu Ende zu bringen: Bögen zum Eintragen, Punktetabellen, Rechenblätter.
const box = n => '<td class="box"></td>'.repeat(n);
const heads = (list, cls = 'c') => list.map(t => `<th class="${cls}">${t}</th>`).join('');
const pilotCells = p => `<td class="l">${nr(p.number)}</td><td class="l name">${esc(p.name)}${p.youth ? ' <small class="tagj">Jugend</small>' : ''}${p.lost ? ' <small class="tagj">ausgeschieden</small>' : ''}</td>`;
const sheet = (title, how, body) => `<div class="sheet">${printHead(title)}<div class="how">${how}</div>${body}</div>`;
const legend = (title, rows) => `<table class="legend"><thead><tr><th class="l">${title}</th><th>Punkte</th></tr></thead><tbody>${rows.map(([k, v]) => `<tr><td class="l">${k}</td><td>${v}</td></tr>`).join('')}</tbody></table>`;

const SHEET_FIELDS = { precision: ['Zeit', 'Abstand', 'Punkte'], limbo: ['Höhe', 'Punkte'], ballon: ['Versuch', 'Punkte'], gluecksrad: ['Faktor'], ff: ['Loopings richtig', 'Ballon', 'Zeit', 'Rad'] };
const BALLOON_CODE = { hit1: 'T1', hit2: 'T2', hit3: 'T3', miss: '0', landed1: 'L1', landed2: 'L2' };

function disciplineSheet(s, d, pilots) {
  const how = {
    precision: `Zeit in Minuten und Sekunden, Abstand in Zentimetern. Optimum Motor ${clock(s.limitMotor)}, Segler ${clock(s.limitSail)}. Außenlandung oder Absturz: 0 Punkte eintragen.`,
    limbo: 'Niedrigste geschaffte Höhe in Zentimetern. Keine geschafft: 0.', ballon: `Getroffen beim wievielten Versuch (1 bis ${s.ballonAttempts}). Kein Treffer: 0.`,
    gluecksrad: 'Erst drehen, wenn der Pilot alle anderen Disziplinen geflogen hat.',
    ff: 'Loopings: wie viele der vier richtig waren. Ballon: T1, T2, T3 = Treffer im 1., 2., 3. Anflug, 0 = kein Treffer, L1, L2 = gelandet nach dem 1., 2. Anflug. Das Rad drehen alle erst, wenn jeder geflogen ist.',
  }[d];
  const n = Scoring.rounds(s, d), f = SHEET_FIELDS[d], type = d === 'precision', rounds = Array.from({ length: n }, (_, i) => i + 1);
  return sheet(DISC[d], how, `<table><thead>
    ${n > 1 ? `<tr><th colspan="${type ? 3 : 2}"></th>${rounds.map(r => `<th colspan="${f.length}" class="c">${r}. Durchgang</th>`).join('')}</tr>` : ''}
    <tr><th class="l nrc">Nr.</th><th class="l">Pilot</th>${type ? '<th class="l">Typ</th>' : ''}${rounds.map(() => heads(f)).join('')}</tr></thead><tbody>
    ${pilots.map(p => `<tr>${pilotCells(p)}${type ? `<td class="l">${p.planeType === 'motor' ? 'Motor' : 'Segler'}</td>` : ''}${box(n * f.length)}</tr>`).join('')}
    </tbody></table><p class="sign">Punktrichter</p>`);
}

// Aufeinanderfolgende Messwerte mit gleicher Punktzahl zu einer Zeile zusammenfassen.
function ranges(max, step, fn) {
  const out = [];
  for (let v = 0; v <= max; v += step) {
    const p = fn(v), last = out[out.length - 1];
    if (last && last.p === p) last.to = v; else out.push({ from: v, to: v, p });
  }
  return out;
}
function pointTables(s, pilots) {
  const discs = Scoring.discs(s), parts = [], span = (r, unit) => (r.from === r.to ? r.from : `${r.from} bis ${r.to}`) + unit;
  if (discs.includes('precision')) {
    const types = PLANE.filter(([t]) => pilots.some(p => p.planeType === t));
    for (const [type, label] of types) {
      const limit = type === 'motor' ? s.limitMotor : s.limitSail, list = ranges(limit, 1, d => Scoring.timePoints(s, limit + d, type));
      parts.push(legend(`${label}: Sekunden neben ${clock(limit)}`, [...list.map(r => [span(r, ' s'), r.p]), ['mehr', 0]].filter((r, i, l) => !(r[0] === 'mehr' && l[i - 1][1] === 0))));
    }
    const list = ranges(s.maxDist, 1, cm => Scoring.distPoints(s, cm));
    parts.push(legend('Abstand', [...list.map(r => [span(r, ' cm'), r.p]), ...(list.at(-1).p ? [['mehr', 0]] : [])]));
  }
  if (discs.includes('limbo')) parts.push(legend('Limbo, niedrigste Höhe', [...[...s.limboLevels].sort((a, b) => b.height - a.height).map(l => [`${l.height} cm`, Scoring.limboPoints(s, l.height)]), ['keine', 0]]));
  if (discs.includes('ballon')) parts.push(legend('Ballonstechen', [...Array.from({ length: s.ballonAttempts }, (_, i) => [`${i + 1}. Versuch`, Scoring.ballonPoints(s, i + 1)]), ['kein Treffer', 0]]));
  if (!parts.length) return '';
  return sheet('Punktetabellen', discs.includes('precision') ? 'Präzision: Zeitpunkte und Abstandspunkte eines Durchgangs zusammenzählen. Zu früh und zu spät zählen gleich.' : '', `<div class="tables">${parts.join('')}</div>`);
}

function sumSheet(s, pilots) {
  const discs = Scoring.discs(s).filter(d => d !== 'gluecksrad'), wheel = Scoring.discs(s).includes('gluecksrad'), youth = pilots.some(p => p.youth);
  const drops = discs.filter(d => Scoring.dropActive(s, d)), several = discs.length > 1 || wheel;
  const steps = [
    'Punkte aus den Wertungsbögen übertragen.',
    ...(drops.length ? [`Bei ${drops.map(d => DISC[d]).join(' und ')} den schlechtesten Durchgang durchstreichen, aber nur bei Piloten, die alle Durchgänge geflogen haben.`] : []),
    'Durchgänge je Disziplin zur Summe addieren.',
    ...(wheel ? ['Summen aller Disziplinen addieren, dann mit dem Glücksrad-Faktor malnehmen und auf ganze Punkte runden (ab ,5 aufwärts).'] : several ? ['Summen aller Disziplinen addieren.'] : []),
    'Bei gleicher Punktzahl gilt derselbe Rang, der nächste wird übersprungen (1, 1, 3).',
  ];
  const group = d => { const n = Scoring.rounds(s, d); return { d, cols: n > 1 ? [...Array.from({ length: n }, (_, i) => `${i + 1}.`), 'Summe'] : ['Punkte'] }; };
  const groups = discs.map(group), tail = [...(wheel ? ['Zusammen', '× Faktor', '= Gesamt'] : several ? ['Gesamt'] : []), 'Rang', ...(youth ? ['Rang Jugend'] : [])];
  return sheet('Zusammenrechnen', `<ol>${steps.map(t => `<li>${t}</li>`).join('')}</ol>`, `<table class="calc"><thead>
    <tr><th colspan="2"></th>${groups.map(g => `<th colspan="${g.cols.length}" class="c">${DISC_SHORT[g.d]}</th>`).join('')}<th colspan="${tail.length}"></th></tr>
    <tr><th class="l nrc">Nr.</th><th class="l">Pilot</th>${groups.map(g => heads(g.cols)).join('')}${heads(tail)}</tr></thead><tbody>
    ${pilots.map(p => `<tr>${pilotCells(p)}${groups.map(g => box(g.cols.length - 1) + '<td class="box strong"></td>').join('')}${box(tail.length)}</tr>`).join('')}</tbody></table>`);
}

// Freundschaftsfliegen: 400 Punkte Vorgabe, jede Flugsekunde kostet, das Rad wird addiert und nicht multipliziert.
function ffSumSheet(pilots) {
  const youth = pilots.some(p => p.youth), ex = { ffLoopings: 3, ffBalloonResult: 'hit2', ffTimeSecs: 95, ffWheelResult: 7 };
  const total = Scoring.ffFlightScore(ex.ffLoopings, ex.ffBalloonResult, ex.ffTimeSecs) + ex.ffWheelResult * 10;
  const how = `<ol><li>Loopings und Ballon mit den Tabellen unten in Punkte umrechnen, Vorzeichen beachten.</li><li>Flugzeit in Sekunden umrechnen (Minuten × 60 + Sekunden) und abziehen.</li>
    <li>Flug = 400 + Loopings + Ballon − Sekunden. Das Ergebnis kann auch unter 0 liegen.</li><li>Den gedrehten Wert mit 10 malnehmen und dazuzählen. Er multipliziert nicht das Ergebnis.</li><li>Bei gleicher Punktzahl gilt derselbe Rang, der nächste wird übersprungen (1, 1, 3).</li></ol>
    <p><b>Beispiel:</b> 3 Loopings richtig, Treffer im 2. Anflug, 1:35 Minuten, Rad 7: 400 ${signed(Scoring.ffLoopPoints(3)).replace('+', '+ ')} + ${Scoring.FF_BALLOON.hit2} − 95 + 70 = <b>${total}</b></p>`;
  return sheet('Zusammenrechnen', how, `<div class="tables two">${legend('Loopings richtig', [4, 3, 2, 1, 0].map(n => [n, signed(Scoring.ffLoopPoints(n))]))}
    ${legend('Ballon', Object.entries(FF_BALLOON_TEXT).map(([k, t]) => [`${BALLOON_CODE[k]}, ${t}`, signed(Scoring.FF_BALLOON[k])]))}</div>
    <table class="calc"><thead><tr><th class="l nrc">Nr.</th><th class="l">Pilot</th>${heads(['Vorgabe', 'Loopings ±', 'Ballon ±', 'Sekunden −', '= Flug', 'Rad × 10 +', '= Gesamt', 'Rang', ...(youth ? ['Rang Jugend'] : [])])}</tr></thead><tbody>
    ${pilots.map(p => `<tr>${pilotCells(p)}<td class="box given">400</td>${box(3)}<td class="box strong"></td>${box(1)}<td class="box strong"></td>${box(youth ? 2 : 1)}</tr>`).join('')}</tbody></table>`);
}

function clubSheet(s, pilots) {
  const ff = Scoring.discs(s).includes('ff'), names = [...new Set([...s.clubs, ...pilots.map(p => p.club)].filter(Boolean))];
  if (!names.length) return '';
  const min = s.ffMinTeamSize, pen = s.ffMissingPilotPenalty, avg = s.clubAverage;
  const how = `<ol><li>Gesamtpunkte der Piloten vom Blatt „Zusammenrechnen“ übertragen und addieren. Ausgeschiedene zählen nicht mit: Punkte weglassen und bei der Anzahl nicht mitzählen.</li>
    ${avg ? '<li>Mittelwert = Summe geteilt durch Anzahl der Piloten, auf eine Stelle nach dem Komma.</li>' : '<li>Die Summe ist das Vereinsergebnis.</li>'}
    ${ff ? `<li>Hat ein Verein weniger als ${plural(min, 'Pilot', 'Piloten')}, für jeden fehlenden ${pen} Punkte vom Mittelwert abziehen.</li>` : ''}<li>Piloten ohne Verein kommen in der Vereinswertung nicht vor.</li></ol>`;
  const cols = ['Summe', ...(avg ? ['÷ Anzahl', '= Mittelwert'] : []), ...(ff ? [`Fehlende × ${pen} −`, '= Ergebnis'] : []), 'Rang'];
  return sheet('Vereinswertung', how, names.map(name => {
    const list = pilots.filter(p => p.club === name && !p.lost);
    return `<section class="clubcalc"><h2>${esc(name)}</h2><div class="clubrow"><table><thead><tr><th class="l nrc">Nr.</th><th class="l">Pilot</th><th class="c">Gesamt</th></tr></thead><tbody>
      ${list.map(p => `<tr>${pilotCells(p)}${box(1)}</tr>`).join('') || `<tr><td class="l" colspan="2">Keine Piloten</td>${box(1)}</tr>`}</tbody></table>
      <table class="calc"><thead><tr>${heads(cols)}</tr></thead><tbody><tr>${box(cols.length)}</tr></tbody></table></div></section>`;
  }).join(''));
}

actions.printSheets = () => {
  const c = app.contest, s = c.settings, all = byNumber(c.participants), flying = all.filter(p => !p.lost), discs = Scoring.discs(s), ff = discs.includes('ff');
  return printDoc(`Wertungsbögen ${c.name}`, () => [...discs.map(d => disciplineSheet(s, d, flying)), ff ? '' : pointTables(s, flying), ff ? ffSumSheet(all) : sumSheet(s, all), s.clubsEnabled ? clubSheet(s, all) : ''].join(''), `
    @page { size: A4 landscape; margin: 12mm; } .sheet { break-after: page; } .sheet:last-child { break-after: auto; } .meta { margin-bottom: 3mm; } .how { margin-bottom: 4mm; } ol { padding-left: 5mm; } .how p { margin-top: 1.5mm; }
    .c { text-align: center; } .nrc { width: 14mm; } td { height: 9mm; } td.box, th.c { border: .75pt solid #59636d; } td.box { min-width: 11mm; } td.strong { border-width: 1.5pt; border-color: #14181c; } .given { text-align: center; color: #47505a; }
    .name { max-width: 60mm; overflow-wrap: anywhere; } .tagj { display: inline; } th { vertical-align: bottom; } .sign { margin-top: 14mm; width: 70mm; border-top: .75pt solid #14181c; padding-top: 1mm; font-size: 9pt; }
    .tables { columns: 5; column-gap: 8mm; } .tables.two { columns: auto; display: flex; gap: 12mm; margin-bottom: 5mm; } .legend { margin-bottom: 5mm; } .tables.two .legend { width: auto; min-width: 60mm; } .legend td { height: auto; padding: .4mm 2mm; font-size: 9pt; } .legend th { padding: 1mm 2mm; } .legend thead { break-after: avoid; }
    .clubcalc { break-inside: avoid; } .clubcalc h2 { margin: 5mm 0 1mm; } .clubrow { display: flex; gap: 8mm; align-items: flex-end; } .clubrow > table:first-child { flex: 1; } .clubrow > .calc { flex: 1.3; } .clubrow .calc td { height: 12mm; }`);
};

// ── Aufkleber ──
// [Breite, Höhe, Spalten, Reihen, Abstand seitlich] in mm. Die Ränder ergeben sich, weil Bögen mittig gestanzt sind.
const LABELS = {
  '70x36': [70, 36, 3, 8], '70x37': [70, 37, 3, 8], '70x42.3': [70, 42.3, 3, 7], '63.5x38.1': [63.5, 38.1, 3, 7, 2.5], '63.5x33.9': [63.5, 33.9, 3, 8, 2.5],
  '99.1x38.1': [99.1, 38.1, 2, 7, 2.5], '97x42.3': [97, 42.3, 2, 6], '105x37': [105, 37, 2, 8], '105x57': [105, 57, 2, 5], '105x74': [105, 74, 2, 4], '52.5x29.7': [52.5, 29.7, 4, 10],
};
const LABEL_FIELDS = [['w', 'Breite (mm)'], ['h', 'Höhe (mm)'], ['cols', 'Spalten'], ['rows', 'Reihen'], ['gx', 'Abstand seitlich (mm)'], ['gy', 'Abstand darunter (mm)']];
const LABEL_CSS = `.page { position: relative; width: 210mm; height: 296.9mm; overflow: hidden; background: #fff; color: #14181c; font-family: 'Barlow', Arial, sans-serif; break-after: page; } .page:last-child { break-after: auto; }
  .lab { position: absolute; overflow: hidden; } .frame { outline: .25mm solid #8d969f; outline-offset: -.12mm; } .in { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; text-align: center; box-sizing: border-box; }
  .num { font-family: 'Barlow Condensed', Arial, sans-serif; font-weight: 700; line-height: 1; flex: none; } .txt { font-weight: 600; line-height: 1.15; } .cl { font-weight: 400; color: #47505a; margin-top: .6mm; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }`;
const savedLabels = () => { try { return JSON.parse(localStorage.getItem('labels')) || {}; } catch { return {}; } };
const signedMm = id => { const n = parseFloat($(id).value.replace(',', '.').replace('−', '-')); return Number.isFinite(n) ? Math.max(-20, Math.min(20, n)) : 0; };

actions.labels = async () => {
  const o = savedLabels(), own = { w: 70, h: 36, cols: 3, rows: 8, gx: 0, gy: 0, ...o.own };
  const size = ([w, h, c, r]) => `${factor(w)} × ${factor(h)} mm, ${c * r} je Bogen`;
  $('lb-format').innerHTML = options([...Object.entries(LABELS).map(([k, v]) => [k, size(v)]), ['custom', 'Eigene Maße']], o.format || '70x36');
  $('lb-own').innerHTML = LABEL_FIELDS.map(([k, t]) => `<label class="field"><span>${t}</span><input type="text" inputmode="decimal" id="lb-${k}" value="${factor(own[k])}" data-input="labelPreview"></label>`).join('');
  $('lb-copies').value = o.copies || 1;
  $('lb-start').value = 1;
  $('lb-dx').value = factor(o.dx || 0);
  $('lb-dy').value = factor(o.dy || 0);
  $('lb-frame').checked = false;
  $('lb-club').checked = !!o.club;
  $('lb-club-row').hidden = !app.contest.settings.clubsEnabled;
  openDialog('dlg-labels');
  await Promise.all([document.fonts.load("600 40px 'Barlow'"), document.fonts.load("700 40px 'Barlow Condensed'")]);
  actions.labelPreview();
};
function labelLayout() {
  let l;
  if ($('lb-format').value === 'custom') {
    l = {};
    for (const [k, t] of LABEL_FIELDS) {
      l[k] = decimal('lb-' + k);
      if (l[k] === null || (!['gx', 'gy'].includes(k) && l[k] < 1)) throw new Error(`Bitte einen gültigen Wert eingeben: ${t}`);
    }
    l.cols = Math.floor(l.cols);
    l.rows = Math.floor(l.rows);
  } else {
    const [w, h, cols, rows, gx = 0] = LABELS[$('lb-format').value];
    l = { w, h, cols, rows, gx, gy: 0 };
  }
  const width = l.cols * l.w + (l.cols - 1) * l.gx, height = l.rows * l.h + (l.rows - 1) * l.gy;
  if (width > 210.1 || height > 297.1) throw new Error(`So passt es nicht auf A4: Die Aufkleber brauchen ${factor(Math.round(width))} × ${factor(Math.round(height))} mm`);
  return { ...l, x: (210 - width) / 2 + signedMm('lb-dx'), y: (297 - height) / 2 + signedMm('lb-dy') };
}
// Größte Schrift, mit der der Name in eine oder zwei Zeilen passt. Maße in mm.
function fitName(name, width, height) {
  const g = document.createElement('canvas').getContext('2d');
  g.font = "600 100px 'Barlow'";
  const words = name.split(/\s+/), splits = [[name], ...words.slice(1).map((_, i) => [words.slice(0, i + 1).join(' '), words.slice(i + 1).join(' ')])];
  return splits.map(lines => ({ lines, size: Math.min(width / Math.max(...lines.map(t => g.measureText(t).width / 100)), height / (lines.length * 1.15)) })).sort((a, b) => b.size - a.size)[0];
}
function labelHtml(p, l, clubs) {
  // Innen Platz lassen: Drucker erreichen den Blattrand nicht, und kleine Verschiebungen fallen nicht auf.
  const pad = Math.min(5, l.w * 0.12, l.h * 0.12), iw = l.w - 2 * pad, ih = l.h - 2 * pad, side = l.w / l.h > 1.3, num = String(p.number || '');
  const club = clubs && p.club ? Math.min(3.6, ih * 0.12) : 0, nw = side ? iw * 0.34 : iw, nh = side ? ih : ih * 0.55;
  const numSize = num ? Math.min(nh, nw / (num.length * 0.46)) : 0;
  const tw = side && num ? iw - nw - 3 : iw, th = (side || !num ? ih * 0.75 : ih - nh) - club * 1.8;
  const fit = fitName(p.name, tw, th), size = Math.min(fit.size * 0.98, ih * (side ? 0.34 : 0.18));
  return `<div class="in" style="padding:${pad.toFixed(2)}mm;flex-direction:${side ? 'row' : 'column'}">
    ${num ? `<div class="num" style="font-size:${numSize.toFixed(2)}mm;${side ? `width:${nw.toFixed(2)}mm` : ''}">${num}</div>` : ''}
    <div class="txt" style="${side && num ? `text-align:left;margin-left:3mm;width:${tw.toFixed(2)}mm` : ''}"><div style="font-size:${size.toFixed(2)}mm;white-space:nowrap">${fit.lines.map(esc).join('<br>')}</div>
    ${club ? `<div class="cl" style="font-size:${club.toFixed(2)}mm">${esc(p.club)}</div>` : ''}</div></div>`;
}
// Vorschau und Druck benutzen dieselben Seiten, sie können also nicht voneinander abweichen.
function labelPages(preview) {
  const l = labelLayout(), per = l.cols * l.rows, copies = Math.min(20, Math.max(1, int('lb-copies') || 1)), skip = Math.max(0, (int('lb-start') || 1) - 1);
  if (skip >= per) throw new Error(`Ein Bogen hat nur ${per} Aufkleber`);
  const clubs = $('lb-club').checked && app.contest.settings.clubsEnabled, frame = preview || $('lb-frame').checked;
  const list = [...Array(skip).fill(null), ...byNumber(app.contest.participants.filter(p => !p.lost)).flatMap(p => Array(copies).fill(p))];
  if (!list.some(Boolean)) throw new Error('Keine Teilnehmer am Start');
  const pages = Array.from({ length: Math.ceil(list.length / per) }, (_, i) => Array.from({ length: per }, (_, k) => {
    const p = list[i * per + k];
    if (!p && !preview) return '';
    return `<div class="lab${frame ? ' frame' : ''}" style="left:${(l.x + (k % l.cols) * (l.w + l.gx)).toFixed(2)}mm;top:${(l.y + Math.floor(k / l.cols) * (l.h + l.gy)).toFixed(2)}mm;width:${l.w}mm;height:${l.h}mm">${p ? labelHtml(p, l, clubs) : ''}</div>`;
  }).join('')).map(html => `<div class="page">${html}</div>`);
  return { pages, count: list.length - skip, layout: l, copies };
}
let labelPage = 0;
actions.labelFlip = step => { labelPage += Number(step); actions.labelPreview('flip'); };
actions.labelPreview = how => {
  if (how !== 'flip') labelPage = 0;
  $('lb-own').hidden = $('lb-format').value !== 'custom';
  const box = $('lb-preview'), root = box.shadowRoot || box.attachShadow({ mode: 'open' });
  try {
    const { pages, count } = labelPages(true), scale = box.clientWidth / (210 * 96 / 25.4);
    root.innerHTML = `<style>${LABEL_CSS} .page { position: absolute; transform: scale(${scale.toFixed(4)}); transform-origin: 0 0; }</style>${pages[labelPage]}`;
    box.style.height = `${box.clientWidth * 297 / 210}px`;
    $('lb-info').textContent = `${plural(count, 'Aufkleber', 'Aufkleber')} auf ${plural(pages.length, 'Bogen', 'Bögen')}${pages.length > 1 ? `, zu sehen ist Bogen ${labelPage + 1}` : ''}`;
    $('lb-flip').hidden = pages.length < 2;
    $('lb-prev').disabled = labelPage === 0;
    $('lb-next').disabled = labelPage === pages.length - 1;
    $('lb-print').disabled = false;
  } catch (e) {
    root.innerHTML = '';
    box.style.height = '120px';
    $('lb-info').textContent = e.message;
    $('lb-flip').hidden = true;
    $('lb-print').disabled = true;
  }
};
actions.printLabels = async () => {
  const { pages, layout: { x, y, ...own }, copies } = labelPages(false), format = $('lb-format').value;
  localStorage.setItem('labels', JSON.stringify({ format, copies, club: $('lb-club').checked, dx: signedMm('lb-dx'), dy: signedMm('lb-dy'), own: format === 'custom' ? own : savedLabels().own }));
  await printDoc(`Aufkleber ${app.contest.name}`, () => pages.join(''), `@page { margin: 0; } ${LABEL_CSS}`);
};

// ── Urkunden ──
actions.certView = (_, el) => { app.view = el.value; actions.certificates(); };
actions.certificates = () => {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem('certs')) || {}; } catch { /* dann eben leer */ }
  $('cert-view').innerHTML = options([['all', 'Gesamtwertung'], ['youth', 'Jugendwertung'], ...(app.contest.settings.clubsEnabled ? [['clubs', 'Vereinswertung']] : [])], app.view);
  $('cert-info').textContent = `${isOpen() ? 'Achtung, der Wettbewerb läuft noch, das ist ein Zwischenstand.' : ''}`;
  seg('cert-who', [['3', 'Plätze 1 bis 3'], ['all', app.view === 'clubs' ? 'Alle Vereine' : 'Alle Teilnehmer']], '3');
  $('cert-sign1').value = saved.sign1 ?? 'Wettbewerbsleitung';
  $('cert-sign2').value = saved.sign2 ?? '1. Vorsitz';
  openDialog('dlg-certs');
};
actions.printCerts = async () => {
  const c = app.contest, clubs = app.view === 'clubs', all = segValue('cert-who') === 'all';
  const signs = [$('cert-sign1').value.trim(), $('cert-sign2').value.trim()];
  localStorage.setItem('certs', JSON.stringify({ sign1: signs[0], sign2: signs[1] }));
  const rows = (clubs ? clubRows().filter(r => r.name).map(r => ({ name: r.name, rank: r.rank, total: r.score })) : ranked().map(r => ({ name: r.pilot.name, rank: r.rank, total: r.total, club: c.settings.clubsEnabled ? r.pilot.club : '' })))
    .filter(r => all || r.rank <= 3);
  if (!rows.length) throw new Error('Keine Ergebnisse für Urkunden');
  const kind = { all: 'der Gesamtwertung', youth: 'der Jugendwertung', clubs: 'der Vereinswertung' }[app.view];
  const when = [dateText(c.date), c.location].filter(Boolean).join(', ');
  await printDoc(`Urkunden ${c.name}`, () => rows.map(r => `<div class="cert"><div class="bar"></div>${app.config.hasLogo ? `<img src="${location.origin}/api/config/logo" alt="">` : ''}
    <p class="kind">Urkunde</p><p class="event">${esc(c.name)}</p><p class="when">${esc(when)}</p>
    <p class="who">${esc(r.name)}</p>${r.club ? `<p class="club">${esc(r.club)}</p>` : ''}
    <p class="place">${r.rank}. Platz</p><p class="in">in ${kind} mit ${points(r.total)} ${r.total === 1 ? 'Punkt' : 'Punkten'}</p>
    <div class="signs">${signs.filter(Boolean).map(s => `<span>${esc(s)}</span>`).join('')}</div></div>`).join(''), `
    @page { margin: 0; } .cert { height: 296mm; padding: 34mm 24mm 30mm; display: flex; flex-direction: column; align-items: center; text-align: center; position: relative; break-after: page; break-inside: avoid; overflow: hidden; }
    .cert:last-child { break-after: auto; } .bar { position: absolute; inset: 0 0 auto; height: 8mm; background: #c2410c; print-color-adjust: exact; -webkit-print-color-adjust: exact; }
    .cert img { max-height: 30mm; max-width: 80mm; margin-bottom: 10mm; } .kind { font-size: 46pt; font-weight: 600; line-height: 1.1; } .event { font-size: 20pt; margin-top: 8mm; overflow-wrap: anywhere; } .when, .club, .in { font-size: 14pt; color: #47505a; margin-top: 2mm; }
    .who { font-size: 38pt; font-weight: 600; line-height: 1.15; margin-top: auto; overflow-wrap: anywhere; } .place { font: 700 64pt/1.1 'Barlow Condensed', Arial, sans-serif; color: #c2410c; margin-top: 12mm; print-color-adjust: exact; -webkit-print-color-adjust: exact; }
    .signs { margin-top: auto; width: 100%; display: flex; gap: 20mm; justify-content: center; } .signs span { flex: 1; max-width: 70mm; border-top: 1pt solid #14181c; padding-top: 2mm; font-size: 11pt; }`);
  closeDialog('dlg-certs');
};

// ── Ergebnisbild ──
async function pilotImage(id) {
  const row = ranked(app.view === 'youth' ? 'youth' : 'all').find(r => r.pilot.id === id), c = app.contest, p = row.pilot;
  const W = 1080, H = 1080, pad = 80, cv = document.createElement('canvas');
  await Promise.all(["600 40px 'Barlow'", "400 40px 'Barlow'", "700 40px 'Barlow Condensed'"].map(f => document.fonts.load(f)));
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  const text = (t, x, y, font, color = '#14181c', align = 'left', max = W - 2 * pad) => { g.font = font; g.fillStyle = color; g.textAlign = align; g.fillText(t, x, y, max); };
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H);
  g.fillStyle = '#c2410c'; g.fillRect(0, 0, W, 16);
  text(c.name, pad, 120, "600 44px 'Barlow'");
  text([dateText(c.date), c.location].filter(Boolean).join(', '), pad, 168, "400 32px 'Barlow'", '#59636d');
  g.lineWidth = 5; g.strokeStyle = '#14181c';
  let x = pad;
  if (p.number) {
    g.font = "700 64px 'Barlow Condensed'";
    const w = Math.max(110, g.measureText(p.number).width + 44);
    g.strokeRect(pad, 262, w, 84);
    text(String(p.number), pad + w / 2, 326, "700 64px 'Barlow Condensed'", '#14181c', 'center');
    x += w + 32;
  }
  text(p.name, x, 328, "600 72px 'Barlow'", '#14181c', 'left', W - pad - x);
  text(`${rankText(row)}. Platz`.replace('=.', '.'), pad, 540, "700 150px 'Barlow Condensed'", '#c2410c', 'left', 560);
  text(points(row.total), W - pad, 540, "700 150px 'Barlow Condensed'", '#14181c', 'right', 360);
  text('Punkte', W - pad, 590, "400 32px 'Barlow'", '#59636d', 'right');
  const cols = boardColumns();
  g.fillStyle = '#14181c'; g.fillRect(pad, 640, W - 2 * pad, 3);
  cols.forEach((col, i) => {
    const y = 712 + i * 80, v = cell(row, col);
    text(COL_TITLE[col], pad, y, "400 38px 'Barlow'");
    text(v ? v.value : '–', W - pad, y, "700 48px 'Barlow Condensed'", '#14181c', 'right');
    g.fillStyle = '#d5d9dd'; g.fillRect(pad, y + 24, W - 2 * pad, 2);
  });
  text('AeroScore', pad, H - 48, "400 28px 'Barlow'", '#59636d');
  const blob = await new Promise(r => cv.toBlob(r, 'image/png'));
  return new File([blob], `${fileSafe(c.name)}-${fileSafe(p.name)}.png`, { type: 'image/png' });
}
actions.sharePilot = async () => {
  const file = await pilotImage(openPilotId);
  if (navigator.canShare?.({ files: [file] })) {
    try { return await navigator.share({ files: [file] }); } catch (e) { if (e.name === 'AbortError') return; }
  }
  saveFile(file, file.name);
};

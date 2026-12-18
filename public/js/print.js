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
const visitorUrl = (c, key) => `${app.config.baseUrl || location.origin}/#leaderboard/${c.id}${key ? '/' + encodeURIComponent(key) : ''}`;
async function qrImage(text, size) {
  const box = document.createElement('div');
  new QRCode(box, { text, width: size, height: size, correctLevel: QRCode.CorrectLevel.M });
  return box.querySelector('canvas').toDataURL('image/png');
}
actions.printPoster = id => {
  const c = listed(id);
  return printDoc(`Aushang ${c.name}`, async () => {
    const pw = c.hasViewerPassword ? await get(`/contests/${c.id}/viewer-password`) : null, qr = await qrImage(visitorUrl(c, pw?.password), 640);
    return `<div class="poster">${app.config.hasLogo ? `<img class="logo" src="${location.origin}/api/config/logo" alt="">` : ''}
      <h1>${esc(c.name)}</h1><p class="when">${esc([dateText(c.date), c.location].filter(Boolean).join(', '))}</p>
      <img class="qr" src="${qr}" alt="QR-Code"><p class="call">Rangliste live auf dem Handy</p><p class="url">${esc((app.config.baseUrl || location.origin).replace(/^https?:\/\//, ''))}/welcome</p>
      ${pw?.password ? `<p class="pw">Passwort <b>${esc(pw.password)}</b></p>` : ''}</div>`;
  }, `.poster { text-align: center; padding-top: 10mm; } .logo { max-height: 28mm; max-width: 80mm; margin-bottom: 10mm; } .poster h1 { font-size: 36pt; overflow-wrap: anywhere; } .when { font-size: 16pt; color: #47505a; margin-top: 3mm; }
     .qr { width: 100mm; height: 100mm; margin: 14mm 0 8mm; } .call { font-size: 20pt; font-weight: 600; } .url { font-size: 14pt; color: #47505a; } .pw { display: inline-block; margin-top: 8mm; font-size: 16pt; border: 1.5pt solid #14181c; border-radius: 2mm; padding: 3mm 8mm; } .pw b { font-weight: 600; margin-left: 4mm; overflow-wrap: anywhere; }`);
};

// ── Urkunden ──
actions.certificates = () => {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem('certs')) || {}; } catch { /* dann eben leer */ }
  const kind = { all: 'Gesamtwertung', youth: 'Jugendwertung', clubs: 'Vereinswertung' }[app.view];
  $('cert-info').textContent = `${kind}${isOpen() ? '. Achtung, der Wettbewerb läuft noch, das ist ein Zwischenstand.' : ''}`;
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

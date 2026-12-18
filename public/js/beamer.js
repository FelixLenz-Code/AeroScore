'use strict';
// Vollbildansicht für den Beamer mit Siegerehrung, dazu die Musik.
const beamer = { on: false, ranks: {}, timer: null, muted: false, podium: false };

const BUILTIN = [['victory-chime', 'Siegesglocke'], ['winner-game-sound', 'Spielgewinn'], ['goodresult', 'Gutes Ergebnis'], ['chiptune', 'Chiptune']];
async function fillSounds(id, current, withDefault = false) {
  const custom = app.user ? await get('/sounds').catch(() => []) : [];
  $(id).innerHTML = options([...(withDefault ? [['', 'Wie in den Einstellungen']] : []), ...BUILTIN, ...custom.map(s => ['custom:' + s.filename, s.filename.replace(/\.\w+$/, '').replace(/_/g, ' ')])], current);
}
const player = new Audio();
const canOgg = !!player.canPlayType('audio/ogg; codecs=vorbis');
function soundUrl(style) {
  if (style.startsWith('custom:')) return '/api/sounds/' + encodeURIComponent(style.slice(7));
  // Ältere Safari-Versionen spielen kein OGG, dort springt die MP3-Datei ein.
  return style === 'chiptune' || !canOgg ? '/fanfare-chiptune.mp3' : `/fanfare-${style}.ogg`;
}
async function playSound(style) {
  player.src = soundUrl(style);
  player.volume = 0.5;
  player.muted = beamer.muted;
  await player.play();
}
actions.previewSound = id => {
  if (!player.paused) return player.pause();
  return playSound($(id).value || app.config.fanfareStyle).catch(() => { throw new Error('Die Datei lässt sich nicht abspielen'); });
};

actions.openBeamer = async () => {
  beamer.on = true;
  beamer.ranks = {};
  // Ein Klick erlaubt dem Browser später, die Fanfare ohne weiteren Klick abzuspielen.
  player.muted = true;
  player.src = soundUrl(app.contest.settings.fanfareStyle || app.config.fanfareStyle || 'victory-chime');
  player.play().then(() => { if (player.muted && !beamer.podium) player.pause(); }).catch(() => {});
  document.body.style.overflow = 'hidden';
  keepAwake('beamer', true);
  $('beamer').hidden = false;
  beamer.timer = setInterval(() => { const t = $('beamer-time'); if (t) t.textContent = beamerTime(); }, 1000);
  renderBeamer();
  if (app.contest.status === 'finished') showPodium();
  const full = document.documentElement.requestFullscreen?.().catch(() => {});
  // Der QR-Code enthält das Besucherpasswort, damit es niemand abtippen muss.
  if (app.contest.access !== 'visitor' && app.contest.hasViewerPassword) {
    beamer.key = (await get(contestPath() + '/viewer-password').catch(() => ({}))).password;
    paintQr();
  }
  await full;
};
actions.closeBeamer = () => {
  if (!beamer.on) return;
  beamer.on = beamer.podium = false;
  beamer.key = null;
  keepAwake('beamer', false);
  clearInterval(beamer.timer);
  player.pause();
  document.body.style.overflow = '';
  $('beamer').hidden = true;
  $('beamer').innerHTML = '';
  if (document.fullscreenElement) document.exitFullscreen();
};
// Escape beendet nur das Browser-Vollbild, die Ansicht soll mit verschwinden.
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) actions.closeBeamer(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') actions.closeBeamer(); });
actions.beamerMute = () => { beamer.muted = !beamer.muted; player.muted = beamer.muted; paintMute(); };
const paintMute = () => { const b = $('beamer-mute'); if (b) { b.innerHTML = icon(beamer.muted ? 'volume-x' : 'volume-2'); b.setAttribute('aria-label', beamer.muted ? 'Ton einschalten' : 'Ton ausschalten'); } };
const beamerTime = () => new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });

function paintQr() {
  if (!$('beamer-qr')) return;
  $('beamer-qr').innerHTML = '';
  new QRCode($('beamer-qr'), { text: visitorUrl(app.contest, beamer.key), width: 88, height: 88, correctLevel: QRCode.CorrectLevel.M });
}
function renderBeamer() {
  if (!beamer.on) return;
  const c = app.contest;
  if (!c) return actions.closeBeamer();
  const el = $('beamer'), clubs = app.view === 'clubs', tense = c.veiled || isTense(), cols = boardColumns();
  const title = { all: 'Gesamtwertung', youth: 'Jugendwertung', clubs: 'Vereinswertung' }[app.view];
  // Kopf nur einmal aufbauen, sonst flackern QR-Code und Uhr bei jeder Wertung.
  if (!$('beamer-main') || el.dataset.contest !== String(c.id)) {
    el.dataset.contest = c.id;
    el.innerHTML = `<header><div class="grow"><h1 id="beamer-name"></h1><p class="muted" id="beamer-title"></p></div>
      <div class="qr"><span>Rangliste<br>auf dem Handy</span><div class="qr-code" id="beamer-qr"></div></div><div class="time" id="beamer-time">${beamerTime()}</div>
      <button class="btn only" id="beamer-mute" data-click="beamerMute"></button><button class="btn only" data-click="closeBeamer" aria-label="Vollbild schließen">${icon('x')}</button></header><main id="beamer-main"></main>`;
    paintQr();
    paintMute();
  }
  $('beamer-name').textContent = c.name;
  $('beamer-title').textContent = c.status === 'finished' ? `${title}, Endergebnis` : title;

  const order = c.status === 'active' && c.participants.some(p => !p.lost);
  let head, rows;
  if (clubs) {
    const box = document.createElement('div');
    box.innerHTML = clubTable();
    head = box.querySelector('thead').outerHTML;
    rows = [...box.querySelectorAll('tbody tr')].map(r => r.outerHTML);
  } else {
    head = boardHead(cols);
    rows = ranked().map(r => boardRow(r, cols));
  }
  if (c.veiled) rows = [];
  // Spaltenbreiten stehen fest, weil Kopf und laufende Liste zwei Tabellen sind.
  const widths = `<colgroup><col style="width:8%"><col>${(clubs ? [...head.matchAll(/<th/g)].slice(3) : cols).map(() => `<col class="col-part" style="width:${order ? 12 : 13}%">`).join('')}<col style="width:12%"></colgroup>`;
  $('beamer-main').innerHTML = `<section class="pane pane-board"><div class="${tense ? 'veiled' : ''} pane grow"><table class="board">${widths}${head}<tbody>${rows.slice(0, 3).join('')}</tbody></table>
      <div class="scroll"><table class="board">${widths}<tbody>${rows.slice(3).join('')}</tbody></table></div></div>
      ${tense ? '<div class="veil"><b>Es bleibt spannend</b>Die Rangliste wird nach dem letzten Flug aufgedeckt.</div>' : ''}</section>
    ${order ? `<section class="pane pane-order"><h2>Startreihenfolge ${DISC[startOrder().disc]}</h2><div class="scroll list order">${orderRows()}</div></section>` : ''}`;
  markMoves($('beamer-main'), beamer.ranks);
  $$('[data-click=openPilot], [data-click=openClub]', $('beamer-main')).forEach(tr => tr.removeAttribute('data-click'));
  autoScroll($('beamer-main').querySelector('.pane-board .scroll'));
}
// Passt die Liste nicht auf die Leinwand, läuft sie langsam durch. Die ersten drei bleiben stehen.
function autoScroll(box) {
  const list = box.firstElementChild, extra = list.offsetHeight - box.offsetHeight;
  if (extra <= 4) return;
  const ms = Math.max(6000, extra * 40);
  list.animate([{ transform: 'none' }, { transform: 'none', offset: 0.15 }, { transform: `translateY(-${extra}px)`, offset: 0.85 }, { transform: `translateY(-${extra}px)` }], { duration: ms + 6000, iterations: Infinity });
}

function showPodium() {
  const top = app.view === 'clubs' ? clubRows().filter(r => r.rank).map(r => ({ rank: r.rank, name: r.name, total: r.score })) : ranked().map(r => ({ rank: r.rank, name: r.pilot.name, total: r.total }));
  const three = top.slice(0, 3);
  if (!three.length) return;
  beamer.podium = true;
  const height = { 1: '48vh', 2: '34vh', 3: '22vh' };
  const place = (r, i) => `<div class="place r${r.rank}" style="--d:${(three.length - 1 - i) * 1.2 + 0.4}s;--h:${height[r.rank]}"><div class="who"><b>${esc(r.name)}</b><span>${points(r.total)} Punkte</span></div><div class="step">${r.rank}</div></div>`;
  $('podium')?.remove();
  const el = document.createElement('div');
  el.id = 'podium';
  el.className = 'podium';
  el.innerHTML = `<h1>Siegerehrung</h1><p class="muted">${esc(app.contest.name)}</p><button class="btn" data-click="closePodium">Zur Rangliste</button>
    <div class="steps3">${[1, 0, 2].filter(i => three[i]).map(i => place(three[i], i)).join('')}</div>`;
  $('beamer').append(el);
  playSound(app.contest.settings.fanfareStyle || app.config.fanfareStyle || 'victory-chime').catch(() => {});
}
actions.closePodium = () => { beamer.podium = false; player.pause(); $('podium')?.remove(); };

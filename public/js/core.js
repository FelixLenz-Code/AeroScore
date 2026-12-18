'use strict';
// Hilfen für alle Seiten: DOM, Ereignisse, Dialoge, Formatierung.
const $ = id => document.getElementById(id);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const icon = name => `<svg class="icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;
// Die Icons liegen einmal in der Seite. Einzeln nachgeladen würden sie bei jeder Aktualisierung flackern.
fetch('/icons.svg').then(r => r.text()).then(svg => document.body.insertAdjacentHTML('afterbegin', svg)).catch(() => {});
const iconBtn = (name, label, action, arg, cls = 'quiet') =>
  `<button class="btn only sm ${cls}" data-click="${action}" data-arg="${esc(arg)}" title="${label}" aria-label="${label}">${icon(name)}</button>`;
const options = (list, current) => list.map(([v, t]) => `<option value="${esc(v)}"${String(v) === String(current) ? ' selected' : ''}>${esc(t)}</option>`).join('');

// Ereignisse laufen über data-click, data-input, data-change und data-enter.
// Dadurch gibt es kein Skript im HTML, und die Content-Security-Policy kann es ganz verbieten.
const actions = {};
async function runAction(name, el, ev) {
  if (!actions[name] || el.dataset.busy || el.disabled) return;
  const lock = ev.type === 'click' || ev.type === 'keydown';
  try {
    const result = actions[name](el.dataset.arg, el, ev);
    // Solange gespeichert wird, zählt ein zweiter Klick nicht.
    if (result instanceof Promise) { if (lock) el.dataset.busy = '1'; await result; }
  } catch (e) {
    if (!e.silent) toast(e.message, true);
  } finally { delete el.dataset.busy; }
}
for (const type of ['click', 'input', 'change']) {
  document.addEventListener(type, ev => {
    const el = ev.target.closest?.(`[data-${type}]`);
    if (el) runAction(el.dataset[type], el, ev);
  });
}
document.addEventListener('keydown', ev => {
  if (ev.key !== 'Enter' || ev.isComposing) return;
  const el = ev.target.closest?.('[data-enter]');
  if (el) { ev.preventDefault(); runAction(el.dataset.enter, el, ev); }
});

// Datei auf eine Fläche mit data-drop ziehen
for (const type of ['dragover', 'dragleave', 'drop']) {
  document.addEventListener(type, ev => {
    const el = ev.target.closest?.('[data-drop]');
    if (!el || !ev.dataTransfer?.types.includes('Files')) return;
    ev.preventDefault();
    el.classList.toggle('over', type === 'dragover');
    if (type === 'drop' && ev.dataTransfer.files[0]) runAction(el.dataset.drop, { dataset: {}, files: ev.dataTransfer.files }, ev);
  });
}
// Datei aus einem Eingabefeld holen und es leeren, damit dieselbe Datei erneut gewählt werden kann.
function takeFile(input) {
  const file = input.files[0];
  if ('value' in input) input.value = '';
  return file;
}
async function readJsonFile(input) {
  const file = takeFile(input);
  if (!file) return null;
  try { return JSON.parse(await file.text()); } catch { throw new Error('Die Datei ist keine gültige JSON-Datei'); }
}
function saveFile(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
const saveJson = (data, name) => saveFile(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), name);
const fileStamp = () => new Date().toLocaleString('sv').slice(0, 16).replace(' ', '_').replace(':', '-');
const fileSafe = s => s.replace(/[^\wäöüÄÖÜß-]+/g, '_').slice(0, 40);

// ── Meldungen und Dialoge ──
let toastTimer;
// Mit undoId bekommt die Meldung einen Knopf, der den Vorgang zurücknimmt.
function toast(text, bad = false, undoId = null) {
  const t = $('toast');
  t.textContent = text;
  if (undoId) t.insertAdjacentHTML('beforeend', `<button data-click="undo" data-arg="${undoId}">Rückgängig</button>`);
  t.classList.toggle('bad', bad);
  if (t.showPopover) { if (t.matches(':popover-open')) t.hidePopover(); t.showPopover(); }
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.hidePopover?.(), undoId ? 7000 : bad ? 5000 : 2500);
}
const openDialog = id => { const d = $(id); if (!d.open) d.showModal(); };
const closeDialog = id => $(id).close();
actions.closeDialog = (_, el) => el.closest('dialog').close();

let confirmResolve = null;
function ask({ title, text = '', ok = 'OK', danger = false, input = null }) {
  $('confirm-title').textContent = title;
  $('confirm-text').textContent = text;
  $('confirm-text').hidden = !text;
  $('confirm-field').hidden = input === null;
  $('confirm-input').value = input ?? '';
  $('confirm-ok').textContent = ok;
  $('confirm-ok').className = 'btn ' + (danger ? 'danger' : 'primary');
  openDialog('dlg-confirm');
  if (input !== null) $('confirm-input').select();
  return new Promise(resolve => { confirmResolve = resolve; });
}
actions.confirmYes = () => {
  const resolve = confirmResolve;
  confirmResolve = null;
  closeDialog('dlg-confirm');
  resolve?.($('confirm-field').hidden ? true : $('confirm-input').value.trim());
};
// Abbrechen und Escape
$('dlg-confirm')?.addEventListener('close', () => { confirmResolve?.(false); confirmResolve = null; });

// ── Formulare ──
// Auswahl aus wenigen Werten: <div class="seg" data-seg="name">
function seg(name, list, value) {
  $$(`[data-seg="${name}"]`).forEach(el => {
    el.setAttribute('role', 'radiogroup');
    el.innerHTML = list.map(([v, t]) => `<label><input type="radio" name="${name}" value="${v}"${v === value ? ' checked' : ''}><span>${t}</span></label>`).join('');
  });
}
const segValue = name => document.querySelector(`input[name="${name}"]:checked`)?.value;
const CATEGORY = [['senior', 'Senior'], ['youth', 'Jugend']];
const PLANE = [['motor', 'Motor'], ['sail', 'Segler']];
const int = id => { const n = parseInt($(id).value, 10); return Number.isFinite(n) ? n : null; };

// ── Formatierung ──
const clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const signed = n => (n > 0 ? '+' : n < 0 ? '−' : '±') + Math.abs(n);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const points = n => (Number.isInteger(n) ? String(n) : n.toFixed(1).replace('.', ',')).replace('-', '−');
const factor = n => String(n).replace('.', ',');
const meters = cm => (cm / 100).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' m';
// Das Datum ist Freitext („12.07.2026“ oder „12./13. Juli“). Nur ISO-Daten werden umgeschrieben.
const dateText = d => /^\d{4}-\d\d-\d\d$/.test(d || '') ? d.split('-').reverse().join('.') : d || '';
const today = () => new Date().toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
const plate = n => `<span class="plate">${n || '–'}</span>`;

const DISC = { precision: 'Präzisionslandung', limbo: 'Limbo', ballon: 'Ballonstechen', gluecksrad: 'Glücksrad', ff: 'Freundschaftsfliegen', 'ff-wheel': 'Glücksrad' };
const DISC_SHORT = { ...DISC, precision: 'Präzision', ballon: 'Ballon', ff: 'Flug' };
const FF_BALLOON_TEXT = {
  hit1: '1. Anflug getroffen', hit2: '2. Anflug getroffen', hit3: '3. Anflug getroffen', miss: 'Kein Treffer',
  landed1: 'Gelandet nach dem 1. Anflug', landed2: 'Gelandet nach dem 2. Anflug',
};
// Kurzbeschreibung eines Eintrags für Listen, Rangliste und Druck
function entryText(e) {
  if (e.void) return 'ohne Wertung';
  switch (Scoring.discOf(e)) {
    case 'limbo': return e.limboLevel ? `${e.limboLevel} cm` : 'keine Höhe';
    case 'ballon': return e.attempts ? `${e.attempts}. Versuch` : 'kein Treffer';
    case 'gluecksrad': return `${e.baseScore === undefined ? '' : points(e.baseScore) + ' '}× ${factor(e.multiplier)}`;
    case 'ff': return `${plural(e.ffLoopings, 'Looping', 'Loopings')}, ${FF_BALLOON_TEXT[e.ffBalloonResult]}, ${clock(e.ffTimeSecs)}`;
    default: return `${clock(e.secs)} min, ${meters(e.cm)}`;
  }
}

// ── Farbschema ──
function paintTheme() {
  const dark = document.documentElement.dataset.theme === 'dark';
  if ($('theme-btn')) $('theme-btn').innerHTML = icon(dark ? 'sun' : 'moon');
}
actions.toggleTheme = () => {
  const dark = document.documentElement.dataset.theme !== 'dark';
  if (dark) document.documentElement.dataset.theme = 'dark'; else delete document.documentElement.dataset.theme;
  localStorage.setItem('theme', dark ? 'dark' : 'light');
  paintTheme();
};
paintTheme();

function footerLinks(cfg) {
  $('foot').innerHTML = (cfg.imprintEnabled ? '<a href="/impressum">Impressum</a>' : '')
    + (cfg.privacyEnabled ? '<a href="/datenschutz">Datenschutzerklärung</a>' : '');
}
// Bildschirm anlassen, solange gestoppt oder präsentiert wird (Browser erlauben das nur über HTTPS).
const awake = { reasons: new Set(), lock: null };
async function keepAwake(reason, on) {
  awake.reasons[on ? 'add' : 'delete'](reason);
  if (!awake.reasons.size) { awake.lock?.release(); awake.lock = null; return; }
  if (document.hidden || (awake.lock && !awake.lock.released)) return;
  try { awake.lock = await navigator.wakeLock?.request('screen'); } catch { /* Akku leer oder nicht erlaubt */ }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && awake.reasons.size) keepAwake([...awake.reasons][0], true); });

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

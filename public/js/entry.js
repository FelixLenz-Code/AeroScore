'use strict';
// Wertungen eintragen und bearbeiten.
const form = { all: false, disc: null, pilot: 0, limbo: null, ballon: null, loops: null, balloon: null, selected: null, editing: null };
bulk.E.state = form;

// Die Stoppuhr rechnet mit der Uhrzeit, nicht mit gezählten Takten.
// So stimmt sie auch, wenn das Handy den Tab zwischendurch schlafen legt.
const watch = { startedAt: 0, elapsed: 0, timer: null };
const watchSecs = () => Math.floor((watch.elapsed + (watch.startedAt ? Date.now() - watch.startedAt : 0)) / 1000);
// Überlebt auch ein Neuladen oder einen vom Handy geschlossenen Tab.
const watchSave = () => {
  localStorage.setItem('watch', JSON.stringify({ startedAt: watch.startedAt, elapsed: watch.elapsed, contest: app.contest?.id, pilot: form.pilot }));
  keepAwake('watch', !!watch.startedAt);
};
function watchRun() { watch.timer = setInterval(paintPreview, 200); }
function watchRestore() {
  let w;
  try { w = JSON.parse(localStorage.getItem('watch')); } catch { return; }
  if (!w || w.contest !== app.contest?.id || !(w.startedAt || w.elapsed) || Date.now() - w.startedAt > 36e5 && w.startedAt) return;
  Object.assign(watch, { startedAt: w.startedAt, elapsed: w.elapsed });
  Object.assign(form, { pilot: w.pilot, disc: 'precision' });
  if (watch.startedAt) { watchRun(); keepAwake('watch', true); }
}
function watchStop() {
  if (!watch.startedAt) return;
  watch.elapsed += Date.now() - watch.startedAt;
  watch.startedAt = 0;
  clearInterval(watch.timer);
  watchSave();
}
function watchReset() { watchStop(); watch.elapsed = 0; watchSave(); }
actions.clockToggle = () => {
  if (watch.startedAt) watchStop();
  else { watch.startedAt = Date.now(); watchRun(); watchSave(); }
  paintPreview();
};
actions.clockReset = async () => {
  if (!watchSecs() && !watch.startedAt) return;
  if (!(await ask({ title: 'Stoppuhr zurücksetzen?', text: `Die Zeit ${clock(watchSecs())} geht verloren.`, ok: 'Zurücksetzen', danger: true }))) return;
  watchReset();
  paintPreview();
};

function resetEntry() {
  Object.assign(form, { limbo: null, ballon: null, loops: null, balloon: null, selected: null });
  $('entry-void').checked = false;
  watchReset();
  for (const id of ['time-min', 'time-sec', 'dist-m', 'dist-cm', 'wheel-factor', 'ff-min', 'ff-sec', 'ff-wheel-value']) $(id).value = '';
}

const flying = () => byNumber(app.contest.participants.filter(p => !p.lost));
const entriesOf = (pilotId, disc) => app.contest.entries.filter(e => e.pilotId === pilotId && Scoring.discOf(e) === disc);
const isDone = (pilotId, disc) => Scoring.isDiscDone(app.contest.settings, app.contest.entries, pilotId, disc);
const allDone = disc => flying().length > 0 && flying().every(p => isDone(p.id, disc));
function entryTabs() {
  const d = Scoring.discs(app.contest.settings);
  return d.includes('ff') ? ['ff', 'ff-wheel'] : d;
}

function renderEntry() {
  const c = app.contest;
  $('entry-none').hidden = !!c;
  $('entry-form').hidden = !c;
  if (!c) return;
  const s = c.settings, tabs = entryTabs();
  if (!tabs.includes(form.disc)) form.disc = Scoring.activeDisc(s, c.participants, c.entries);
  const disc = form.disc;

  $('disc-tabs').hidden = tabs.length < 2;
  $('disc-tabs').innerHTML = tabs.map(d => {
    const n = flying().filter(p => isDone(p.id, d)).length;
    const locked = d === 'ff-wheel' && !allDone('ff');
    return `<button data-click="entryDisc" data-arg="${d}"${d === disc ? ' aria-current="true"' : ''}${locked ? ' disabled title="Erst wenn alle geflogen sind"' : ''}>${DISC[d]}<small>${n} von ${flying().length} fertig</small></button>`;
  }).join('');
  $$('#entry-form [data-disc]').forEach(el => { el.hidden = el.dataset.disc !== disc; });

  if (!flying().some(p => p.id === form.pilot)) form.pilot = 0;
  // Vorschlag: wer laut Startreihenfolge als Nächstes dran ist
  if (!form.pilot && isOpen() && $('entry-auto').checked) form.pilot = firstPilot(disc);
  $('entry-pilot').innerHTML = options([['0', 'Bitte wählen'], ...flying().map(p => {
    const runs = disc === 'ff-wheel' ? Number(isDone(p.id, disc)) : entriesOf(p.id, disc).length, need = Scoring.rounds(s, disc);
    return [p.id, `${p.number || '–'}  ${p.name}${p.youth ? ' (Jugend)' : ''}, ${runs >= need ? 'fertig' : `${runs} von ${need}`}`];
  })], form.pilot);

  const note = !isOpen() ? `Der Wettbewerb ist ${STATUS_TEXT[c.status].toLowerCase()}.`
    : !flying().length ? 'Es gibt noch keine Teilnehmer.' : allDone(disc) ? 'Alle Durchgänge dieser Disziplin sind eingetragen.' : '';
  $('entry-locked').innerHTML = esc(note) + (isOpen() || app.user.role !== 'user' ? '' : '<br><button class="btn sm" data-click="reopen" style="margin-top:8px">Wettbewerb wieder öffnen</button>');
  $('entry-locked').hidden = !note;
  $('entry-save').disabled = !!note;

  const option = (key, value, html) => `<button class="option" data-click="entryPick" data-arg="${key}:${value}" aria-pressed="${String(form[key]) === String(value)}">${html}</button>`;
  if (disc === 'limbo') {
    const levels = [...s.limboLevels].sort((a, b) => b.height - a.height);
    $('limbo-options').innerHTML = levels.map(l => option('limbo', l.height, `<strong>${l.height} cm</strong><span class="pts">${l.points}</span>`)
      .replace('class="option"', `class="option${form.limbo && l.height > form.limbo ? ' passed' : ''}"`)).join('')
      + option('limbo', 0, '<strong>Keine Höhe geschafft</strong><span class="pts">0</span>');
  }
  if (disc === 'ballon') {
    $('ballon-options').innerHTML = Array.from({ length: s.ballonAttempts }, (_, i) => option('ballon', i + 1, `<strong>${i + 1}. Versuch</strong><span class="pts">${plural(Scoring.ballonPoints(s, i + 1), 'Punkt', 'Punkte')}</span>`)).join('')
      + option('ballon', 0, '<strong>Kein Treffer</strong><span class="pts">0 Punkte</span>');
  }
  if (disc === 'ff') {
    $('ff-loops').innerHTML = [0, 1, 2, 3, 4].map(n => option('loops', n, `<strong>${n}</strong><span class="pts">${signed(Scoring.ffLoopPoints(n))}</span>`)).join('');
    $('ff-balloon').innerHTML = Object.entries(FF_BALLOON_TEXT).map(([k, t]) => option('balloon', k, `<strong>${t}</strong><span class="pts">${signed(Scoring.FF_BALLOON[k])}</span>`)).join('');
  }
  paintPreview();
  renderEntryList();
}
actions.entryDisc = d => { if (d !== form.disc) { resetEntry(); form.disc = d; renderEntry(); } };
actions.entryPilot = (_, el) => { form.pilot = Number(el.value); if (watch.startedAt) watchSave(); paintPreview(); };
actions.reopen = async () => { await change('PUT', contestPath(), { status: 'active' }); await loadContests(); render(); };
actions.entryPick = arg => {
  const [key, raw] = arg.split(':'), value = key === 'balloon' ? raw : Number(raw);
  form[key] = form[key] === value ? null : value;
  renderEntry();
};
actions.entryPreview = () => paintPreview();

const minSec = (m, s) => (int(m) === null && int(s) === null ? null : (int(m) || 0) * 60 + (int(s) || 0));
const decimal = id => { const n = parseFloat($(id).value.replace(',', '.')); return Number.isFinite(n) && n >= 0 ? n : null; };
function readForm() {
  const manual = $('time-manual').checked;
  switch (form.disc) {
    case 'precision': return $('entry-void').checked ? { type: pilotOf(form.pilot)?.planeType || 'sail', void: true } : {
      type: pilotOf(form.pilot)?.planeType || 'sail', secs: manual ? minSec('time-min', 'time-sec') : watchSecs() || null,
      cm: int('dist-m') === null && int('dist-cm') === null ? null : (int('dist-m') || 0) * 100 + (int('dist-cm') || 0),
    };
    case 'limbo': return { limboLevel: form.limbo };
    case 'ballon': return { attempts: form.ballon };
    case 'gluecksrad': return { multiplier: decimal('wheel-factor') };
    case 'ff': return { ffLoopings: form.loops, ffBalloonResult: form.balloon, ffTimeSecs: minSec('ff-min', 'ff-sec') };
    default: return { ffWheelResult: int('ff-wheel-value') };
  }
}
// Vorschau unter dem Formular: Beschriftung und Punkte je Bestandteil
function previewParts(v) {
  const s = app.contest.settings, show = (x, fn) => (x === null ? '–' : fn(x));
  switch (form.disc) {
    case 'precision': {
      if (v.void) return [['Ohne Wertung', 0]];
      const t = show(v.secs, x => Scoring.timePoints(s, x, v.type)), d = show(v.cm, x => Scoring.distPoints(s, x));
      return [['Zeit', t], ['Abstand', d], [`Gesamt von ${s.wTime + s.wDist}`, t === '–' || d === '–' ? '–' : t + d]];
    }
    case 'limbo': return [['Punkte', show(v.limboLevel, x => Scoring.limboPoints(s, x))]];
    case 'ballon': return [['Punkte', show(v.attempts, x => Scoring.ballonPoints(s, x))]];
    case 'gluecksrad': {
      const base = form.pilot ? Scoring.baseScore(s, app.contest.entries, form.pilot) : null;
      return [['Bisher', show(base, points)], ['Faktor', show(v.multiplier, factor)], ['Endergebnis', base === null || v.multiplier === null ? '–' : points(Math.round(base * v.multiplier))]];
    }
    case 'ff': {
      const total = v.ffTimeSecs === null ? null : Scoring.ffFlightScore(v.ffLoopings, v.ffBalloonResult, v.ffTimeSecs);
      return [['Vorgabe', 400], ['Loopings', show(v.ffLoopings, x => signed(Scoring.ffLoopPoints(x)))], ['Ballon', show(v.ffBalloonResult, x => signed(Scoring.FF_BALLOON[x]))],
        ['Zeit', show(v.ffTimeSecs, x => signed(-x))], ['Flug', show(total, points)]];
    }
    default: {
      const e = entriesOf(form.pilot, 'ff')[0], flight = e ? Scoring.ffFlightScore(e.ffLoopings, e.ffBalloonResult, e.ffTimeSecs) : null;
      return [['Flug', show(flight, points)], ['Rad', show(v.ffWheelResult, x => signed(x * 10))], ['Gesamt', flight === null || v.ffWheelResult === null ? '–' : points(flight + v.ffWheelResult * 10)]];
    }
  }
}
function paintPreview() {
  if (!app.contest || app.page !== 'entry') return;
  const v = readForm();
  $('entry-sum').innerHTML = previewParts(v).map(([l, x]) => `<div><b>${x}</b>${l}</div>`).join('');
  const next = form.pilot && pilotOf(nextPilot(form.pilot, form.disc));
  $('entry-next').textContent = next && next.id !== form.pilot ? `Danach: ${next.name}` : '';
  if (form.disc !== 'precision') return;
  $$('[data-measure]').forEach(el => { el.hidden = v.void; });
  if (v.void) return;
  const s = app.contest.settings, limit = v.type === 'motor' ? s.limitMotor : s.limitSail, secs = watchSecs(), left = limit - secs, manual = $('time-manual').checked;
  if (manual) watchStop();
  $('clock-type').textContent = form.pilot ? `${v.type === 'motor' ? 'Motor' : 'Segler'}, Optimum ${clock(limit)}` : '';
  $('clock-auto').hidden = manual;
  $('time-fields').hidden = !manual;
  $('clock-run').textContent = clock(secs);
  $('clock-left').textContent = left >= 0 ? clock(left) : '+' + clock(-left);
  $('clock-left').classList.toggle('over', left < 0);
  $('clock-btn').textContent = watch.startedAt ? 'Stopp' : secs ? 'Weiter' : 'Start';
}

const MISSING = { secs: 'Bitte die Zeit stoppen oder von Hand eingeben', cm: 'Bitte den Abstand eingeben', limboLevel: 'Bitte eine Höhe wählen', attempts: 'Bitte das Ergebnis wählen',
  multiplier: 'Bitte den Multiplikator eingeben', ffLoopings: 'Bitte die Loopings wählen', ffBalloonResult: 'Bitte das Ballon-Ergebnis wählen', ffTimeSecs: 'Bitte die Flugzeit eingeben', ffWheelResult: 'Bitte den gedrehten Wert eingeben' };
actions.saveEntry = async () => {
  const c = app.contest, disc = form.disc, pilot = pilotOf(form.pilot);
  if (!pilot) { $('entry-pilot').focus(); throw new Error('Bitte einen Piloten wählen'); }
  const v = readForm(), missing = Object.keys(v).find(k => v[k] === null);
  if (missing) throw new Error(MISSING[missing]);
  if (disc === 'precision') { watchStop(); if (!v.void) v.secs = readForm().secs; }

  const own = entriesOf(pilot.id, disc === 'ff-wheel' ? 'ff' : disc), need = Scoring.rounds(c.settings, disc);
  if (['gluecksrad', 'ff', 'ff-wheel'].includes(disc)) {
    if (isDone(pilot.id, disc)) throw new Error(`${pilot.name} hat hier schon ein Ergebnis. Du kannst es unten bearbeiten.`);
    if (disc === 'gluecksrad') {
      const open = Scoring.discs(c.settings).find(d => d !== 'gluecksrad' && !isDone(pilot.id, d));
      if (open) throw new Error(`${pilot.name} muss zuerst ${DISC[open]} abschließen`);
    }
  }
  let extra = own.length >= need;
  if (!['gluecksrad', 'ff', 'ff-wheel'].includes(disc)) {
    const reasons = [];
    const last = c.entries.at(-1);
    if (last?.pilotId === pilot.id && Scoring.discOf(last) === disc) reasons.push(`${pilot.name} war gerade schon dran.`);
    if (own.length >= need) reasons.push(`${pilot.name} hat bereits ${own.length} von ${need} Durchgängen. Ein weiterer zählt zusätzlich.`);
    if (reasons.length && !(await ask({ title: 'Trotzdem speichern?', text: reasons.join('\n'), ok: 'Speichern' }))) return;
  }

  const before = c.status;
  const post = more => change('POST', contestPath() + '/entries', { pilotId: pilot.id, discipline: disc, ts: new Date().toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }), runs: own.length, extra, ...v, ...more });
  const save = async () => {
    try { return await post(); } catch (e) {
      if (!e.data?.stale) throw e;
      await refresh();
      const runs = entriesOf(pilot.id, disc).length;
      if (!(await ask({ title: 'Schon gewertet?', text: `${e.message}. Es sind jetzt ${runs} von ${need} Durchgängen eingetragen.\n\nDeine Eingabe trotzdem als weiteren Durchgang speichern?`, ok: 'Zusätzlich speichern' }))) return null;
      return post({ runs, extra: true });
    }
  };
  const res = disc === 'ff-wheel' ? await change('PUT', `${contestPath()}/entries/${own[0].id}`, v)
    : await save();
  if (!res) return;
  resetEntry();
  form.pilot = $('entry-auto').checked ? nextPilot(pilot.id, disc) : 0;
  renderEntry();
  window.scrollTo({ top: 0 });
  const finished = before === 'active' && app.contest.status === 'finished';
  toast(finished ? 'Alle Durchgänge geflogen, der Wettbewerb ist abgeschlossen' : res._offline ? `${pilot.name} auf diesem Gerät gespeichert` : `${pilot.name} gespeichert`, false, res.logId);
};
// Wer noch offen ist und am wenigsten Durchgänge hat
const firstPilot = disc => flying().filter(p => !isDone(p.id, disc)).sort((a, b) => entriesOf(a.id, disc).length - entriesOf(b.id, disc).length)[0]?.id || 0;
// Der Reihe nach, wer in dieser Disziplin noch offen ist.
function nextPilot(id, disc) {
  const list = flying(), i = list.findIndex(p => p.id === id);
  return [...list.slice(i + 1), ...list.slice(0, i + 1)].find(p => !isDone(p.id, disc))?.id || 0;
}

// ── Bisherige Einträge ──
function renderEntryList() {
  const c = app.contest, sel = form.selected, all = [...c.entries].reverse();
  $('entry-bulk').innerHTML = bulkButtons('E', sel, all.length);
  const many = Scoring.discs(c.settings).length > 1, shown = sel || form.all ? all : all.slice(0, 10);
  $('entry-list').innerHTML = shown.map(e => {
    const d = Scoring.discOf(e), p = pilotOf(e.pilotId), wheel = d === 'ff' && Scoring.hasWheel(e) ? `, Rad ${e.ffWheelResult}` : '';
    const info = [many ? DISC_SHORT[d] : '', entryText(e) + wheel, e.ts].filter(Boolean).join(' · ');
    const body = `${plate(p?.number)}<span class="grow"><span class="name">${esc(p?.name || 'Unbekannt')}</span><span class="hint" style="display:block">${esc(info)}</span></span><span class="pts">${points(e.total)}</span>`;
    return sel ? `<label class="selectable"><input type="checkbox" data-change="selectE" data-arg="${e.id}"${sel.has(e.id) ? ' checked' : ''}>${body}</label>`
      : `<div class="${e._offline ? 'is-pending' : ''}">${body}<div class="acts">${iconBtn('pencil', 'Bearbeiten', 'editEntry', e.id)}${iconBtn('trash-2', 'Löschen', 'deleteEntry', e.id)}</div></div>`;
  }).join('') + (all.length > shown.length ? `<div><button class="btn sm" data-click="entryAll">Alle ${all.length} anzeigen</button></div>` : '')
    || '<p class="empty">Noch keine Einträge</p>';
}
actions.entryAll = () => { form.all = true; renderEntryList(); };
const entryById = id => app.contest.entries.find(e => e.id === Number(id));
actions.deleteEntry = async id => {
  const e = entryById(id), name = pilotOf(e.pilotId)?.name;
  if (!(await ask({ title: 'Eintrag löschen?', text: `${name}: ${DISC[Scoring.discOf(e)]}, ${points(e.total)} Punkte`, ok: 'Löschen', danger: true }))) return;
  const before = app.contest.status;
  const res = await change('DELETE', `${contestPath()}/entries/${id}`);
  toast(before === 'finished' && isOpen() ? 'Eintrag gelöscht, der Wettbewerb läuft wieder' : 'Eintrag gelöscht', false, res.logId);
};
actions.editEntry = id => {
  const e = entryById(id), s = app.contest.settings, disc = Scoring.discOf(e);
  form.editing = e;
  const n = (fid, label, value, attrs = '') => `<label class="field"><span>${label}</span><input type="number" id="${fid}" min="0" value="${value ?? ''}" ${attrs}></label>`;
  const time = secs => `<div class="grid2 tight">${n('ee-min', 'Minuten', Math.floor((secs || 0) / 60))}${n('ee-sec', 'Sekunden', (secs || 0) % 60, 'max="59"')}</div>`;
  const pick = (fid, label, list, value) => `<label class="field"><span>${label}</span><select id="${fid}">${options(list, value)}</select></label>`;
  const fields = {
    precision: () => '<div class="field"><span>Flugzeugtyp</span><div class="seg" data-seg="ee-type"></div></div>' + time(e.secs) + n('ee-cm', 'Abstand in Zentimetern', e.cm) + checkField('ee-void', 'Ohne Wertung, 0 Punkte', e.void),
    limbo: () => pick('ee-limbo', 'Niedrigste geschaffte Höhe', [[0, 'Keine Höhe geschafft'], ...new Set([...s.limboLevels.map(l => l.height), e.limboLevel].filter(Boolean).sort((a, b) => b - a))].map(x => (Array.isArray(x) ? x : [x, x + ' cm'])), e.limboLevel),
    ballon: () => pick('ee-ballon', 'Getroffen beim', [[0, 'Kein Treffer'], ...Array.from({ length: s.ballonAttempts }, (_, i) => [i + 1, `${i + 1}. Versuch`])], e.attempts),
    gluecksrad: () => n('ee-factor', 'Multiplikator', e.multiplier, 'step="any"'),
    ff: () => pick('ee-loops', 'Korrekte Loopings', [0, 1, 2, 3, 4].map(x => [x, x]), e.ffLoopings) + pick('ee-balloon', 'Ballon', Object.entries(FF_BALLOON_TEXT), e.ffBalloonResult) + time(e.ffTimeSecs)
      + n('ee-wheel', 'Gedrehter Wert <em>(leer, wenn noch nicht gedreht)</em>', e.ffWheelResult),
  };
  $('ee-title').textContent = DISC[disc] + ' bearbeiten';
  $('ee-body').innerHTML = pick('ee-pilot', 'Pilot', byNumber(app.contest.participants).map(p => [p.id, `${p.number || '–'}  ${p.name}`]), e.pilotId) + fields[disc]();
  if (disc === 'precision') seg('ee-type', PLANE, e.type);
  openDialog('dlg-entry');
};
actions.updateEntry = async () => {
  const e = form.editing, time = () => minSec('ee-min', 'ee-sec') || 0;
  const read = {
    precision: () => ($('ee-void').checked ? { type: segValue('ee-type'), void: true } : { void: false, type: segValue('ee-type'), secs: time(), cm: int('ee-cm') }), limbo: () => ({ limboLevel: int('ee-limbo') }), ballon: () => ({ attempts: int('ee-ballon') }),
    gluecksrad: () => ({ multiplier: decimal('ee-factor') }), ff: () => ({ ffLoopings: int('ee-loops'), ffBalloonResult: $('ee-balloon').value, ffTimeSecs: time(), ffWheelResult: int('ee-wheel') }),
  };
  const v = read[Scoring.discOf(e)](), missing = Object.keys(v).find(k => v[k] === null && k !== 'ffWheelResult');
  if (missing) throw new Error(MISSING[missing]);
  const res = await change('PUT', `${contestPath()}/entries/${e.id}`, { pilotId: Number($('ee-pilot').value), ...v });
  closeDialog('dlg-entry');
  toast('Eintrag gespeichert', false, res.logId);
};

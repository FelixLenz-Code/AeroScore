'use strict';
// Wertungen eintragen und bearbeiten.
const form = { disc: null, pilot: 0, limbo: null, ballon: null, loops: null, balloon: null, selected: null, editing: null };
bulk.E.state = form;

// Die Stoppuhr rechnet mit der Uhrzeit, nicht mit gezählten Takten.
// So stimmt sie auch, wenn das Handy den Tab zwischendurch schlafen legt.
const watch = { startedAt: 0, elapsed: 0, timer: null };
const watchSecs = () => Math.floor((watch.elapsed + (watch.startedAt ? Date.now() - watch.startedAt : 0)) / 1000);
function watchStop() {
  if (!watch.startedAt) return;
  watch.elapsed += Date.now() - watch.startedAt;
  watch.startedAt = 0;
  clearInterval(watch.timer);
}
function watchReset() { watchStop(); watch.elapsed = 0; }
actions.clockToggle = () => {
  if (watch.startedAt) watchStop();
  else { watch.startedAt = Date.now(); watch.timer = setInterval(paintPreview, 200); }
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
  $('entry-pilot').innerHTML = options([['0', 'Bitte wählen'], ...flying().map(p => {
    const runs = disc === 'ff-wheel' ? Number(isDone(p.id, disc)) : entriesOf(p.id, disc).length, need = Scoring.rounds(s, disc);
    return [p.id, `${p.number || '–'}  ${p.name}${p.youth ? ' (Jugend)' : ''}, ${runs >= need ? 'fertig' : `${runs} von ${need}`}`];
  })], form.pilot);

  const note = !isOpen() ? `Der Wettbewerb ist ${STATUS_TEXT[c.status].toLowerCase()}. Zum Weiterwerten den Status beim Bearbeiten des Wettbewerbs auf „Läuft“ stellen.`
    : !flying().length ? 'Es gibt noch keine Teilnehmer.' : allDone(disc) ? 'Alle Durchgänge dieser Disziplin sind eingetragen.' : '';
  $('entry-locked').textContent = note;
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
actions.entryPilot = (_, el) => { form.pilot = Number(el.value); paintPreview(); };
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
    case 'precision': return {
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
  if (form.disc !== 'precision') return;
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
  if (disc === 'precision') watchStop();

  const own = entriesOf(pilot.id, disc === 'ff-wheel' ? 'ff' : disc), need = Scoring.rounds(c.settings, disc);
  if (['gluecksrad', 'ff', 'ff-wheel'].includes(disc)) {
    if (isDone(pilot.id, disc)) throw new Error(`${pilot.name} hat hier schon ein Ergebnis. Du kannst es unten bearbeiten.`);
    if (disc === 'gluecksrad') {
      const open = Scoring.discs(c.settings).find(d => d !== 'gluecksrad' && !isDone(pilot.id, d));
      if (open) throw new Error(`${pilot.name} muss zuerst ${DISC[open]} abschließen`);
    }
  } else {
    const reasons = [];
    const last = c.entries.at(-1);
    if (last?.pilotId === pilot.id && Scoring.discOf(last) === disc) reasons.push(`${pilot.name} war gerade schon dran.`);
    if (own.length >= need) reasons.push(`${pilot.name} hat bereits ${own.length} von ${need} Durchgängen. Ein weiterer zählt zusätzlich.`);
    if (reasons.length && !(await ask({ title: 'Trotzdem speichern?', text: reasons.join('\n'), ok: 'Speichern' }))) return;
  }

  const before = c.status;
  const res = disc === 'ff-wheel' ? await change('PUT', `${contestPath()}/entries/${own[0].id}`, v)
    : await change('POST', contestPath() + '/entries', { pilotId: pilot.id, discipline: disc, ts: new Date().toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }), ...v });
  resetEntry();
  form.pilot = $('entry-auto').checked ? nextPilot(pilot.id, disc) : 0;
  renderEntry();
  const finished = before === 'active' && app.contest.status === 'finished';
  toast(finished ? 'Alle Durchgänge geflogen, der Wettbewerb ist abgeschlossen' : res._offline ? `${pilot.name} auf diesem Gerät gespeichert` : `${pilot.name} gespeichert`);
};
// Der Reihe nach, wer in dieser Disziplin noch offen ist.
function nextPilot(id, disc) {
  const list = flying(), i = list.findIndex(p => p.id === id);
  return [...list.slice(i + 1), ...list.slice(0, i + 1)].find(p => !isDone(p.id, disc))?.id || 0;
}

// ── Bisherige Einträge ──
function renderEntryList() {
  const c = app.contest, sel = form.selected, all = [...c.entries].reverse();
  $('entry-bulk').innerHTML = bulkButtons('E', sel, all.length);
  const discs = Scoring.discs(c.settings);
  $('entry-list').innerHTML = discs.map(d => {
    const list = all.filter(e => Scoring.discOf(e) === d);
    return (list.length && discs.length > 1 ? `<div class="list-head">${DISC[d]}</div>` : '') + list.map(e => {
      const p = pilotOf(e.pilotId), wheel = d === 'ff' && Scoring.hasWheel(e) ? `, Rad ${e.ffWheelResult}` : '';
      const body = `${plate(p?.number)}<span class="grow"><span class="name">${esc(p?.name || 'Unbekannt')}</span><span class="hint" style="display:block">${esc(entryText(e) + wheel)}${e.ts ? ' · ' + esc(e.ts) : ''}</span></span><span class="pts">${points(e.total)}</span>`;
      return sel ? `<label class="selectable"><input type="checkbox" data-change="selectE" data-arg="${e.id}"${sel.has(e.id) ? ' checked' : ''}>${body}</label>`
        : `<div class="${e._offline ? 'is-pending' : ''}">${body}<div class="acts">${iconBtn('pencil', 'Bearbeiten', 'editEntry', e.id)}${iconBtn('trash-2', 'Löschen', 'deleteEntry', e.id)}</div></div>`;
    }).join('');
  }).join('') || '<p class="empty" style="display:block">Noch keine Einträge</p>';
}
const entryById = id => app.contest.entries.find(e => e.id === Number(id));
actions.deleteEntry = async id => {
  const e = entryById(id), name = pilotOf(e.pilotId)?.name;
  if (!(await ask({ title: 'Eintrag löschen?', text: `${name}: ${DISC[Scoring.discOf(e)]}, ${points(e.total)} Punkte`, ok: 'Löschen', danger: true }))) return;
  const before = app.contest.status;
  await change('DELETE', `${contestPath()}/entries/${id}`);
  toast(before === 'finished' && isOpen() ? 'Eintrag gelöscht, der Wettbewerb läuft wieder' : 'Eintrag gelöscht');
};
actions.editEntry = id => {
  const e = entryById(id), s = app.contest.settings, disc = Scoring.discOf(e);
  form.editing = e;
  const n = (fid, label, value, attrs = '') => `<label class="field"><span>${label}</span><input type="number" id="${fid}" min="0" value="${value ?? ''}" ${attrs}></label>`;
  const time = secs => `<div class="grid2 tight">${n('ee-min', 'Minuten', Math.floor((secs || 0) / 60))}${n('ee-sec', 'Sekunden', (secs || 0) % 60, 'max="59"')}</div>`;
  const pick = (fid, label, list, value) => `<label class="field"><span>${label}</span><select id="${fid}">${options(list, value)}</select></label>`;
  const fields = {
    precision: () => '<div class="field"><span>Flugzeugtyp</span><div class="seg" data-seg="ee-type"></div></div>' + time(e.secs) + n('ee-cm', 'Abstand in Zentimetern', e.cm),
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
    precision: () => ({ type: segValue('ee-type'), secs: time(), cm: int('ee-cm') }), limbo: () => ({ limboLevel: int('ee-limbo') }), ballon: () => ({ attempts: int('ee-ballon') }),
    gluecksrad: () => ({ multiplier: decimal('ee-factor') }), ff: () => ({ ffLoopings: int('ee-loops'), ffBalloonResult: $('ee-balloon').value, ffTimeSecs: time(), ffWheelResult: int('ee-wheel') }),
  };
  const v = read[Scoring.discOf(e)](), missing = Object.keys(v).find(k => v[k] === null && k !== 'ffWheelResult');
  if (missing) throw new Error(MISSING[missing]);
  await change('PUT', `${contestPath()}/entries/${e.id}`, { pilotId: Number($('ee-pilot').value), ...v });
  closeDialog('dlg-entry');
  toast('Eintrag gespeichert');
};

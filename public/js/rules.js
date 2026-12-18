'use strict';
// Formular für Disziplinen und Regeln, gemeinsam genutzt vom Anlegen (wiz) und Bearbeiten (cs).
const ruleState = { wiz: { heights: [], clubs: [], renames: {} }, cs: { heights: [], clubs: [], renames: {} } };
const DISC_INFO = {
  precision: 'Zum Zeitlimit möglichst nah am Flatterband landen',
  limbo: 'Unter einer Stange durchfliegen, die immer tiefer hängt',
  ballon: 'Mit möglichst wenigen Versuchen einen Ballon stechen',
  gluecksrad: 'Am Ende drehen, der Wert multipliziert die Gesamtpunkte',
  ff: 'Vereinswettbewerb mit Le-Mans-Start, Loopings, Ballon und Glücksrad. Nicht kombinierbar.',
};
const HEIGHT_PRESETS = [['bis 3 m', [300, 250, 200, 150, 100, 75, 50]], ['bis 2 m', [200, 150, 100, 75, 50]], ['bis 1,5 m', [150, 120, 100, 80, 60, 40]], ['bis 1 m', [100, 80, 60, 40, 25]]];

const numField = (id, label, value, min, max) => `<label class="field"><span>${label}</span><input type="number" id="${id}" value="${value}" min="${min}" max="${max}" inputmode="numeric"></label>`;
const rangeField = (id, label, value, action = 'rangeOut', arg = '') => `<label class="range-field"><span class="small">${label}</span><input type="range" id="${id}" min="5" max="200" step="5" value="${value}" data-input="${action}" data-arg="${arg}"><output>${value}</output></label>`;
const checkField = (id, label, on, hint = '') => `<label class="check"><input type="checkbox" id="${id}"${on ? ' checked' : ''}><span>${label}${hint ? `<span class="hint">${hint}</span>` : ''}</span></label>`;
actions.rangeOut = (_, el) => { el.nextElementSibling.value = el.value; };

function baseFields(p, c) {
  return `<label class="field"><span>Name</span><input type="text" id="${p}-name" maxlength="100" value="${esc(c.name)}"></label>
    <div class="grid2"><label class="field"><span>Datum</span><input type="text" id="${p}-date" maxlength="40" value="${esc(c.date)}" placeholder="12.07.2027"></label>
    <label class="field"><span>Ort</span><input type="text" id="${p}-location" maxlength="100" value="${esc(c.location)}"></label></div>
    <div class="field"><span>Wer darf die Rangliste sehen?</span><div class="seg" data-seg="${p}-access"></div>
      <div id="${p}-password-box"><input type="text" id="${p}-password" maxlength="100" autocomplete="off" autocapitalize="none" spellcheck="false" aria-label="Passwort für Besucher" style="margin-top:8px"${c.password === null ? ' placeholder="unverändert"' : ''} value="${esc(c.password || '')}">
      <span class="hint" style="display:block;margin-top:4px">Steht auf dem QR-Aushang. Wer den Code scannt, muss es nicht eintippen.</span></div>
      <span class="hint" id="${p}-public-hint" style="display:block;margin-top:8px">Jeder kann die Rangliste öffnen. Namen erscheinen dort gekürzt, zum Beispiel „Tim B.“.</span></div>`;
}
// password: aktuelles Passwort, '' für öffentlich, null wenn es gerade nicht abrufbar ist
function showBase(p, c) {
  $(p + '-base').innerHTML = baseFields(p, c);
  seg(p + '-access', [['password', 'Nur mit Passwort'], ['public', 'Alle, Namen gekürzt']], c.password === '' ? 'public' : 'password');
  $$(`[data-seg="${p}-access"] input`).forEach(i => { i.dataset.change = 'accessKind'; i.dataset.arg = p; });
  actions.accessKind(p);
}
actions.accessKind = p => {
  const open = segValue(p + '-access') === 'public';
  $(p + '-password-box').hidden = open;
  $(p + '-public-hint').hidden = !open;
  if (!open && !$(p + '-password').value && !$(p + '-password').placeholder) $(p + '-password').value = Privacy.newPassword();
};
function readPassword(p) {
  if (segValue(p + '-access') === 'public') return '';
  const pw = $(p + '-password').value.trim();
  if (!pw && !$(p + '-password').placeholder) { $(p + '-password').focus(); throw new Error('Bitte ein Passwort für Besucher eingeben'); }
  return pw || undefined;
}

function renderDiscs(p, s, entries = []) {
  const on = Scoring.discs(s), offer = ['precision', 'limbo', 'ballon', 'gluecksrad'];
  if (app.config.freundschaftsfliegenEnabled || on.includes('ff')) offer.push('ff');
  $(p + '-discs').innerHTML = '<div class="options">' + offer.map(d => {
    const used = entries.filter(e => Scoring.discOf(e) === d).length;
    return `<label class="option"><input type="checkbox" value="${d}" data-change="toggleDisc" data-arg="${p}"${on.includes(d) ? ' checked' : ''}${used ? ' disabled' : ''}>
      <span><strong>${DISC[d]}</strong><span class="hint">${used ? `${plural(used, 'Eintrag', 'Einträge')} vorhanden, kann nicht entfernt werden` : DISC_INFO[d]}</span></span></label>`;
  }).join('') + '</div>';
}
const chosenDiscs = p => $$(`#${p}-discs input:checked`).map(i => i.value);
actions.toggleDisc = (p, el) => {
  const boxes = $$(`#${p}-discs input`);
  if (el.checked && boxes.some(b => b !== el && b.checked && b.disabled && (b.value === 'ff' || el.value === 'ff'))) {
    el.checked = false;
    throw new Error('Freundschaftsfliegen lässt sich nicht mit anderen Disziplinen kombinieren');
  }
  if (el.checked) for (const b of boxes) if (b !== el && (b.value === 'ff' || el.value === 'ff')) b.checked = false;
  showRuleParts(p);
};
function checkDiscs(p) {
  const d = chosenDiscs(p);
  if (!d.length) throw new Error('Bitte mindestens eine Disziplin wählen');
  if (d.length === 1 && d[0] === 'gluecksrad') throw new Error('Das Glücksrad braucht eine weitere Disziplin, die es multiplizieren kann');
}

const dropHint = 'Gilt, sobald alle Durchgänge geflogen sind, und nur bei mehr als einem Durchgang';
async function renderRules(p, settings) {
  const s = { ...Scoring.DEFAULTS, ...settings }, st = ruleState[p];
  st.heights = s.limboLevels.length ? s.limboLevels.map(l => l.height) : [...HEIGHT_PRESETS[0][1]];
  st.clubs = [...s.clubs];
  st.renames = {};
  const maxLimbo = Math.max(...s.limboLevels.map(l => l.points), 0) || 100;
  $(p + '-rules').innerHTML = `
    <div class="section stack" data-rule="precision"><h3>Präzisionslandung</h3>
      ${rangeField(p + '-wTime', 'Punkte für die Zeit', s.wTime)}${rangeField(p + '-wDist', 'Punkte für den Abstand', s.wDist)}
      <div class="grid2"><div class="field"><span>Zeitlimit Motor (Min. : Sek.)</span><div class="row nowrap"><input type="number" id="${p}-lmm" min="0" max="99" value="${Math.floor(s.limitMotor / 60)}" aria-label="Motor Minuten"><input type="number" id="${p}-lms" min="0" max="59" value="${s.limitMotor % 60}" aria-label="Motor Sekunden"></div></div>
      <div class="field"><span>Zeitlimit Segler (Min. : Sek.)</span><div class="row nowrap"><input type="number" id="${p}-lsm" min="0" max="99" value="${Math.floor(s.limitSail / 60)}" aria-label="Segler Minuten"><input type="number" id="${p}-lss" min="0" max="59" value="${s.limitSail % 60}" aria-label="Segler Sekunden"></div></div>
      ${numField(p + '-maxDist', 'Größter gewerteter Abstand (cm)', s.maxDist, 1, 100000)}${numField(p + '-distStep', 'Schrittweite (cm)', s.distStep, 1, 10000)}
      ${numField(p + '-rounds', 'Durchgänge', s.rounds, 1, 50)}</div>
      <p class="hint">Volle Zeitpunkte gibt es genau beim Limit. Beim Abstand zählt die erste Schrittweite voll, danach sinkt die Punktzahl je Schritt bis auf 0.</p>
      ${checkField(p + '-dropWorst', 'Schlechtesten Durchgang streichen', s.dropWorst, dropHint)}</div>
    <div class="section stack" data-rule="limbo"><h3>Limbo</h3>
      ${numField(p + '-limboRounds', 'Durchgänge', s.limboRounds, 1, 50)}
      ${rangeField(p + '-limboMax', 'Punkte für die niedrigste Höhe', maxLimbo, 'limboMax', p)}
      <div class="field"><span>Höhen in cm</span><div class="row" style="margin-bottom:8px">${HEIGHT_PRESETS.map(([t], i) => `<button class="btn sm" data-click="limboPreset" data-arg="${p}:${i}">${t}</button>`).join('')}</div>
      <div id="${p}-heights" class="stack" style="--gap:8px"></div><button class="btn sm" data-click="limboAdd" data-arg="${p}" style="margin-top:8px">Höhe hinzufügen</button></div>
      ${checkField(p + '-dropWorstLimbo', 'Schlechtesten Durchgang streichen', s.dropWorstLimbo, dropHint)}</div>
    <div class="section stack" data-rule="ballon"><h3>Ballonstechen</h3>
      <div class="grid2">${numField(p + '-ballonRounds', 'Durchgänge', s.ballonRounds, 1, 50)}${numField(p + '-ballonAttempts', 'Versuche je Durchgang', s.ballonAttempts, 1, 50)}</div>
      ${rangeField(p + '-ballonMaxPts', 'Punkte für den ersten Versuch', s.ballonMaxPts)}
      <p class="hint">Jeder weitere Versuch bringt weniger Punkte, kein Treffer 0.</p>
      ${checkField(p + '-dropWorstBallon', 'Schlechtesten Durchgang streichen', s.dropWorstBallon, dropHint)}</div>
    <div class="section stack" data-rule="ff"><h3>Freundschaftsfliegen</h3>
      <div class="grid2">${numField(p + '-ffMinTeamSize', 'Mindestzahl Piloten je Verein', s.ffMinTeamSize, 1, 100)}${numField(p + '-ffMissingPilotPenalty', 'Abzug je fehlendem Piloten', s.ffMissingPilotPenalty, 0, 10000)}</div>
      <details><summary>Ablauf und Punkte</summary><div class="hint" style="margin-top:8px">
        <p>Auf Kommando läuft der Pilot zum Modell, startet und fliegt vier Loopings, abwechselnd rechts und links auf einem Bein stehend. Danach folgen bis zu drei Anflüge auf den Ballon, ein Berühren der Stange gilt als Treffer. Mit Abgabe des Wollfadens stoppt die Zeit. Am Ende dreht jeder einmal das Rad.</p>
        <p style="margin-top:8px">400 Punkte Vorgabe, je Looping +50 oder −50. Ballon: erster Anflug +100, zweiter +50, dritter 0. Kein Treffer oder Landung nach dem zweiten Anflug −150, Landung nach dem ersten −100. Jede Sekunde −1, Rad-Wert × 10.</p>
        <p style="margin-top:8px">Der Verein erhält den Mittelwert seiner Piloten abzüglich des Abzugs für fehlende Piloten.</p></div></details></div>
    <div class="section stack"><h3>Vereine</h3>
      <div data-rule="noff">${checkField(p + '-clubsEnabled', 'Vereinswertung', s.clubsEnabled)}</div>
      <div class="stack" id="${p}-clubs-box"><div class="field" data-rule="noff"><span>Vereinsergebnis</span><div class="seg" data-seg="${p}-clubAverage"></div></div>
        <div class="list" id="${p}-club-list"></div>
        <div class="row nowrap"><input type="text" id="${p}-club" maxlength="100" placeholder="Vereinsname" aria-label="Vereinsname" data-enter="clubAdd" data-arg="${p}"><button class="btn" data-click="clubAdd" data-arg="${p}">Hinzufügen</button></div></div></div>
    <div class="section stack"><h3>Präsentation</h3>
      ${checkField(p + '-tensionMode', 'Spannungsmodus', s.tensionMode, 'Verdeckt die Rangliste im letzten Durchgang, bis alle geflogen sind')}
      <div class="field"><span>Musik zur Siegerehrung</span><div class="row nowrap"><select id="${p}-fanfareStyle" aria-label="Musik zur Siegerehrung"></select><button class="btn only" data-click="previewSound" data-arg="${p}-fanfareStyle" aria-label="Anhören">${icon('play')}</button></div></div></div>`;
  seg(p + '-clubAverage', [['sum', 'Summe der Piloten'], ['avg', 'Mittelwert']], s.clubAverage ? 'avg' : 'sum');
  $(p + '-clubsEnabled').dataset.change = 'ruleParts';
  $(p + '-clubsEnabled').dataset.arg = p;
  renderHeights(p);
  renderClubs(p);
  showRuleParts(p);
  await fillSounds(p + '-fanfareStyle', s.fanfareStyle, true);
}
function showRuleParts(p) {
  if (!$(p + '-clubsEnabled')) return;
  const d = chosenDiscs(p), ff = d.includes('ff');
  for (const el of $$(`#${p}-rules [data-rule]`)) el.hidden = el.dataset.rule === 'noff' ? ff : !d.includes(el.dataset.rule);
  $(p + '-clubs-box').hidden = !ff && !$(p + '-clubsEnabled').checked;
}
actions.ruleParts = p => showRuleParts(p);

function renderHeights(p) {
  const levels = Scoring.limboLevels(ruleState[p].heights, int(p + '-limboMax'));
  $(p + '-heights').innerHTML = ruleState[p].heights.map((h, i) => `<div class="row nowrap" style="margin-top:8px">
    <input type="number" min="1" max="10000" value="${h || ''}" data-input="limboHeight" data-arg="${p}:${i}" aria-label="Höhe in cm" style="max-width:140px">
    <span class="hint grow" data-pts="${i}"></span>${iconBtn('x', 'Höhe entfernen', 'limboRemove', `${p}:${i}`)}</div>`).join('');
  paintHeights(p, levels);
}
function paintHeights(p, levels = Scoring.limboLevels(ruleState[p].heights, int(p + '-limboMax'))) {
  ruleState[p].heights.forEach((h, i) => {
    document.querySelector(`#${p}-heights [data-pts="${i}"]`).textContent = h > 0 ? plural(levels.find(l => l.height === h).points, 'Punkt', 'Punkte') : '';
  });
}
const pair = arg => { const [p, i] = arg.split(':'); return [p, Number(i)]; };
actions.limboMax = (p, el) => { actions.rangeOut(p, el); paintHeights(p); };
actions.limboPreset = arg => { const [p, i] = pair(arg); ruleState[p].heights = [...HEIGHT_PRESETS[i][1]]; renderHeights(p); };
actions.limboHeight = (arg, el) => { const [p, i] = pair(arg); ruleState[p].heights[i] = parseInt(el.value, 10) || 0; paintHeights(p); };
actions.limboRemove = arg => {
  const [p, i] = pair(arg);
  if (ruleState[p].heights.length < 2) throw new Error('Mindestens eine Höhe ist nötig');
  ruleState[p].heights.splice(i, 1);
  renderHeights(p);
};
actions.limboAdd = p => {
  const h = ruleState[p].heights, low = Math.min(...h.filter(x => x > 0), 125);
  h.push(Math.max(5, low > 25 ? low - 25 : low - 5));
  renderHeights(p);
};

function renderClubs(p) {
  $(p + '-club-list').innerHTML = ruleState[p].clubs.map((c, i) => `<div><span class="name grow">${esc(c)}</span>
    ${iconBtn('pencil', 'Umbenennen', 'clubRename', `${p}:${i}`)}${iconBtn('x', 'Entfernen', 'clubRemove', `${p}:${i}`)}</div>`).join('') || '<p class="hint">Noch keine Vereine</p>';
  if (p === 'wiz') wizClubs();
}
const clubKnown = (p, name, except) => ruleState[p].clubs.some((c, i) => i !== except && c.toLowerCase() === name.toLowerCase());
actions.clubAdd = p => {
  const el = $(p + '-club'), name = el.value.trim();
  if (!name) return;
  if (clubKnown(p, name)) throw new Error('Der Verein steht schon in der Liste');
  ruleState[p].clubs.push(name);
  el.value = '';
  renderClubs(p);
};
actions.clubRename = async arg => {
  const [p, i] = pair(arg), st = ruleState[p], old = st.clubs[i];
  const name = await ask({ title: 'Verein umbenennen', ok: 'Umbenennen', input: old });
  if (!name || name === old) return;
  if (clubKnown(p, name, i)) throw new Error('Der Verein steht schon in der Liste');
  st.clubs[i] = name;
  // Mehrfaches Umbenennen auf den ursprünglichen Namen zurückführen.
  const first = Object.keys(st.renames).find(k => st.renames[k] === old) || old;
  st.renames[first] = name;
  if (p === 'wiz') for (const x of wiz.participants) if (x.club === old) x.club = name;
  renderClubs(p);
};
actions.clubRemove = async arg => {
  const [p, i] = pair(arg), name = ruleState[p].clubs[i];
  const used = (p === 'cs' ? app.editing.participants : wiz.participants).filter(x => x.club === name);
  if (used.length && !(await ask({ title: `„${name}“ entfernen?`, text: `${plural(used.length, 'Teilnehmer ist', 'Teilnehmer sind')} diesem Verein zugeordnet und behalten die Zuordnung in der Vereinswertung.`, ok: 'Entfernen', danger: true }))) return;
  ruleState[p].clubs.splice(i, 1);
  renderClubs(p);
};

function readRules(p) {
  const s = { disciplines: chosenDiscs(p) }, ff = s.disciplines.includes('ff');
  const keep = (id, min) => { const n = int(`${p}-${id}`); if (n !== null && n >= min) s[id] = n; };
  ['wTime', 'wDist', 'ffMissingPilotPenalty'].forEach(k => keep(k, 0));
  ['maxDist', 'distStep', 'rounds', 'limboRounds', 'ballonRounds', 'ballonAttempts', 'ballonMaxPts', 'ffMinTeamSize'].forEach(k => keep(k, 1));
  s.limitMotor = (int(p + '-lmm') || 0) * 60 + (int(p + '-lms') || 0) || 60;
  s.limitSail = (int(p + '-lsm') || 0) * 60 + (int(p + '-lss') || 0) || 120;
  for (const k of ['dropWorst', 'dropWorstLimbo', 'dropWorstBallon', 'tensionMode']) s[k] = $(`${p}-${k}`).checked;
  s.limboLevels = s.disciplines.includes('limbo') ? Scoring.limboLevels(ruleState[p].heights, int(p + '-limboMax')) : [];
  if (s.disciplines.includes('limbo') && !s.limboLevels.length) throw new Error('Limbo braucht mindestens eine Höhe');
  s.fanfareStyle = $(p + '-fanfareStyle').value;
  s.clubsEnabled = ff || $(p + '-clubsEnabled').checked;
  s.clubAverage = ff || segValue(p + '-clubAverage') === 'avg';
  s.clubs = [...ruleState[p].clubs];
  return s;
}

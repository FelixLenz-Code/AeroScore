// Punkteberechnung. Einzige Stelle im Projekt, an der Punkte entstehen:
// Der Server berechnet damit die gespeicherten Werte, die App die Vorschau.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Scoring = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DISCIPLINES = ['precision', 'limbo', 'ballon', 'gluecksrad', 'ff'];

  const DEFAULTS = {
    disciplines: ['precision'],
    wTime: 50, wDist: 50, limitMotor: 60, limitSail: 120, maxDist: 500, distStep: 10,
    rounds: 3, dropWorst: false,
    limboRounds: 3, limboLevels: [], dropWorstLimbo: false,
    ballonRounds: 1, ballonAttempts: 3, ballonMaxPts: 50, dropWorstBallon: false,
    tensionMode: false, fanfareStyle: '',
    clubsEnabled: false, clubs: [], clubAverage: false,
    ffMinTeamSize: 5, ffMissingPilotPenalty: 30,
  };

  const FF_BALLOON = { hit1: 100, hit2: 50, hit3: 0, miss: -150, landed1: -100, landed2: -150 };

  const discOf = e => e.discipline || 'precision';

  function discs(s) {
    const d = Array.isArray(s.disciplines) && s.disciplines.length ? s.disciplines : ['precision'];
    return DISCIPLINES.filter(x => d.includes(x));
  }

  function rounds(s, disc) {
    if (disc === 'limbo') return s.limboRounds || DEFAULTS.limboRounds;
    if (disc === 'ballon') return s.ballonRounds || DEFAULTS.ballonRounds;
    if (disc === 'gluecksrad' || disc === 'ff') return 1;
    return s.rounds || DEFAULTS.rounds;
  }

  // Volle Punkte exakt beim Limit, Abweichung in beide Richtungen kostet linear.
  function timePoints(s, secs, type) {
    const limit = (type === 'motor' ? s.limitMotor : s.limitSail) || (type === 'motor' ? 60 : 120);
    return Math.round(s.wTime * Math.max(0, 1 - Math.abs(secs - limit) / limit));
  }

  // Innerhalb der ersten Schrittweite volle Punkte, danach je Schritt weniger, ab maxDist 0.
  function distPoints(s, cm) {
    const max = s.maxDist, step = s.distStep;
    if (cm > max) return 0;
    if (cm <= step) return s.wDist;
    const steps = Math.max(1, Math.ceil((max - step) / step));
    return Math.round(s.wDist * Math.max(0, 1 - Math.ceil((cm - step) / step) / steps));
  }

  // Wer 75 cm schafft, hat auch jede höhere Stufe geschafft. Es zählt die wertvollste davon.
  function limboPoints(s, level) {
    if (!level) return 0;
    return (s.limboLevels || []).reduce((best, l) => l.height >= level ? Math.max(best, l.points) : best, 0);
  }

  function ballonPoints(s, attempts) {
    if (!attempts) return 0;
    const n = s.ballonAttempts || DEFAULTS.ballonAttempts;
    const max = s.ballonMaxPts || DEFAULTS.ballonMaxPts;
    return Math.max(1, Math.round(max * (n - attempts + 1) / n));
  }

  // Punkte je Limbo-Stufe: niedrigste Höhe = volle Punktzahl, nach oben hin abfallend.
  function limboLevels(heights, maxPts) {
    const sorted = [...new Set(heights.filter(h => h > 0))].sort((a, b) => b - a);
    return sorted.map((height, i) => ({
      height,
      points: i === sorted.length - 1 ? maxPts : Math.max(1, Math.round(maxPts * Math.pow((i + 1) / sorted.length, 1.8))),
    }));
  }

  const ffLoopPoints = n => n * 50 - (4 - n) * 50;

  function ffFlightScore(loopings, balloon, secs) {
    if (loopings === null || loopings === undefined || !(balloon in FF_BALLOON)) return null;
    return 400 + ffLoopPoints(loopings) + FF_BALLOON[balloon] - (secs || 0);
  }

  const hasWheel = e => !!e && e.ffWheelResult !== null && e.ffWheelResult !== undefined;

  function dropActive(s, disc) {
    const on = disc === 'precision' ? s.dropWorst : disc === 'limbo' ? s.dropWorstLimbo : disc === 'ballon' ? s.dropWorstBallon : false;
    // Bei nur einem Durchgang gibt es nichts zu streichen.
    return !!on && rounds(s, disc) > 1;
  }

  // Ergebnis eines Piloten in einer Disziplin.
  function discResult(s, entries, pilotId, disc) {
    const all = entries.filter(e => e.pilotId === pilotId && discOf(e) === disc);
    const needed = rounds(s, disc);
    let dropped = null;
    if (dropActive(s, disc) && all.length >= needed) {
      dropped = all.reduce((w, e) => e.total < w.total ? e : w, all[0]);
    }
    const counted = all.filter(e => e !== dropped);
    const total = counted.reduce((sum, e) => sum + e.total, 0);
    const best = counted.reduce((b, e) => !b || e.total > b.total ? e : b, null);
    return { disc, all, counted, dropped, best, total, runs: all.length, rounds: needed };
  }

  // Summe aller Disziplinen vor dem Glücksrad.
  function baseScore(s, entries, pilotId) {
    return discs(s).filter(d => d !== 'gluecksrad')
      .reduce((sum, d) => sum + discResult(s, entries, pilotId, d).total, 0);
  }

  function pilotTotal(s, entries, pilotId) {
    if (discs(s).includes('gluecksrad')) {
      const wheel = entries.find(e => e.pilotId === pilotId && e.discipline === 'gluecksrad');
      if (wheel) return wheel.total;
    }
    return baseScore(s, entries, pilotId);
  }

  function computeEntry(s, e) {
    const disc = discOf(e);
    if (disc === 'precision' && e.void) return { ...e, timePoints: 0, distPoints: 0, total: 0 };
    if (disc === 'precision') {
      const tp = timePoints(s, e.secs || 0, e.type), dp = distPoints(s, e.cm || 0);
      return { ...e, timePoints: tp, distPoints: dp, total: tp + dp };
    }
    if (disc === 'limbo') return { ...e, total: limboPoints(s, e.limboLevel) };
    if (disc === 'ballon') return { ...e, total: ballonPoints(s, e.attempts) };
    if (disc === 'ff') {
      const flight = ffFlightScore(e.ffLoopings, e.ffBalloonResult, e.ffTimeSecs) || 0;
      return { ...e, total: flight + (hasWheel(e) ? e.ffWheelResult * 10 : 0) };
    }
    return e;
  }

  // Alle Einträge neu berechnen. Das Glücksrad zuletzt, weil es auf den anderen aufbaut.
  function recalc(s, entries) {
    const done = entries.map(e => discOf(e) === 'gluecksrad' ? e : computeEntry(s, e));
    return done.map(e => {
      if (discOf(e) !== 'gluecksrad') return e;
      const base = baseScore(s, done, e.pilotId);
      return { ...e, baseScore: base, total: Math.round(base * (e.multiplier ?? 1)) };
    });
  }

  function isDiscDone(s, entries, pilotId, disc) {
    if (disc === 'ff-wheel') return hasWheel(entries.find(e => e.pilotId === pilotId && e.discipline === 'ff'));
    return entries.filter(e => e.pilotId === pilotId && discOf(e) === disc).length >= rounds(s, disc);
  }

  function isPilotDone(s, entries, pilotId) {
    const d = discs(s);
    return d.every(x => isDiscDone(s, entries, pilotId, x)) && (!d.includes('ff') || isDiscDone(s, entries, pilotId, 'ff-wheel'));
  }

  // Ausgeschiedene Piloten halten den Abschluss nicht auf.
  function isContestDone(s, participants, entries) {
    const active = participants.filter(p => !p.lost);
    return active.length > 0 && active.every(p => isPilotDone(s, entries, p.id));
  }

  // Gleichstand ergibt gleichen Rang, danach wird übersprungen (1, 1, 3).
  function rank(rows, key = 'total') {
    const sorted = [...rows].sort((a, b) => b[key] - a[key]);
    return sorted.map(r => ({
      ...r,
      rank: sorted.filter(x => x[key] > r[key]).length + 1,
      tie: sorted.filter(x => x[key] === r[key]).length > 1,
    }));
  }

  function ranking(s, participants, entries) {
    return rank(participants.map(pilot => ({
      pilot,
      total: pilotTotal(s, entries, pilot.id),
      results: discs(s).map(d => discResult(s, entries, pilot.id, d)),
    })));
  }

  function clubRanking(s, participants, entries) {
    const clubs = new Map();
    for (const p of participants) {
      if (p.lost) continue;
      const name = (p.club || '').trim();
      if (!clubs.has(name)) clubs.set(name, { name, sum: 0, members: [] });
      const total = pilotTotal(s, entries, p.id);
      const c = clubs.get(name);
      c.sum += total;
      c.members.push({ name: p.name, youth: p.youth, total });
    }
    const ff = discs(s).includes('ff');
    const rows = [...clubs.values()].map(c => {
      const missing = ff && c.name ? Math.max(0, (s.ffMinTeamSize ?? 5) - c.members.length) : 0;
      const penalty = missing * (s.ffMissingPilotPenalty ?? 30);
      const raw = s.clubAverage ? c.sum / c.members.length : c.sum;
      return { ...c, penalty, score: raw - penalty, members: c.members.sort((a, b) => b.total - a.total) };
    });
    // Piloten ohne Verein bilden keine Mannschaft und nehmen deshalb keinem Verein einen Platz weg.
    return [...rank(rows.filter(c => c.name), 'score'), ...rows.filter(c => !c.name).map(c => ({ ...c, rank: null, tie: false }))];
  }

  // Spannungsmodus: Rangliste im letzten Durchgang verdecken.
  function isTense(s, participants, entries) {
    if (!s.tensionMode) return false;
    const ids = participants.filter(p => !p.lost).map(p => p.id);
    if (!ids.length) return false;
    const d = discs(s);
    if (d.includes('ff')) {
      return ids.every(id => isDiscDone(s, entries, id, 'ff')) && !ids.every(id => isDiscDone(s, entries, id, 'ff-wheel'));
    }
    const scoring = d.filter(x => x !== 'gluecksrad');
    const needed = scoring.reduce((sum, x) => sum + rounds(s, x), 0);
    const flown = ids.map(id => entries.filter(e => e.pilotId === id && scoring.includes(discOf(e))).length);
    return needed > 0 && Math.min(...flown) >= needed - 1 && flown.some(n => n < needed);
  }

  // Disziplin, die gerade geflogen wird.
  function activeDisc(s, participants, entries) {
    const d = discs(s), active = participants.filter(p => !p.lost);
    if (d.includes('ff')) return active.length && active.every(p => isDiscDone(s, entries, p.id, 'ff')) ? 'ff-wheel' : 'ff';
    return d.find(x => !active.every(p => isDiscDone(s, entries, p.id, x))) || d[d.length - 1];
  }

  return {
    DISCIPLINES, DEFAULTS, FF_BALLOON, discOf, discs, rounds, timePoints, distPoints, limboPoints, limboLevels,
    ballonPoints, ffLoopPoints, ffFlightScore, hasWheel, dropActive, discResult, baseScore, pilotTotal, recalc,
    isDiscDone, isPilotDone, isContestDone, rank, ranking, clubRanking, isTense, activeDisc,
  };
});

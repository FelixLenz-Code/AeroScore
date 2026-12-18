'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../public/js/scoring.js');

const set = o => ({ ...S.DEFAULTS, ...o });
const prec = (pilotId, total) => ({ pilotId, discipline: 'precision', total });

test('Zeitpunkte: Optimum beim Limit, symmetrisch, nie negativ', () => {
  const s = set();
  assert.equal(S.timePoints(s, 120, 'sail'), 50);
  assert.equal(S.timePoints(s, 60, 'motor'), 50);
  assert.equal(S.timePoints(s, 90, 'sail'), S.timePoints(s, 150, 'sail'));
  assert.equal(S.timePoints(s, 9999, 'sail'), 0);
});

test('Abstandspunkte sind für alle Einstellungen endlich, fallend und nie negativ', () => {
  for (const maxDist of [1, 10, 15, 100, 500, 505]) for (const distStep of [1, 10, 100, 1000]) {
    const s = set({ maxDist, distStep });
    let prev = Infinity;
    for (let cm = 0; cm <= maxDist + 20; cm++) {
      const p = S.distPoints(s, cm);
      assert.ok(Number.isFinite(p) && p >= 0 && p <= prev, `${maxDist}/${distStep}/${cm} = ${p}`);
      prev = p;
    }
  }
  assert.equal(S.distPoints(set(), 10), 50);
  assert.equal(S.distPoints(set(), 300), 20);
  assert.equal(S.distPoints(set(), 501), 0);
});

test('Ballon und Limbo', () => {
  const s = set({ limboLevels: S.limboLevels([300, 200, 100], 100) });
  assert.deepEqual([1, 2, 3, 0].map(a => S.ballonPoints(s, a)), [50, 33, 17, 0]);
  assert.equal(S.limboPoints(s, 100), 100);
  assert.equal(S.limboPoints(s, 0), 0);
  assert.equal(S.limboPoints(s, 150), S.limboPoints(s, 200));
  assert.equal(S.limboPoints(s, 400), 0);
});

test('Freundschaftsfliegen', () => {
  assert.equal(S.ffFlightScore(4, 'hit1', 100), 600);
  assert.equal(S.ffFlightScore(0, 'miss', 0), 50);
  assert.equal(S.ffFlightScore(null, 'hit1', 0), null);
  const s = set({ disciplines: ['ff'] });
  const [e] = S.recalc(s, [{ id: 1, pilotId: 1, discipline: 'ff', ffLoopings: 4, ffBalloonResult: 'hit1', ffTimeSecs: 100, ffWheelResult: 0 }]);
  assert.equal(e.total, 600);
  assert.equal(S.hasWheel(e), true);
});

test('Streichergebnis: erst nach allen Durchgängen, nie bei nur einem', () => {
  const s = set({ rounds: 3, dropWorst: true });
  assert.equal(S.discResult(s, [prec(1, 10), prec(1, 20)], 1, 'precision').total, 30);
  assert.equal(S.discResult(s, [prec(1, 10), prec(1, 20), prec(1, 5)], 1, 'precision').total, 30);
  assert.equal(S.discResult(set({ rounds: 1, dropWorst: true }), [prec(1, 40)], 1, 'precision').total, 40);
  const b = set({ disciplines: ['ballon'], ballonRounds: 2, rounds: 5, dropWorstBallon: true });
  const be = [50, 17].map(total => ({ pilotId: 1, discipline: 'ballon', total }));
  assert.equal(S.ranking(b, [{ id: 1 }], be)[0].total, 50);
});

test('Glücksrad rechnet immer mit dem aktuellen Stand, auch mit Faktor 0', () => {
  const s = set({ disciplines: ['ballon', 'gluecksrad'] });
  const ballon = { id: 1, pilotId: 1, discipline: 'ballon', attempts: 1 };
  const rad = m => ({ id: 2, pilotId: 1, discipline: 'gluecksrad', multiplier: m, total: 9999 });
  assert.equal(S.recalc(s, [ballon, rad(3)])[1].total, 150);
  assert.equal(S.recalc(s, [rad(3)])[0].total, 0);
  assert.equal(S.pilotTotal(s, S.recalc(s, [ballon, rad(0)]), 1), 0);
});

test('Gleichstand, Vereinswertung und Malus', () => {
  assert.deepEqual(S.rank([{ total: 5 }, { total: 9 }, { total: 9 }]).map(r => r.rank), [1, 1, 3]);
  const s = set({ disciplines: ['ff'], clubAverage: true, ffMinTeamSize: 2, ffMissingPilotPenalty: 0 });
  const p = [{ id: 1, name: 'A', club: 'X' }, { id: 2, name: 'B', club: 'Y', lost: true }];
  const e = [{ pilotId: 1, discipline: 'ff', total: 500 }];
  assert.equal(S.clubRanking(s, p, e)[0].score, 500);
  assert.equal(S.clubRanking({ ...s, ffMissingPilotPenalty: 30 }, p, e)[0].score, 470);
  assert.equal(S.clubRanking(s, p, e).length, 1);
});

test('Piloten ohne Verein nehmen keinem Verein den Platz weg', () => {
  const s = set(), p = [{ id: 1, name: 'A' }, { id: 2, name: 'B', club: 'X' }];
  assert.deepEqual(S.clubRanking(s, p, [prec(1, 90), prec(2, 10)]).map(c => [c.name, c.rank]), [['X', 1], ['', null]]);
});

test('Abschluss und Spannungsmodus ignorieren ausgeschiedene Piloten', () => {
  const s = set({ rounds: 2, tensionMode: true }), p = [{ id: 1 }, { id: 2, lost: true }];
  assert.equal(S.isContestDone(s, p, [prec(1, 1)]), false);
  assert.equal(S.isTense(s, p, [prec(1, 1)]), true);
  assert.equal(S.isContestDone(s, p, [prec(1, 1), prec(1, 1)]), true);
  assert.equal(S.isTense(s, p, [prec(1, 1), prec(1, 1)]), false);
  assert.equal(S.isContestDone(s, [], []), false);
});

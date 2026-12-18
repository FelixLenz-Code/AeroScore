'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { shortNames, newPassword } = require('../public/js/privacy.js');

const short = (...names) => [...shortNames(names.map((name, i) => ({ id: i + 1, name, number: i + 1 }))).values()];

test('Vorname und Initial', () => {
  assert.deepEqual(short('Jana Vogt', 'Karl von Berg', 'Dr. Eva Maria Krämer', 'Öztürk, Emre', 'Pixel'), ['Jana V.', 'Karl B.', 'Eva K.', 'Emre Ö.', 'Pixel']);
});
test('Doppelte bleiben unterscheidbar', () => {
  assert.deepEqual(short('Tim Berger', 'Tim Brandt', 'Tim Vogt'), ['Tim Be.', 'Tim Br.', 'Tim V.']);
  assert.deepEqual(short('Tim Schmidt', 'Tim Schmitz', 'Tim Sommer'), ['Tim Sch. (Nr. 1)', 'Tim Sch. (Nr. 2)', 'Tim So.']);
  assert.deepEqual(short('Tim', 'tim'), ['Tim (Nr. 1)', 'tim (Nr. 2)']);
  const names = ['Tim A', 'Tim Ab', 'Tim Abc', 'Tim Abcd', 'Tim Abcde', 'TIM ABCDE'];
  assert.equal(new Set(short(...names)).size, names.length);
});
test('Besucherpasswörter sind tippbar und verschieden', () => {
  const set = new Set(Array.from({ length: 50 }, newPassword));
  assert.ok(set.size > 45);
  for (const p of set) assert.match(p, /^[a-z]+\d{4}$/);
});

test('Alle Skripte der Oberfläche sind gültig und im Offline-Speicher gelistet', () => {
  const fs = require('fs'), path = require('path'), vm = require('vm'), dir = path.join(__dirname, '../public');
  const sw = fs.readFileSync(path.join(dir, 'sw.js'), 'utf8'), html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  for (const f of fs.readdirSync(path.join(dir, 'js'))) {
    new vm.Script(fs.readFileSync(path.join(dir, 'js', f), 'utf8'), { filename: f });
    if (f === 'setup.js') continue;
    assert.ok(html.includes(`/js/${f}`), `${f} fehlt in index.html`);
    assert.ok(sw.includes(`'${f.slice(0, -3)}'`), `${f} fehlt in sw.js`);
  }
});

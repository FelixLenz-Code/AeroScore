// Namen für öffentliche Ranglisten kürzen und Besucherpasswörter erzeugen. Für Server und App.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Privacy = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const TITLE = /^(dr|prof|dipl|ing|med|mag)\.?(-ing\.?)?$/i;

  function split(name) {
    let words = String(name).trim().split(/\s+/);
    // „Berger, Tim“ wie „Tim Berger“ behandeln
    const comma = words.findIndex(w => w.endsWith(','));
    if (comma >= 0 && comma < words.length - 1) words = [...words.slice(comma + 1), ...words.slice(0, comma + 1)].map(w => w.replace(/,$/, ''));
    const plain = words.filter(w => !TITLE.test(w));
    if (plain.length) words = plain;
    return { first: words[0], last: words.length > 1 ? words[words.length - 1] : '' };
  }

  // „Tim Berger“ wird „Tim B.“. Bei gleichem Ergebnis kommen bis zu drei Buchstaben dazu
  // („Tim Be.“ und „Tim Br.“). Reicht das nicht, entscheidet die Startnummer.
  function shortNames(participants) {
    const list = participants.map(p => ({ p, ...split(p.name), n: 1 }));
    const label = x => (x.last ? `${x.first} ${[...x.last].slice(0, x.n).join('')}.` : x.first);
    const groups = () => {
      const m = new Map();
      for (const x of list) { const k = label(x).toLowerCase(); m.set(k, [...(m.get(k) || []), x]); }
      return [...m.values()].filter(g => g.length > 1);
    };
    for (let i = 0; i < 2; i++) for (const g of groups()) for (const x of g) x.n++;
    const same = new Set(groups().flat());
    return new Map(list.map(x => [x.p.id, same.has(x) ? `${label(x)} (${x.p.number ? 'Nr. ' + x.p.number : x.p.id})` : label(x)]));
  }

  const WORDS = ['adler', 'ballon', 'bussard', 'falke', 'flieger', 'habicht', 'hangwind', 'horizont', 'kranich', 'libelle', 'looping', 'milan', 'motor', 'propeller', 'pylon',
    'querruder', 'rumpf', 'schwalbe', 'segler', 'sperber', 'storch', 'tragwerk', 'thermik', 'wolke', 'windsack', 'zugvogel'];
  // Leicht abzutippen, gegen Ausprobieren schützt die Sperre nach vielen Fehlversuchen.
  function newPassword() {
    const r = globalThis.crypto.getRandomValues(new Uint32Array(2));
    return `${WORDS[r[0] % WORDS.length]}${String(r[1] % 10000).padStart(4, '0')}`;
  }
  return { shortNames, newPassword };
});

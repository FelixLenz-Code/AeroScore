'use strict';
// Fragt GitHub nach der neuesten Version, höchstens alle zwölf Stunden und nur, wenn der Administrator angemeldet ist.
// Übertragen wird dabei nichts über diese Installation. Abschalten: UPDATE_CHECK=false
const { version } = require('../package.json');

const URL = process.env.UPDATE_URL || 'https://github.com/FelixLenz-Code/AeroScore/releases/latest';
const ENABLED = process.env.UPDATE_CHECK !== 'false';
const FRESH = 12 * 60 * 60 * 1000, RETRY = 15 * 60 * 1000;
const cache = { latest: null, next: 0 };

const parts = v => v.split('.').map(Number);
function isNewer(a, b) {
  const x = parts(a), y = parts(b), i = x.findIndex((n, k) => n !== y[k]);
  return i >= 0 && x[i] > y[i];
}
async function status() {
  if (ENABLED && Date.now() > cache.next) {
    cache.next = Date.now() + RETRY; // ohne Internet nicht bei jedem Aufruf erneut warten
    try {
      // Die Adresse leitet auf .../releases/tag/v2.4.0 weiter, das Ziel selbst wird nicht geladen.
      const res = await fetch(URL, { redirect: 'manual', signal: AbortSignal.timeout(5000) });
      const latest = res.headers.get('location')?.match(/\/v(\d+\.\d+\.\d+)$/)?.[1];
      if (latest) Object.assign(cache, { latest, next: Date.now() + FRESH });
    } catch { /* offline */ }
  }
  return { version, latest: cache.latest, available: !!cache.latest && isNewer(cache.latest, version) };
}
module.exports = { status, isNewer };

'use strict';
// Bedient die App in einem echten Browser: npm run test:browser
// Bilder landen in test/browser/bilder, wenn SHOTS=1 gesetzt ist.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..', '..'), PORT = 20000 + Math.floor(Math.random() * 40000), URL = `http://localhost:${PORT}`;
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'aeroscore-browser-')), SHOTS = path.join(__dirname, 'bilder');
const problems = [];
let server, browser;
const github = require('http').createServer((req, res) => res.writeHead(302, { Location: '/releases/tag/v99.0.0' }).end());

function startServer() {
  server = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, PORT, DATA_DIR: DIR, HOST: '127.0.0.1', UPDATE_URL: `http://127.0.0.1:${github.address().port}/latest` } });
  server.stderr.on('data', d => problems.push('Server: ' + d));
  return new Promise(resolve => server.stdout.on('data', d => /Daten:/.test(d) && setTimeout(resolve, 50)));
}
async function device(options = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'de-DE', ...options });
  await context.addInitScript(() => { window.print = () => {}; });
  context.on('page', page => {
    page.setDefaultTimeout(10000);
    page.on('pageerror', e => problems.push('Fehler: ' + e.message));
    page.on('dialog', d => { problems.push('Eingeschleustes Skript: ' + d.message()); d.dismiss(); });
    page.on('console', m => { if (m.type() === 'error' && !/ERR_|status of 40[139]/.test(m.text())) problems.push(`${page.url()}: ${m.text()}`); });
  });
  const page = await context.newPage();
  const ui = {
    context, page,
    click: (action, arg) => page.locator(`[data-click="${action}"]${arg === undefined ? '' : `[data-arg="${arg}"]`}:visible`).first().click(),
    go: name => ui.click('go', name),
    toast: async re => { await page.waitForFunction(s => new RegExp(s).test(document.getElementById('toast').textContent), re.source).catch(() => {}); assert.match(await page.textContent('#toast'), re); },
    until: (fn, arg) => page.waitForFunction(fn, arg),
    shot: async (name, opts) => { if (process.env.SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, ...opts }); },
    login: async (user, password) => {
      await page.goto(URL + '/');
      await ui.click('account');
      await page.fill('#login-user', user);
      await page.fill('#login-pass', password);
      await page.press('#login-pass', 'Enter');
      await ui.until(() => app.user && app.page === 'home' && !document.getElementById('dlg-login').open);
    },
    open: async (id, tab) => { await ui.go('home'); await ui.click('enter', id); await ui.until(() => app.contest && app.page !== 'home'); if (tab) await ui.go(tab); },
    entries: n => ui.until(x => app.contest?.entries.length === x, n),
    pilot: id => page.selectOption('#entry-pilot', String(id)),
  };
  return ui;
}

test.before(async () => {
  if (process.env.SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
  await new Promise(r => github.listen(0, '127.0.0.1', r));
  await startServer();
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
});
test.after(async () => { await browser?.close(); server?.kill(); github.close(); fs.rmSync(DIR, { recursive: true, force: true }); });

test('Ein ganzer Wettkampftag', { timeout: 180000 }, async t => {
  const a = await device(), p = a.page;
  const EVIL = `Anna's "Cup" <img src=x onerror=alert(1)>`;
  let cid, ids, password;

  await t.test('Einrichten und Benutzer anlegen', async () => {
    await p.goto(URL);
    await p.waitForURL('**/setup');
    await p.fill('#code', fs.readFileSync(DIR + '/setup-code.txt', 'utf8').trim());
    await p.fill('#password', 'geheim123');
    await p.fill('#password2', 'geheim123');
    await a.click('create');
    await p.waitForSelector('#page-home:not([hidden])');
    await a.login('admin', 'geheim123');
    assert.equal(await p.locator('#home-new:visible').count(), 1, 'der Administrator kann auch Wettbewerbe anlegen');
    await a.go('users');
    await p.waitForSelector('#update :text("AeroScore 99.0.0 ist verfügbar")');
    await a.shot('update');
    await a.click('skipUpdate');
    await p.waitForSelector('#update', { state: 'hidden' });
    await p.fill('#u-name', 'anna');
    await p.fill('#u-pass', 'passwort1');
    await a.click('addUser');
    await p.waitForSelector('#user-list :text("anna")');
    await a.go('admin-settings');
    await p.waitForSelector('#logo-box .btn');
    await p.check('#cfg-ff');
    await a.click('saveConfig');
    await a.toast(/gespeichert/);
    await a.go('log');
    await p.waitForSelector('#system-log :text("Benutzer angelegt")');
    await a.shot('systemprotokoll');
    await a.click('account');
    await a.click('confirmYes');
    await a.until(() => !app.user && app.page === 'home');
  });

  await t.test('Wettbewerb anlegen, Passwort ist voreingestellt', async () => {
    await a.login('anna', 'passwort1');
    await a.click('openWizard');
    await a.click('wizMode');
    password = await p.inputValue('#wiz-password');
    assert.match(password, /^[a-z]+\d{4}$/);
    await p.fill('#wiz-name', EVIL);
    await p.fill('#wiz-date', '12.07.2027');
    await a.shot('anlegen');
    await a.click('wizNext');
    for (const d of ['limbo', 'gluecksrad']) await p.check(`#wiz-discs input[value=${d}]`);
    await a.click('wizNext');
    await p.fill('#wiz-rounds', '2');
    await p.fill('#wiz-limboRounds', '1');
    await p.check('#wiz-clubsEnabled');
    await p.fill('#wiz-club', "FC 'Wind'");
    await p.press('#wiz-club', 'Enter');
    await a.click('wizNext');
    for (const name of ['Tim Berger', '<b onclick=alert(2)>Max</b>', 'Jana Vogt']) {
      await p.fill('#wp-name', name);
      await p.selectOption('#wp-club', "FC 'Wind'");
      await p.press('#wp-name', 'Enter');
    }
    await a.click('wizNext');
    await a.toast(/angelegt/);
    await p.waitForSelector('#over-code:not(:empty)');
    assert.equal(await p.textContent('#over-code'), password);
    await a.shot('uebersicht-vorher');
    cid = await p.evaluate(() => app.contest.id);
    ids = await p.evaluate(() => byNumber(app.contest.participants).map(x => x.id));
    assert.equal(ids.length, 3);
  });

  await t.test('Startnummern per Ziehen ordnen und zurücknehmen', async () => {
    await a.go('participants');
    await p.waitForTimeout(500); // die letzte Live-Aktualisierung nach dem Anlegen abwarten
    const from = await p.locator('.grip').nth(2).boundingBox(), to = await p.locator('.grip').nth(0).boundingBox();
    await p.mouse.move(from.x + 9, from.y + 9);
    await p.mouse.down();
    await p.mouse.move(to.x + 9, to.y - 8, { steps: 5 });
    await p.mouse.up();
    await a.until(() => app.contest?.participants.find(x => x.name === 'Jana Vogt').number === 1);
    await a.go('overview');
    await a.click('contestLog');
    await a.click('undoLog');
    await p.waitForSelector('#dlg-confirm[open]');
    await a.shot('rueckfrage');
    await a.click('confirmYes');
    await a.toast(/Rückgängig gemacht/);
    await a.shot('protokoll');
    await a.until(() => app.contest?.participants.find(x => x.name === 'Jana Vogt').number === 3);
    await p.locator('#dlg-log [data-click=closeDialog]').click();
  });

  const b = await device(), q = b.page;
  const measure = async (secs, cm) => {
    if (!(await p.isChecked('#time-manual'))) await p.check('#time-manual');
    await p.fill('#time-min', String(Math.floor(secs / 60)));
    await p.fill('#time-sec', String(secs % 60));
    await p.fill('#dist-cm', String(cm));
  };

  await t.test('Werten: Vorschlag, Enter, Rückfrage, Rückgängig, Doppelklick', async () => {
    await b.login('anna', 'passwort1');
    await b.open(cid, 'entry');
    await b.click('entryDisc', 'limbo');
    await b.click('entryPick', 'limbo:100');
    await a.go('entry');
    assert.equal(await p.inputValue('#entry-pilot'), String(ids[0]), 'erster Pilot ist vorausgewählt');
    await a.click('saveEntry');
    await a.toast(/Zeit stoppen/);
    await measure(115, 35);
    await p.press('#dist-cm', 'Enter');
    await a.entries(1);
    assert.equal(await p.inputValue('#entry-pilot'), String(ids[1]), 'nächster Pilot');
    await b.entries(1);
    assert.equal(await q.getAttribute('[data-arg="limbo:100"]', 'aria-pressed'), 'true', 'Eingabe am zweiten Gerät bleibt');
    await a.click('undo');
    await p.waitForSelector('#dlg-confirm[open]');
    await a.entries(1);
    await a.click('confirmYes');
    await a.entries(0);
    await a.pilot(ids[0]); await measure(115, 35); await a.click('saveEntry'); await a.entries(1);
    await a.pilot(ids[0]); await measure(110, 60); await a.click('saveEntry');
    await p.waitForSelector('#dlg-confirm[open]');
    await a.click('confirmYes');
    await a.entries(2);
    await a.pilot(ids[1]); await measure(120, 5);
    await p.evaluate(() => { const s = document.getElementById('entry-save'); s.click(); s.click(); });
    await a.entries(3);
    await p.waitForTimeout(400);
    assert.equal(await p.evaluate(() => app.contest.entries.length), 3, 'Doppelklick speichert einmal');
    await a.shot('wertung', { fullPage: true });
  });

  await t.test('Zwei Geräte werten denselben Durchgang', async () => {
    await b.click('entryDisc', 'precision');
    await b.entries(3);
    // Das zweite Gerät hat den neuen Stand noch nicht gesehen.
    await q.evaluate(() => { app.contest.entries.pop(); });
    await b.pilot(ids[1]);
    await q.check('#entry-void');
    await b.shot('ohne-wertung');
    await b.click('saveEntry');
    await q.waitForSelector('#dlg-confirm[open]');
    assert.match(await q.textContent('#confirm-text'), /anderen Gerät gewertet/);
    await q.locator('#dlg-confirm [data-click=closeDialog]').click();
    assert.equal(await p.evaluate(() => app.contest.entries.length), 3);
    await q.uncheck('#entry-void');
  });

  await t.test('Stoppuhr übersteht das Neuladen', async () => {
    await p.uncheck('#time-manual');
    await a.pilot(ids[2]);
    await a.click('clockToggle');
    await p.waitForTimeout(1200);
    await p.reload();
    await a.until(() => app.page === 'entry' && watch.startedAt);
    await p.waitForTimeout(1000);
    await a.click('clockToggle');
    assert.ok(await p.evaluate(() => watchSecs()) >= 2);
    assert.equal(await p.inputValue('#entry-pilot'), String(ids[2]));
    await p.fill('#dist-m', '1');
    await a.click('saveEntry');
    await a.entries(4);
  });

  await t.test('Außenlandung', async () => {
    await a.pilot(ids[1]); await p.check('#entry-void'); await a.click('saveEntry'); await a.entries(5);
    assert.equal(await p.evaluate(() => app.contest.entries.at(-1).total), 0);
    assert.equal(await p.isChecked('#entry-void'), false);
  });

  await t.test('Offline weiterarbeiten, Abbruch beim Übertragen überstehen', async () => {
    await a.until(() => navigator.serviceWorker.controller);
    await a.context.setOffline(true);
    await a.go('participants');
    await p.fill('#p-name', 'Offline Otto');
    await a.click('addParticipant');
    await p.waitForSelector('.is-pending');
    await a.go('entry');
    await a.click('entryDisc', 'limbo');
    await p.selectOption('#entry-pilot', { index: 4 });
    await a.click('entryPick', 'limbo:75');
    await a.click('saveEntry');
    await a.toast(/auf diesem Gerät/);
    await p.reload();
    await a.entries(6);
    // Der Teilnehmer geht durch, der Eintrag noch nicht.
    await p.route('**/entries', r => r.abort());
    await a.context.setOffline(false);
    await a.until(() => myQueue().length === 1);
    await p.reload();
    await a.until(() => app.page);
    await p.unroute('**/entries');
    await p.evaluate(() => sync());
    await a.until(() => myQueue().length === 0);
    await b.until(() => app.contest?.participants.length === 4 && app.contest.entries.length === 6);
  });

  await t.test('Serverausfall trotz WLAN', async () => {
    server.kill('SIGKILL');
    await a.go('entry');
    await a.click('entryDisc', 'limbo');
    await a.pilot(ids[0]);
    await a.click('entryPick', 'limbo:50');
    await a.click('saveEntry');
    await a.toast(/auf diesem Gerät/);
    await startServer();
    await a.until(() => myQueue().length === 0 && app.contest?.entries.length === 7 && app.contest.entries.every(e => e.id > 0));
  });

  await t.test('Letzte Wertungen, Beamer und Siegerehrung', async () => {
    const otto = await p.evaluate(() => app.contest.participants.find(x => x.name === 'Offline Otto').id);
    await a.go('participants');
    await a.click('editParticipant', otto);
    await p.check('#ep-lost');
    await a.click('saveParticipant');
    await a.until(() => app.contest?.participants.some(x => x.lost));
    await a.go('overview');
    await a.shot('uebersicht-laeuft');
    await a.click('openBeamer');
    await p.waitForSelector('#beamer-qr img');
    await b.click('entryDisc', 'precision');
    await b.pilot(ids[2]); await q.check('#time-manual'); await q.fill('#time-min', '2'); await q.fill('#dist-cm', '20'); await b.click('saveEntry');
    if (await q.locator('#dlg-confirm[open]').count()) await b.click('confirmYes');
    await b.entries(8);
    await b.click('entryDisc', 'limbo');
    for (const [i, h] of [[1, 100], [2, 150]]) { await b.pilot(ids[i]); await b.click('entryPick', 'limbo:' + h); await b.click('saveEntry'); await b.entries(8 + i); }
    await b.click('entryDisc', 'gluecksrad');
    for (const [i, m] of ['2', '0', '1.5'].entries()) { await b.pilot(ids[i]); await q.fill('#wheel-factor', m); await b.click('saveEntry'); await b.entries(11 + i); }
    await p.waitForSelector('#podium');
    await a.click('closePodium');
    await p.keyboard.press('Escape');
    await p.waitForSelector('#beamer', { state: 'hidden' });
    assert.equal(await p.evaluate(id => Scoring.pilotTotal(app.contest.settings, app.contest.entries, id), ids[1]), 0, 'Faktor 0');
  });

  await t.test('Urkunden, Ergebnisbild und Ausdrucke', async () => {
    await a.go('leaderboard');
    await a.shot('rangliste');
    await a.go('overview');
    await a.shot('uebersicht-fertig');
    await a.click('certificates');
    await a.shot('urkunden-dialog');
    const printed = async (name, act) => {
      const [w] = await Promise.all([a.context.waitForEvent('page'), act()]);
      await w.waitForFunction(() => document.body?.children.length && document.fonts.status === 'loaded');
      await w.waitForTimeout(300);
      const html = await w.textContent('body');
      if (process.env.SHOTS) { await w.setViewportSize({ width: 794, height: 1123 }); await w.screenshot({ path: `${SHOTS}/${name}.png` }); }
      await w.close();
      return html;
    };
    await p.click('[data-seg=cert-who] label:nth-child(2)');
    const certs = await printed('urkunde', () => a.click('printCerts'));
    assert.match(certs, /1\. Platz/);
    assert.match(certs, /<b onclick=alert\(2\)>Max<\/b>/);
    await printed('druck-rangliste', () => a.click('printRanks'));
    await a.go('leaderboard');
    await a.click('openPilot');
    const [image] = await Promise.all([p.waitForEvent('download'), a.click('sharePilot')]);
    assert.match(image.suggestedFilename(), /\.png$/);
    await p.locator('#dlg-pilot [data-click=closeDialog]').click();
    await a.go('overview');
    assert.match(await printed('aushang', () => a.click('printPoster')), new RegExp(password));
  });

  await t.test('Besucher: QR-Code öffnet ohne Eintippen, öffentlich mit gekürzten Namen', async () => {
    const phone = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
    const typed = await device(phone);
    await typed.page.goto(URL + '/');
    await typed.shot('start-handy');
    await typed.click('enter', cid);
    await typed.page.fill('#viewer-pass', 'falsch');
    await typed.click('viewerLogin');
    await typed.until(() => document.getElementById('viewer-error').textContent);
    await typed.page.fill('#viewer-pass', password.toUpperCase());
    await typed.click('viewerLogin');
    await typed.page.waitForSelector('.board tbody tr');
    await typed.go('home');
    await typed.page.evaluate(() => localStorage.clear());
    await typed.page.fill('#code', 'gibtsnicht');
    await typed.page.press('#code', 'Enter');
    await typed.until(() => document.getElementById('code-error').textContent);
    await typed.page.fill('#code', password);
    await typed.page.press('#code', 'Enter');
    await typed.page.waitForSelector('#page-leaderboard:not([hidden]) .board tbody tr');
    const qr = await device(phone);
    await qr.page.goto(`${URL}/#leaderboard/${cid}/${password}`);
    await qr.page.waitForSelector('.board tbody tr');
    assert.ok(!qr.page.url().includes(password), 'Passwort verschwindet aus der Adresszeile');
    assert.ok(await qr.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'kein seitliches Scrollen');
    await qr.shot('handy');

    await a.go('settings');
    await a.until(() => document.getElementById('cs-fanfareStyle')?.options.length > 2);
    assert.equal(await p.inputValue('#cs-password'), password);
    await p.click('[data-seg=cs-access] label:nth-child(2)');
    await a.shot('einstellungen', { fullPage: true });
    await a.go('overview');
    await p.waitForSelector('#dlg-confirm[open]');
    await p.locator('#dlg-confirm [data-click=closeDialog]').click();
    assert.equal(await p.evaluate(() => app.page), 'settings', 'ungespeicherte Änderungen gehen nicht verloren');
    await a.click('saveContest');
    await a.toast(/gespeichert/);
    const open = await device(phone);
    await open.page.goto(`${URL}/#leaderboard/${cid}`);
    await open.page.waitForSelector('.board tbody tr');
    const text = await open.page.textContent('#board');
    assert.match(text, /Jana V\./);
    assert.doesNotMatch(text, /Vogt|Berger/);
    await open.shot('handy-oeffentlich');
  });

  await t.test('Wertungsbögen und Aufkleber', async () => {
    await a.go('overview');
    const open = async (name, act) => {
      const [w] = await Promise.all([a.context.waitForEvent('page'), act()]);
      await w.waitForFunction(() => document.body?.children.length);
      await w.waitForTimeout(400);
      if (process.env.SHOTS) { await w.setViewportSize(name === 'bogen' ? { width: 1123, height: 794 } : { width: 794, height: 1123 }); await w.screenshot({ path: `${SHOTS}/${name}.png` }); }
      if (process.env.SHOTS) await w.pdf({ path: `${SHOTS}/${name}.pdf`, preferCSSPageSize: true });
      const out = await w.evaluate(() => ({ text: document.body.textContent, pages: document.querySelectorAll('.page').length, labels: document.querySelectorAll('.lab').length, mm: document.querySelector('.lab')?.getBoundingClientRect().width * 25.4 / 96,
        over: [...document.querySelectorAll('.txt > div')].filter(d => d.scrollWidth > d.parentElement.clientWidth + 1).length }));
      await w.close();
      return out;
    };
    const sheets = (await open('bogen', () => a.click('printSheets'))).text;
    assert.match(sheets, /2\. Durchgang[\s\S]*Punktrichter[\s\S]*Punktetabellen[\s\S]*Zusammenrechnen[\s\S]*× Faktor[\s\S]*Vereinswertung/);
    await a.click('labels');
    assert.equal(await p.inputValue('#lb-format'), '70x36');
    await p.fill('#lb-copies', '10');
    assert.match(await p.textContent('#lb-info'), /30 Aufkleber auf 2 Bögen/);
    await a.click('labelFlip', 1);
    assert.equal(await p.evaluate(() => document.getElementById('lb-preview').shadowRoot.querySelectorAll('.in').length), 6, 'zweiter Bogen');
    await a.click('labelFlip', -1);
    const fits = await p.evaluate(() => { const b = document.getElementById('lb-preview').getBoundingClientRect(), s = document.getElementById('lb-preview').shadowRoot.querySelector('.page').getBoundingClientRect(); return Math.abs(s.width - b.width) < 4 && b.width < 500; });
    assert.ok(fits, 'ganzer Bogen in der Vorschau sichtbar');
    await a.shot('aufkleber');
    for (const f of await p.$$eval('#lb-format option', o => o.map(x => x.value))) {
      await p.selectOption('#lb-format', f);
      assert.equal(await p.evaluate(() => document.getElementById('lb-print').disabled), false, f);
      const wide = await p.evaluate(() => [...document.getElementById('lb-preview').shadowRoot.querySelectorAll('.txt')].filter(t => { const l = t.closest('.lab').getBoundingClientRect(), r = t.getBoundingClientRect(); return r.right > l.right + 1 || r.bottom > l.bottom + 1 || r.top < l.top - 1; }).length);
      assert.equal(wide, 0, `Text ragt über den Aufkleber: ${f}`);
    }
    await p.fill('#lb-cols', '9');
    assert.match(await p.textContent('#lb-info'), /passt es nicht auf A4/);
    await p.selectOption('#lb-format', '70x36');
    const out = await open('aufkleber-druck', () => a.click('printLabels'));
    assert.deepEqual([out.pages, out.labels, Math.round(out.mm), out.over], [2, 30, 70, 0]);
    await p.locator('#dlg-labels [data-click=closeDialog]').click();
  });

  await t.test('Rechenblatt Freundschaftsfliegen', async () => {
    const back = cid;
    await p.evaluate(async () => {
      const c = await request('POST', '/contests', { name: 'Freunde', settings: { disciplines: ['ff'], clubsEnabled: true, clubAverage: true, clubs: ['MFC Adler', 'FMC Talwind'], ffMinTeamSize: 3, ffMissingPilotPenalty: 40 } });
      for (const [i, name] of ['Jana Vogt', 'Tim Berger', 'Karl Hoffmann', 'Mira Seidel'].entries()) await request('POST', `/contests/${c.id}/participants`, { name, number: i + 1, youth: i === 1, club: i % 2 ? 'FMC Talwind' : 'MFC Adler' });
      await loadContests(); await enterContest(c.id, 'overview');
    });
    const [w] = await Promise.all([a.context.waitForEvent('page'), a.click('printSheets')]);
    await w.waitForFunction(() => document.querySelectorAll('.sheet').length === 3);
    const text = (await w.textContent('body')).replace(/\s+/g, ' ');
    assert.match(text, /400 \+ 100 \+ 50 − 95 \+ 70 = 525/);
    assert.match(text, /weniger als 3 Piloten, für jeden fehlenden 40 Punkte/);
    assert.doesNotMatch(text, /× Faktor|Punktetabellen/);
    if (process.env.SHOTS) { await w.waitForTimeout(300); await w.pdf({ path: `${SHOTS}/ff.pdf`, preferCSSPageSize: true }); }
    await w.close();
    await p.evaluate(async id => { await enterContest(id, 'overview'); }, back);
  });

  await t.test('Helfer werten per QR-Code ohne Konto', async () => {
    await p.evaluate(async id => { await request('PUT', `/contests/${id}`, { status: 'active', settings: { rounds: 3 } }); await refresh(); }, cid);
    await a.click('showLink', 'helper');
    await p.waitForSelector('#dlg-link[open]');
    await a.shot('helfer-einladen');
    const url = await p.evaluate(() => linkUrl(app.link));
    const h = await device({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await h.page.goto(url);
    await h.page.fill('#hl-name', 'Uli');
    await h.shot('helfer-name');
    await h.click('helperLogin');
    await h.page.waitForSelector('#page-entry:not([hidden])');
    assert.ok(!h.page.url().includes('helfer'));
    await h.click('entryDisc', 'precision');
    await h.page.check('#time-manual');
    await h.page.fill('#time-min', '2');
    await h.page.fill('#dist-cm', '10');
    const n = await h.page.evaluate(() => app.contest.entries.length);
    await h.click('saveEntry');
    await h.entries(n + 1);
    await h.shot('helfer-wertung');
    assert.equal(await h.page.locator('#tabs button').count(), 2);
    await h.page.reload();
    await h.entries(n + 1);
    await a.click('stopLink');
    await a.click('confirmYes');
    await h.page.waitForSelector('#dlg-confirm[open] :text("Helferzugang beendet")');
  });

  await t.test('Beamer-Rechner ohne Anmeldung', async () => {
    await a.click('showLink', 'beamer');
    await p.waitForSelector('#dlg-link[open]');
    await a.shot('beamer-link');
    const url = await p.evaluate(() => linkUrl(app.link));
    await p.locator('#dlg-link [data-click=closeDialog]').click();
    const s = await device();
    await s.page.goto(url);
    await s.page.waitForSelector('#page-screen:not([hidden])');
    assert.ok(!s.page.url().includes(url.split('/').pop()));
    await s.shot('beamer-start');
    await s.click('openBeamer');
    await s.page.waitForSelector('.beamer .board tbody tr');
    assert.match(await s.page.textContent('.beamer'), /Jana Vogt/);
    await s.page.keyboard.press('Escape');
    await s.page.reload();
    await s.page.waitForSelector('#page-screen:not([hidden])');
  });

  await t.test('Zurück-Taste und alte QR-Codes', async () => {
    const v = await device();
    await v.page.goto(URL + '/welcome');
    await v.page.waitForSelector('#page-home:not([hidden])');
    await v.click('enter', cid);
    await v.page.waitForSelector('#page-leaderboard:not([hidden])');
    await v.page.goBack();
    await v.page.waitForSelector('#page-home:not([hidden])');
    await v.page.goForward();
    await v.page.waitForSelector('#page-leaderboard:not([hidden])');
    await a.go('entry');
    await p.reload();
    await a.until(() => app.page === 'entry' && app.contest);
  });

  await t.test('Spannungsmodus für Besucher', async () => {
    await p.evaluate(async () => {
      const c = await request('POST', '/contests', { name: 'Spannung', viewerPassword: '', settings: { rounds: 1, tensionMode: true } });
      for (const name of ['A B', 'C D']) await request('POST', `/contests/${c.id}/participants`, { name });
      await request('POST', `/contests/${c.id}/entries`, { pilotId: 1, discipline: 'precision', secs: 1, cm: 1 });
      window.tense = c.id;
    });
    const v = await device();
    await v.page.goto(`${URL}/#leaderboard/${await p.evaluate(() => tense)}`);
    await v.page.waitForSelector('#board :text("Es bleibt spannend")');
    await v.click('openBeamer');
    await v.page.waitForSelector('.veil');
    await v.shot('spannung');
  });

  assert.deepEqual([...new Set(problems)], [], 'keine Fehler im Browser');
});

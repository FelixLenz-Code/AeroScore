'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const AdmZip = require('adm-zip');
const store = require('./store');
const V = require('./validate');
const history = require('./history');

const run = promisify(execFile);
const REMOTE = process.env.RCLONE_REMOTE || '';
const REMOTE_PATH = (process.env.RCLONE_PATH || 'aeroscore/').replace(/\/*$/, '/');
const KEEP = Math.max(1, parseInt(process.env.BACKUP_KEEP, 10) || 14);
const INTERVAL = 5 * 60 * 1000;
const MAX_UNPACKED = 300 * 1024 * 1024;

const state = { dirty: !!REMOTE, running: false, last: null, error: null, next: null };
store.setOnChange(() => { state.dirty = true; });

const json = v => Buffer.from(JSON.stringify(v, null, 2));
const exportContest = ({ viewerPassword, helperKey, beamerKey, ownerId, sharedWith, ...c }) => c;
const fileName = s => s.replace(/[^\wäöüÄÖÜß -]/g, '_').trim().slice(0, 60) || 'wettbewerb';

function createZip() {
  const zip = new AdmZip(), db = store.readDb(), auth = store.readUsers();
  zip.addFile('data/wettbewerb.json', json(db));
  zip.addFile('data/users.json', json({ ...auth, sessions: {} }));
  zip.addFile('data/config.json', json(store.readConfig()));
  if (fs.existsSync(history.FILE)) zip.addFile('data/protokoll.jsonl', fs.readFileSync(history.FILE));
  for (const kind of ['logo', 'icon']) {
    const img = store.findImage(kind);
    if (img) zip.addFile(`data/${kind}.${img.ext}`, fs.readFileSync(img.file));
  }
  for (const f of store.listSounds()) zip.addFile(`data/sounds/${f}`, fs.readFileSync(store.soundPath(f)));
  for (const c of db.contests) zip.addFile(`exports/${c.id}-${fileName(c.name)}.json`, json(exportContest(c)));
  zip.addFile('backup-info.json', json({
    createdAt: new Date().toISOString(), version: '2.0', contestCount: db.contests.length, userCount: auth.users.length,
  }));
  return zip.toBuffer();
}

// Erst alles lesen und prüfen, dann schreiben: Ein defektes Backup ändert nichts.
function restoreZip(buffer) {
  let zip, entries;
  try { zip = new AdmZip(buffer); entries = zip.getEntries(); } catch { throw new V.BadRequest('Die Datei ist keine lesbare ZIP-Datei'); }
  if (entries.reduce((n, e) => n + e.header.size, 0) > MAX_UNPACKED) throw new V.BadRequest('Backup ist entpackt zu groß');
  const read = name => zip.getEntry(name)?.getData() || null;
  const readJson = name => {
    const data = read(name);
    if (!data) throw new V.BadRequest(`Kein gültiges Backup: ${name} fehlt`);
    try { return JSON.parse(data.toString('utf8')); } catch { throw new V.BadRequest(`${name} im Backup ist beschädigt`); }
  };
  const { db, skipped } = V.database(readJson('data/wettbewerb.json'));
  const users = V.users(readJson('data/users.json'));
  const config = V.config(zip.getEntry('data/config.json') ? readJson('data/config.json') : {}, store.defaultConfig());
  const images = ['logo', 'icon'].map(kind => {
    const ext = [...store.IMAGE_EXTS, 'jpeg'].find(x => zip.getEntry(`data/${kind}.${x}`));
    return { kind, ext: ext === 'jpeg' ? 'jpg' : ext, data: ext && read(`data/${kind}.${ext}`) };
  });
  const sounds = entries.filter(e => !e.isDirectory && e.entryName.startsWith('data/sounds/'))
    .map(e => ({ name: path.posix.basename(e.entryName), data: e.getData() })).filter(s => store.SOUND_RE.test(s.name));

  store.writeDb(db);
  store.writeConfig(config);
  history.restore(read('data/protokoll.jsonl'));
  for (const i of images) i.data ? store.saveImage(i.kind, i.ext, i.data) : store.removeImage(i.kind);
  for (const s of sounds) store.saveSound(s.name, s.data);
  store.writeUsers(users);
  return { contestCount: db.contests.length, userCount: users.users.length, skipped };
}

async function prune(dest) {
  const { stdout } = await run('rclone', ['lsf', dest, '--include', 'aeroscore-export-*.zip']);
  const files = stdout.split('\n').map(l => l.trim()).filter(Boolean).sort();
  for (const f of files.slice(0, -KEEP)) await run('rclone', ['deletefile', dest + f]);
}

async function upload() {
  if (state.running) throw new V.BadRequest('Backup läuft bereits');
  state.running = true;
  state.dirty = false;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aeroscore-'));
  try {
    const name = `aeroscore-export-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.zip`;
    const dest = `${REMOTE}:${REMOTE_PATH}`;
    fs.writeFileSync(path.join(dir, name), createZip(), { mode: 0o600 });
    await run('rclone', ['copyto', path.join(dir, name), dest + name], { timeout: 10 * 60 * 1000 });
    state.last = new Date().toISOString();
    state.error = null;
    await prune(dest).catch(e => console.error('[backup] Alte Backups nicht gelöscht:', e.message));
  } catch (e) {
    state.dirty = true;
    state.error = String(e.stderr || e.message).trim().slice(-300);
    console.error('[backup]', state.error);
    throw Object.assign(new Error('Cloud-Backup fehlgeschlagen: ' + state.error), { status: 502 });
  } finally {
    state.running = false;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function schedule() {
  if (!REMOTE) return;
  const plan = () => { state.next = new Date(Date.now() + INTERVAL).toISOString(); };
  plan();
  setInterval(() => { plan(); if (state.dirty && !state.running) upload().catch(() => {}); }, INTERVAL).unref();
}

const status = () => ({
  configured: !!REMOTE, remote: REMOTE, path: REMOTE_PATH, keep: KEEP,
  lastBackup: state.last, lastError: state.error, nextBackup: state.next,
});

module.exports = { createZip, restoreZip, upload, schedule, status, exportContest, isConfigured: () => !!REMOTE };

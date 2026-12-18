'use strict';
// Dateiablage: JSON-Dateien, atomar geschrieben, mit Kopie der letzten Fassung.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, '..', 'data'));
const SOUNDS_DIR = path.join(DATA_DIR, 'sounds');
const FILES = {
  db: path.join(DATA_DIR, 'wettbewerb.json'),
  users: path.join(DATA_DIR, 'users.json'),
  config: path.join(DATA_DIR, 'config.json'),
};
const SECRET_FILE = path.join(DATA_DIR, 'secret');
const SETUP_CODE_FILE = path.join(DATA_DIR, 'setup-code.txt');
const IMAGE_EXTS = ['png', 'jpg', 'gif', 'webp', 'svg'];

fs.mkdirSync(SOUNDS_DIR, { recursive: true, mode: 0o700 });

class CorruptFileError extends Error {
  constructor(file, cause) {
    super(`${file} ist beschädigt (${cause}). Die vorherige Fassung liegt in ${file}.bak. ` +
      'Es wird nichts überschrieben, bis die Datei repariert oder ersetzt ist.');
  }
}

// Fehlt die Datei, gilt der Startwert. Ist sie unlesbar, wird abgebrochen:
// Ein leerer Ersatz würde beim nächsten Speichern alle Daten überschreiben.
function readJson(file, fallback) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) {
    if (e.code === 'ENOENT') return fallback();
    throw e;
  }
  try { return JSON.parse(text); } catch (e) { throw new CorruptFileError(file, e.message); }
}

function writeFileAtomic(file, data) {
  const tmp = `${file}.tmp`;
  const fd = fs.openSync(tmp, 'w', 0o600);
  try { fs.writeFileSync(fd, data); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(tmp, file);
}

function writeJson(file, value) {
  if (fs.existsSync(file)) fs.copyFileSync(file, `${file}.bak`);
  writeFileAtomic(file, JSON.stringify(value, null, 2));
}

const emptyDb = () => ({ contests: [], _nextId: 1 });
const emptyUsers = () => ({ users: [], _nextId: 1, sessions: {} });
const defaultConfig = () => ({
  welcomeMessage: '', announcements: [], fanfareStyle: 'victory-chime', freundschaftsfliegenEnabled: false,
  imprintEnabled: false, imprintText: '', privacyEnabled: false, privacyText: '', baseUrl: '',
});

let onChange = () => {};
const readDb = () => readJson(FILES.db, emptyDb);
const writeDb = db => { writeJson(FILES.db, db); onChange(); };
const readUsers = () => readJson(FILES.users, emptyUsers);
// Sitzungen ändern sich ständig und gehören nicht ins Backup, deshalb lösen sie keines aus.
const writeUsers = (u, { sessionsOnly = false } = {}) => { writeJson(FILES.users, u); if (!sessionsOnly) onChange(); };
const readConfig = () => ({ ...defaultConfig(), ...readJson(FILES.config, defaultConfig) });
const writeConfig = c => { writeJson(FILES.config, c); onChange(); };

const isFirstSetup = () => readUsers().users.length === 0;

function secret() {
  if (!fs.existsSync(SECRET_FILE)) writeFileAtomic(SECRET_FILE, crypto.randomBytes(32).toString('hex'));
  return fs.readFileSync(SECRET_FILE, 'utf8').trim();
}

// Einmal-Code für die Ersteinrichtung, damit niemand anderes im Netz schneller ist.
function setupCode() {
  if (!fs.existsSync(SETUP_CODE_FILE)) {
    const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    writeFileAtomic(SETUP_CODE_FILE, Array.from({ length: 10 }, () => abc[crypto.randomInt(abc.length)]).join('') + '\n');
  }
  return fs.readFileSync(SETUP_CODE_FILE, 'utf8').trim();
}
const clearSetupCode = () => fs.rmSync(SETUP_CODE_FILE, { force: true });

// kind: 'logo' oder 'icon'
function findImage(kind) {
  for (const ext of IMAGE_EXTS) {
    const file = path.join(DATA_DIR, `${kind}.${ext}`);
    if (fs.existsSync(file)) return { file, ext };
  }
  return null;
}
function removeImage(kind) {
  for (const ext of IMAGE_EXTS) fs.rmSync(path.join(DATA_DIR, `${kind}.${ext}`), { force: true });
  onChange();
}
function saveImage(kind, ext, buffer) {
  removeImage(kind);
  writeFileAtomic(path.join(DATA_DIR, `${kind}.${ext}`), buffer);
  onChange();
}

const SOUND_RE = /^[\w äöüÄÖÜß.-]{1,100}\.(mp3|ogg|wav)$/i;
const listSounds = () => fs.readdirSync(SOUNDS_DIR).filter(f => SOUND_RE.test(f));
function soundPath(name) {
  if (typeof name !== 'string' || !SOUND_RE.test(name)) return null;
  const file = path.join(SOUNDS_DIR, name);
  return fs.existsSync(file) ? file : null;
}
function saveSound(name, buffer) { writeFileAtomic(path.join(SOUNDS_DIR, name), buffer); onChange(); }
function removeSound(name) { fs.rmSync(path.join(SOUNDS_DIR, name), { force: true }); onChange(); }

module.exports = {
  DATA_DIR, SOUND_RE, IMAGE_EXTS, setOnChange: fn => { onChange = fn; },
  readDb, writeDb, readUsers, writeUsers, readConfig, writeConfig, defaultConfig, isFirstSetup,
  secret, setupCode, clearSetupCode, findImage, saveImage, removeImage,
  listSounds, soundPath, saveSound, removeSound, writeFileAtomic,
};

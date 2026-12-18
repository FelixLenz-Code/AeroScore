'use strict';
let backupFile = null;
const call = async (url, opts) => {
  const res = await fetch(url, { method: 'POST', ...opts, headers: { ...opts.headers, 'x-setup-code': $('code').value.trim() } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Server nicht erreichbar');
  return data;
};
const needCode = () => { if (!$('code').value.trim()) { $('code').focus(); throw new Error('Bitte zuerst den Einrichtungscode eingeben'); } };
actions.create = async () => {
  needCode();
  const password = $('password').value;
  if (password.length < 8) throw new Error('Das Passwort braucht mindestens 8 Zeichen');
  if (password !== $('password2').value) throw new Error('Die Passwörter stimmen nicht überein');
  await call('/api/setup/init', { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: $('username').value.trim(), password }) });
  location.href = '/welcome';
};
actions.pick = (_, el) => { backupFile = takeFile(el) || backupFile; $('file-name').textContent = backupFile ? backupFile.name : 'ZIP-Datei auswählen oder hierher ziehen'; $('restore').disabled = !backupFile; };
actions.restore = async () => {
  needCode();
  const fd = new FormData();
  fd.append('backup', backupFile);
  const { info } = await call('/api/setup/restore', { body: fd });
  toast(`${plural(info.contestCount, 'Wettbewerb', 'Wettbewerbe')} und ${info.userCount} Benutzer wiederhergestellt`);
  setTimeout(() => { location.href = '/welcome'; }, 2000);
};
fetch('/api/setup/status').then(r => r.json()).then(s => { $('form').hidden = !s.firstSetup; $('done').hidden = s.firstSetup; });

#!/usr/bin/env bash
# AeroScore installieren oder aktualisieren:
#   curl -fsSL https://raw.githubusercontent.com/FelixLenz-Code/AeroScore/main/install.sh | sudo bash
#
# Programm:      /opt/aeroscore          (mit eigenem Node.js, das System bleibt unverändert)
# Daten:         /var/lib/aeroscore
# Einstellungen: /etc/aeroscore.env
set -euo pipefail

REPO="FelixLenz-Code/AeroScore"
REF="${AEROSCORE_REF:-}" # leer: neueste veröffentlichte Version
NODE_MAJOR=24
APP=/opt/aeroscore
STATE=/var/lib/aeroscore
ENV_FILE=/etc/aeroscore.env
UNIT=/etc/systemd/system/aeroscore.service
KEEP_BACKUPS=5

say()  { printf '%s\n' "$*"; }
step() { printf '\n==> %s\n' "$*"; }
die()  { printf '\nFehler: %s\n' "$*" >&2; exit 1; }
fetch() { curl -fsSL --proto '=https' --retry 3 --connect-timeout 20 "$@"; }

check_system() {
  [ "$(id -u)" -eq 0 ] || die "Bitte mit sudo ausführen."
  [ -d /run/systemd/system ] || die "AeroScore wird als systemd-Dienst eingerichtet, hier läuft kein systemd."
  if ldd --version 2>&1 | grep -qi musl; then die "Alpine und andere musl-Systeme werden nicht unterstützt."; fi
  case "$(uname -m)" in
    x86_64) ARCH=x64 ;;
    aarch64|arm64) ARCH=arm64 ;;
    armv7l) ARCH=armv7l; NODE_MAJOR=22 ;; # neuere Node-Versionen gibt es für 32-Bit-ARM nicht mehr
    *) die "Nicht unterstützter Prozessor: $(uname -m)" ;;
  esac
  if [ -f "$UNIT" ] && ! grep -q "$APP/current" "$UNIT"; then
    die "Es gibt schon einen Dienst „aeroscore“ aus einer älteren Installation.
Lade dort zuerst unter „Backups“ ein Backup herunter und entferne den Dienst:
  sudo systemctl disable --now aeroscore && sudo rm $UNIT
Danach diesen Befehl erneut ausführen und das Backup bei der Einrichtung einspielen."
  fi
  local missing=()
  for cmd in curl tar gzip sha256sum flock useradd; do command -v "$cmd" >/dev/null || missing+=("$cmd"); done
  if [ "${#missing[@]}" -gt 0 ]; then
    step "Fehlende Werkzeuge installieren: ${missing[*]}"
    if command -v apt-get >/dev/null; then apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq ca-certificates curl tar gzip coreutils util-linux passwd >/dev/null
    elif command -v dnf >/dev/null; then dnf install -y -q ca-certificates curl tar gzip coreutils util-linux shadow-utils >/dev/null
    else die "Bitte zuerst installieren: ${missing[*]}"; fi
  fi
}

install_node() {
  local base="https://nodejs.org/dist/latest-v${NODE_MAJOR}.x" sums file sum version
  sums=$(fetch "$base/SHASUMS256.txt") || die "nodejs.org ist nicht erreichbar."
  file=$(awk -v a="linux-$ARCH.tar.gz" '$2 ~ a"$" {print $2}' <<<"$sums")
  sum=$(awk -v f="$file" '$2 == f {print $1}' <<<"$sums")
  [ -n "$file" ] && [ -n "$sum" ] || die "Keine passende Node.js-Version gefunden."
  version=${file%.tar.gz}
  NODE_DIR="$APP/node/$version"
  [ -x "$NODE_DIR/bin/node" ] && return
  step "Node.js laden ($version)"
  fetch -o "$WORK/$file" "$base/$file"
  echo "$sum  $WORK/$file" | sha256sum -c --quiet - || die "Die Prüfsumme von Node.js stimmt nicht."
  mkdir -p "$WORK/node"
  tar -xzf "$WORK/$file" -C "$WORK/node" --strip-components=1 --no-same-owner
  mkdir -p "$APP/node"
  rm -rf "$NODE_DIR"
  mv "$WORK/node" "$NODE_DIR"
}

# Wartet, bis der Server auf dem Port antwortet und seine Daten lesen kann.
healthy() {
  local i
  for i in $(seq 1 "${2:-30}"); do
    if curl -fsS --max-time 2 "http://127.0.0.1:$1/api/health" 2>/dev/null | grep -q '"ok":true'; then return 0; fi
    sleep 0.5
  done
  return 1
}

port_busy() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }
env_value() { sed -n "s/^$1=//p" "$ENV_FILE" 2>/dev/null | tail -n1 | tr -d "\"' "; }

write_config() {
  id aeroscore >/dev/null 2>&1 || useradd --system --home-dir "$STATE" --shell "$(command -v nologin || echo /usr/sbin/nologin)" --user-group aeroscore
  install -d -m 0700 -o aeroscore -g aeroscore "$STATE" "$STATE/data"
  install -d -m 0700 "$APP/backups"
  if [ ! -f "$ENV_FILE" ]; then
    local port="${AEROSCORE_PORT:-3000}"
    [[ "$port" =~ ^[0-9]+$ ]] || die "Ungültiger Port: $port"
    if port_busy "$port"; then
      die "Port $port ist schon belegt. Mit einem anderen Port installieren:
  curl -fsSL https://raw.githubusercontent.com/$REPO/main/install.sh | sudo AEROSCORE_PORT=8080 bash"
    fi
    cat > "$ENV_FILE" <<CONF
# Einstellungen für AeroScore. Nach Änderungen: sudo systemctl restart aeroscore
PORT=$port
# Nur für diesen Rechner erreichbar machen, zum Beispiel hinter nginx:
#HOST=127.0.0.1
# Adresse des Reverse Proxys, wenn er auf einem anderen Rechner oder in Docker läuft:
#TRUST_PROXY=192.168.1.10
# Cloud-Backup mit rclone, siehe README:
#RCLONE_REMOTE=aeroscore-backup
#RCLONE_PATH=aeroscore/
#BACKUP_KEEP=14
CONF
    chmod 0600 "$ENV_FILE"
  fi
  PORT=$(env_value PORT); PORT=${PORT:-3000}
  cat > "$WORK/unit" <<CONF
[Unit]
Description=AeroScore Wettbewerbssoftware
After=network-online.target
Wants=network-online.target

[Service]
User=aeroscore
Group=aeroscore
WorkingDirectory=$APP/current
ExecStart=$APP/current/.node/bin/node server.js
Environment=NODE_ENV=production
Environment=DATA_DIR=$STATE/data
EnvironmentFile=$ENV_FILE
Restart=always
RestartSec=3
UMask=0077
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=$STATE
ProtectHome=true
PrivateTmp=true
PrivateDevices=true
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
RestrictSUIDSGID=true
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX AF_NETLINK
CapabilityBoundingSet=

[Install]
WantedBy=multi-user.target
CONF
}

# Neue Fassung mit einer Kopie der echten Daten starten, bevor die laufende angehalten wird.
trial_run() {
  local dir="$WORK/trial" port pid ok=1
  mkdir -p "$dir"
  cp -a "$STATE/data/." "$dir/"
  chown -R aeroscore:aeroscore "$dir"
  chmod 0755 "$WORK"
  for port in $(shuf -i 20000-60000 -n 20); do port_busy "$port" || break; done
  (cd "$RELEASE" && exec setpriv --reuid aeroscore --regid aeroscore --clear-groups \
    env -i PATH=/usr/bin:/bin HOST=127.0.0.1 PORT="$port" DATA_DIR="$dir" NODE_ENV=production "$RELEASE/.node/bin/node" server.js) >"$WORK/trial.log" 2>&1 &
  pid=$!
  healthy "$port" 40 || ok=0
  kill "$pid" 2>/dev/null || true
  wait "$pid" 2>/dev/null || true
  rm -rf "$dir"
  if [ "$ok" -eq 0 ]; then
    tail -n 15 "$WORK/trial.log" >&2
    rm -rf "$RELEASE"
    die "Die neue Fassung startet nicht. An der bisherigen Installation wurde nichts geändert."
  fi
}

switch_to() {
  ln -sfn "$1" "$APP/current.new"
  mv -Tf "$APP/current.new" "$APP/current"
}

main() {
  check_system
  mkdir -p "$APP"
  exec 9>"$APP/.lock"
  flock -n 9 || die "Es läuft bereits eine Installation."
  # Neben dem Ziel arbeiten: Verschieben ist dann unteilbar, und /tmp darf noexec sein.
  WORK=$(mktemp -d "$APP/.install-XXXXXX")
  trap 'rm -rf "$WORK"' EXIT

  local old="" update=0 archive="$WORK/app.tar.gz"
  [ -L "$APP/current" ] && old=$(readlink -f "$APP/current")
  [ -n "$old" ] && [ -f "$old/server.js" ] && update=1

  if [ -z "${AEROSCORE_ARCHIVE:-}" ] && [ -z "$REF" ]; then
    # Die Adresse leitet auf die neueste Version weiter, .../releases/tag/v2.1.0
    REF=$(fetch -o /dev/null -w '%{url_effective}' "https://github.com/$REPO/releases/latest") || die "GitHub ist nicht erreichbar."
    REF=${REF##*/}
    [[ "$REF" =~ ^v[0-9] ]] || die "Keine veröffentlichte Version gefunden."
  fi
  step "AeroScore laden${REF:+ ($REF)}"
  if [ -n "${AEROSCORE_ARCHIVE:-}" ]; then cp "$AEROSCORE_ARCHIVE" "$archive"
  else fetch -o "$archive" "https://codeload.github.com/$REPO/tar.gz/$REF" || die "GitHub ist nicht erreichbar oder „$REF“ gibt es nicht."; fi
  local hash; hash=$(gzip -dc "$archive" | sha256sum | cut -c1-12)
  write_config
  if [ "$update" -eq 1 ] && [ "$(cat "$old/.hash" 2>/dev/null)" = "$hash" ] && healthy "$PORT" 2 && [ "$(cat "$WORK/unit")" = "$(cat "$UNIT" 2>/dev/null)" ]; then
    say "AeroScore ist schon auf dem neuesten Stand."
    finish; return
  fi

  install_node
  RELEASE="$APP/releases/$(date +%Y%m%d-%H%M%S)-$hash"
  mkdir -p "$RELEASE"
  tar -xzf "$archive" -C "$RELEASE" --strip-components=1 --no-same-owner --exclude='*/Screenshots' --exclude='*/test' --exclude='*/.github'
  ln -s "$NODE_DIR" "$RELEASE/.node"
  step "Abhängigkeiten installieren"
  if ! (cd "$RELEASE" && PATH="$NODE_DIR/bin:$PATH" HOME="$WORK" npm ci --omit=dev --ignore-scripts --no-audit --no-fund --no-update-notifier --loglevel=error); then
    rm -rf "$RELEASE"; die "Abhängigkeiten ließen sich nicht installieren."
  fi
  echo "$hash" > "$RELEASE/.hash"
  chmod -R u=rwX,go=rX "$RELEASE"
  chmod 0755 "$APP" "$APP/releases" "$APP/node"
  if command -v restorecon >/dev/null; then restorecon -R "$APP" "$STATE" 2>/dev/null || true; fi

  step "Neue Fassung prüfen"
  trial_run

  local backup=""
  if [ "$update" -eq 1 ]; then
    step "Daten sichern und umschalten"
    systemctl stop aeroscore
    backup="$APP/backups/data-$(date +%Y%m%d-%H%M%S).tar.gz"
    if ! (umask 077; tar -czf "$backup" -C "$STATE" data); then
      rm -f "$backup"; systemctl start aeroscore
      die "Die Daten ließen sich nicht sichern, die bisherige Fassung läuft weiter."
    fi
  else
    step "Dienst einrichten"
  fi
  [ -f "$UNIT" ] && cp "$UNIT" "$WORK/unit.old"
  install -m 0644 "$WORK/unit" "$UNIT"
  switch_to "$RELEASE"
  systemctl daemon-reload
  systemctl enable --quiet aeroscore
  systemctl restart aeroscore || true

  if ! healthy "$PORT" 40; then
    journalctl -u aeroscore -n 20 --no-pager >&2 || true
    systemctl stop aeroscore || true
    if [ "$update" -eq 1 ]; then
      switch_to "$old"
      [ -f "$WORK/unit.old" ] && cp "$WORK/unit.old" "$UNIT"
      rm -rf "$STATE/data"
      tar -xzf "$backup" -C "$STATE"
      systemctl daemon-reload
      systemctl start aeroscore
      rm -rf "$RELEASE"
      healthy "$PORT" 40 || die "Update fehlgeschlagen, und auch die vorherige Fassung antwortet nicht. Datensicherung: $backup"
      die "Update fehlgeschlagen. Die vorherige Fassung läuft wieder, alle Daten sind erhalten."
    fi
    die "AeroScore antwortet nicht. Details oben und mit: sudo journalctl -u aeroscore"
  fi

  # Aufräumen: aktuelle und vorherige Fassung behalten
  local d
  for d in "$APP"/releases/*; do [ "$d" = "$RELEASE" ] || [ "$d" = "$old" ] || rm -rf "$d"; done
  for d in "$APP"/node/*; do
    [ "$d" = "$NODE_DIR" ] || { [ -n "$old" ] && [ "$(readlink -f "$old/.node" 2>/dev/null)" = "$d" ]; } || rm -rf "$d"
  done
  find "$APP/backups" -name 'data-*.tar.gz' | sort -r | tail -n +$((KEEP_BACKUPS + 1)) | xargs -r rm -f

  if [ "$update" -eq 1 ]; then say "AeroScore wurde aktualisiert."; else say "AeroScore ist installiert."; fi
  finish
}

finish() {
  local ip
  ip=$(hostname -I 2>/dev/null | awk '{print $1}') || ip=$(ip -4 route get 1.1.1.1 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p') || true
  ip=${ip:-<IP-Adresse dieses Rechners>}
  say ""
  say "Adresse:            http://$ip:$PORT"
  if [ -f "$STATE/data/setup-code.txt" ]; then
    say "Einrichtungscode:   $(cat "$STATE/data/setup-code.txt")"
    say ""
    say "Öffne die Adresse im Browser und richte AeroScore mit dem Code ein."
  fi
  if command -v ufw >/dev/null && ufw status 2>/dev/null | grep -q "Status: active"; then say "Firewall aktiv. Bei Bedarf freigeben: sudo ufw allow $PORT/tcp"
  elif systemctl is-active --quiet firewalld 2>/dev/null; then say "Firewall aktiv. Bei Bedarf freigeben: sudo firewall-cmd --permanent --add-port=$PORT/tcp && sudo firewall-cmd --reload"; fi
}

# Erst hier starten: Bricht der Download ab, wird nichts halb ausgeführt.
main "$@"

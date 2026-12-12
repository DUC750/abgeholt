#!/bin/sh
# Eigenes Browserprofil für Abgeholt: startet einen Chromium-Browser (Brave, Chrome, Chromium, Edge,
# Vivaldi; nativ, als Flatpak oder unter macOS) mit einem getrennten Profil und Remote-Debugging
# nur auf 127.0.0.1.
# Der Nutzer meldet sich in diesem Profil selbst bei den Portalen an; Abgeholt und der Playwright
# MCP verbinden sich über CDP (http://127.0.0.1:<Port>).
#
#   scripts/browser-profile.sh start  [--browser brave] [--name abgeholt] [--port 9223]
#   scripts/browser-profile.sh status [--port 9223]
#   scripts/browser-profile.sh detect          # gefundene Browser auflisten
#   scripts/browser-profile.sh desktop [...]   # Starter im Anwendungsmenü anlegen (Linux)
set -eu

cmd=${1:-start}
[ $# -gt 0 ] && shift
browser=""
name=abgeholt
port=9223
while [ $# -gt 0 ]; do
  case $1 in
    --browser) browser=$2; shift 2 ;;
    --name) name=$2; shift 2 ;;
    --port) port=$2; shift 2 ;;
    *) echo "Unbekannte Option: $1" >&2; exit 2 ;;
  esac
done

# Bekannte Browser: Kurzname | Befehle nativ | Flatpak-ID | Profilordner unter ~/.var/app/<ID>/config
known="brave|brave-browser brave|com.brave.Browser|BraveSoftware
chrome|google-chrome-stable google-chrome|com.google.Chrome|google-chrome
chromium|chromium chromium-browser|org.chromium.Chromium|chromium
edge|microsoft-edge-stable microsoft-edge|com.microsoft.Edge|microsoft-edge
vivaldi|vivaldi-stable vivaldi|com.vivaldi.Vivaldi|vivaldi"

mac_app() {
  case $1 in
    brave) echo "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser" ;;
    chrome) echo "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" ;;
    chromium) echo "/Applications/Chromium.app/Contents/MacOS/Chromium" ;;
    edge) echo "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge" ;;
    vivaldi) echo "/Applications/Vivaldi.app/Contents/MacOS/Vivaldi" ;;
  esac
}

has_flatpak() { command -v flatpak >/dev/null 2>&1 && flatpak info "$1" >/dev/null 2>&1; }

# Setzt kind (native|flatpak|mac), exe bzw. app und profile für den Browser $1
resolve() {
  line=$(printf '%s\n' "$known" | grep "^$1|") || { echo "Unbekannter Browser: $1" >&2; exit 2; }
  cmds=$(echo "$line" | cut -d'|' -f2)
  app=$(echo "$line" | cut -d'|' -f3)
  dir=$(echo "$line" | cut -d'|' -f4)
  mac=$(mac_app "$1")
  if [ -n "$mac" ] && [ -x "$mac" ]; then
    kind=mac; exe=$mac
    profile="$HOME/Library/Application Support/Abgeholt/profiles/$1-$name"
    return 0
  fi
  for c in $cmds; do
    if command -v "$c" >/dev/null 2>&1; then
      kind=native; exe=$(command -v "$c")
      profile="${XDG_CONFIG_HOME:-$HOME/.config}/abgeholt/profiles/$1-$name"
      return 0
    fi
  done
  if has_flatpak "$app"; then
    # Die Flatpak-Sandbox darf nur in ihren eigenen Ordner schreiben
    kind=flatpak; exe=$app
    profile="$HOME/.var/app/$app/config/$dir/Abgeholt-$name"
    return 0
  fi
  return 1
}

detect() {
  printf '%s\n' "$known" | cut -d'|' -f1 | while read -r b; do
    if resolve "$b" 2>/dev/null; then echo "$b ($kind: $exe)"; fi
  done
}

pick() {
  if [ -n "$browser" ]; then
    resolve "$browser" || { echo "$browser nicht installiert" >&2; exit 1; }
    return
  fi
  for b in brave chrome chromium edge vivaldi; do
    if resolve "$b" 2>/dev/null; then browser=$b; return; fi
  done
  echo "Kein Chromium-Browser gefunden (Brave, Chrome, Chromium, Edge, Vivaldi)" >&2
  exit 1
}

alive() { curl -sf "http://127.0.0.1:$port/json/version" >/dev/null 2>&1; }
# Ohne curl sähe jeder Port geschlossen aus; $1 sagt, was deshalb unterbleibt
need_curl() {
  command -v curl >/dev/null 2>&1 ||
    { echo "$1: curl fehlt (damit wird der Port geprüft)" >&2; exit 1; }
}

# Fremde Ausgabe (Browser, Antwort am Port) geht ohne Steuerzeichen ins Terminal. Erst die
# einzelnen Bytes, dann C1 in UTF-8 (C2 80 bis C2 9F), wiederholt, weil beim Entfernen neue Paare
# entstehen
printable() {
  c1=$(printf '\302[\200-\237]')
  LC_ALL=C tr -d '\000-\010\013-\037\177' | LC_ALL=C sed -e :again -e "s/$c1//g" -e 't again'
}

# Ersetzt die Shell durch $@ in einer eigenen Sitzung: so läuft der Browser weiter, wenn Skript und
# Terminal enden. macOS hat den Befehl setsid nicht, aber perl, das denselben Aufruf setsid(2)
# macht. nohup reicht nicht: Chromium behandelt SIGHUP selbst und beendet sich (SIGHUPHandler in
# https://chromium.googlesource.com/chromium/src/+/158.0.8127.108/chrome/browser/shutdown_signal_handlers_posix.cc).
detached() {
  if command -v setsid >/dev/null 2>&1; then exec setsid "$@"; fi
  exec perl -MPOSIX -e 'POSIX::setsid(); exec { $ARGV[0] } @ARGV or die "$ARGV[0]: $!\n"' -- "$@"
}

case $cmd in
  detect) detect ;;
  status)
    need_curl "Port nicht geprüft"
    if alive; then
      curl -s "http://127.0.0.1:$port/json/version" | grep -E '"Browser"' | printable || true
      echo "CDP: http://127.0.0.1:$port"
    else
      echo "Kein Browser auf Port $port"; exit 1
    fi
    ;;
  start)
    need_curl "Browser nicht gestartet"
    if alive; then echo "Läuft schon: http://127.0.0.1:$port"; exit 0; fi
    pick
    mkdir -p "$profile"
    set -- --remote-debugging-address=127.0.0.1 --remote-debugging-port="$port" \
      --user-data-dir="$profile" --no-first-run --no-default-browser-check \
      --class="abgeholt-$name"
    # Die Ausgabe des Browsers nennt den Grund, wenn er nicht startet; je Start eine neue Datei.
    # Nicht im Profil und nicht in /tmp: dorthin dürfen Flatpak-Sandboxen schreiben (Brave hat
    # --filesystem=/tmp) und könnten das Log durch einen Verweis auf eine Datei des Nutzers
    # ersetzen.
    state="${XDG_STATE_HOME:-$HOME/.local/state}/abgeholt"
    mkdir -p "$state"
    chmod 700 "$state"
    log=$(mktemp "$state/browser.XXXXXX")
    case $kind in
      flatpak) detached flatpak run --branch=stable "$exe" "$@" </dev/null >"$log" 2>&1 & ;;
      *) detached "$exe" "$@" </dev/null >"$log" 2>&1 & ;;
    esac
    pid=$!
    status=0
    i=0
    while [ $i -lt 40 ]; do
      if alive; then
        echo "$browser mit Profil $profile"
        echo "CDP: http://127.0.0.1:$port"
        # Bis er endet, schreibt der Browser in die gelöschte Datei; mit ihm verschwindet sie
        rm -f "$log"
        exit 0
      fi
      # Nach einem Fehler hilft Warten nicht; ohne Fehler kann ein Starter weitergereicht haben
      if [ -n "$pid" ] && ! kill -0 "$pid" 2>/dev/null; then
        wait "$pid" || status=$?
        pid=""
        [ "$status" -eq 0 ] || break
      fi
      sleep 0.5; i=$((i + 1))
    done
    if [ "$status" -ne 0 ]; then
      echo "Browser ließ sich nicht starten (Exit-Code $status)" >&2
    else
      echo "Browser hat Port $port nicht geöffnet (läuft dasselbe Profil schon ohne Debug-Port?)" >&2
    fi
    if [ -s "$log" ]; then
      echo "Ausgabe des Browsers (ganz in $log):" >&2
      tail -n 20 "$log" | printable >&2
    fi
    exit 1
    ;;
  desktop)
    pick
    script=$(cd "$(dirname "$0")" && pwd)/browser-profile.sh
    file="${XDG_DATA_HOME:-$HOME/.local/share}/applications/abgeholt-$name.desktop"
    mkdir -p "$(dirname "$file")"
    cat >"$file" <<DESKTOP
[Desktop Entry]
Type=Application
Name=Abgeholt-Browser ($browser, $name)
Comment=Browserprofil für Abgeholt (CDP-Port $port)
Exec=$script start --browser $browser --name $name --port $port
Icon=web-browser
StartupWMClass=abgeholt-$name
Categories=Network;WebBrowser;
DESKTOP
    echo "$file"
    ;;
  *) echo "Unbekannter Befehl: $cmd (start, status, detect, desktop)" >&2; exit 2 ;;
esac

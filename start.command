#!/bin/bash
# KTV 猜歌趴 for macOS / Linux: serves this folder on this computer only, then opens the game.
# On a Mac: double-click this file. If macOS refuses to open it, open Terminal, type
# "bash " (with the space), drag this file into the window and press Return.
cd "$(dirname "$0")" || exit 1
PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
SERVER_PID=""
trap '[ -n "$SERVER_PID" ] && kill "$SERVER_PID" 2>/dev/null' EXIT
trap 'exit 0' INT TERM HUP

HAVE_CURL=""
command -v curl >/dev/null 2>&1 && HAVE_CURL=1

# Who answers on a port: "ours" (this game), "other" (some other program) or "free".
probe() {
  [ -n "$HAVE_CURL" ] || { echo free; return; }
  local body rc
  body=$(curl -s -m 2 "http://127.0.0.1:$1/js/core.js" 2>/dev/null)
  rc=$?
  if [ "$rc" -eq 0 ] && printf '%s' "$body" | grep -q "KTVCore"; then echo ours
  elif [ "$rc" -eq 7 ]; then echo free
  else echo other
  fi
}

open_game() {
  [ -n "$KTV_NO_BROWSER" ] && return 0
  if [ "$(uname)" = "Darwin" ]; then
    # Chrome first: it is the browser the game is tested in
    open -a "Google Chrome" "$1" 2>/dev/null || open "$1"
  else
    xdg-open "$1" 2>/dev/null || open "$1" 2>/dev/null
  fi
}

# On a Mac without the developer tools, /usr/bin/python3 only pops up an installer.
python_ok() {
  command -v python3 >/dev/null 2>&1 || return 1
  if [ "$(uname)" = "Darwin" ] && [ "$(command -v python3)" = "${KTV_SYSTEM_PYTHON:-/usr/bin/python3}" ]; then
    xcode-select -p >/dev/null 2>&1 || return 1
  fi
  return 0
}

# Start a server command in the background; succeed once the game answers on $PORT.
try() {
  "$@" >/dev/null 2>&1 &
  SERVER_PID=$!
  local i=0
  while [ "$i" -lt 40 ]; do
    if ! kill -0 "$SERVER_PID" 2>/dev/null; then SERVER_PID=""; return 1; fi
    if [ -n "$HAVE_CURL" ]; then
      [ "$(probe "$PORT")" = ours ] && return 0
    elif [ "$i" -ge 4 ]; then
      return 0
    fi
    sleep 0.25
    i=$((i + 1))
  done
  kill "$SERVER_PID" 2>/dev/null
  SERVER_PID=""
  return 1
}

PORT=8765
while [ "$PORT" -le 8769 ]; do
  case "$(probe "$PORT")" in
    ours)
      echo "KTV game is already running at http://localhost:$PORT/ - opening it again."
      echo "KTV 猜歌趴已經在執行，重新打開網頁。"
      open_game "http://localhost:$PORT/"
      exit 0 ;;
    free) break ;;
  esac
  echo "Port $PORT is used by another program, trying the next one."
  PORT=$((PORT + 1))
done
if [ "$PORT" -gt 8769 ]; then
  echo "Ports 8765-8769 are all in use. Close the programs using them and try again."
  exit 1
fi

if python_ok && try python3 -m http.server "$PORT" --bind 127.0.0.1; then :
elif command -v node >/dev/null 2>&1 && try node serve.js "$PORT"; then :
else
  echo "Could not start the game: this computer has no working Python 3 or Node.js."
  echo "Install Python from https://www.python.org/downloads/ and run this file again,"
  echo "or use the online version in Google Chrome instead (see README.md)."
  echo "無法啟動：這台電腦沒有可用的 Python 3 或 Node.js。請安裝 Python，或改用線上版。"
  exit 1
fi

echo "KTV game is running at http://localhost:$PORT/"
echo "Keep this window open during the party. Close it (or press Ctrl+C) to stop."
echo "KTV 猜歌趴執行中。派對期間請不要關閉這個視窗；關閉視窗就會停止。"
open_game "http://localhost:$PORT/"
wait "$SERVER_PID"

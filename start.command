#!/bin/bash
# KTV guess-the-song party game (macOS / Linux): local web server + open the game.
cd "$(dirname "$0")" || exit 1
PORT=8765
echo "KTV game is running at http://localhost:$PORT/  (close this window to stop)"
( sleep 1; (open "http://localhost:$PORT/" 2>/dev/null || xdg-open "http://localhost:$PORT/" 2>/dev/null) ) &
python3 -m http.server "$PORT" --bind 127.0.0.1

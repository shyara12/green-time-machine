#!/bin/bash
# Double-click in Finder to start the map and open it.
cd "$(dirname "$0")" || exit 1
url=http://127.0.0.1:18765/
if curl -sf -o /dev/null "$url"; then open "$url"; exit; fi
(sleep 1; open "$url") &
exec python3 serve.py

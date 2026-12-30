#!/bin/sh
# Install a macOS launch agent that keeps the dashboard running at
# http://localhost:3000 and starts it at login.
set -eu

ROOT=$(cd "$(dirname "$0")/.." && pwd)
LABEL=com.trackcash.server
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"

[ -x "$ROOT/.venv/bin/python" ] || { echo "Run 'make setup' first." >&2; exit 1; }
mkdir -p "$HOME/Library/LaunchAgents"

cat > "$PLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$ROOT/.venv/bin/python</string>
    <string>-m</string>
    <string>app.server</string>
  </array>
  <key>WorkingDirectory</key><string>$ROOT</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardErrorPath</key><string>$ROOT/server.log</string>
</dict>
</plist>
PLIST

launchctl bootout "gui/$(id -u)" "$PLIST" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
echo "Track Cash is running at http://localhost:3000 and will start at login."
echo "To remove: launchctl bootout gui/$(id -u) $PLIST && rm $PLIST"

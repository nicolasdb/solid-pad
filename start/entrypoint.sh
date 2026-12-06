#!/bin/sh
# Render settings.json from the environment, then hand over to Etherpad. A bad environment stops
# the container here, with the name of the variable, instead of starting an open pad.
set -eu
node /opt/solid-pad/start/render-settings.js /opt/etherpad-lite/settings.json
# The plugin list comes from the image, never from the volume. var/ is a named volume (the
# database lives there), and Docker copies the image's var/ into it only when it is created: an
# instance deployed before a plugin was added kept the old installed_plugins.json, and Etherpad
# loaded only what that old list named (ep_markdown on pad.openfab.be, 2026-12-06). Plugins are
# the image's decision; /admin is blocked at the gateway, so nothing else writes this file.
cp /opt/solid-pad/installed_plugins.json /opt/etherpad-lite/var/installed_plugins.json
cd /opt/etherpad-lite/src
exec node --require tsx/cjs node/server.ts

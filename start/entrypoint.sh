#!/bin/sh
# Render settings.json from the environment, then hand over to Etherpad. A bad environment stops
# the container here, with the name of the variable, instead of starting an open pad.
set -eu
node /opt/solid-pad/start/render-settings.js /opt/etherpad-lite/settings.json
cd /opt/etherpad-lite/src
exec node --require tsx/cjs node/server.ts

# Mount a collective's skin

The image ships a default look (`skin/solid-pad/styles/skin.css`, solid-kit's slots). A vertical gives the pad its own look by mounting **one file and one folder**, with no rebuild (design-system ADR 011):

| What | Where in the container |
|---|---|
| the vertical's `skins/kit/skin.css` | `/opt/etherpad-lite/src/static/skins/solid-pad/styles/skin.css` |
| the vertical's `tokens/fonts/` | `/opt/etherpad-lite/src/static/skins/solid-pad/fonts/skin/` |

The skin's `url("../fonts/skin/<file>")` resolves from `styles/` to that fonts folder.

On the server, as for the home app and the backoffice: in the instance's `.env`

```
DESIGN_SYSTEM=/srv/mom-design-system
COMPOSE_FILE=compose.yml:/srv/mom-design-system/pad/compose.override.yml
```

then `git pull` in the design-system checkout and `docker compose up -d --force-recreate`. The override is `pad/compose.override.yml` in mapsofmaking/design-system.

The same override can mount a **landing** at `/opt/etherpad-lite/src/static/skins/solid-pad/landing/`: Etherpad serves `/static/**` to everyone, so the gateway only rewrites `/signin` to `/static/skins/solid-pad/landing/index.html` and needs no static folder of its own (MoM, 2026-12-07: `deploy/mom/pad-mom.caddy`). Its stylesheet links must be absolute: the page is served at `/signin`.

## Check before you mount

```sh
npm run audit -- /path/to/design-system/skins/kit/skin.css
```

contrast (AA, AAA in high contrast), slot completeness in every theme, `--border-control` at 3:1. The same file passes the kit's own audit.

## What the skin does not control

- Etherpad's **author colours** stay the user's: they carry meaning in the editor. Text on them stays dark or light as Etherpad picks it.
- `state-*` and `green` tokens are protected meaning in the family: never map them to a slot.
- Light only in v1. A theme switch is a later `pad.js` first-paint script; the default skin already defines dark and high contrast completely.

## Try it without a server

`MOUNT_SKIN=/path/to/design-system scripts/smoke.sh` copies the skin and fonts over the default exactly as the mount does and runs the browser checks, with `SHOTS=<dir>` for screenshots (see `docs/reference/skin-mapping.md`).

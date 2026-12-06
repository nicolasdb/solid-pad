# Skin mapping: Etherpad variable ← solid-kit slot

Etherpad 3.3.22, skin `colibris`. `skin/solid-pad/pad.css`, `index.css` and `timeslider.css` import colibris's own stylesheet unchanged, then the kit's slots (`styles/skin.css`), then `map.css`, which is the only place the two meet.

| Etherpad variable | Slot |
|---|---|
| `--super-light-color`, `--bg-color` | `--surface-elevated` |
| `--light-color`, `--bg-soft-color` | `--surface-recessed` |
| `--middle-color`, `--border-color` | `--border` |
| `--dark-color`, `--text-soft-color` | `--text-secondary` |
| `--super-dark-color`, `--text-color` | `--text-primary` |
| `--primary-color`, `--etherpad-color`, `--ep-color` | `--accent` |
| `--etherpad-color-dark` | `--text-secondary` |
| `--etherpad-border`, `--muted-border` | `--border` |
| `--muted-text` | `--text-tertiary` |
| `--muted-background` | `--surface-recessed` |
| `--main-font-family` | `--font-body` |
| `--scrollbar-bg`, `-track`, `-thumb` | `--surface-recessed`, `--surface-elevated`, `--text-tertiary` |

Colibris's "tones" are semantic (super-light = the lightest surface, dark = secondary text), so they are mapped by role and follow every theme.

On a bump of Etherpad, run `scripts/smoke.sh` with `SHOTS` and look at both screenshots: a variable that moved shows up as colibris's own green (`#64d29b`) or grey.

Seen in the screenshots (2026-12-04): toolbar, editor, popups and the userlist take the kit's colours in the default skin and in Maps of Making's (paper, ink, Inter Tight, JetBrains Mono). The home page and the timeslider are mapped the same way but not yet looked at.

Seen on pad.openfab.be (2026-12-06): the home page of Etherpad 3.x mostly ignores these variables. It has its own palette (`index.css`: a green-to-indigo gradient on `.body`, `#16a34a` logo, Tailwind-like radii) and no font at all. `map.css` now maps those selectors onto the slots too, sets `body` to `--font-body` and titles to `--font-display`. `index.js` replaces the header's hard-coded "Etherpad" with the instance title (`PAD_TITLE`).

Motion: colibris opens popups and dropdowns with a 0.3 s scale overshoot (`static/css/pad/popup.css`, `form.css`). `map.css` turns it off (same selectors, `transition: none; transform: none`): menus open at once.

Notices (gritter): colibris paints every non-error notice in `--primary-color`; with OpenFab's red accent a successful save looked like an error. `map.css` draws a notice as a neutral card (`--surface-elevated`, `--text-primary`, `--border-control`) and an error (class `error`) in `--danger`/`--danger-soft`. The snapshot button marks its failures `error`.

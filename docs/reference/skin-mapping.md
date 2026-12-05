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

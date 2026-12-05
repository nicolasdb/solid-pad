# Manual tests

What `npm test`, `npm run test:pods` and `scripts/smoke.sh` do **not** cover: a real provider, real accounts, a phone, real Caddy. A version is not validated until this has been run on an instance. Record the date and the version at the bottom.

## Sign-in at the real provider

1. Open the pad's address signed out: you are sent to the provider's login, not shown a pad.
2. Sign in as a roster member. The consent page names the pad (`client_name`) and your WebID. You land on the pad you asked for.
3. Sign in as someone with an account at the provider who is **not** on the roster: "Forbidden", no editor.
4. Sign out of the pad, then use "Back": no pad content shows.

## Editing and snapshots

5. Two members edit the same pad: each sees the other's text and cursor colour.
6. Press the save button: "Saved". Open `<pod>/collective/snapshots/pad/<pad>.md` as a member (Solid file browser or the backoffice): the text is there, with the header (`source`, `revision`, `saved`). Press again at once: "Already saved" or a wait message.
7. Edit, wait the idle time (5 minutes by default): the file changes without pressing anything.
8. As an outsider (signed in at the provider, not on the roster), open the same file: refused.

## Removal during a session

9. A member has the pad open. The collective removes them from `collective/members.ttl`. Within about a minute their next keystroke is not saved and the tab shows disconnected. Reloading shows Forbidden. At the next ACL sync (about a minute) they can no longer read `pads/<pad>.md`.

## Gateway

10. `https://<pad>/api/` and `https://<pad>/admin/` answer 404 from outside.
11. Typing in a pad works through the gateway (WebSockets): no "disconnected" banner after a minute of editing.

## Layout and look

12. On a phone (and a narrow window): the toolbar is usable, the save button is reachable, nothing is cut off at the notch or home bar.
13. With the vertical's skin mounted: colours and fonts are the vertical's; the audit passes on that skin file (`npm run audit -- <skin.css>`).
14. Author colours in the editor stay legible with dark text.

## After a pod outage

15. Stop the pod for two minutes: members already in keep editing; after ten minutes without a roster, new sign-ins are refused. Start it: they work again.

---
Run log: _(date, version, who, what failed)_

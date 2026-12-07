# Manual tests

What `npm test`, `npm run test:pods` and `scripts/smoke.sh` do **not** cover: a real provider, real accounts, a phone, real Caddy. A version is not validated until this has been run on an instance. Record the date and the version at the bottom.

## Sign-in at the real provider

1. Open the pad's address signed out: you are sent to the provider's login, not shown a pad.
2. Sign in as a roster member. The consent page names the pad (`client_name`) and your WebID. You land on the pad you asked for.
3. Sign in as someone with an account at the provider who is **not** on the roster: "Forbidden", no editor.
4. Sign out of the pad, then use "Back": no pad content shows.

## Sign-in at other providers (multi-issuer)

Run with `<pad>/ep_solid_oidc/login?issuer=<what a person types>` (the landing's form sends exactly that).

2a. `<pad>/ep_solid_oidc/client.jsonld` answers JSON with `client_id` equal to its own URL.
2b. A roster member whose WebID is at another provider (pod.nicolasdb.eu, pod.mapsofmaking.org) types that provider's address (with and without `https://`, and the pod's address with a path): they reach that provider's consent page, which names the pad, and land on the pad.
2c. The same member types their WebID (with `#me`): same result.
2d. `?issuer=localhost`, `?issuer=10.0.0.1`, `?issuer=pad-openfab:9001`: a "did not go through" page, no request leaves (the pad's log says why).
2e. `?issuer=nothing.example.org`: "No Solid provider answers".
2f. A WebID whose profile does not name the provider it signed in at (an account at a provider you run, with `webid` set to a member's): refused with "does not name … as its provider".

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

## 2g. Refused, then switch account (refusal page)

1. Sign in with a WebID that is not on the roster (OpenFab 2026-12-06: the organisation's own WebID, `https://id.syntonie.be/profile/card#me`, chosen by mistake and remembered by the provider).
2. Expect "Accès refusé" with that WebID, the reason (not listed / org:memberOf missing / roster unreadable) and the provider prefilled. Not Etherpad's bare "Forbidden".
3. "Changer de compte": the provider shows its WebID choice again (prompt=consent), even with "Let this app stay signed in" ticked last time. Pick your own WebID: the pad opens.
4. **MoM (`pad.mapsofmaking.org`, LANDING_PATH=/signin, 2026-12-07):** same test with the collective's own WebID, refused. "Changer de compte" goes straight to `https://pad.mapsofmaking.org/signin?switch=1` (no hop through `/`, which used to lose `?switch`), and the provider asks which WebID, every time.

## 2h. Who am I, and sign out

1. Signed in, open a pad: the toolbar's right end shows your WebID, short (`pod.nicolasdb.eu/nicolas`; the full one on hover) and "Se déconnecter" (in the pad's language).
2. Same on the home page (`/` with a session), top right.
3. "Se déconnecter": you land on the landing with `?switch=1` (not Etherpad, not the provider). Signing in again (prompt=consent) shows the provider's WebID choice, even with "Let this app stay signed in" ticked; it does not silently sign you back in as the same WebID.
4. On MoM (LANDING_PATH=/signin) the same sign-out ends on `https://pad.mapsofmaking.org/signin?switch=1`; on OpenFab on `/?switch=1`.

## 2i. Ways back, and authorship (2026-12-06)

1. Landing, a provider, then **Cancel** on its consent page: back on the landing (was a bare "Internal Server Error").
2. Refused WebID: "Changer de compte" lands on the landing (`?switch=1`; `/signin?switch=1` on MoM); signing in there asks the provider which WebID (consent page even if "stay signed in" was ticked).
   Cancel at the provider and a stray callback also land on the landing (`/signin` if LANDING_PATH), without `?switch`.
3. A typo in the provider (`pod.nicolasdb.be`): the error page's link goes back to the landing (it used to sign you in at the default provider, as the refused account again).
4. Write in a pad from two browsers (or after clearing cookies): one author, named from your profile (`foaf:name`), or the short WebID.
5. Home page: the WebID and "Sign out" sit left of Etherpad's settings gear, not on it.

## 2j. Signed out, sent to the landing (LANDING_PATH, 2026-12-07)

Each case used to go straight to the default provider's sign-in. Expect the landing (at `/signin`), its provider field, then the page asked for after sign-in.

1. **Expired session, cookie left:** signed in, change the value of the `express_sid` cookie in the browser's dev tools (the pad no longer knows that session, as after expiry), then reload `/`: the landing, not the provider.
2. **Abandoned sign-in:** landing, a provider, then the browser's Back button (not Cancel), then `/`: the landing again.
3. **Shared link, no session:** a private window, `https://pad.openfab.be/p/<name>`: the landing; sign in at `pod.nicolasdb.eu`: the pad `<name>` opens (not the home page).
4. **Gateway without /signin** (only if testing an instance before its site is updated): `/signin` reaches Etherpad, which sends you to the default provider once, no redirect loop.

## 2k. A member who still names the collective's old IRI (ADR 006 §10, 2026-12-07)

Before: a MoM member on the roster, shown MEMBER by the backoffice, was refused ("org:memberOf missing") because his profile still says `org:memberOf <https://mom-team.pod.mapsofmaking.org/config.ttl#mom-team>` and the pad is configured with `collective.ttl#mom-team`.

1. **MoM (`pad.mapsofmaking.org`):** a listed member whose profile names only the old `config.ttl#mom-team` (that document holds just the `owl:sameAs` note) signs in: the pad opens. The log says `… forwards to …collective.ttl#mom-team; the old IRI counts`.
2. A member naming the new `collective.ttl#mom-team` still enters as before.
3. Not listed on the roster, profile naming the old IRI: still refused ("not listed"); the note alone lets no one in.

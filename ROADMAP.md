# Roadmap

Phases from the plan. Done is checked against tests, not intent.

- [x] Phase 0 spike (`docs/spike.md`)
- [x] Phase 1 login and roster gate (unit, pods and e2e tests)
- [x] Phase 2 skin on solid-kit slots, mounted skin contract, audit (design-system `pad/` in its own PR)
- [x] Phase 3 Markdown snapshots to the pod (`ep_solid_snapshot`): button, timer, write guard, header
- [x] Phase 4 ACLs on the snapshot folder (`collective/snapshots/pad/`) from the roster (agent keeps Control on that folder only, a human owner always too)
- [x] Phase 5 deploy: live on `pad.openfab.be` (OpenFab, 2026-12-05) and `pad.mapsofmaking.org` (Maps of Making, 2026-12-07); logs in `docs/how-to/deploy-openfab.md` and `deploy-mom.md`. `docs/manual-tests.md` partly run (a person not on the roster and a member without `org:memberOf` still to do)
- [x] Phase 6 multi-issuer login: any Solid provider, the WebID's profile naming the one that signed (PR 13, 2026-12-06)
- [ ] Phase 6 optional, left: read-only links, history snapshots, pod-published skin

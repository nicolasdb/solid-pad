# Back up a pad

Pads live in Etherpad's database (the `pad-data` volume, `/opt/etherpad-lite/var`), **unencrypted**. The Markdown snapshots on the collective's pod are a readable copy of the latest saved revision, not a backup of the history.

- **Database:** with SQLite (the default), stop the container briefly or use `sqlite3 etherpad.db ".backup 'copy.db'"` on the volume, and copy the file off the server on a schedule. With Postgres, `pg_dump`.
- **Secrets:** `.env` holds the OIDC client secret, the agent's secret and the admin password. Keep a copy where you keep other secrets, never in git.
- **Restore test:** once, copy a backup to a throwaway container and open a pad. A backup nobody restored is a hope.
- **What a restore loses:** nothing of the pods. The agent and client registrations live at the provider.

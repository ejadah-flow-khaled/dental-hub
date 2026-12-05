# Security: two factor login, session time, backups

Added on 5 December 2026 (gap 10 in `docs/STATUS.md`). Everything here is free and uses no new package.

## Two factor login

A second step after the password: a 6 digit code from an authenticator app on the phone (Google Authenticator, Microsoft Authenticator, Aegis, any app that follows the standard RFC 6238).

- Each user turns it on from "My account" (top bar): password, scan the square or type the key, confirm with one code, then ten recovery codes are shown once.
- Login: after a correct password the server gives no session until a valid code or an unused recovery code arrives. Five wrong codes lock that login for 10 minutes. A code cannot be used twice inside its 30 seconds.
- Lost phone: the user types a recovery code (each works once). If those are lost too, IT opens Settings, Users, the user, "Reset two factor login". The user then logs in with the password alone and sets it up again.
- The key is stored encrypted (AES 256 GCM) with a key derived from `DH_SESSION_SECRET`, and never leaves the server after the set up. Recovery codes are stored as hashes. If `DH_SESSION_SECRET` is changed, every user must set up two factor again (IT resets them).
- Every step is in the audit log: set up started, turned on, turned off, wrong code, lock, recovery code used, reset by IT.
- The sample users come without two factor. Not built: an organisation rule "two factor required for these groups".

## Session time

A login lasts 12 hours, then the user logs in again. Optional idle timeout: set `DH_IDLE_MINUTES` (for example 30) and a session with no request for that long ends; activity renews it, and the 12 hour limit from the login still holds. Not set means no idle timeout.

## Backups

| Command | What it does |
|---|---|
| `npm run backup` | A dated folder in `./backups` with every table of the database and the uploaded files. Keeps the newest 14 and removes older ones. |
| `npm run backup:check` | Restores the newest backup into a scratch area of the database, compares the row count and a checksum of every table with the backup and with the live tables, prints PASS or FAIL, then removes the scratch area. |
| `npm run restore -- <backup folder>` | Loads a backup into a new empty database (run `npm run migrate` on it first). It refuses a database that already has data. |

- Works with the built in database (Windows, Mac, Linux) and with `DATABASE_URL`. It does not need `pg_dump`.
- Daily schedule: set `DH_BACKUP_HOUR` (0 to 23, clinic time, for example `DH_BACKUP_HOUR=2`) and the server makes one backup a day at that hour while it is running. Or schedule `npm run backup` with Task Scheduler (Windows) or cron (Mac, Linux), for example `0 2 * * * cd /path/to/dental-hub && npm run backup`.
- Other folder: `DH_BACKUP_DIR`. Copy the `backups` folder to another disk or machine every day; a backup on the same disk does not survive a disk failure. The folder holds patient data and is not encrypted, so keep it somewhere only the owner and IT can reach.
- Measured on the sample data (73 tables, 258,237 rows, 386 files): backup 5 seconds, 17.7 MB; check 6.5 seconds; restore into an empty database 5 seconds.
- Known limit: a row with no organisation in a table fenced by organisation is not in the backup (the application user cannot see such rows). The sample data has none in clinical tables.

## Not built: encryption of files on disk

Not done on purpose. Encrypting the disk is the job of the operating system (BitLocker on Windows, FileVault on Mac, LUKS on Linux, all free); doing it inside the app would add key handling that can lock the clinic out of its own files and would protect less than full disk encryption.

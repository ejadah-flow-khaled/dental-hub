# Security: two factor login, session time, backups

Added on 5 December 2026 (gap 10 in `docs/STATUS.md`). Everything here is free and uses no new package.

## Two factor login

A second step after the password: a 6 digit code from an authenticator app on the phone (Google Authenticator, Microsoft Authenticator, Aegis, any app that follows the standard RFC 6238).

- Each user turns it on from "My account" (top bar): password, scan the square or type the key, confirm with one code, then ten recovery codes are shown once.
- Login: after a correct password the server gives no session until a valid code or an unused recovery code arrives. Five wrong codes lock that login for 10 minutes. A code cannot be used twice inside its 30 seconds.
- Lost phone: the user types a recovery code (each works once). If those are lost too, IT opens Settings, Users, the user, "Reset two factor login". The user then logs in with the password alone and sets it up again.
- The key is stored encrypted (AES 256 GCM) with a key derived from the server's session secret (the environment variable `JWT_SECRET`, or the git ignored file `.session-secret` created on the machine), and never leaves the server after the set up. Recovery codes are stored as hashes. If that secret is changed, every user must set up two factor again (IT resets them).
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

## Patient portal login

Added on 5 December 2026. A patient now logs in to the portal with the mobile number and a password. The private link (valid 30 days) still works beside it. No new package and no paid service. Online payment is not built: the portal shows the balance and says payment is made at the clinic.

How it works

1. Address. Each clinic has its own portal address: `<server>/p/<clinic code>`. The clinic code is 8 characters made by the app (`organisations.portal_code`). It is not a secret; it only says which clinic the page belongs to. Staff see it under "Portal and campaigns", tab "Portal accounts".
2. Activation. In the patient file, staff with the permission "Manage: Patient portal" press "Portal account", then "Make an activation code". The app shows the code once on a printable slip: the portal address, a QR that opens the activation page, the last three digits of the mobile number, the code and its expiry. The code has 8 characters from letters and digits that are hard to mix up when read aloud (no I, L, O, 0, 1), is valid 48 hours, works once, and is stored only as a keyed hash. The patient opens the page, types the mobile number, the code and a new password. Activation does not log in by itself: the patient then logs in.
3. Password. At least 10 characters, at most 128, not in a short list of 50 very common passwords, not one repeated character, not the mobile number itself. Stored with the same slow hash as staff passwords (scrypt with a random salt).
4. Login. Mobile number and password on the clinic's portal address. The number is compared in one shape however it is typed (`01001234567`, `+201001234567`, `00201001234567`, Arabic digits).
5. Forgotten password. There is no "forgot password" link, because this version has no email or SMS channel. The patient asks the clinic; staff make a new code from the same button (for an active account it is a code that sets the password again). Setting the password again ends every session of that number.
6. A shared mobile number (a parent and children). Rule: one login per clinic and mobile number, with one password. Each patient file joins that login separately, with its own code. To add a second person, the patient types that person's code and the password the number already has. After login the patient chooses the person; the bar on top lets them switch. If the password is set again through one person's code, the other people on that number are paused until each gets a code of their own, so one person's code never opens another person's file.
7. If the clinic changes the mobile number in the file, the next code moves the account to the new number and the patient sets a password there.

Safety rules, enforced on the server

- The same answer for a wrong password, an unknown number, a locked login and a disabled account: "Wrong mobile number or password. After 5 wrong tries the login is locked for 15 minutes." The same answer for a wrong code, an unknown number and an expired code.
- The same time: every path runs one slow hash, and login and activation never answer faster than a floor of 300 ms. Measured in the browser check on the build machine: 304 ms for a real number and 304 to 305 ms for unknown numbers (median of 5).
- Lockout: 5 wrong passwords lock the login for 15 minutes; during the lock the right password is refused too. 5 wrong activation codes cancel the code; staff make a new one.
- Limit per connection address: 30 tries (login and activation together) in 10 minutes, then "Too many tries" for a while. The number can be changed with `DH_PORTAL_TRIES`. The count is kept in the memory of the server process.
- Sessions: a portal session is not a staff session. It has its own cookie (`dh_portal`: HttpOnly, SameSite=Lax, Secure when the page is served over https, limited to the portal addresses, gone when the browser closes) and its own table. The token is 32 random bytes and only its hash is stored. A session ends after 30 minutes without use and after 12 hours in any case; both are checked on the server. "Log out" ends one session, "Log out everywhere" ends all of them.
- Changing the password asks for the current one, ends every other session and gives this session a new token.
- A portal session cannot call any staff address (they answer "not logged in"), and a staff session is not accepted by the portal addresses. Requests that come from a page of another website are refused.
- Clinics are kept apart by the database wall: the three new tables (`portal_logins`, `portal_accounts`, `portal_sessions`) have the same row level security policy as every other table. The same mobile number can have a login in two clinics; they share nothing.
- Staff can disable an account (its sessions end at once, and login answers as for an unknown number) and enable it again, and see the state and the last login of every account.
- Audit log: code issued (with the staff member's name), activation, wrong code, cancelled code, login, wrong password, lock, logout, password change, person chosen, disabled, enabled. Never the code, the password or the token.

Where the code is

`server/src/modules/portal.controller.ts` (all rules), migration `011_portal_login.sql`, `web/src/pages/PortalLogin.tsx`, tests in `server/src/test/portal.test.ts` (13 tests), browser check `scripts/check-portal.py` (English and Arabic). The delivery of a code is one function, `deliverPortalCode`, which today only returns the code for the printed slip; it is the single place to connect an email or WhatsApp channel later.

Not built in this version

- No second step at login (no code by SMS, email or authenticator app for patients).
- No online payment.
- No self service "forgot password": it goes through the clinic.
- The password is not checked against a large list of leaked passwords, only against the short list above.
- The limit per connection address is per server process and is lost on restart. If the app runs behind a proxy, the proxy must pass the visitor's address, or every patient counts as one address.
- The portal should be served over https when it is opened to the internet; the app does not make the certificate itself.

Assumptions

1. Timings: code 48 hours, lock 15 minutes after 5 wrong passwords, session 30 minutes idle and 12 hours at most, 30 tries per address in 10 minutes, answer floor 300 ms. All are constants at the top of `portal.controller.ts`.
2. A mobile number in a patient file belongs to that patient or to the family. If two unrelated patients share a number by mistake, each still needs their own code, and the second one also needs the first one's password, so the second one is refused until the clinic corrects the number.

Pending source

1. Whether the Personal Data Protection Law rules in Egypt ask for more than this for patient logins (for example a second step, or a minimum password rule). Not verified.
2. The guidance used for these rules is the OWASP cheat sheets for authentication, session management and forgotten passwords, read on 5 December 2026. OWASP gives no fixed numbers for the lock threshold and duration; the numbers here are the owner's brief.
3. OWASP advises at least 15 characters for a password when there is no second step; this version uses 10, as asked in the brief. To be decided by the owner.

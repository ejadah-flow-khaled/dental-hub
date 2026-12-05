# Security: two factor login, session time, backups

Added on 5 December 2026 (gap 10 in `docs/STATUS.md`). Everything here is free and uses no new package.

## Two factor login

A second step after the password: a 6 digit code from an authenticator app on the phone (Google Authenticator, Microsoft Authenticator, Aegis, any app that follows the standard RFC 6238).

- Each user turns it on from "My account" (top bar): password, scan the square or type the key, confirm with one code, then ten recovery codes are shown once.
- Login: after a correct password the server gives no session until a valid code or an unused recovery code arrives. Five wrong codes lock that login for 10 minutes. A code cannot be used twice inside its 30 seconds.
- Lost phone: the user types a recovery code (each works once). If those are lost too, IT opens Settings, Users, the user, "Reset two factor login". The user then logs in with the password alone and sets it up again.
- The key is stored encrypted (AES 256 GCM) with a key derived from the server's session secret (the environment variable `JWT_SECRET`, or the git ignored file `.session-secret` created on the machine), and never leaves the server after the set up. Recovery codes are stored as hashes. If that secret is changed, every user must set up two factor again (IT resets them).
- Every step is in the audit log: set up started, turned on, turned off, wrong code, lock, recovery code used, reset by IT.
- The sample users come without two factor. The organisation rule "two factor required for a group" is described in the next section, and the switch for everyone in an organisation after it.

## Two factor required for a group

Added on 5 December 2026 (migration `014_security_rules.sql`). IT can make two factor login compulsory for the members of a permission group.

1. Where. Settings, Permission groups, open a group: the box "Two factor login for this group". It shows how many members have not set it up yet, a tick "Members of this group must use two factor login", and grace days from 0 to 30 (default 0). Before the rule is switched on the screen asks to confirm, with the number of members who will have to set it up.
2. Deadline. The deadline of a group is the moment the rule was switched on plus its grace days. Changing only the grace days keeps the same start. A user in several groups follows the earliest deadline. A user who joins the group later gets no fresh grace period of their own: the group's deadline applies.
3. During the grace days. A member without two factor works as usual and sees a reminder on every screen with the days left and a button that opens the set up.
4. After the deadline. A member without two factor who logs in with the right password gets a limited session. It can reach only: who am I, the set up steps of two factor, the language button, log out. Every other address answers 403 with the code `two_factor_setup_required`, and the web app shows the set up screen and nothing else. A session that existed before the rule came into force is limited at its next request. When the set up is finished the same session becomes a normal one; no new login is needed.
5. No switching off. A member of such a group, in this clinic or in another clinic the same user belongs to, cannot turn their own two factor off. A lost phone goes through IT: "Reset two factor login" is allowed and sends the user back to the forced set up at the next login (or at once, if they are logged in). Recovery codes keep working as the second step.
6. Guard for administrators. Whoever switches the rule on for a group they are in themselves must already have two factor on. So nobody, IT included, meets the rule for the first time by being stopped. The guard is about the person who presses the button; it does not check the other administrators, who can still set it up themselves from the limited session.
7. Audit. Switching the rule on or off (with the grace days and the count of members without it), every login that got a limited session, every forced set up, and an IT reset under the rule are written in the audit log.
8. Sample data. The rule is off for every seeded group, so the demo logins work as before.

Where it is in the code: the guard and the state in `server/src/core/auth.ts` (`loadAuth`, `LimitedOk`), the endpoint `POST /api/permission-groups/:id/two-factor` in `settings.controller.ts`, the screens in `web/src/pages/Security2.tsx`. Tests: `server/src/test/security2.test.ts` (7 tests). Browser check: `scripts/check-sec2.py`, part A, English and Arabic.

Limits

- The limited session cannot switch to another clinic of the same user until two factor is set up.
- If the only administrator loses the phone and the recovery codes, nobody inside the app can reset it; that is the same as before this rule, and the way out is the database owner.
- The rule is per group. There is no single switch "everyone in the clinic".

## Two factor required for everyone in an organisation

Added on 5 December 2026. In Settings, Permission groups, IT (whoever may manage permission groups) can switch on "Two factor login for everyone in this clinic".

1. It applies to every member of the organisation, whatever their group, on top of the group rules. Each organisation has its own switch: a clinic, a lab, a faculty and a radiology centre are organisations too. A person who belongs to two organisations meets the rule of the one they are logged in to; switching two factor off is refused while any organisation of that person requires it.
2. The deadline is the moment the switch was turned on plus the grace days (0 to 30). When a group rule also applies, the earliest deadline counts.
3. Everything else is the group rule's own code, not a copy: the reminder during the grace days, the limited session after the deadline (only "who am I", the set up steps, the language button and log out), the set up screen, setting up lifts the limit on the same session, a member cannot switch it off, the IT reset sends the person back to the set up at the next login. The screens say "This clinic requires two factor login for everyone" instead of "Your group requires".
4. The same guard as for a group: whoever switches it on must already have two factor on. Before it is switched on, the screen shows how many people have not set it up yet, and the server refuses unless that count was confirmed.
5. Switching on and off is written in the audit log with the count of people without two factor.
6. The sample organisations have it off, so the demo logins keep working.
7. Tested by `security3.test.ts` (4 tests, in a clinic made by the test): grace days, the limited session for someone in no group with a rule, set up lifts it, it cannot be switched off, IT reset, the earlier deadline between a group rule and this switch, switching off frees the same session, another organisation unaffected, audit.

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
5. Forgotten password. Through the clinic: staff make a new code from the same button (for an active account it is a code that sets the password again). Setting the password again ends every session of that number. Without the clinic, by email, when the clinic's email channel is on: see "Patient portal: codes by email" below.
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

`server/src/modules/portal.controller.ts` (all rules), migration `011_portal_login.sql`, `web/src/pages/PortalLogin.tsx`, tests in `server/src/test/portal.test.ts` (13 tests), browser check `scripts/check-portal.py` (English and Arabic). The delivery of a code is one function, `deliverPortalCode`: it returns the code for the printed slip and, when staff tick "Also send the code by email", sends it through the outbox too. It was written as the single place to connect an email or WhatsApp channel later.

Not built in this version

- The second step at login is optional and by email only (see "Patient portal: codes by email"). There is no code by SMS or WhatsApp and no authenticator app for patients.
- No online payment.
- Self service "forgot password" works only by email, and only for a number whose file has an email address. Everyone else goes through the clinic.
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

## Patient portal: codes by email

Added on 5 December 2026 (migration `014_security_rules.sql`). Three uses of the clinic's own email channel (docs/MESSAGING.md) for the patient portal. WhatsApp is never used for codes: it stays off, because Meta charges per message. When the email channel is off, none of the three does anything and the portal works exactly as before.

1. "I forgot my password", without the clinic. The login page of the clinic's portal shows the link only when the clinic sends email. The patient types the mobile number. If an active portal account exists for it, and a person on that number has an email address in the file and has not refused emails, a single use code of 8 characters goes to that address. It is valid 15 minutes, stops working after 5 wrong tries, and at most 3 are sent per login in 24 hours; a new code cancels the one before it. The page always answers with the same sentence, "If this number has an account with an email address, a code was sent", in the same time (the 300 ms floor), whether the number exists or not and whether an email went out or not. With the code the patient sets a new password; every session of that number ends; the patient then logs in the normal way (setting the password does not log in). A second email tells the patient that the password was changed; it holds no code and no password. A wrong code never locks the login.
2. The activation code also by email. When staff make a code they can tick "Also send the code by email". The slip is still shown. If the email cannot go (channel off, no address in the file, the patient refused emails) the screen says why and the slip alone is used.
3. Optional second step. A clinic setting, OFF by default, under Portal and campaigns, Portal accounts, "Portal login options". When it is on and the email channel works, the right password gives no session: a 6 digit code is emailed (valid 10 minutes, 5 wrong tries kill it, a new one at most once a minute and 5 an hour) and must be typed. The page shows only a hint of the address (first letter and the domain). A number whose files have no email address logs in with the password alone; the setting screen says so. A wrong password still gets the one general answer.

Who gets the email when a number is shared (a parent and children): the person on that number who joined first and whose file has an email address that accepts emails. A reset by email keeps every person on the number active, because it proves control of the mailbox of the person who set the shared password, or of someone that person let in with it.

What is stored. Codes for the forgotten password and for the second step are kept only as a keyed hash (table `portal_email_codes`, behind the same wall between clinics). The email itself has to wait in the outbox until the mail server takes it, so its text holds the code for that short time. The copy in the patient's message history is replaced at once by the sentence "A portal code was sent in this message. The code is not kept." The outbox row gets the same sentence right after the mail server took the message (the server sends a code email at once and wipes it straight after), and in any case when the code is used, cancelled or expired; a code email that has not left by then is cancelled. So a live code is readable in the outbox only for the seconds between writing the message and sending it, or longer when the mail server is down and the message waits for another try. The audit log never holds a code or a password.

Where it is in the code: `server/src/modules/portal.controller.ts` (`doForgot`, `doReset`, the second step inside `doLogin`, `deliverPortalCode`, `wipeCodeMails`), settings at `GET` and `POST /api/portal-settings`, pages in `web/src/pages/PortalLogin.tsx`. Tests: `server/src/test/portal2.test.ts` (7 tests, with a mail server inside the test, in a clinic the test makes for itself). Browser check: `scripts/check-sec2.py`, part B, English and Arabic, with the stand in mail server `scripts/sec2-mail-server.mjs`.

Limits

- Tested with a stand in mail server on the same machine only. Delivery through a real mail provider was not tried.
- An emailed code is only as safe as the patient's mailbox. A code by email is weaker than an authenticator app, and some guidance does not count it as a full second factor.
- If the mail server is slow, a second step code can arrive late; the patient can ask again after one minute.
- No code by SMS. No way to change the email address from the portal: the clinic edits the file.
- While the mail server is unreachable, a code email waits in the outbox with its text, readable by staff who may read the outbox, until it is sent or its code dies and the next portal action of that clinic wipes it.

Pending source

1. Whether Egyptian rules ask for a specific second factor for patient portals. Not verified.
2. The numbers above (15 and 10 minutes, 3 a day, 5 an hour, 5 wrong tries) follow the OWASP forgot password and multifactor cheat sheets in spirit; OWASP gives no fixed numbers for them. They are constants at the top of `portal.controller.ts`.

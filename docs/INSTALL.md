# Installing Dental Hub on a clinic computer

Dental Hub is a web app. One computer in the clinic runs it (the "server"), and people open it in a browser, on that computer or on others in the clinic. This page shows how to put it on that computer so that it starts by itself whenever the computer starts.

Nothing here costs money. The installer uses only free parts: Node.js, the database that comes inside Dental Hub, and tools that are already in Windows or Linux.

Read section 6 before you rely on it: it says plainly what was tried and what was not. The short version: the installer logic was run for real on Linux. The Windows part is written and has not been run on Windows yet. Section 5 shows how to try it on a real Windows machine for free.

(The file docs/DESKTOP.md describes an older, optional desktop shell. It is not this installer and is not needed.)

## 1. Windows: install with one double click

What you need: 64 bit Windows 10 or 11 (Windows Server 2016 or newer also fits), an internet connection during the install, about 3 GB of free disk space, and an account that can answer "Yes" to the administrator question.

1. Unzip the Dental Hub folder somewhere simple, for example `C:\DentalHub-setup`. Avoid a path with Arabic letters or an apostrophe in it: the first small step of the installer is an old style Windows command file and such paths can confuse it.
2. Open the folder and double click `install-windows.cmd`.
3. Windows asks "Do you want to allow this app to make changes to your device?". Answer Yes. (If Windows first shows a blue box "Windows protected your PC", choose "More info", then "Run anyway". It appears because the file came from the internet.)
4. A black window opens and asks three short questions. Type 1 or 2 and press Enter each time:
   - Language of the installer: English or Arabic.
   - Start with an empty system, or with the invented sample data (16,000 fake patients, for trying it out).
   - Who may open Dental Hub: this computer only, or other computers in the clinic too.
5. Wait. The window shows seven numbered steps. The slow ones are "installing the packages" and "building the app": several minutes each. If Node.js is missing, the installer first fetches it with winget, the package tool that is part of Windows.
6. At the end the window prints a summary: the address, where the data is, how backups work and how to remove the program. A shortcut named "Dental Hub" appears on the desktop of every user. Press Enter to close the window.
7. Double click the shortcut. The browser opens `http://localhost:4300`.

If you run it a second time, nothing is lost: it keeps the settings, the session secret and all data, and only renews the program files.

### What the installer puts where

| What | Where | Notes |
|---|---|---|
| Program files | `C:\Program Files\DentalHub` | One folder per installed version under `releases`, and `current` points to the one in use. The running app cannot write here |
| All data | `C:\ProgramData\DentalHub` | Database (`pg`), uploaded files (`files`), backups (`backups`), logs (`logs`), settings (`config.json`), the session secret. Only administrators, the system and the service account can open this folder |
| The service | Task Scheduler, task "DentalHub" | Starts when the computer starts, before anyone logs in. Restarts if it stops |
| Desktop shortcut | `C:\Users\Public\Desktop\Dental Hub.url` | Opens the address in the default browser |
| Firewall rule | "DentalHub" | Only if you chose "other computers in the clinic too". Private and domain networks only, never public networks |
| Logs | `C:\ProgramData\DentalHub\logs` | `install.log` (the installer), `service.log` (the running app) |

### Why a Task Scheduler task and not a classic Windows service

Four free ways exist to run a Node.js program as a service on Windows. One was chosen:

| Way | Extra download | Why it was or was not chosen |
|---|---|---|
| Task Scheduler, task "at startup" (chosen) | None, it is part of Windows | Starts at boot without a login, restarts on failure, can run under the low rights account "Local Service". Weak point: Windows does not tell such a task that the computer is shutting down (see "Stopping and power loss" below) |
| WinSW (MIT licence) | One program file from GitHub | A true service with a stop command at shutdown. Not chosen because it adds a download that could not be tried here. It is the natural next step if the shutdown behaviour below ever becomes a problem |
| NSSM (public domain) | One program file | Similar to WinSW; its last release is old |
| node-windows (MIT licence) | A package from npm that carries an old WinSW | Not chosen: old, and one more thing that could not be tried here |

One fact decided the account: the PostgreSQL database inside Dental Hub refuses to start under an administrator or under the SYSTEM account. So the task runs as "Local Service", a built in Windows account with few rights and no password. For the same reason the installer itself (which runs as administrator) never starts the database: the first start of the service creates it.

### Stopping and power loss

- Normal stop (update, uninstall, or `node "C:\Program Files\DentalHub\current\scripts\install.mjs" stop`): the installer leaves a small request file in the data folder. The service sees it within a second, ends the app, then asks the database to close properly with the database's own tool (`pg_ctl stop`). The log then says "database state on disk: shut down".
- Windows shutdown or restart: Windows ends the task without warning it. The database is then not closed properly. This is the same situation as a power cut.
- Power cut: PostgreSQL is built for this. It writes every change to a journal before confirming it, and at the next start it replays the journal by itself. Work that was saved before the cut is kept; a form that was half filled in is lost. This recovery was tried on Linux (section 6), not on Windows.
- Whatever happens, keep backups on another disk (section 4).

## 2. Windows: update and remove

- Update: unzip the new version into a new folder and double click `update-windows.cmd` there. It makes a backup, builds the new version beside the old one, stops the old one, starts the new one and asks its health address. If the new version does not answer as healthy, the program files go back to the old version and it is started again. If the new version had already changed the database before failing, the window says so and names the backup to restore.
- Remove: double click `uninstall-windows.cmd`. It stops the app and removes the task, the firewall rule, the shortcut and `C:\Program Files\DentalHub`. It KEEPS `C:\ProgramData\DentalHub` with all data, unless you type the word DELETE when asked.

For IT, without questions: `install-windows.cmd -Unattended -SampleData -NoFirewall` (or `-Empty`, `-Lan`, `-Port 4310`, `-Lang ar`, `-DataDir`, `-ProgramDir`).

## 3. Linux: one command

What you need: a 64 bit Linux with systemd, Node.js 22 or newer, root.

```
sudo ./install-linux.sh
```

It asks the same three questions, installs to `/opt/dental-hub`, keeps data in `/var/lib/dental-hub` (readable only by the service account `dentalhub`), and writes the systemd unit `/etc/systemd/system/dental-hub.service`: start at boot, restart on failure, and a stop signal with up to 90 seconds for the database to close.

- Update: `sudo ./install-linux.sh update` from the new unzipped folder.
- Remove: `sudo ./install-linux.sh uninstall` (data kept), or add `--delete-data DELETE`.
- Without questions: `sudo ./install-linux.sh --unattended --sample --local`.
- A Linux without systemd: add `--service none`, then start it yourself with `node /opt/dental-hub/current/scripts/install.mjs start`.

## 4. Backups

The installer switches on the daily backup that Dental Hub already has: every day at 13:00 clinic time, into the `backups` folder of the data folder, keeping the last 14. Change the hour in `config.json` (`backupHour`), then restart.

A backup on the same disk does not protect against a dead disk or a stolen computer. Copy the `backups` folder to another disk or another computer regularly. A backup right now:

```
node "C:\Program Files\DentalHub\current\scripts\install.mjs" backup
```

Restoring is described in docs/SECURITY.md.

## 5. Try the Windows installer on real Windows for free

The repository has a GitHub workflow, `.github/workflows/windows-install.yml`. GitHub gives public repositories free use of real Windows machines, so nothing is bought and no secret is needed.

1. Push the code to the GitHub repository.
2. On GitHub open the repository, tab "Actions", choose "Windows install check" on the left, press "Run workflow".
3. After roughly 20 to 40 minutes (Pending source: it has never run) each step shows a green tick or a red cross.

What it does on a fresh Windows machine: checks the PowerShell script with Microsoft's script checker, installs without questions with the sample data, checks the task is run by Local Service, asks the health address, logs in with a sample login, checks ordinary users cannot open the data folder, stops and reads "shut down" from the database, starts again the way Windows does at boot, kills the app to see it come back, updates, uninstalls and checks the data is still there. The logs can be downloaded from the run page ("dental-hub-windows-install-logs").

The first run of this workflow is the real proof for Windows. Until it has run green, treat the Windows installer as written and reviewed, not as proven. If a step fails, the log names the line.

## 6. What was tried and what was not

Where it was tried: a Linux machine with 2 processor cores, Node 22, as root with the app running as a normal user. No Windows machine and no PowerShell were available there. systemd was present as a tool but was not the program that starts the machine, so no unit could be enabled or started by systemd.

| Part of the installer | Run for real on Linux | Written, not run on Windows | Cannot be tried without a Windows machine |
|---|---|---|---|
| Working out every path, the service definition and the system commands for Windows and for Linux (the "plan") | Yes, by the automated tests, for both systems | | |
| Checks: Node version, free disk space, port already in use, Node inside a personal folder | Yes (tests; the port check also in the real run) | The same code | |
| Copying the program without packages, builds, data or secrets | Yes | The same code; Windows file copying itself not run | |
| Packages from npm and the build | Yes: 26 seconds for copy, packages and build. The packages were already in that machine's npm store, so a first install on a clinic computer, which downloads about 600 MB, takes longer (Pending source) | The same commands; the Windows files of the database come from npm and were only listed, not run | |
| Settings and session secret written once and kept on a second run | Yes (tests and real run) | The same code | |
| First start creates the database and loads the sample data, as a normal user, with root owning the program folder | Yes: 46 seconds until the health address answered, with 16,000 sample patients loaded | Under "Local Service": not run | Yes |
| Health address `GET /api/health` | Yes | The same code | |
| Sample login through the API after the install | Yes | In the workflow, not run | |
| The app writes nothing into the program folder | Yes (it runs as a user who cannot) | Not run | Yes |
| Restart of the app when it dies | Yes (tests) | The same code; in the workflow, not run | |
| Clean stop by the stop signal (the Linux road) | Yes: database state "shut down", no database process left | Does not apply | |
| Clean stop without a signal (the Windows road: end the app, then `pg_ctl stop`) | Yes, on Linux, by a switch that makes Linux take the Windows road: "shut down" | `pg_ctl.exe` itself not run | Yes |
| Power cut (everything killed at once), then start | Yes: the database recovered by itself, the patient count was unchanged (16,000 before and after), healthy again in 4 seconds | Not run | Yes |
| A pid file left by a power cut does not block the next start | Yes (found as a real fault during the trial and fixed; tests) | The Windows branch (`tasklist`) not run | Yes |
| Update: backup first, build beside the old version, switch, health check | Yes: 29 seconds, with the backup folder present afterwards and the data unchanged | Not run | Yes |
| Update that fails its health check goes back to the old version | Yes: a version built to end at once was refused after its 25 second wait and the old version answered again, 37 seconds in all | Not run | Yes |
| Update carries installed AI model files to the new version | Yes (tests) | The same code | |
| Uninstall keeps the data folder | Yes | Not run | Yes |
| systemd unit text | Checked with `systemd-analyze verify`: no complaint (a deliberately broken copy was caught) | Does not apply | |
| systemd really starting it at boot, restarting it, stopping it | No: systemd does not run that machine. The app was started with the exact command of the unit | Does not apply | Needs a Linux machine started by systemd |
| `install-linux.sh` itself (root check, Node check, calling the script) | Syntax checked; the same calls were run by `scripts/check-install.sh`. Creating the `dentalhub` account and the unit file under `/etc` was not run | Does not apply | Needs a Linux machine started by systemd |
| `install-windows.cmd`, `update-windows.cmd`, `uninstall-windows.cmd` (administrator question) | No | Yes | Yes |
| `scripts/install-windows.ps1` (administrator check, Node through winget, Task Scheduler task, transcript) | No. Not even read by PowerShell: none exists on that machine. Only checked to be plain ASCII with Windows line ends | Yes | Yes |
| Task Scheduler: start at boot, restart rule, Local Service account | No | Yes | Yes |
| Folder rights with `icacls` | Command text checked by tests | Yes | Yes |
| Firewall rule with `netsh` | Command text checked by tests | Yes | Yes (and the workflow does not open the firewall) |
| Desktop shortcut | File content checked by tests | Yes | Yes |
| winget fetching Node.js | No | Yes | Yes (the GitHub machine already has Node, so the workflow does not try it either) |
| Arabic text in the Windows console | No | Yes | Yes |
| The GitHub workflow | Only its YAML syntax | Yes | It runs on GitHub, from the owner's repository |

Automated tests: `server/src/test/install.test.ts`, 8 tests inside the normal `npm test`. The real run: `sudo scripts/check-install.sh`.

Measured in the real run on that Linux machine (2 cores, shared with other work at the time):

| Step | Time |
|---|---|
| Install as root: copy, packages from npm, build, settings | 26.3 s (packages already in the npm store of that machine) |
| First start until healthy: database created, 16,000 sample patients loaded | 45.6 s |
| Clean stop by signal | 3.4 s |
| Normal start until healthy | 1.4 s |
| Start after a power cut until healthy | 4.1 s |
| Clean stop the Windows way, tried on Linux | 4.2 s |
| Update: backup, packages, build, stop, switch, start, health | 29.4 s |
| Broken update detected and rolled back | 36.8 s |
| Uninstall, data kept (590 MB) | 4.7 s |

None of these times says anything about Windows. Times on a clinic computer: Pending source.

## 7. Known risks

1. Antivirus and SmartScreen. A script that came from the internet, asks for administrator rights, installs a program and creates a startup task looks like what antivirus tools watch for. Expect a warning; some tools may block the script or slow the install of the packages. Nothing in the installer tries to get around that.
2. A port already in use. Dental Hub uses port 4300 for the app and 54329 for its database, both on this computer only by default. The installer stops with a plain sentence if 4300 is taken; choose another with `-Port`. The database port is not checked before the first start: if it is taken, the service log says so.
3. A computer that sleeps. While a computer sleeps, nobody can open Dental Hub from another computer. On the server computer switch sleep and hibernation off in Windows power settings. The installer does not change power settings.
4. Power loss. See "Stopping and power loss". Use a small UPS on the server computer if you can, and keep backups elsewhere.
5. Windows Home against Pro. Task Scheduler and the Local Service account exist on both. The difference that matters: Home cannot be reached by Remote Desktop and has no BitLocker disk encryption (device encryption exists on some Home machines). Windows Server and LTSC editions may lack winget: install Node.js LTS by hand first.
6. Windows shutdown is not a clean stop (see section 1). It has been safe by design for PostgreSQL for many years, but it was not tried on Windows here.
7. The stop leaves an error trace in `service.log`. When the app is asked to end, it closes its database while a connection is still open, and Node prints an error about it before ending. The database still closes properly ("shut down" was read from disk every time). It is noise, not data loss; the fix belongs in the app's own stop code, outside the installer.
8. Encoding of the built in database on Windows. The app asks for UTF8 text and tries several locale names in turn. Which one Windows accepts was not tried.
9. Other computers in the clinic reach the app over plain http on the clinic network. That is acceptable only inside a private network. Do not open port 4300 on the router to the internet.
10. Two installs on one computer are not supported: the task name, the ports and the folders are fixed.

## 8. For the person maintaining it

All logic is in `scripts/install.mjs`, one file for both systems; its top comment lists the commands (`plan`, `install`, `finish`, `run`, `start`, `stop`, `status`, `health`, `backup`, `update`, `uninstall`, `dbstate`). `node scripts/install.mjs plan --platform win32 --lan` prints what an install would do without changing anything. The Windows files are thin wrappers and must stay plain ASCII with Windows line ends (a test checks it): Windows PowerShell 5.1 reads a script without a byte order mark in the local code page.

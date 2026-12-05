# Desktop version and installers

**Decision of 5 December 2026 (docs/DECISIONS.md, item 3):** the desktop version is the web app installed from Chrome or Edge as its own window, through `web/public/manifest.webmanifest`. There is no separate program to build or sign. The Tauri shell described below is parked: it stays in `desktop/` but is not built or shipped. The Windows install for clinics is the owner's `scripts/install.mjs` (docs/INSTALL.md).

## Parked: the Tauri shell

The web app works alone in any browser. The desktop version is only a shell around the same web app, for a clinic that wants one computer with no internet.

## What the installer carries

1. The Node runtime (the program that runs our server).
2. Our server, with a built in PostgreSQL database for that operating system.
3. The web app.
4. A small window program made with Tauri (free, MIT licence). It starts the server, waits, then shows the app.

Data is kept in the user's own application data folder, not in Program Files. The server listens only on this computer. The first start loads fake sample data (2,000 patients) so the app is not empty.

## How to get the installer file

Installers must be built on the operating system they are for. This workspace is Linux, so no Windows or Mac installer was built here.

1. Upload this folder to the private GitHub repository.
2. Open the repository, tab "Actions", choose "Desktop installers", press "Run workflow".
3. After about 20 minutes, open the finished run and download "dental-hub-windows-latest" (a .exe installer) and "dental-hub-macos-latest" (a .dmg).

GitHub gives free build minutes to private repositories every month. Windows minutes count double and Mac minutes count ten times. The exact free amount is Pending source: check the repository's billing page before running often.

## What was tested and what was not

Tested here: the server starting on an empty database with its own data folder and loading the sample data by itself, exactly as the shell starts it (ready in 6 seconds with 2,000 patients).

Not tested here: the Tauri window program itself, the installer build on Windows and Mac, and the built in PostgreSQL on Windows. The first run of the GitHub recipe is the real test. Expect one or two rounds of fixes.

Known gap: the installer recipe (`desktop/prepare.mjs`) does not yet bundle `onnxruntime-node` or any model file, so the desktop version offers the rule engine and the dentist's tools only until that is added.

Known gap: Windows will show an "unknown publisher" warning, because the installer is not signed. A signing certificate costs money, so it is left out on purpose.

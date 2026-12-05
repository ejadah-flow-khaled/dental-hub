<p><img src="web/public/brand/logo-en.png" alt="Dental Hub" height="56">&nbsp;&nbsp;&nbsp;<img src="web/public/brand/logo-ar.png" alt="دنتال هب" height="56"></p>

# Dental Hub

One system for a dental clinic or a chain of clinics: appointments, patient files, tooth chart, gum chart, X-rays, invoices, treasury, lab orders, stock, CRM, insurance approvals and analytics. English and Arabic, with full right to left layout.

"Dental Hub" is a working name. All data inside is fake sample data.

Brand: the tooth mark, the English and Arabic logos, the colours, the fonts and the icon style are described in `docs/BRAND.md`. The logo files are in `web/public/brand/` and are rebuilt by `python3 scripts/make-brand.py`. All of it is original work for this project and can be replaced by the owner.

## Run it on any computer (about 10 minutes)

You need one free program: Node.js version 22 (https://nodejs.org). Nothing else. The database is built in.

1. Open a terminal in this folder.
2. `npm install` (downloads the free libraries, once)
3. `npm run build` (prepares the app)
4. `npm run seed` (loads the fake sample data: 16,000 patients, 32,000 invoices, 5,200 leads, 2,600 lab orders. About 2 minutes)
5. `npm start`
6. Open http://localhost:4300 in a browser.

Run these as a normal user, not as administrator: the built in database refuses to run as administrator.

To use your own PostgreSQL server instead of the built in one, set `DATABASE_URL` before steps 4 and 5. The user in that address must not be a superuser, or the wall between organisations is not enforced.

## Sample logins

Password for all: `Demo@2026`

| Email | Role | What to notice |
|---|---|---|
| it@smilepoint.test | IT | Sees everything |
| manager@smilepoint.test | Branch Manager | One branch only |
| reception@smilepoint.test | CRM Specialist | Calendar, patients, leads, reminders. No money reports |
| accounts@smilepoint.test | Accountant | Money, treasury, salaries |
| dr.hany@smilepoint.test | Doctor | Chart, gum chart, X-rays, prescriptions |
| viewer@smilepoint.test | Viewer | Read only, no money |
| it@deltadental.test | IT of a second clinic | Proves one clinic can never see another |

## Where things are

| Folder | Content |
|---|---|
| `server/` | The server (NestJS, TypeScript) and the database scripts |
| `web/` | The web app (React) |
| `desktop/` | The desktop shell (Tauri) |
| `docs/` | One report per phase, the status page, screenshots in both languages |
| `scripts/` | The screenshot runs, and the script that renders the tooth pictures from the 3D atlas |
| `server/sample-media/` | The licensed sample radiographs and 3D model |
| `.github/workflows/` | Free build recipes: tests, and Windows and Mac installers |

Start with `docs/STATUS.md`.

## Pictures, radiographs and 3D models

Every sample picture is real and licensed. The full list with source, link and licence is in [SOURCES.md](SOURCES.md). Read it before showing the product in public: one item is marked Pending source.

## Analysis of radiographs

Open an X-ray picture and press "Analyse this picture". The analysis runs inside the browser on your own computer. It is assistive detection, not a diagnosis.
No trained AI model is installed. The one engine is a rule based detector of very dense material (fillings, crowns, implants, root fillings), written for this project. A trained model found earlier was removed because its training framework has an AGPL licence and this product will be sold.
The dentist can also mark a finding by hand and measure bone level with three clicks. Every finding is accepted, corrected or rejected by a dentist, and nothing is written to the patient file before that.
What it can and cannot find is in `docs/VERIFICATION.md` section 5. Every engine, its licence and how it runs is in `SOURCES.md` section 6.

## The wider hub

Beside the 11 clinic modules, the menu has first working versions of: Treatment plans, Design and planning, Cases, Radiology centre, Lab production, Faculty, Portal and campaigns. Each one saves to the database and has a server test. Each one also has large parts still missing, listed module by module in `docs/VERIFICATION.md` section 4.

## Check it yourself

The item by item report against the specification is `docs/VERIFICATION.md`.


`npm test` runs 47 automated tests against the sample data (it needs `npm run seed` first).

## Put it on GitHub

1. Create a private repository named `dental-hub`.
2. In this folder: `git remote add origin https://github.com/ejadah-flow-khaled/dental-hub.git` then `git push -u origin main`.

The commit history is already inside this folder, one commit per phase.

## Cost

Zero. No paid service, no paid API, no paid library, no subscription.

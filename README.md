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

## Screenshots

All pictures below come from the running app with the sample data only. The patients are invented. The radiographs are published, anonymised samples listed in `SOURCES.md`.

| | |
|---|---|
| ![Dashboard](docs/screenshots/gallery/01-dashboard.jpg) Dashboard: today's appointments by status, with the money due | ![Patients](docs/screenshots/gallery/02-patients.jpg) Patients: 16,000 sample files with search, filters and export |
| ![Tooth chart](docs/screenshots/gallery/03-tooth-chart.jpg) Tooth chart: real tooth shapes, conditions and planned work per tooth | ![X-ray viewer](docs/screenshots/gallery/04-xray-viewer.jpg) X-ray viewer: zoom, grey levels, ruler, angle, compare |
| ![X-ray analysis](docs/screenshots/gallery/05-xray-analysis.jpg) X-ray analysis: suggestions and dentist measurements, each one waiting for the dentist's decision | ![Invoices](docs/screenshots/gallery/06-invoices.jpg) Finances: invoices, payments, expenses and treasury per branch |
| ![CRM](docs/screenshots/gallery/07-crm.jpg) CRM: leads by stage, reminders and WhatsApp messages | ![Inventory](docs/screenshots/gallery/08-inventory.jpg) Inventory: stock per branch with low stock alerts |

To take them again: `python3 scripts/gallery.py` while the app runs.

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
| it@deltalab.test | IT of the sample dental lab | Lab production, linked to clinics by a code |
| it@nilescan.test | IT of the sample radiology centre | Referrals from clinics, reports back |
| it@nilefaculty.test, dean@nilefaculty.test, student1@nilefaculty.test | Sample dental faculty | Students, supervisors and the dean, each with their own walls |

## Where things are

| Folder | Content |
|---|---|
| `server/` | The server (NestJS, TypeScript) and the database scripts |
| `web/` | The web app (React) |
| `desktop/` | The Tauri desktop shell, parked (docs/DECISIONS.md, item 3) |
| `docs/` | One report per phase, the status page, the verification report, AI licensing, brand rules, screenshots |
| `scripts/` | The screenshot runs, and the script that renders the tooth pictures from the 3D atlas |
| `server/sample-media/` | The licensed sample radiographs and 3D model, and a geometric CBCT test phantom |
| `server/models/` | The list of known AI models (`manifest.json`). The weights are downloaded by `scripts/fetch-models.mjs` and are not in the repository |
| `.github/workflows/` | Free build recipes: tests, and Windows and Mac installers |

Start with `docs/STATUS.md`.

## Pictures, radiographs and 3D models

Every sample picture is real and licensed. The full list with source, link and licence is in [SOURCES.md](SOURCES.md). Read it before showing the product in public: one item is marked Pending source.

## Analysis of radiographs

Open an X-ray picture, choose the engine and press "Analyse this picture". The model runs on the clinic's own server, on its processor: the browser sends the picture it shows, the server answers with suggestions, and the page draws them on the picture. Nothing runs as a separate program and no picture leaves the clinic. It is assistive detection, not a diagnosis.
Trained models are not inside this repository. Install them with `node scripts/fetch-models.mjs` (it downloads the weights with their licence text and converts them; the conversion needs Python with the Ultralytics package). Until a model is installed the screen says so, and the rule based detector of very dense material and the dentist's own tools keep working: mark a finding by hand, measure bone level with three clicks, angle and ruler.
The models are research models under AGPL 3.0 or non commercial terms. They are accepted here because the app is for internal use in the owner's clinics only and is not sold or handed to anyone else. Read `docs/AI-LICENSING.md` before changing that.
Every finding is accepted, corrected or rejected by a dentist, and nothing is written to the patient file before that. What each engine can and cannot find, and the proof run from the app, are in `docs/VERIFICATION.md` section 5. Every engine, its licence and how it runs is in `SOURCES.md` section 6.

## The wider hub

Beside the 11 clinic modules, the menu has first working versions of: Treatment plans, Design and planning, Cases, Radiology centre, Lab production, Faculty, Portal and campaigns. Each one saves to the database and has a server test. Each one also has large parts still missing, listed module by module in `docs/VERIFICATION.md` section 4.

### Result with the chosen model

Run by the owner on his own machine on 5 December 2026 (file `docs/screenshots/ai/proof-oralxrays9-yolo26m-pano-05.png` with its JSON, made with `scripts/ai-proof.py`): model `oralxrays9-yolo26m` (EuricoGVP/YOLO26_Dental_Detection, 1280 px, threshold 0.35) on the sample panoramic pano-05.jpg gave 9 suggestions in 2,305 ms on the processor: Filling 5, Missing tooth 2, Porcelain crown 2, confidence 0.69 to 0.91, none low. The same model is now installed on the build machine and has been run inside the app: `docs/screenshots/ai/app-proof-numbering-en.png` and `app-proof-bone-auto-en.png`.

## Check it yourself

The item by item report against the specification is `docs/VERIFICATION.md`.


`npm test` runs 269 automated tests against the sample data (it needs `npm run seed` first). They pass with or without a trained model installed.
The built in database is created with UTF8 text. If you have a `data/pg` folder from a version before 5 December 2026, delete it and run `npm run seed` again: the app refuses the old folder with a message that says the same.

## Put it on GitHub

The repository is public at https://github.com/ejadah-flow-khaled/dental-hub and the owner pushes to it from his own machine. Keep it free of secrets and of model weights: `server/models/*.onnx` and `*.pt` are ignored by git on purpose.

## Cost

Zero. No paid service, no paid API, no paid library, no subscription.

# Dental Hub status

| Phase | Content | State | Report |
|---|---|---|---|
| 0 | Research, plan, design directions | Done | Plan document |
| 1 | Login, permissions, branches, patients, calendar, dashboard, logs | Done, tested | docs/PHASE-1.md |
| 2 | Tooth chart, treatment plan, invoices, payments, prices | Done, tested | docs/PHASE-2.md |
| 7 | Imaging archive, dark viewer, DICOM reader, share links, cases | Done, tested | docs/PHASE-7.md |
| 3 | Medical and clinical forms, gum chart, visit notes, prescriptions, timeline | Done, tested | docs/PHASE-3.md |
| 4 | Lab orders, expenses, treasury per branch, inventory, associates | Done, tested | docs/PHASE-4.md |
| 5 | CRM, reminders, message templates, insurance approvals | Done, tested | docs/PHASE-5.md |
| 6 | Analytics, salaries, attendance, tasks, alerts, settings | Done, tested | docs/PHASE-6.md |
| 8 to 16 | Modules 12 to 27: first working versions (viewer tools, review of findings, reports, treatment plans, design studio, cases, lab production, faculty, radiology centre, patient portal, tax document, claims, campaigns, dictated notes) | Server tested. Browser run of every module's main action: English 14 of 14 steps pass; Arabic: 14 of 14 steps pass, and no screen text is left without Arabic | docs/VERIFICATION.md section 4 |
| Desktop | Tauri shell and installer recipe | Written, not built here | docs/DESKTOP.md |

All 11 menu modules work with fake sample data: Dashboard, Calendar, Patients, Lab Orders, CRM, Finances, Inventory, Associates, Settings, Logs, Analytics.

66 automated tests pass. From a clean unzip of the delivered zip on an empty database: 66 of 66 passed on 5 December 2026: the delivered dental-hub-code.zip unzipped into an empty folder, run as a normal user with the built in database created as UTF8 (npm install, npm run build, npm run seed, npm test). The screens of the 11 clinic modules were opened in English and Arabic by a test browser with no errors (docs/screenshots). The main action of every module from 12 to 27 is carried out by `scripts/screenshots5.py`: English 14 of 14 steps pass; Arabic: 14 of 14 steps pass, and no screen text is left without Arabic.

Analysis of radiographs runs on the server (onnxruntime-node, on the processor). The owner's chosen model (EuricoGVP/YOLO26_Dental_Detection, 9 classes, AGPL 3.0) installs with `node scripts/fetch-models.mjs`. It is installed on the build machine and has been run inside the app; the screenshots are `docs/screenshots/ai/app-proof-numbering-en.png` and `docs/screenshots/ai/app-proof-bone-auto-en.png`. An earlier 6-class model was run there before it: that proof is in docs/VERIFICATION.md section 5. Models are for internal use only: docs/AI-LICENSING.md.

The built in database is now created with UTF8 text (a bug found by the owner: it was SQL_ASCII and cut Arabic names by bytes).

No paid service, paid API or paid library is used anywhere. Every library in the repository is free open source with a permissive licence; the downloadable AI models carry AGPL 3.0 or non commercial terms and are for internal use only. The DICOM reader, image viewer and charts are our own code. Teeth in the tooth chart and gum chart are rendered from a real 3D anatomy atlas, and the sample radiographs are real and licensed: see SOURCES.md.

## Not built

The full list, module by module, is in docs/VERIFICATION.md. The largest items, as of the second round of 5 December 2026:

1. Detection of bone loss or of tooth numbers by a trained model. No downloadable model exists for either. Instead: bone level is measured (three clicks, or automatically on one drawn line by brightness rules) and tooth numbers are estimated by the three mark numbering guide.
2. CBCT: the slice viewer exists (tested on a test phantom), but segmentation is not running (the optional engine is not installed and its wrapper is untested), and there is no 3D volume view, no virtual patient and no implant planning on CBCT.
3. No automatic face landmarks for smile design. Cephalometric landmarks are clicked by the dentist (Steiner, Downs and McNamara are computed from them; two tracings can be superimposed).
4. Restoration design: stages 1 and 2 are built (margin line, prescription, export for the lab, design files from the lab kept as versions). Stage 3, proposing a crown shape, is not built.
5. Lab organisation link: built (link code, send order, live stage, delivery, remake). Missing: the lab cannot send a price list or an invoice to the clinic, and the clinic cannot cancel a case that reached the lab. Faculty and radiology centre still run as screens inside one organisation.
6. Patient portal has no login and no online payment.
7. The tax e-invoice document is prepared, not signed and not sent.
8. No WhatsApp Business API, no inbox, no email. Messages are sent by a person.
9. Dictation uses the browser's speech recognition; there is no offline speech recognition.
10. Security: two factor login and backups with a restore check are built. Not built: the rule "two factor required for a group", and encryption of files on disk (left to the operating system: BitLocker, FileVault or LUKS).
11. Windows and Mac installers (the recipe is ready, it was never built here).

## Update, 5 December 2026

- Run by the owner on his own machine on 5 December 2026 (file `docs/screenshots/ai/proof-oralxrays9-yolo26m-pano-05.png` with its JSON, made with `scripts/ai-proof.py`): model `oralxrays9-yolo26m` (EuricoGVP/YOLO26_Dental_Detection, 1280 px, threshold 0.35) on the sample panoramic pano-05.jpg gave 9 suggestions in 2,305 ms on the processor: Filling 5, Missing tooth 2, Porcelain crown 2, confidence 0.69 to 0.91, none low. The same model is now installed on the build machine and has been run inside the app: the screenshot with its boxes is `docs/screenshots/ai/app-proof-numbering-en.png` and `docs/screenshots/ai/app-proof-bone-auto-en.png`.
- Tooth numbering guide (built 5 December 2026): on a panoramic picture the dentist marks three points on the tooth row (right end, midline, left end) and chooses the last tooth of each quadrant; every suggestion on that picture then carries an estimated FDI tooth number from average tooth widths, shown as an estimate until the dentist confirms it. It is geometry, not detection: it can be off by one tooth with crowding, spaces or drifted teeth. Automatic numbering by a model is not installed: ToothmapNet (PolyForm Noncommercial) is only a GitHub release asset that the build machine cannot fetch, and PXseg has no public weights. Bone loss detection by a trained model is not installed: no downloadable bone loss model was found. Two measuring tools exist instead: three clicks by the dentist, and the automatic bone level on a line described below.
- 66 automated tests.
- Automatic bone level (built 5 December 2026, rule based, runs on the server): the dentist draws one line in the gap between two teeth, from the enamel edge level to the root tip level; the browser sends the grey values along that line to `POST /api/ai/bone-level`; the server finds where the profile climbs from dark to bright and stays bright, and answers the share of the root length, the stage range and a confidence that is capped at 75%. The point is shown on the picture and nothing is saved until the dentist saves it. When the edge is not clear the answer is "mark it by hand". It is not a trained model and its accuracy was not measured against a dentist's reading; a badly placed line gives a wrong answer. Tested with constructed profiles (healthy, moderate, severe, flat, a bright speck) in `ai.test.ts`, and run in the browser on the sample panoramic by `scripts/screenshots4.py`.

## Second round, 5 December 2026

- 66 automated tests pass on the build machine after merging all work: 49 before this round, plus bone level (1), lab link (5), cephalometrics and restoration stage 2 and analytics (6), two factor login and backups (5). The result from a clean unzip of the delivered zip is written in the delivery message and in docs/VERIFICATION.md.
- Lab organisation linked to clinic lab orders (migration 007): link code, send, live stage, delivery through the usual receive path so the bill is created once, remake, unlink. Only the clinic name, file number, order number, item, teeth, shade and due day cross to the lab, never the patient's name or phone.
- Cephalometrics: Downs and McNamara beside Steiner, superimposition of two tracings, printable report. McNamara needs the picture calibrated in mm. Two McNamara guide values are interpolated and marked Pending source in the code.
- Restoration design stage 2: export for the lab, lab design files as numbered versions, approval by a dentist.
- Analytics: a Hub tab (plan acceptance, suggestion review, imaging volume, portal use, lab on time and remake rates, radiology hours to report, faculty completion).
- Two factor login with an authenticator app (migration 008), recovery codes, lockout after five wrong codes, reset by IT, all audited. Sample users stay without it.
- Backups: `npm run backup` (keeps the newest 14), `npm run backup:check` (restores into a scratch area and compares every table), `npm run restore`. Measured on the full sample on Linux: backup 5 seconds and 17.7 MB, check 6.5 seconds. Not run on Windows or Mac. See docs/SECURITY.md.
- Optional idle timeout `DH_IDLE_MINUTES` and daily backup hour `DH_BACKUP_HOUR`, both off unless set.

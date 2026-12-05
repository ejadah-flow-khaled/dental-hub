# Verification report

Date: 5 December 2026. Written against the specification, item by item.
This report is meant to be checked, not believed. Every "Works" row names the test that proves it, and section 9 tells you how to rerun everything yourself.

## 1. How to read the tables

| Word | Meaning |
|---|---|
| Works | Built, saves to the database, and proven by a test |
| Partly | The main job works, named parts of the spec item are missing |
| Not built | Nothing exists. There is no empty screen pretending to be it |
| Auto test | One of the 36 automated tests in `server/src/test/` (run with `npm test`) |
| Browser run | `scripts/screenshots.py`, `screenshots2.py`, `screenshots3.py`, `screenshots4.py`. A real browser opens the screen in English and in Arabic and the script fails on any browser error or any text with no Arabic |

Totals: 36 automated tests pass. 4 browser runs pass in both languages.
Honest size of the job: the 11 clinic modules work with gaps listed below. Of modules 12 to 27, two are partly built (12 imaging viewer, 13 AI analysis) and fourteen are not built.

## 2. Rules that apply to every screen

| Spec item | Status | How it was tested | What is missing |
|---|---|---|---|
| Each clinic sees only its own data | Works | Auto test: a second clinic gets nothing from lists, files, share links and AI findings. The database itself refuses (row level security: a rule inside PostgreSQL that hides rows of other clinics) | |
| Permissions per group | Works | Auto test: viewer, reception and doctor are refused where they should be | 90 permissions exist, the spec asked for about 110 |
| Branch scope | Works | Auto test | |
| Audit log of every change | Works | Auto test: create, edit, delete, restore, payment, AI decision all leave a line | Separate screens exist only for User Actions and Deleted Records. The 17 other named logs are lines inside User Actions, not their own screens |
| Soft delete and restore | Works | Auto test | |
| Lists: search, date range, filters, sort, 15 per page, show analytics, CSV export | Partly | Auto test on patients, invoices, payments, leads, expenses, lab orders, treasury, stock | Export and "show analytics" are missing on: stock moves, attendance, sent messages, templates, tasks, both logs, approvals, associates, visit notes |
| Arabic, right to left | Works | Browser run fails on any text without Arabic | |
| Speed with 16,000 patients and 32,000 invoices | Works | Auto test: every large list answers in under 2 seconds on the sample data | Measured on this machine only |
| Only fake sample data | Works | Seed script creates every patient | The sample radiographs are real anonymised pictures from open datasets, shown beside invented patient names. They are listed in `SOURCES.md` |

## 3. Clinic modules 1 to 11

### Layout and account

| Spec item | Status | How it was tested | What is missing |
|---|---|---|---|
| Menu with 11 modules and badges | Works | Browser run | No "Support" page |
| Language switch, branch switch | Works | Browser run | |
| User changes own password | Works (added in this round) | Auto test | No user menu with profile picture |
| Two factor login | Not built | | |

### 1. Dashboard

| Spec item | Status | How it was tested | What is missing |
|---|---|---|---|
| Today's appointments, status changes | Works | Auto test, browser run | |
| Payments tab | Partly | Browser run | Numbers only, no charts |
| Inventory tab | Partly | Browser run | No purchase order chart, no low, good and overstock chart, no stock value per store, no expiry alerts |
| Summary tab | Partly | Browser run | No completed operations, expense payments out, tasks done and pending, messages sent and failed |
| Tasks, alerts, clock in | Works | Auto test | |

### 2. Calendar

| Spec item | Status | How it was tested | What is missing |
|---|---|---|---|
| Day and week view per doctor and room, booking, moving, status flow | Works | Auto test (double booking refused), browser run | |
| Google Calendar sync | Not built | | Marked optional in the spec |

### 3. Patients

| Spec item | Status | How it was tested | What is missing |
|---|---|---|---|
| List with search and filters | Partly | Auto test | Missing filters: referral subtype, insurance company and policy, policy class, tags, price list, created by |
| Profile | Partly | Browser run | No family members, no insurance validity flags |
| Medical history form | Partly | Auto test | No patient and witness signature, no change history, some spec sections missing |
| Clinical exam form | Partly | Auto test | No cancer exam, vital signs, plaque index |
| Tooth chart (odontogram) with real tooth shapes | Works | Auto test, browser run | No "record materials used" button |
| Gum chart (perio) | Works | Auto test | |
| Treatment list, operations, quotations | Works | Auto test | No paid amount per operation, no diagnosis code |
| Visit notes (encounters) | Works (4 fields added in this round: symptoms, tests ordered, test results, body measurements) | Auto test | |
| Prescriptions | Works | Auto test | No medications list to pick from |
| X-rays and gallery | Works | Auto test, browser run | Not linked to an appointment |
| Timeline | Works | Auto test | No print and share |
| Clinical entry only during an open visit | Works | Auto test: 403 without a checked in visit | |
| Free forms, questionnaires | Not built | | |

### 4. Lab orders

| Spec item | Status | How it was tested | What is missing |
|---|---|---|---|
| Order, statuses, receive, cost | Works | Auto test | No quantity, no payment status, no print and QR. The expense is created on first receive, the spec says on creation |

### 5. CRM

| Spec item | Status | How it was tested | What is missing |
|---|---|---|---|
| Board and list of leads, owner scope, activities | Works | Auto test | Stages, journeys and reject reasons are fixed in code. No maximum days per stage. No bulk move. No QR lead links |
| Deal size, score 1 to 5, tags, stage history, phone check | Works (added in this round) | Auto test | |
| Reminder lists (tomorrow, missed, recall, birthdays) | Works | Auto test | No manual reminder with date and linked procedure |
| WhatsApp and SMS with templates, no paid API | Works | Auto test | Messages open in WhatsApp or the SMS app and a person presses send. Nothing is sent automatically. Template triggers are lists, not automatic sends |

### 6. Finances

| Spec item | Status | How it was tested | What is missing |
|---|---|---|---|
| Invoices from completed work, locked after issue, credit notes | Works | Auto test | |
| Payments, allocations, patient credit | Works | Auto test | |
| Treasury per branch: cash, bank, wallet, transfers, close day | Works | Auto test: balances always equal the sum of moves | No allowed users per box, no automatic transfer rule |
| Expenses and expense payments | Works | Auto test | No "confirmed" flag, no separate Expense Payments tab, no recurring monthly expenses |
| Insurance approvals cycle | Works | Auto test: an approval is used once | |
| E-invoicing with the tax authority | Not built | | |

### 7. Inventory

| Spec item | Status | How it was tested | What is missing |
|---|---|---|---|
| Items, stock per branch, moves, low stock | Works | Auto test | No variations, overstock level, purchase orders, storages, stock counts, expiry dates |

### 8. Associates (staff, labs, insurance companies)

| Spec item | Status | How it was tested | What is missing |
|---|---|---|---|
| Staff, labs, companies, statements | Works | Auto test | No insurance policies and classes |
| Attendance | Works | Auto test | |
| Salaries with commission | Works | Auto test | |

### 9. Settings

| Spec item | Status | How it was tested | What is missing |
|---|---|---|---|
| Users, groups, branches, procedures and prices, clinic profile, rooms, visit types, expense categories, treasury boxes | Works | Auto test, browser run | No prescription, note and reminder templates, medications list, questionnaire builder, integrations, processes, leads settings, print layouts |

### 10. Logs

| Spec item | Status | How it was tested | What is missing |
|---|---|---|---|
| User actions, deleted records | Works | Auto test | See section 2 |

### 11. Analytics

| Spec item | Status | How it was tested | What is missing |
|---|---|---|---|
| Revenue, visits, doctors, procedures, sources | Works | Auto test | No filter by doctor or created by. No income statement, referral statement, top 25 patients, inventory report |

## 4. Modules 12 to 27

| Module | Status | How it was tested | Detail |
|---|---|---|---|
| 12. Imaging archive and viewer | Partly | Auto test, browser run | Works: upload, DICOM reading (uncompressed grey only), zoom, pan, rotate, mirror, invert, brightness, contrast, grey window, ruler with calibration, compare, share link, 3D viewer for STL, PLY, OBJ, GLB. Missing: angle tool, drawn annotations, CBCT slices (MPR), compressed DICOM |
| 13. AI analysis of radiographs | Partly (built in this round) | Auto test (6 tests), browser run `screenshots4.py` | See section 5 |
| 14 to 27: smile design, treatment planning, aligners, implant planning, lab portal, faculty and training, radiology centre, patient portal, e-invoicing, and the rest | Not built | | No screens exist for these. The `cases` table exists in the database with no screen |

## 5. AI analysis of radiographs: what is true today

Run for real on 5 December 2026 in a test browser, signed in as a dentist (`scripts/screenshots4.py`):

| Check | Result |
|---|---|
| Trained model on a sample panoramic picture | 6 suggestions, 4 of them shown as low confidence |
| Time for the first analysis, including loading the 78 MB model | 5.4 seconds |
| Time for a second analysis | 3.6 seconds |
| Accept, correct, reject | 1 accepted, 1 corrected, 1 rejected, 3 left as suggestions |
| Patient timeline | Shows the 2 confirmed findings only |
| Rule engine on a periapical picture | 1 suggestion, confidence capped at 60% |
| Same model, original format against the browser format (decoding rules replayed in Python), on the 12 sample panoramics | Same count of findings on 7 of 12 pictures, a difference of 1 to 4 boxes on the other 5, because the browser version pads the picture to a square |

What the installed engines can and cannot do:

| Finding you asked for | Covered? | By what |
|---|---|---|
| Fillings and crowns | Yes, on panoramic pictures | Trained model. Author's test: finds 86% of fillings and 94% of crowns |
| Caries | Weak, on panoramic pictures | Trained model. Author's test: finds 32% of caries and about half of its caries suggestions are wrong. The screen says so on every caries box |
| Root canal fillings, impacted teeth, root remnants | Yes, on panoramic pictures | Trained model: 76%, 87%, 54% |
| Implants | No as a class | The trained model has no implant class. The rule engine marks dense material but cannot tell an implant from a crown. The dentist can relabel a box as "Implant" |
| Bone loss | No | No free model with a usable licence could be reached |
| Lesions around roots (periapical lesions) | No | The public models for this are trained on DENTEX, whose dataset page says non commercial |
| Nerve canal | No | Needs a segmentation model (one that outlines a shape). None found with a usable licence |
| Missing teeth, tooth numbering | No | |
| Periapical and bitewing pictures | Rule engine only | The trained model was built for panoramic pictures. The screen warns if you run it on another type |

Rules enforced by the server, each with an automated test:
1. A run stores suggestions only. Nothing reaches the timeline or the tooth chart.
2. Only a user marked as a dentist can accept, correct or reject. IT and reception are refused.
3. Every decision records who and when, and writes a line in the audit log.
4. Sending a finding to the tooth chart needs a tooth number and an open visit today.
5. Running again replaces only suggestions nobody reviewed.
6. Another clinic sees no findings.

Limits you should know before showing this to anyone:
1. The accuracy numbers are the model author's own test. They were not measured by us and not on Egyptian patients.
2. The model is a research project, not a medical device, and its author says so.
3. Licence question, Pending source: the model repository is Apache 2.0 and states its training pictures are CC BY 4.0, but it was trained with Ultralytics, which is AGPL 3.0, and Ultralytics says models trained with it carry AGPL. A lawyer should confirm before the product is sold closed source. Removing the model is one step: delete the folder `server/models/`. The app then offers the rule engine only.
4. No sample findings were seeded. Every finding on screen comes from a real run.

## 6. Placeholders, stubs and sample data

| Question | Answer |
|---|---|
| Any screen that shows fixed numbers as if they were live? | No. Every number is computed from the database |
| Any button that does nothing? | None found in the browser runs. Buttons for features not built do not exist |
| Any fake data shown as real? | All patients, invoices and staff are invented by the seed script and the README says so. Real items: the radiographs and 3D tooth models, each listed in `SOURCES.md` with its licence |
| Anything that looks automatic but is manual? | Yes, two things. Messages: the app prepares the WhatsApp or SMS text and a person presses send. Reminders: lists are computed when opened, nothing is sent on a timer |
| Anything described in earlier reports that was not run? | The desktop installers (Tauri) and the GitHub Actions recipes were written but never built or run here |
| Security items in the spec not done | Two factor login, encryption of files on disk, automatic backups, crash reporting, auto update |

## 7. Fixed in this round

| Item | Proof |
|---|---|
| AI analysis: engines, overlay, confidence, accept, correct, reject, tooth chart, timeline, audit | 6 automated tests, 1 browser run |
| Own password change | Automated test |
| Visit notes: symptoms, tests ordered, test results, body measurements | Automated test |
| Leads: deal size, score, tags, stage history line, phone with country code | Automated test |

Everything else marked Partly or Not built above is still open. It was not fixed in this round.

## 8. Open source components

Installed with `npm install` from the public npm registry. Versions are locked in `package-lock.json`. Nothing was bought and no paid service is called.

| Component | Version | Licence | What it covers | In the product or build only |
|---|---|---|---|---|
| NestJS (`@nestjs/common`, `core`, `platform-express`) | 11.2.12 | MIT | Server framework: routes, guards | Product |
| pg | 8.23.1 | MIT | Talks to PostgreSQL | Product |
| PostgreSQL | 16 | PostgreSQL licence | Database | Product (installed on the machine, or the built in copy below) |
| embedded-postgres | 19.0.0-beta.20 | MIT | Built in PostgreSQL for one click start | Product |
| jsonwebtoken | 9.0.3 | MIT | Signed login session | Product |
| cookie-parser | 1.4.7 | MIT | Reads the session cookie | Product |
| reflect-metadata, rxjs | 0.2.2, 7.8.2 | Apache 2.0 | Needed by NestJS | Product |
| React, React DOM | 19.3.1 | MIT | Screens | Product |
| react-router-dom | 7.18.7 | MIT | Page addresses | Product |
| three.js | 0.170.0 | MIT | 3D viewer, and rendering the tooth pictures | Product |
| onnxruntime-web | 1.31.1 | MIT | Runs the trained model inside the browser | Product |
| qrcode | 1.5.4 | MIT | QR codes | Product |
| IBM Plex Sans and IBM Plex Sans Arabic (`@fontsource`) | 5.3.0 | OFL 1.1 | Fonts, served locally | Product |
| TypeScript | 7.0.2 | Apache 2.0 | Checks the code | Build only |
| Vite, `@vitejs/plugin-react` | 8.4.1, 6.3.1 | MIT | Builds the web app | Build only |
| Type packages (`@types/*`) | various | MIT | Checks the code | Build only |
| Playwright (Python) | installed on the test machine | Apache 2.0 | Browser runs and screenshots | Test only |
| Tauri | 2 | MIT or Apache 2.0 | Desktop shell. Written, not built here | Not in the delivered build |
| Ultralytics, PyTorch, ONNX | 8.4.227, 2.15.0, 1.23.2 | AGPL 3.0, BSD, Apache 2.0 | Used once on the build machine to convert the model file to browser format. Not in the product | Conversion only |

Data, pictures and the AI model are listed in `SOURCES.md`.

## 9. Check it yourself

```
npm install
npm run build
SEED_FORCE=1 npm run seed          # about 2 minutes
npm test                           # expect: tests 36, pass 36, fail 0
PORT=4300 node server/dist/main.js # then open http://localhost:4300
python3 scripts/screenshots4.py    # AI analysis in a real browser
```

To see the AI analysis by hand: sign in as `dr.hany@smilepoint.test` with `Demo@2026`, open a patient who has a panoramic picture, tab X-rays, open the picture, press "Analyse this picture".

## 10. Delivery

| Item | Status |
|---|---|
| Local git history | Ordered commits, one per phase and one per round |
| Push to GitHub | Not done. This workspace has no GitHub login, no SSH program, and its network refuses SSH to GitHub, so a deploy key cannot be used from here |
| Zip on Google Drive, folder `delivery-dental-hub` | See the final message for the link |

## Assumptions

1. A finding is "low confidence" under 50%, "medium" from 50% to 75%, "high" from 75%.
2. Writing a tooth number on a finding counts as accepting it. Changing its label counts as correcting it.
3. Confirming a finding without sending it to the tooth chart is allowed outside an open visit, because it does not change the chart.

## Pending source

1. Whether AGPL from the training framework applies to the model weights (section 5).
2. The licence page of the Roboflow dataset the model was trained on. The model author states CC BY 4.0. The page could not be opened from this workspace.
3. The licence of the panoramic sample pictures, already marked in `SOURCES.md`.

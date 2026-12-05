# Verification report

Date: 5 December 2026. Written against the specification, item by item.
This report is meant to be checked, not believed. Every "Works" row names the test that proves it, and section 9 tells you how to rerun everything yourself.

## 1. How to read the tables

| Word | Meaning |
|---|---|
| Works | Built, saves to the database, and proven by a test |
| Partly | The main job works, named parts of the spec item are missing |
| Not built | Nothing exists. There is no empty screen pretending to be it |
| Auto test | One of the 47 automated tests in `server/src/test/` (run with `npm test`) |
| PENDING | Built and type checked, but the browser run for it has not been done yet. Treat it as unproven on screen |
| Browser run | `scripts/screenshots.py`, `screenshots2.py`, `screenshots3.py`. A real browser opens the screen in English and in Arabic and the script fails on any browser error or any text with no Arabic. These cover modules 1 to 11 only |

Totals: 47 automated tests pass (phase1 9, phase2 8, phase3to7 11, ai 8, hub 11).
Browser runs: `screenshots.py`, `screenshots2.py` and `screenshots3.py` last passed in both languages before the screens of this round were added. They have not been rerun since. `screenshots4.py` was written for the trained model that was removed and must be updated. Browser run for every screen of this round: PENDING.
Honest size of the job: the 11 clinic modules work with the gaps listed below. Modules 12 to 27 now all have a first working version on the database, each proven by a server test, and each with large parts of its spec item still missing. None of the 16 is complete. Section 4 says what is missing, module by module.

## 2. Rules that apply to every screen

| Spec item | Status | How it was tested | What is missing |
|---|---|---|---|
| Each clinic sees only its own data | Works | Auto test: a second clinic gets nothing from lists, files, share links and AI findings. The database itself refuses (row level security: a rule inside PostgreSQL that hides rows of other clinics) | |
| Permissions per group | Works | Auto test: viewer, reception and doctor are refused where they should be | 110 permissions exist |
| Branch scope | Works | Auto test | |
| Audit log of every change | Works | Auto test: create, edit, delete, restore, payment, AI decision all leave a line | Separate screens exist only for User Actions and Deleted Records. The 17 other named logs are lines inside User Actions, not their own screens |
| Soft delete and restore | Works | Auto test | |
| Lists: search, date range, filters, sort, 15 per page, show analytics, CSV export | Partly | Auto test on patients, invoices, payments, leads, expenses, lab orders, treasury, stock | Export and "show analytics" are missing on: stock moves, attendance, sent messages, templates, tasks, both logs, approvals, associates, visit notes |
| Arabic, right to left | Works for modules 1 to 11. Screens of modules 12 to 27: PENDING | Browser run fails on any text without Arabic. It has not been run on the screens of this round | Arabic wording for the screens of this round is checked only when that browser run is done |
| Speed with 16,000 patients and 32,000 invoices | Works | Auto test: every large list answers in under 2 seconds on the sample data | Measured on this machine only |
| Only fake sample data | Works | Seed script creates every patient | The sample radiographs are real anonymised pictures from open datasets, shown beside invented patient names. They are listed in `SOURCES.md` |

## 3. Clinic modules 1 to 11

### Layout and account

| Spec item | Status | How it was tested | What is missing |
|---|---|---|---|
| Menu with 18 items and badges (the 11 clinic modules plus Treatment plans, Design and planning, Cases, Radiology centre, Lab production, Faculty, Portal and campaigns) | Works | Browser run for the first 11. The 7 new items: PENDING | No "Support" page. Every organisation sees the same menu, filtered by permission only. The menu does not change with the organisation type (clinic, lab, faculty, radiology centre) |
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
| Visit notes (encounters) | Works (4 fields added in this round: symptoms, tests ordered, test results, body measurements) | Auto test | A "Dictate a note" button was added (Module 27). Browser run: PENDING |
| Prescriptions | Works | Auto test | No medications list to pick from |
| X-rays and gallery | Works | Auto test, browser run | A new study is linked to the patient's visit of the same day in the database. That link has no test of its own and is not shown on a screen |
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
| E-invoicing with the tax authority | Partly | Auto test | The document is prepared and can be downloaded. It is not signed and not sent. See Module 25 |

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

Every row below is "Partly". The server side of each row is proven by the named test. The screens were built and type checked in this round; where it says PENDING, no browser has opened them under test yet.

| Module | What works | How it was tested | What is missing |
|---|---|---|---|
| 12. Imaging and viewer | Upload, DICOM reading (uncompressed grey only), zoom, pan, rotate, mirror, invert, brightness, contrast, grey window, ruler with calibration, compare two pictures, expiring share link, 3D viewer for STL, PLY, OBJ, GLB. Added in this round: angle tool (three clicks), a box drawn by the dentist around a finding (this is the annotation tool), bone level measurement, link from a new study to the visit of the same day | Auto test `phase3to7.test.ts` for upload, files and share links. Auto test `hub.test.ts` "dentist findings" for the drawn finding. Angle, mark and bone level tools: Screen built and type checked. Browser run: PENDING | CBCT slices (MPR), 3D volume view, panoramic view from CBCT, compressed DICOM, import from CD, USB or a device (DICOM send), free hand drawing and text notes on the picture |
| 13. AI 2D X-ray assistant | Findings are stored as suggestions, reviewed by a dentist (accept, correct, reject), sent to the tooth chart, shown in the timeline, audited. One engine is installed: a rule based detector of very dense material (own code, no training). The dentist can mark a finding by hand and measure bone level. Oral health score from 0 to 100 with its reasons. Export of reviewed findings as a training set without patient names | Auto test `ai.test.ts` (6 tests on the review rules), `hub.test.ts` "dentist findings: drawn or measured by a dentist only, confirmed from the start, shown in the patient file; oral score explains itself; no trained model is installed". Screen: built and type checked. Browser run: PENDING | No trained model is installed, so there is no automatic detection of caries, periapical lesions, bone loss, calculus or implants, and no tooth numbering. No list per tooth. Overlays cannot be switched off by kind. The oral score is a plain sum and was not validated. See section 5 |
| 14. CBCT AI and virtual patient | Written radiology reports: templates in English and Arabic, findings, impression, recommendations, signature by a dentist only, locked after signing, shown on the shared study link | Auto test `hub.test.ts` "radiology report: only a dentist signs, a signed report is locked and travels with the shared study". Screen built and type checked. Browser run: PENDING | No CBCT segmentation. No virtual patient. No merge of scan and CBCT. No STL export of structures. The report is typed by a person, it is not drafted by AI. DentalSegmentator was not evaluated: its host cannot be reached from the build machine |
| 15. Treatment planning and case presentation | A plan with one to three options, procedures from the price list with tooth, phase, visit and price, insurance percentage and patient share, a version kept on every change, presentation mode on screen, a private link for the patient valid 14 days, acceptance with name and drawn signature at the clinic or from the link, accepted plan is locked and its procedures become planned work in the tooth chart | Auto test `hub.test.ts` "treatment plan: up to three options with insurance share, patient accepts by link with a signature, and the work lands in the tooth chart". Screen built and type checked. Browser run: PENDING | No payment plan options. Presentation shows options and costs only: no images, no 3D model, no before and after. No quotation document is created on acceptance. The WhatsApp button opens WhatsApp with the link for a person to send. Acceptance rate per doctor is computed by the server and has no screen yet |
| 16. Digital Smile Design | On a patient photo: the dentist clicks the pupils and the mouth corners; the app draws the line between the pupils, the facial midline, the smile width and a tooth width guide (70% rule), lays generic tooth shapes over the photo, with sliders for width, height, shade and see through. Save as a design with versions, download as a picture | Saving goes through the shared designs list, covered by auto test `hub.test.ts` "designs: saved with versions". The smile tool itself: Screen built and type checked. Browser run: PENDING. No sample face photo with a usable licence is in the product, so it was not tried on a real photo | No automatic face or smile landmarks. Teeth cannot be dragged one by one. Shade changes the overlaid shapes, not the patient's own teeth. No export to the lab, no attachment to the plan presentation, no 3D mockup |
| 17. Orthodontics | Cephalometric tracing: the dentist clicks 10 landmarks, the server computes the Steiner analysis (SNA, SNB, ANB, SN-GoGn, U1-NA, L1-NB, U1-L1) with norms and a reading. Orthodontic record per patient: problem list, goals, appliance, complexity, number of aligner stages, photo check in interval. Photo check in from the patient portal lands in the Gallery | Auto test `hub.test.ts` "cephalometric analysis and implant safety check give the right numbers" and "patient portal" for the photo check in. Orthodontic records use the shared list engine and have no test of their own. Screen built and type checked. Browser run: PENDING | Landmarks are not detected automatically. Steiner only: no Downs, McNamara or Ricketts. Norms are adult values, not by age and sex. No superimposition of two tracings. No printable report (download as a picture only). No viewer for aligner setups. Photos are not compared for changes |
| 18. Implant and surgical planning | Implant library with 20 generic sizes plus the clinic's own entries. On a calibrated flat radiograph: place an implant of a chosen size, tilt it, mark the nerve canal, sinus floor and neighbouring roots, and get the distance to each in mm with a red warning under the margin. Request a review from a consultant inside the organisation, who approves or asks for changes | Auto test `hub.test.ts` "cephalometric analysis and implant safety check give the right numbers" and "designs: saved with versions, reviewed only by the consultant who was asked; implant library checks sizes". Screen built and type checked. Browser run: PENDING | Planning is on a flat radiograph, not on CBCT, so distances are approximate and the screen says so. No restoration first crown placement. No cortical plate check, no bone density estimate. No plan report with screenshots. No outside consultant. No surgical guide |
| 19. Restorative CAD | Stage 1 only: open a 3D scan, double click to drop margin line points, set the insertion direction from the current view, write notes, save as a design, and create a lab order from it | Saving goes through the designs list, covered by `hub.test.ts` "designs". Marking on the 3D scan: Screen built and type checked. Browser run: PENDING | The lab order carries the notes as text, not the scan files. Stage 2 (file exchange with lab CAD software, file versions) and stage 3 (crown proposal) are not built |
| 20. Case collaboration | A case room: attach the patient's studies, comment, pin a comment to a point on a 2D picture, invite a guest with a link valid 7 days. The guest sees the case without the patient's name, sees only the attached pictures, and can comment. Links can be revoked. Version numbers of the patient's plans and designs are listed | Auto test `hub.test.ts` "case collaboration: pinned comments, a guest link without the patient name, guest sees only attached pictures, revoke works". Screen built and type checked. Browser run: PENDING | No pins on 3D models. No task assignment inside the case room (tasks are a separate screen). A guest cannot upload files. Version history shows numbers, not the content of old versions |
| 21. Dental lab management | Numbered lab cases with product, teeth, shade, technician, machine, materials text, due date, price and paid amount; board with the 10 production stages and drag between them; time stamp for every stage; quality check (fit, shade, finish) required before "ready"; remake needs a reason; delivery note with QR; product list with price and working days; statement per clinic; on time and remake rates; a clinic lab order can be sent into production | Auto test `hub.test.ts` "lab production: numbered cases, quality check before ready, stage history, remake reason, link from a clinic lab order, statistics". Screen built and type checked. Browser run: PENDING | It runs inside one organisation. The link between a separate lab organisation and a clinic organisation is not built. One price list, not one per clinic. No photos before shipping. No invoice documents to clinics and no payment records, only a paid amount per case. No courier tracking. No numbers per product |
| 22. Dental faculty | Students, requirements with a quota and ordered steps, student cases linked to a patient and a supervisor, step by step sign off in order by a supervisor who is a dentist with a grade per step, the case completes with the average grade, progress bars per student and requirement, exam records, dean report (students furthest behind, supervisor load, cases waiting per department) | Auto test `hub.test.ts` "faculty: steps are signed in order by a supervisor who is a dentist, the case completes with a grade, progress and dean report count it". Screen built and type checked. Browser run: PENDING | Departments, groups and years are text fields, not records. No triage and no automatic distribution of patients to students. One grade per step, no rubrics. No attendance per session. No OSCE scheduling. No materials issued per student. No fees or free treatment programs. No research export. Sign off was not tried on a phone or tablet |
| 23. Radiology centre | Numbered referrals with referring dentist, picture type, price and paid tick; status from booked to delivered; "acquired" needs the pictures, "reported" and "delivered" need a signed report; time stamps; delivery link that carries the pictures and the signed report; referrals and revenue per dentist; average hours to report | Auto test `hub.test.ts` "radiology report: ... referral cannot be delivered without it". Screen built and type checked. Browser run: PENDING | No booking calendar for referrals. A referring dentist cannot send a referral from their own hub account. No AI pre-read. No billing documents |
| 24. Patient portal | A private link per patient, valid 30 days, mobile friendly, Arabic first: next visits, request a visit, health questions before the visit, treatment plans with acceptance and signature, invoices with balance, signed reports, photo check in. Requests appear in a staff list | Auto test `hub.test.ts` "patient portal: a private link shows the first name only, takes requests and a photo check in, lets the patient accept a plan, and is closed to other tokens". Screen built and type checked. Browser run: PENDING | No login: whoever holds the link sees the page until it expires. No online payment. No change of an existing appointment, only a request. No consent forms. The patient's pictures are not shown, only report text. The link is sent by staff through WhatsApp |
| 25. Egypt tax e-invoicing and insurance | For any invoice: the tax document in the Tax Authority JSON layout, with totals that add up and a list of what is still missing. Insurance claims: numbered, per company and patient, statuses draft, submitted, part paid, paid, rejected; rejection needs a reason; paid amount cannot exceed the claim | Auto test `hub.test.ts` "tax e-invoice document adds up and says what is missing; claims follow their rules; campaigns skip patients who opted out". Screen built and type checked. Browser run: PENDING | The document is not signed and not sent. No unique ID and no QR, because those come back from the Tax Authority. No e-receipt. The layout was written from memory of the public SDK and must be checked against the current one (Pending source). Claims are not linked to pre-approvals with attached images. No insurer statement document, only totals in the list |
| 26. Communications upgrade | Campaigns: a text with {name} and {clinic}, a target group (gender, no visit for a number of months), up to 500 prepared messages at a time, patients who opted out are left out, each message opens WhatsApp or SMS with the text ready, sent and skipped are recorded. Opt out switch in the patient file | Same auto test as Module 25 (campaign part). Screen built and type checked. Browser run: PENDING | No WhatsApp Business API (it is paid). No two way inbox. No email. No delivery or read status. Messages are sent by a person, one by one |
| 27. AI clinical notes | "Dictate a note" in visit notes: the browser turns speech into text, the server splits the text into complaint, symptoms, findings, diagnosis, treatment and next visit by the spoken headings, in English and Egyptian Arabic, lists procedures it heard, and the dentist edits every field before saving | Auto test `hub.test.ts` "dictated note is split into the visit note fields, in English and in Egyptian Arabic". The microphone part cannot be tested by the automated run. Screen built and type checked. Browser run: PENDING | It uses the browser's own speech recognition. In Chrome the audio is sent to Google, and the screen warns about it. Splitting is by simple rules, not by a language model. No diagnosis codes. Procedures heard are listed, not added to the chart |
| Analytics additions | The server returns plan acceptance per doctor, AI accept and reject counts per engine and doctor, imaging volume by type, and portal usage. Lab, radiology and faculty numbers are on their own pages | Plan acceptance is checked inside the treatment plan test. The other numbers have no test of their own | There is no screen for these numbers inside Analytics yet |

## 5. Analysis of radiographs: what is true today

What changed in this round: the trained panoramic model was removed from the product and from the commit history. It was trained with Ultralytics, whose licence is AGPL 3.0, and this product will be sold. No trained model is installed now. The test `ai.test.ts` "no trained model is installed" proves that the server lists no trained engine and serves no model file.

What is installed:

| Tool | What it does | Honest limit |
|---|---|---|
| Dense material detector (rules, own code in `web/src/ai.ts`) | Marks very bright, compact areas: metal fillings, crowns, implants, posts, root fillings. Runs inside the browser | It works on brightness only. It cannot tell a filling from a crown or an implant. It does not find caries, bone loss, lesions around roots, the nerve canal or missing teeth. Its accuracy was not measured. Confidence is never shown above 60% |
| Finding marked by the dentist | The dentist drags a box, picks a label and a tooth, and can send it to the tooth chart | It is the dentist's own finding, not a detection |
| Bone level measurement | Three clicks: enamel edge (CEJ), bone crest, root tip. The app gives the bone loss as a share of the root length and the stage range | Measured on a flat picture, so it is approximate. The stage also depends on the clinical examination |
| Oral health score | 100 minus fixed points for each condition in the tooth chart and each finding confirmed on a radiograph, with every deduction listed | A plain sum to explain the mouth to the patient. Not a clinical index. Not validated |

What the screen says: "Assistive detection. Not a diagnosis. A dentist must review every finding. Nothing is saved to the patient file until a dentist accepts it." Low confidence is written in words on each suggestion.

What you asked for and what exists:

| Finding you asked for | Detected automatically? | What exists instead |
|---|---|---|
| Fillings, crowns, implants, root fillings | As one group, "dense material", by the rule engine | The dentist relabels the box |
| Caries | No | The dentist marks it by hand |
| Bone loss | No | Bone level measurement with three clicks |
| Lesions around roots | No | The dentist marks it by hand |
| Nerve canal | No | In implant planning the dentist draws the canal line |
| Missing teeth, tooth numbering | No | Tooth chart |

Search for a trained model with an Apache 2.0 or MIT licence, usable in a product on sale:

| Checked | Result |
|---|---|
| SubGlitch1/DentalXrayAI (YOLO26m, panoramic, six classes) | Repository is Apache 2.0, but it was trained with Ultralytics (AGPL 3.0). Used for one evening, then removed |
| DentYOLOX | Code is Apache 2.0. No trained dental weights are published in the repository |
| Models built on the DENTEX dataset (YOLO11 detector on Hugging Face, OralGuard) | The DENTEX dataset page says non commercial. Hugging Face cannot be reached from the build machine |
| Published papers on caries, periapical lesions and bone loss | They describe models. None of those found offers downloadable weights under a permissive licence |

No usable model was found. A deeper search is running and its result will be added here. The plug in slot for a trained model stays in the code (onnxruntime-web, MIT licence) with nothing in it: a model file placed in `server/models/` with a `manifest.json` appears as an engine.
The clinic's own reviewed findings can be exported as a training set (`/api/ai/training-set`). That is the route to a model the clinic owns.

Rules enforced by the server, each with an automated test in `ai.test.ts` or `hub.test.ts`:
1. A run stores suggestions only. Nothing reaches the timeline or the tooth chart.
2. Only a user marked as a dentist can accept, correct or reject, or add a finding by hand. IT and reception are refused.
3. Every decision records who and when, and writes a line in the audit log.
4. Sending a finding to the tooth chart needs a tooth number and an open visit today.
5. Running again replaces only suggestions nobody reviewed.
6. Another clinic sees no findings.

Earlier numbers that no longer apply: the previous version of this report gave timings and counts for the trained model (6 suggestions on a panoramic picture, 5.4 seconds for the first run). Those numbers belonged to the removed model. `scripts/screenshots4.py` and the screenshots in `docs/screenshots/ai/` were made with that model and are out of date. Browser run of the current analysis screen: PENDING.

## 6. Placeholders, stubs and sample data

| Question | Answer |
|---|---|
| Any screen that shows fixed numbers as if they were live? | No. Every number is computed from the database |
| Any button that does nothing? | None found in the browser runs of the first 11 modules. The screens of this round have not had their browser run yet: PENDING |
| Any fake data shown as real? | All patients, invoices, staff, lab cases, students and referrals are invented by the seed script and the README says so. Real items: the radiographs and 3D tooth models, each listed in `SOURCES.md` with its licence. The 20 implant sizes are generic sizes, not a brand's catalogue |
| Any analysis result seeded as sample data? | No. No finding is seeded. Every finding on screen comes from a real run or from a dentist |
| Anything that looks automatic but is manual? | Yes. Messages and campaigns: the app prepares the text and a person presses send in WhatsApp or SMS. Reminders: lists are computed when opened, nothing is sent on a timer. Cephalometric landmarks, smile guides, the nerve canal line and the margin line are clicked by the dentist. The tax document is prepared, not sent |
| Anything described in earlier reports that was not run? | The desktop installers (Tauri) and the GitHub Actions recipes were written but never built or run here |
| Security items in the spec not done | Two factor login, encryption of files on disk, automatic backups, crash reporting, auto update |

## 7. Built in this round

| Item | Proof |
|---|---|
| Trained model removed from the product and from the commit history; honest "assistive detection" wording | `ai.test.ts` "no trained model is installed" |
| Review rules for findings, finding marked by the dentist, bone level measurement, oral health score, training set export | `ai.test.ts` (6 tests), `hub.test.ts` "dentist findings" |
| Viewer tools: angle, mark a finding, bone level | Type checked. Browser run: PENDING |
| Treatment plans with patient link, signature and planned work in the chart (Module 15) | `hub.test.ts` "treatment plan" |
| Radiology reports with signature, referrals, delivery link (Modules 14 and 23) | `hub.test.ts` "radiology report" |
| Cephalometric analysis, implant safety check, design review, implant library (Modules 17 and 18) | `hub.test.ts` "cephalometric analysis and implant safety check", "designs" |
| Smile design guides and 3D margin marking (Modules 16 and 19) | Saving is covered by "designs". The tools: type checked. Browser run: PENDING |
| Case room with pinned comments and guest link (Module 20) | `hub.test.ts` "case collaboration" |
| Lab production (Module 21) | `hub.test.ts` "lab production" |
| Faculty sign off, progress and dean report (Module 22) | `hub.test.ts` "faculty" |
| Patient portal (Module 24) | `hub.test.ts` "patient portal" |
| Tax document, insurance claims, campaigns with opt out (Modules 25 and 26) | `hub.test.ts` "tax e-invoice document adds up" |
| Dictated visit notes (Module 27) | `hub.test.ts` "dictated note" |
| Own password change; visit note fields; lead deal size, score, tags and stage history | `ai.test.ts` last two tests |

Everything marked Partly or Not built in sections 2 and 3 is still open. It was not touched in this round.

## 8. Open source components

Installed with `npm install` from the public npm registry. Versions are locked in `package-lock.json`. Nothing was bought and no paid service is called. Every component that runs in the product has a permissive licence (MIT, Apache 2.0, BSD style or OFL). Nothing with an AGPL or GPL licence is in the product.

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
| three.js | 0.170.0 | MIT | 3D viewer, margin marking on scans, and rendering the tooth pictures | Product |
| onnxruntime-web | 1.31.1 | MIT | The slot that can run a trained model inside the browser. No model is installed, so it is not used today | Product |
| qrcode | 1.5.4 | MIT | QR codes, including the lab delivery note | Product |
| IBM Plex Sans and IBM Plex Sans Arabic (`@fontsource`) | 5.3.0 | OFL 1.1 | Fonts, served locally | Product |
| TypeScript | 7.0.2 | Apache 2.0 | Checks the code | Build only |
| Vite, `@vitejs/plugin-react` | 8.4.1, 6.3.1 | MIT | Builds the web app | Build only |
| Type packages (`@types/*`) | various | MIT | Checks the code | Build only |
| Playwright (Python) | installed on the test machine | Apache 2.0 | Browser runs and screenshots | Test only |
| Tauri | 2 | MIT or Apache 2.0 | Desktop shell. Written, not built here | Not in the delivered build |

Own code, no library: the DICOM reader, the 2D viewer and its tools, the rule based detector, the Steiner analysis, the implant distance check, the note splitter, the signature pad, the speech button (it calls the browser's built in speech recognition, which is a browser feature, not a library).
Data and pictures are listed in `SOURCES.md`.

## 9. Check it yourself

```
npm install
npm run build
SEED_FORCE=1 npm run seed          # about 2 minutes
npm test                           # expect: tests 47, pass 47, fail 0
PORT=4300 node server/dist/main.js # then open http://localhost:4300
```

Sample logins use the password `Demo@2026`: `it@smilepoint.test` sees every menu item, `dr.hany@smilepoint.test` is a dentist.
To try the analysis by hand: sign in as the dentist, open a patient who has an X-ray, tab X-rays, open the picture, press "Analyse this picture", or pick "Mark a finding" or "Bone level" in the top bar.
To try a patient link: open Treatment plans, make a plan, press "Link for the patient", and open the link in a private browser window.
The browser scripts `scripts/screenshots.py`, `screenshots2.py`, `screenshots3.py` cover modules 1 to 11. `scripts/screenshots4.py` is out of date (see section 5). A script for the screens of this round: PENDING.

## 10. Delivery

| Item | Status |
|---|---|
| Local git history | Ordered commits. The removed model file was erased from the history, so it does not travel with a push |
| Push to GitHub | Not possible from this workspace: it has no SSH program, and its network only lets git reach repositories connected through the owner's GitHub account, which was declined. The owner pushes from his own machine |
| Git bundle (`dental-hub.bundle`, the full history in one file) | Handed over in the chat |
| Zip on Google Drive, folder `delivery-dental-hub`, file `dental-hub-code.zip` | Code, README, SOURCES.md and reports. It leaves out the sample pictures, because uploads from this workspace to Drive are limited to 10 MB per file. Replaced after every large stage |

## Assumptions

1. A finding is "low confidence" under 50%, "medium" from 50% to 75%, "high" from 75%.
2. Writing a tooth number on a finding counts as accepting it. Changing its label counts as correcting it.
3. Confirming a finding without sending it to the tooth chart is allowed outside an open visit, because it does not change the chart.
4. Bone level is the distance from the enamel edge to the bone crest divided by the distance from the enamel edge to the root tip. Under 15% is shown as the stage I range, 15 to 33% as stage II, over 33% as stage III or IV.
5. Oral health score: caries 6 points each (at most 36), missing tooth 3 (24), abscess 8 (24), root remnant 5 (20), fracture 4 (16), mobility 5 (20), erosion 2 (8); confirmed bone loss on a radiograph 6 (18), lesion around the root 8 (24). Wisdom teeth are not counted.
6. Implant safety margins by default: nerve canal 2 mm, sinus floor 1 mm, neighbouring root 1.5 mm, another implant 3 mm.
7. Link lifetimes: treatment plan 14 days, patient portal 30 days, case guest 7 days.
8. A campaign prepares at most 500 messages at a time.
9. Steiner norms are the classic adult values: SNA 82, SNB 80, ANB 2, SN-GoGn 32, U1-NA 22, L1-NB 25, U1-L1 131 degrees.

## Pending source

1. The Tax Authority e-invoice JSON layout used here, who must issue an e-invoice or an e-receipt, and whether dental services carry VAT. To be checked against the current Tax Authority SDK and rules.
2. The bone loss stage thresholds and the Steiner norms above: to be confirmed against a named reference before they are shown to patients.
3. Whether any module needs registration with the Egyptian Drug Authority, and the current state of the Personal Data Protection Law rules for links that carry patient data.
4. How each browser handles the audio of its speech recognition. The warning on screen states the Chrome behaviour.
5. The licence of the panoramic sample pictures, already marked in `SOURCES.md`.
6. The result of the deeper search for a trained model with a permissive licence.

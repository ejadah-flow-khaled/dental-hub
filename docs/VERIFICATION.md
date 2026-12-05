# Verification report

Date: 5 December 2026. Written against the specification, item by item.
This report is meant to be checked, not believed. Every "Works" row names the test that proves it, and section 9 tells you how to rerun everything yourself.

## 1. How to read the tables

| Word | Meaning |
|---|---|
| Works | Built, saves to the database, and proven by a test |
| Partly | The main job works, named parts of the spec item are missing |
| Not built | Nothing exists. There is no empty screen pretending to be it |
| Auto test | One of the 269 automated tests in `server/src/test/` (run with `npm test`) |
| Browser run, new modules | `scripts/screenshots5.py`. A real browser, signed in as a dentist, as an IT user and as an outside guest with no login, carries out the main action of every module from 12 to 27 in 14 steps. It fails on any failed step, any browser error, and (in Arabic) any text with no Arabic |
| Browser run, modules 1 to 11 | `scripts/screenshots.py`, `screenshots2.py`, `screenshots3.py`. A real browser opens each screen in English and in Arabic and the script fails on any browser error or any text with no Arabic |

Totals: 269 automated tests pass, 0 fail (phase1 10, phase2 8, phase3to7 11, ai 10, hub 12, hub_lab 5, design2 6, security 5, cad3 6, face 4, hub_lab2 8, seg 5, portal 13, messaging 8, stt 6, security2 7, portal2 7, automsg 12, inbox 4, hub_lab3 8, hub_rad 7, hub_fac 5, install 8, implant3d 6, packaging 3, arabic 2, orgtypes 3, linkwall 5, attach 5, bounce2 3, security3 4, stt_ar 7, stt_sizes 3, hub_lab4 6, hub_rad2 3, hub_fac2 5, setup 5, import 7, import_dentolize 3, cbct2 8, cad4 5, face2 9, tour 3). On a machine where a speech model is installed there is one more test in stt (270). From a clean unzip of the delivered zip on an empty database: 242 of 242 passed on 5 December 2026: the delivered dental-hub-code.zip unzipped into an empty folder, run as a normal user with the built in database created as UTF8 (npm install, npm run build, npm run seed, npm test).
Browser runs: `screenshots5.py` in English: 14 of 14 steps pass with no browser errors. In Arabic: 14 of 14 steps pass, and no screen text is left without Arabic (the first Arabic run passed 13 of 14; the one failure was the test script not finding the dictation button by its Arabic label, and four texts had no Arabic: one measured bone level sentence and three doctor names that were passed through the translator). `screenshots4.py` is the proof from the app itself for the trained model (section 5). `screenshots.py`, `screenshots2.py` and `screenshots3.py` last passed in both languages before the screens of this round were added and have not been rerun since.
A bug found by the owner, now fixed: the built in database was being created with the text encoding SQL_ASCII instead of UTF8. Arabic names were then cut by bytes instead of letters, which broke the shared study link and the report shown on it. My earlier clean run used a separate PostgreSQL server, which was UTF8, and therefore missed it. The built in database is now created as UTF8 (`server/src/db/embedded.ts` tries the locale C.utf8, then C.UTF-8, then ICU, then no locale, and logs which one it used), an old data folder with the wrong encoding is refused with a clear message that says to delete it and seed again, and a test checks the encoding (`phase1.test.ts`).
Honest size of the job: the 11 clinic modules work with the gaps listed below. Modules 12 to 27 now all have a first working version on the database, each proven by a server test, and each with large parts of its spec item still missing. None of the 16 is complete. Section 4 says what is missing, module by module.

## 2. Rules that apply to every screen

| Spec item | Status | How it was tested | What is missing |
|---|---|---|---|
| Each clinic sees only its own data | Works | Auto test: a second clinic gets nothing from lists, files, share links and AI findings. The database itself refuses (row level security: a rule inside PostgreSQL that hides rows of other clinics) | |
| Permissions per group | Works | Auto test: viewer, reception and doctor are refused where they should be | 112 permissions exist |
| Branch scope | Works | Auto test | |
| Audit log of every change | Works | Auto test: create, edit, delete, restore, payment, AI decision all leave a line | Separate screens exist only for User Actions and Deleted Records. The 17 other named logs are lines inside User Actions, not their own screens |
| Soft delete and restore | Works | Auto test | |
| Lists: search, date range, filters, sort, 15 per page, show analytics, CSV export | Partly | Auto test on patients, invoices, payments, leads, expenses, lab orders, treasury, stock | Export and "show analytics" are missing on: stock moves, attendance, sent messages, templates, tasks, both logs, approvals, associates, visit notes |
| Arabic, right to left | Works for modules 1 to 11. Screens of modules 12 to 27: Arabic wording written (about 470 texts), Arabic: 14 of 14 steps pass, and no screen text is left without Arabic | Browser run fails on any text without Arabic. First Arabic run of `screenshots5.py`: four texts had no Arabic | Sentences built by the app from numbers (a measured bone level, the Steiner summary) and some server messages with a value inside stay in English on the Arabic screen |
| Speed with 16,000 patients and 32,000 invoices | Works | Auto test: every large list answers in under 2 seconds on the sample data | Measured on this machine only |
| Only fake sample data | Works | Seed script creates every patient | The sample radiographs are real anonymised pictures from open datasets, shown beside invented patient names. They are listed in `SOURCES.md` |

## 3. Clinic modules 1 to 11

### Layout and account

| Spec item | Status | How it was tested | What is missing |
|---|---|---|---|
| Menu with 18 items and badges (the 11 clinic modules plus Treatment plans, Design and planning, Cases, Radiology centre, Lab production, Faculty, Portal and campaigns) | Works | Browser run for the first 11. The 7 new items: opened by `screenshots5.py` (English, 14 of 14 steps pass). Arabic: 14 of 14 steps pass, and no screen text is left without Arabic | No "Support" page. Every organisation sees the same menu, filtered by permission only. The menu does not change with the organisation type (clinic, lab, faculty, radiology centre) |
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
| Visit notes (encounters) | Works (4 fields added in this round: symptoms, tests ordered, test results, body measurements) | Auto test | A "Dictate a note" button was added (Module 27). Browser run: `screenshots5.py` step 14 passes (English). Arabic: 14 of 14 steps pass, and no screen text is left without Arabic |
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
| WhatsApp and SMS with templates, no paid API | Works | Auto test | Messages open in WhatsApp or the SMS app and a person presses send. Since the fourth round a person can also send from the system (table at the end). Nothing is sent on a timer. Template triggers are lists, not automatic sends |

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

Every row below is "Partly". The server side of each row is proven by the named test. The screens were then driven by a real browser: `screenshots5.py` carries out the main action of each module in 14 steps. English: 14 of 14 pass. Arabic: 14 of 14 steps pass, and no screen text is left without Arabic.

| Module | What works | How it was tested | What is missing |
|---|---|---|---|
| 12. Imaging and viewer | Upload, DICOM reading (uncompressed grey only), zoom, pan, rotate, mirror, invert, brightness, contrast, grey window, ruler with calibration, compare two pictures, expiring share link, 3D viewer for STL, PLY, OBJ, GLB. Added in this round: angle tool (three clicks), a box drawn by the dentist around a finding (this is the annotation tool), bone level measurement, link from a new study to the visit of the same day. CBCT slice viewer: axial, coronal and sagittal views with a crosshair, grey window and a ruler in mm | Auto test `phase3to7.test.ts` for upload, files and share links. Auto test `hub.test.ts` "dentist findings" for the drawn finding. Angle, mark and bone level tools: Browser run: screenshots5.py step 13 passes (English) | CBCT slice viewer: tested on a geometric test phantom of 64 slices, with the volume maths checked by `scripts/test-volume.mjs`; the button that opens it inside the app is not yet covered by a browser run; uncompressed grey DICOM only. Not built: 3D volume view, cut along a curve, panoramic view from CBCT, compressed DICOM, import from CD, USB or a device (DICOM send), free hand drawing and text notes on the picture |
| 13. AI 2D X-ray assistant | Findings are stored as suggestions, reviewed by a dentist (accept, correct, reject), sent to the tooth chart, shown in the timeline, audited. A trained model runs on the server (onnxruntime-node, on the processor): the browser sends the picture it shows, the server answers with the suggestions, the page draws them. Two models are known to the app; the one installed on the build machine marks fillings, crowns and bridges, root canal fillings, impacted teeth, root remnants and caries on panoramic pictures. The owner's chosen model (9 classes, including caries, lesions around roots, implants and missing teeth) installs with `node scripts/fetch-models.mjs`. Also: a rule based detector of very dense material (own code), findings marked by the dentist, bone level measurement, an oral health score from 0 to 100 with its reasons, and an export of reviewed findings as a training set without patient names | Auto test `ai.test.ts` (6 tests on the review rules), `ai.test.ts` "trained models: every known engine says if its file is installed, weights are never handed out, and analysis runs on the server or says plainly that the model is missing", `hub.test.ts` "dentist findings". Proof from the app itself: `scripts/screenshots4.py` (section 5). Browser run: screenshots5.py step 13 passes (English) | The owner's chosen model is installed on the build machine and has been run inside the app (`docs/screenshots/ai/app-proof-numbering-en.png`, `app-proof-bone-auto-en.png`). Tooth numbering is a geometric guide set by the dentist, not a model. Bone level is a rule on the brightness profile of one drawn line, not a trained model, and its accuracy was not measured against a dentist's reading. No list per tooth. Overlays cannot be switched off by kind. Accuracy figures are the model authors' own. The oral score is a plain sum and was not validated. See section 5 and `docs/AI-LICENSING.md` |
| 14. CBCT AI and virtual patient | Written radiology reports: templates in English and Arabic, findings, impression, recommendations, signature by a dentist only, locked after signing, shown on the shared study link. A server hook for CBCT segmentation exists (`POST /api/studies/:id/segment`) and answers "not installed" until the optional engine is set up | Auto test `hub.test.ts` "radiology report: only a dentist signs, a signed report is locked and travels with the shared study". Browser run: screenshots5.py step 10 passes (English) | CBCT segmentation by density rules with STL export was added in the fourth round (table at the end); teeth are not separated one by one and the nerve canal is not found. No virtual patient. No merge of scan and CBCT. The report is typed by a person, it is not drafted by AI. DentalSegmentator: export script and engine written, the engine is tested with a stand in network, the real weights have not been run yet. The older wrapper `scripts/segment_service.py` is written and NOT tested |
| 15. Treatment planning and case presentation | A plan with one to three options, procedures from the price list with tooth, phase, visit and price, insurance percentage and patient share, a version kept on every change, presentation mode on screen, a private link for the patient valid 14 days, acceptance with name and drawn signature at the clinic or from the link, accepted plan is locked and its procedures become planned work in the tooth chart | Auto test `hub.test.ts` "treatment plan: up to three options with insurance share, patient accepts by link with a signature, and the work lands in the tooth chart". Browser run: screenshots5.py step 1 passes (English) | No payment plan options. Presentation shows options and costs only: no images, no 3D model, no before and after. No quotation document is created on acceptance. The WhatsApp button opens WhatsApp with the link for a person to send. Acceptance rate per doctor is computed by the server and has no screen yet |
| 16. Digital Smile Design | On a patient photo: the dentist clicks the pupils and the mouth corners; the app draws the line between the pupils, the facial midline, the smile width and a tooth width guide (70% rule), lays generic tooth shapes over the photo, with sliders for width, height, shade and see through. Save as a design with versions, download as a picture | Saving goes through the shared designs list, covered by auto test `hub.test.ts` "designs: saved with versions". The smile tool itself: Browser run: screenshots5.py step 4 passes (English). Automatic face landmarks: `face.test.ts` (4 tests) and `scripts/check-face.py` in English and Arabic on the sample portrait (NASA, public domain, not a patient) | Automatic landmarks were checked on one portrait only, not on real patient photos. Teeth cannot be dragged one by one. Shade changes the overlaid shapes, not the patient's own teeth. No export to the lab, no attachment to the plan presentation, no 3D mockup |
| 17. Orthodontics | Cephalometric tracing: the dentist clicks 10 landmarks, the server computes the Steiner analysis (SNA, SNB, ANB, SN-GoGn, U1-NA, L1-NB, U1-L1) with norms and a reading. Orthodontic record per patient: problem list, goals, appliance, complexity, number of aligner stages, photo check in interval. Photo check in from the patient portal lands in the Gallery | Auto test `hub.test.ts` "cephalometric analysis and implant safety check give the right numbers" and "patient portal" for the photo check in. Orthodontic records use the shared list engine and have no test of their own. Browser run: screenshots5.py step 2 and 6 passes (English) | Landmarks are not detected automatically. Steiner only: no Downs, McNamara or Ricketts. Norms are adult values, not by age and sex. No superimposition of two tracings. No printable report (download as a picture only). No viewer for aligner setups. Photos are not compared for changes |
| 18. Implant and surgical planning | Implant library with 20 generic sizes plus the clinic's own entries. On a calibrated flat radiograph: place an implant of a chosen size, tilt it, mark the nerve canal, sinus floor and neighbouring roots, and get the distance to each in mm with a red warning under the margin. Request a review from a consultant inside the organisation, who approves or asks for changes | Auto test `hub.test.ts` "cephalometric analysis and implant safety check give the right numbers" and "designs: saved with versions, reviewed only by the consultant who was asked; implant library checks sizes". Browser run: screenshots5.py step 3 and 6 passes (English) | Planning is on a flat radiograph, not on CBCT, so distances are approximate and the screen says so. No restoration first crown placement. No cortical plate check, no bone density estimate. No plan report with screenshots. No outside consultant. No surgical guide |
| 19. Restorative CAD | Stages 1, 2 and 3 (see the second and third round tables below). Stage 1: open a 3D scan, double click to drop margin line points, set the insertion direction from the current view, write notes, save as a design, and create a lab order from it | Saving goes through the designs list, covered by `hub.test.ts` "designs". Marking on the 3D scan: Browser run: screenshots5.py step 5 passes (English) | The lab order carries the notes as text, not the scan files. Stage 3 is a shape proposal by rules from a generic tooth library: contacts, bite and thickness are not checked |
| 20. Case collaboration | A case room: attach the patient's studies, comment, pin a comment to a point on a 2D picture, invite a guest with a link valid 7 days. The guest sees the case without the patient's name, sees only the attached pictures, and can comment. Links can be revoked. Version numbers of the patient's plans and designs are listed | Auto test `hub.test.ts` "case collaboration: pinned comments, a guest link without the patient name, guest sees only attached pictures, revoke works". Browser run: screenshots5.py step 7 passes (English) | No pins on 3D models. No task assignment inside the case room (tasks are a separate screen). A guest cannot upload files. Version history shows numbers, not the content of old versions |
| 21. Dental lab management | Numbered lab cases with product, teeth, shade, technician, machine, materials text, due date, price and paid amount; board with the 10 production stages and drag between them; time stamp for every stage; quality check (fit, shade, finish) required before "ready"; remake needs a reason; delivery note with QR; product list with price and working days; statement per clinic; on time and remake rates; a clinic lab order can be sent into production | Auto test `hub.test.ts` "lab production: numbered cases, quality check before ready, stage history, remake reason, link from a clinic lab order, statistics". Browser run: screenshots5.py step 8 passes (English) | This screen runs inside one organisation; the link between a separate lab organisation and a clinic organisation was added in the second round, the price list per clinic and lab invoices in the third, cancellation at any stage and photos before shipping in the fifth (tables at the end). No courier tracking. No numbers per product |
| 22. Dental faculty | Students, requirements with a quota and ordered steps, student cases linked to a patient and a supervisor, step by step sign off in order by a supervisor who is a dentist with a grade per step, the case completes with the average grade, progress bars per student and requirement, exam records, dean report (students furthest behind, supervisor load, cases waiting per department) | Auto test `hub.test.ts` "faculty: steps are signed in order by a supervisor who is a dentist, the case completes with a grade, progress and dean report count it". Browser run: screenshots5.py step 9 passes (English) | Departments, groups and years are text fields, not records. No triage and no automatic distribution of patients to students. One grade per step, no rubrics. No attendance per session. No OSCE scheduling. No materials issued per student. No fees or free treatment programs. No research export. Sign off was not tried on a phone or tablet |
| 23. Radiology centre | Numbered referrals with referring dentist, picture type, price and paid tick; status from booked to delivered; "acquired" needs the pictures, "reported" and "delivered" need a signed report; time stamps; delivery link that carries the pictures and the signed report; referrals and revenue per dentist; average hours to report | Auto test `hub.test.ts` "radiology report: ... referral cannot be delivered without it". Browser run: screenshots5.py step 10 passes (English) | No booking calendar for referrals. A referring dentist cannot send a referral from their own hub account. No AI pre-read. No billing documents |
| 24. Patient portal | A private link per patient, valid 30 days, mobile friendly, Arabic first: next visits, request a visit, health questions before the visit, treatment plans with acceptance and signature, invoices with balance, signed reports, photo check in. Requests appear in a staff list | Auto test `hub.test.ts` "patient portal: a private link shows the first name only, takes requests and a photo check in, lets the patient accept a plan, and is closed to other tokens". Browser run: screenshots5.py step 11 passes (English) | Login was added in the fourth round (table at the end); the private link also still works, and whoever holds a link sees the page until it expires. No online payment. No change of an existing appointment, only a request. No consent forms. The patient's pictures are not shown, only report text. The link is sent by staff through WhatsApp |
| 25. Egypt tax e-invoicing and insurance | For any invoice: the tax document in the Tax Authority JSON layout, with totals that add up and a list of what is still missing. Insurance claims: numbered, per company and patient, statuses draft, submitted, part paid, paid, rejected; rejection needs a reason; paid amount cannot exceed the claim | Auto test `hub.test.ts` "tax e-invoice document adds up and says what is missing; claims follow their rules; campaigns skip patients who opted out". Browser run: screenshots5.py step 12 passes (English) | The document is not signed and not sent. No unique ID and no QR, because those come back from the Tax Authority. No e-receipt. The layout was written from memory of the public SDK and must be checked against the current one (Pending source). Claims are not linked to pre-approvals with attached images. No insurer statement document, only totals in the list |
| 26. Communications upgrade | Campaigns: a text with {name} and {clinic}, a target group (gender, no visit for a number of months), up to 500 prepared messages at a time, patients who opted out are left out, each message opens WhatsApp or SMS with the text ready, sent and skipped are recorded. Opt out switch in the patient file | Same auto test as Module 25 (campaign part). Browser run: screenshots5.py step 12 passes (English) | Sending from the system was added in the fourth round (table at the end): email through the clinic's mailbox, and the WhatsApp Cloud API as an optional channel that is off because Meta charges per message. No two way inbox screen. Nothing is sent on a timer |
| 27. AI clinical notes | "Dictate a note" in visit notes: the browser turns speech into text, the server splits the text into complaint, symptoms, findings, diagnosis, treatment and next visit by the spoken headings, in English and Egyptian Arabic, lists procedures it heard, and the dentist edits every field before saving | Auto test `hub.test.ts` "dictated note is split into the visit note fields, in English and in Egyptian Arabic". The microphone part cannot be tested by the automated run. Browser run: screenshots5.py step 14 passes (English) | Since the fifth round speech is turned into text on our own server (table at the end); the browser's own speech recognition remains only as a labelled fallback when no server model is installed (in Chrome that sends the audio to Google, and the screen warns about it). Splitting is by simple rules, not by a language model. No diagnosis codes. Procedures heard are listed, not added to the chart |
| Analytics additions | The server returns plan acceptance per doctor, AI accept and reject counts per engine and doctor, imaging volume by type, and portal usage. Lab, radiology and faculty numbers are on their own pages | Plan acceptance is checked inside the treatment plan test. The other numbers have no test of their own | There is no screen for these numbers inside Analytics yet |

## 5. Analysis of radiographs: what is true today

The owner's decision of 5 December (04:35): the app is for internal use in his own clinics only and will not be sold. Licences such as AGPL 3.0 and non commercial data licences are therefore accepted, and models are chosen by accuracy. What that decision allows and what would change it is written in `docs/AI-LICENSING.md`, with one table of every model considered.

How it runs: on the clinic's server, on its processor, with `onnxruntime-node` 1.31.1 (MIT). The browser sends the picture it is showing (so JPEG, PNG and DICOM all work the same way), the server runs the model, stores the results as suggestions and answers with them, and the page draws them on the picture. Nothing runs as a separate program and no picture leaves the clinic. If a model is not installed, the server answers "This model is not installed on the server. Run: node scripts/fetch-models.mjs", the page says the same in words, and the rule engine and the dentist's own tools keep working. If the runtime cannot start, the server says so in one sentence and nothing else breaks.

What the app knows about (`server/models/manifest.json`; a model is added by one entry there plus one file, with no code change):

| Engine | What it marks | Picture type | Installed on the build machine | Run by us |
|---|---|---|---|---|
| `oralxrays9-yolo26m`: the owner's chosen model, EuricoGVP/YOLO26_Dental_Detection, AGPL 3.0, input 1280 px, default confidence threshold 0.35 | Nine classes: lesion around the root (apical periodontitis), caries, wisdom tooth, missing tooth, filling, root canal filling, implant, porcelain crown, ceramic bridge | Panoramic | No. Hugging Face cannot be reached from the build machine | No. Never run by us |
| `pano-findings`: SubGlitch1/DentalXrayAI, repository Apache 2.0, trained with Ultralytics (AGPL 3.0), input 640 px, threshold 0.25 | Six classes: crown or bridge, root canal filling, caries, impacted tooth, filling, root remnant | Panoramic | Yes, downloaded from GitHub and converted by the fetch script | Yes |
| Dense material detector: rules, own code in `web/src/ai.ts`, runs in the browser | Very bright, compact areas: metal fillings, crowns, implants, posts, root fillings, as one group | Any 2D radiograph | Always there | Yes |
| Optional CBCT segmentation (DentalSegmentator, OralSeg) behind `POST /api/studies/:id/segment` | Jaws, teeth, nerve canal on CBCT | CBCT | No. The endpoint answers "not installed" (501) with the reason | No. The wrapper `scripts/segment_service.py` is written and NOT tested. The fourth round added a separate path inside the server (density rules, and an ONNX engine for DentalSegmentator): see the table at the end |

Installing a model: `node scripts/fetch-models.mjs` downloads the weights and the licence text into `server/models/`, checks the size (and the checksum for the GitHub file), converts to the ONNX format and rereads the class names from the weights. The conversion step needs Python with the Ultralytics package on the machine that installs the model; the script installs it only when given `--install-tools`, otherwise it prints the two commands. Options: `--only eurico` or `--only subglitch`, `--skip-convert`, `--from <file>`. Weights are never committed: the repository is public and `server/models/*.onnx` and `*.pt` are ignored by git. A `.pt` file can carry program code, so it must only be taken from the named sources.

The dentist's own tools, which need no model:

| Tool | What it does | Honest limit |
|---|---|---|
| Finding marked by the dentist | The dentist drags a box, picks a label and a tooth, and can send it to the tooth chart | It is the dentist's own finding, not a detection |
| Bone level measurement | Three clicks: enamel edge (CEJ), bone crest, root tip. The app gives the bone loss as a share of the root length and the stage range | Measured on a flat picture, so it is approximate. The stage also depends on the clinical examination |
| Angle and ruler | Three clicks for an angle; a line for a length, in mm after calibration | The ruler is only as good as the calibration |
| Oral health score | 100 minus fixed points for each condition in the tooth chart and each finding confirmed on a radiograph, with every deduction listed | A plain sum to explain the mouth to the patient. Not a clinical index. Not validated |

Proof from the app itself (`scripts/screenshots4.py`: signed in as a dentist, a sample patient, the sample panoramic `pano-05.jpg` from the Khurshid et al. Annotated OPG Dataset, engine `pano-findings`):

| Check | Result |
|---|---|
| Suggestions | 8, all of the class "Filling" |
| Confidence | 26% to 70%; 3 shown as low confidence |
| Time | 0.3 seconds for the model on the server; 1.7 seconds including sending the picture |
| Review in the browser | One accepted with tooth 36, one rejected |
| Pictures | `docs/screenshots/ai/app-proof-suggestions-en.png`, `docs/screenshots/ai/app-proof-reviewed-en.png` |

Offline check with the same decoding rules (`scripts/ai-proof.py`, same engine): `pano-11.jpg` gave 8 suggestions (Caries 4, Root remnant 2, Filling 1, Root canal filling 1; confidence 0.27 to 0.88); `pano-04.jpg` gave 15 (Root canal filling 8, Crown or bridge 5, Filling 2; 0.30 to 0.87). On `pano-04.jpg` the four implants are not marked, because this model has no implant class.

Run by the owner on his own machine on 5 December 2026 (file `docs/screenshots/ai/proof-oralxrays9-yolo26m-pano-05.png` with its JSON, made with `scripts/ai-proof.py`): model `oralxrays9-yolo26m` (EuricoGVP/YOLO26_Dental_Detection, 1280 px, threshold 0.35) on the sample panoramic pano-05.jpg gave 9 suggestions in 2,305 ms on the processor: Filling 5, Missing tooth 2, Porcelain crown 2, confidence 0.69 to 0.91, none low. The same model is now installed on the build machine and has been run inside the app: `docs/screenshots/ai/app-proof-numbering-en.png` and `app-proof-bone-auto-en.png`.

What was asked for and what covers it:

| Finding | `pano-findings` (runs here) | `oralxrays9-yolo26m` (after install; author's test figures, 2,000 pictures) | Without a model |
|---|---|---|---|
| Fillings | Yes (author's recall 0.86) | Yes (mAP50 0.905) | Dense material, by the rule engine |
| Crowns and bridges | Yes, one class (0.94) | Yes, two classes (0.976 and 0.986) | Dense material |
| Root canal fillings | Yes (0.76) | Yes (0.928) | Dense material |
| Implants | No class | Yes (0.992) | Dense material |
| Caries | Weak (recall 0.32; about half of its caries suggestions are wrong) | Yes (mAP50 0.848, one of its two weakest classes) | The dentist marks it |
| Lesions around roots | No | Yes (mAP50 0.747, its weakest class) | The dentist marks it |
| Missing teeth | No | Yes (0.900) | Tooth chart |
| Impacted or wisdom teeth | Impacted (0.87) | Wisdom tooth (0.988) | The dentist marks it |
| Root remnants | Yes (0.54) | No class | The dentist marks it |
| Bone loss | No | No | Bone level measurement with three clicks |
| Nerve canal | No | No | In implant planning the dentist draws the canal line |
| Tooth numbering | No model | No model | Estimated by the tooth numbering guide (three marks by the dentist, geometry), confirmed by the dentist |

What the screen says: "Assistive detection. Not a diagnosis. A dentist must review every finding. Nothing is saved to the patient file until a dentist accepts it." For a research model it adds: "Research model, not a medical device. Its author says it must not decide anything about a patient. You decide from the picture." Low confidence is written in words on each suggestion. The card of the owner's chosen model is headed "Research and education only" and says it must not be used for diagnosis, screening, triage or any patient related decision; that warning is repeated in `docs/AI-LICENSING.md`.

Rules enforced by the server, each with an automated test in `ai.test.ts` or `hub.test.ts`:
1. A run stores suggestions only. Nothing reaches the timeline or the tooth chart.
2. Only a user marked as a dentist can accept, correct or reject, or add a finding by hand. IT and reception are refused.
3. Every decision records who and when, and writes a line in the audit log.
4. Sending a finding to the tooth chart needs a tooth number and an open visit today.
5. Running again replaces only suggestions nobody reviewed.
6. Another clinic sees no findings.
7. The engine list says for each model whether its file is installed, a model that is not installed answers with the install sentence, reception cannot run an analysis, and weights are never handed out by the server.

Limits to know before relying on this:
1. Every accuracy figure is the model author's own. None was measured by us, and none on Egyptian patients.
2. Both models are research projects, not medical devices, and their authors say so.
3. The 0.3 seconds was measured for the 640 px model on the 2 processor cores of the build machine. The chosen model works at 1280 px, four times the pixels; its time on a clinic computer was not measured.
4. No sample findings are seeded. Every finding on screen comes from a real run or from a dentist.
5. An earlier search for a model under Apache 2.0 or MIT, for a product on sale, found none. That requirement no longer applies after the owner's decision; the search table is kept in `docs/AI-LICENSING.md`.
6. The clinic's own reviewed findings can be exported as a training set (`/api/ai/training-set`). That is the route to a model the clinic owns.

## 6. Placeholders, stubs and sample data

| Question | Answer |
|---|---|
| Any screen that shows fixed numbers as if they were live? | No. Every number is computed from the database |
| Any button that does nothing? | None found in the browser runs of the first 11 modules, nor in `screenshots5.py`, which presses the main action of each new module (English: 14 of 14 steps pass). Arabic: 14 of 14 steps pass, and no screen text is left without Arabic |
| Any fake data shown as real? | All patients, invoices, staff, lab cases, students and referrals are invented by the seed script and the README says so. Real items: the radiographs and 3D tooth models, each listed in `SOURCES.md` with its licence. The 20 implant sizes are generic sizes, not a brand's catalogue |
| Any analysis result seeded as sample data? | No. No finding is seeded. Every finding on screen comes from a real run or from a dentist |
| Anything shown as installed that is not? | No. A model that is not installed is listed as "not installed" and cannot be run. The older CBCT segmentation hook answers "not installed"; the segmentation screen offers the trained model only when its files exist, otherwise only the density rules. The CBCT sample in the sample data is a geometric test phantom and is titled so |
| Anything that looks automatic but is manual? | Yes. Messages and campaigns: the app prepares the text and a person presses send, in WhatsApp or SMS or, since the fourth round, from the system. Reminders: lists are computed when opened, nothing is sent on a timer. CBCT segmentation is by density rules, not by a trained model. Cephalometric landmarks, the nerve canal line and the margin line are clicked by the dentist; smile guides are clicked by the dentist or placed by the face model and then checked by the dentist. The crown proposal is fitted by rules, not designed by AI. The tax document is prepared, not sent |
| Anything described in earlier reports that was not run? | The desktop installers (Tauri) and the GitHub Actions recipes were written but never built or run here |
| Security items in the spec not done | Two factor login, encryption of files on disk, automatic backups, crash reporting, auto update |

## 7. Built in this round

| Item | Proof |
|---|---|
| Model plug in path on the server (onnxruntime-node), model list with "installed" per engine, download and conversion script, honest wording for research models. Weights are not in the repository | `ai.test.ts` "trained models: every known engine says if its file is installed..."; proof from the app in section 5 |
| Review rules for findings, finding marked by the dentist, bone level measurement, oral health score, training set export | `ai.test.ts` (6 tests), `hub.test.ts` "dentist findings" |
| Viewer tools: angle, mark a finding, bone level | Browser run: screenshots5.py step 13 passes (English) |
| CBCT slice viewer (Module 12 item 3) | Tested on a geometric test phantom; volume maths checked by `scripts/test-volume.mjs`. The button inside the app is not yet covered by a browser run |
| Built in database created as UTF8 (bug found by the owner) | `phase1.test.ts` "the database stores text as UTF8, so Arabic names are handled by letters and not by bytes" |
| Logo, palette and brand rules; screenshot gallery in the README | `docs/BRAND.md`, `docs/screenshots/gallery` (8 pictures) |
| Treatment plans with patient link, signature and planned work in the chart (Module 15) | `hub.test.ts` "treatment plan" |
| Radiology reports with signature, referrals, delivery link (Modules 14 and 23) | `hub.test.ts` "radiology report" |
| Cephalometric analysis, implant safety check, design review, implant library (Modules 17 and 18) | `hub.test.ts` "cephalometric analysis and implant safety check", "designs" |
| Smile design guides and 3D margin marking (Modules 16 and 19) | Saving is covered by "designs". Browser run: screenshots5.py steps 4 and 5 pass (English) |
| Case room with pinned comments and guest link (Module 20) | `hub.test.ts` "case collaboration" |
| Lab production (Module 21) | `hub.test.ts` "lab production" |
| Faculty sign off, progress and dean report (Module 22) | `hub.test.ts` "faculty" |
| Patient portal (Module 24) | `hub.test.ts` "patient portal" |
| Tax document, insurance claims, campaigns with opt out (Modules 25 and 26) | `hub.test.ts` "tax e-invoice document adds up" |
| Dictated visit notes (Module 27) | `hub.test.ts` "dictated note" |
| Own password change; visit note fields; lead deal size, score, tags and stage history | `ai.test.ts` last two tests |

Everything marked Partly or Not built in sections 2 and 3 is still open. It was not touched in this round.

## 8. Open source components

Installed with `npm install` from the public npm registry. Versions are locked in `package-lock.json`. Nothing was bought and no paid service is called. Every library that ships in the repository has a permissive licence (MIT, Apache 2.0, BSD style or OFL). The trained models are a separate matter: they are downloaded by the owner with `scripts/fetch-models.mjs`, they carry AGPL 3.0 or non commercial terms, and they are accepted for internal use only (see `docs/AI-LICENSING.md`).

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
| onnxruntime-node | 1.31.1 | MIT | Runs a trained model on the server, on the processor. `.npmrc` skips its optional graphics card download | Product |
| qrcode | 1.5.4 | MIT | QR codes, including the lab delivery note | Product |
| IBM Plex Sans and IBM Plex Sans Arabic (`@fontsource`) | 5.3.0 | OFL 1.1 | Fonts, served locally | Product |
| TypeScript | 7.0.2 | Apache 2.0 | Checks the code | Build only |
| Vite, `@vitejs/plugin-react` | 8.4.1, 6.3.1 | MIT | Builds the web app | Build only |
| Type packages (`@types/*`) | various | MIT | Checks the code | Build only |
| Playwright (Python) | installed on the test machine | Apache 2.0 | Browser runs and screenshots | Test only |
| Tauri | 2 | MIT or Apache 2.0 | Desktop shell. Written, not built here | Not in the delivered build |
| Ultralytics (with PyTorch and ONNX) | installed by the person who installs a model | AGPL 3.0 (Ultralytics) | Used only by the conversion step of `scripts/fetch-models.mjs`, on the machine that installs a model. Not in the repository and not loaded by the app | Model install only |

Own code, no library: the DICOM reader, the 2D viewer and its tools, the rule based detector, the Steiner analysis, the implant distance check, the note splitter, the signature pad, the speech to text engine (our own code running Whisper weights on onnxruntime-node; the fallback button calls the browser's built in speech recognition, which is a browser feature, not a library).
Data and pictures are listed in `SOURCES.md`.

## 9. Check it yourself

```
npm install
npm run build
SEED_FORCE=1 npm run seed          # about 2 minutes
npm test                           # expect: tests 48, pass 48, fail 0
PORT=4300 node server/dist/main.js # then open http://localhost:4300
```

Sample logins use the password `Demo@2026`: `it@smilepoint.test` sees every menu item, `dr.hany@smilepoint.test` is a dentist.
To install a trained model first (optional): `node scripts/fetch-models.mjs`, then restart the server. Without it the tests still pass and the analysis screen offers the rule engine and the dentist's tools.
To try the analysis by hand: sign in as the dentist, open a patient who has a panoramic X-ray, tab X-rays, open the picture, choose the engine, press "Analyse this picture", or pick "Mark a finding" or "Bone level" in the top bar.
To try a patient link: open Treatment plans, make a plan, press "Link for the patient", and open the link in a private browser window.
The browser scripts `scripts/screenshots.py`, `screenshots2.py`, `screenshots3.py` cover modules 1 to 11. `python3 scripts/screenshots5.py en` (or `ar`) carries out the main action of every module from 12 to 27. `python3 scripts/screenshots4.py` is the proof of the trained model from the app itself and needs a model installed. `python3 scripts/gallery.py` retakes the README pictures. All need the app running and Python with Playwright.
A clean check, as I ran it: unzip the delivered zip into an empty folder, then `npm install`, `npm run build`, `npm run migrate`, `npm run seed`, `npm test` on an empty database. Result: 242 of 242 passed on 5 December 2026: the delivered dental-hub-code.zip unzipped into an empty folder, run as a normal user with the built in database created as UTF8 (npm install, npm run build, npm run seed, npm test).

## 10. Delivery

| Item | Status |
|---|---|
| Local git history | Ordered commits. The model file removed earlier was erased from the history. Model weights are ignored by git and never committed |
| Push to GitHub | Not possible from the build workspace: it has no SSH program and its network does not let git write to the repository. The owner pushes to his public GitHub repository himself |
| Git bundle (`dental-hub.bundle`, the full history in one file) | Handed over in the chat |
| Zips on Google Drive, folder `delivery-dental-hub` | Four files, because one upload from the build workspace is limited to about 7.5 MB. `dental-hub-code.zip`: the code with enough sample media for the tests to pass alone. `dental-hub-media.zip` and `dental-hub-media-2.zip`: the rest of the sample media and the screenshots. `dental-hub-docs-pictures.zip` (since the fourth round): the README gallery and the round four pictures. Unzip all four over the same folder |
| Secrets | None in the repository. Sample logins are demo accounts on invented data. The session secret is created on the machine and ignored by git |

## Update, 5 December 2026, after the owner's own run

1. Run by the owner on his own machine on 5 December 2026 (file `docs/screenshots/ai/proof-oralxrays9-yolo26m-pano-05.png` with its JSON, made with `scripts/ai-proof.py`): model `oralxrays9-yolo26m` (EuricoGVP/YOLO26_Dental_Detection, 1280 px, threshold 0.35) on the sample panoramic pano-05.jpg gave 9 suggestions in 2,305 ms on the processor: Filling 5, Missing tooth 2, Porcelain crown 2, confidence 0.69 to 0.91, none low. The same model is now installed on the build machine and has been run inside the app: `docs/screenshots/ai/app-proof-numbering-en.png` and `app-proof-bone-auto-en.png`.
2. Tooth numbering guide (built 5 December 2026): on a panoramic picture the dentist marks three points on the tooth row (right end, midline, left end) and chooses the last tooth of each quadrant; every suggestion on that picture then carries an estimated FDI tooth number from average tooth widths, shown as an estimate until the dentist confirms it. It is geometry, not detection: it can be off by one tooth with crowding, spaces or drifted teeth. Automatic numbering by a model is not installed: ToothmapNet (PolyForm Noncommercial) is only a GitHub release asset that the build machine cannot fetch, and PXseg has no public weights. Bone loss detection by a trained model is not installed: no downloadable bone loss model was found. Two measuring tools exist instead: three clicks by the dentist, and the automatic bone level on a line described below.
3. The analysis panel now names the model, its version, its licence and its source for the chosen engine, checked in the browser run (`scripts/screenshots4.py` reports `model_identity_on_screen`).
4. Security fix: two files holding the session signing secret of the build machine (`.session-secret` and `server/.session-secret`) had been tracked since the first commit and travelled inside every zip. They are removed from the repository and from its history. The owner's public repository never contained them. Any copy unzipped before this fix should delete both files; the server writes a fresh secret on its next start.

5. Automatic bone level (built 5 December 2026, rule based, runs on the server): the dentist draws one line in the gap between two teeth, from the enamel edge level to the root tip level; the browser sends the grey values along that line to `POST /api/ai/bone-level`; the server finds where the profile climbs from dark to bright and stays bright, and answers the share of the root length, the stage range and a confidence that is capped at 75%. The point is shown on the picture and nothing is saved until the dentist saves it. When the edge is not clear the answer is "mark it by hand". It is not a trained model and its accuracy was not measured against a dentist's reading; a badly placed line gives a wrong answer. Tested with constructed profiles (healthy, moderate, severe, flat, a bright speck) in `ai.test.ts`, and run in the browser on the sample panoramic by `scripts/screenshots4.py`.

## Second round, 5 December 2026: what was added and how it was tested

| Item | Status | How it was tested | What is missing |
|---|---|---|---|
| Automatic bone level on a drawn line (rule based, on the server) | Works | `ai.test.ts`: constructed profiles (healthy, moderate, severe, flat, bright speck), permission checks. Browser: `scripts/screenshots4.py` on the sample panoramic | Not a trained model. Accuracy against a dentist's reading was not measured |
| Tooth numbering guide (three marks, geometry) | Works | `ai.test.ts`, browser run | Can be off by one tooth. No numbering model is installed |
| Lab as its own organisation linked to clinic lab orders | Works | `hub_lab.test.ts` (5 tests: link by code, wrong code refused, send without the patient's name, a third party sees nothing, stage shown on the order, delivery creates one bill, remake, unlink). Browser: `scripts/screenshots6.py`, English | Price list, invoices and cancel were added in the third round (table below). The browser run of the link screens of the second round was done in English only |
| Cephalometrics: Downs, McNamara, superimposition, printable report | Works | `design2.test.ts` with constructed points whose answers are known. Browser: `scripts/check-ana.py`, English | Two McNamara guide values are Pending source. Summaries are in English only |
| Restoration design stage 2: export for the lab, lab files as versions, approval | Works | `design2.test.ts` (two uploads, list, approve, another clinic sees nothing) | Stage 3 was added in the third round (table below) |
| Analytics, Hub tab | Works | `design2.test.ts` checks the fields. Browser: `scripts/check-ana.py` | Radiology card shows 0.0 hours before the first signed report |
| Two factor login, recovery codes, lockout, reset by IT | Works | `security.test.ts` (RFC 6238 vectors, set up, login needs the code, wrong code, replay refused, lockout, recovery code once, reset by IT only, key never leaves the server). Browser: `scripts/screenshots-sec.py`, English and Arabic | No rule to require it for a group |
| Backups with a restore check | Works on Linux | `security.test.ts` backs up and restores and compares. Measured on the full sample: 5 seconds, 17.7 MB | Not run on Windows or Mac. Rows with no organisation in a fenced table are not in the backup |
| Encryption of files on disk | Not built | | Left to the operating system |

Totals after the second round: 66 automated tests on the build machine (84 after the third round, below). Clean run of the zip delivered at that point: 66 of 66 passed on 5 December 2026, from the delivered dental-hub-code.zip unzipped into an empty folder, as a normal user with the built in database (npm install, npm run build, npm run seed, npm test).
Browser regression after merging (scripts/screenshots5.py, all 14 steps): English 14 of 14, Arabic 14 of 14, no browser errors and no text without Arabic.

## Third round, 5 December 2026: what was added and how it was tested

| Item | State | Proof | Limits |
|---|---|---|---|
| Restoration design stage 3: crown shape from a tooth library, fitted to the margin line, adjustable, exported as STL, sent to the lab | Works as a rule based shape proposal | `cad3.test.ts` (6 tests: the fit on a circle and on an ellipse of known size in a tilted plane gives the right centre, axis, size and turn; warnings fire; the endpoint with permissions; the adjusted crown saved as a new design version). Browser: `scripts/check-cad3.py`, English, 7 steps: with the real outline of tooth 36 as the margin the crown lands on that tooth, largest gap 0.00085 on a margin 0.116 wide; the downloaded STL is binary, 937 triangles, at the margin, the right way up. Picture: docs/screenshots/round3/crown-proposal-adjusted-en.png | Not AI. Contacts, bite and thickness are not checked. Cheek and tongue sides are not told apart: the turn with the smaller gap is taken, and a nearly round margin gets a warning that the turn is a guess. The crown is an open outer surface cut by one flat plane. Sizes assume one atlas unit is 100 mm (Pending source). Browser check in English only |
| Lab price list per clinic | Works | `hub_lab2.test.ts`: prices per clinic and isolation, an order filled from the lab's product. Browser: `scripts/check-lab2.py`, English and Arabic | The lab's clinic dropdown merges links by clinic name |
| Lab invoice to the clinic, credit note, payment shown on the lab side | Works | `hub_lab2.test.ts`: invoice from delivered cases, no double billing (clinic totals 1,700 billed, 300 paid, 1,400 remaining before and after issue), locked after issue, credit note, payment and removed payment update the lab invoice and statement, a third party sees nothing. Browser: `scripts/check-lab2.py`, English and Arabic. Pictures: docs/screenshots/round3/lab-invoice-issued-ar.png, clinic-lab-invoice-part-paid-en.png | The clinic records the payment by hand, there is no online payment. If the lab invoices a price different from the order's bill, the clinic total moves by exactly that difference. The new invoice dialog offers every delivered, not yet invoiced case of the clinic |
| Clinic cancels a case at the lab | Works | `hub_lab2.test.ts`: cancelled before milling with the reason and leaves the board; refused from milling on with "call the lab" | None known |
| Automatic face landmarks for smile design, on our server | Works | `face.test.ts` (4 tests: a face is found on the sample portrait with pupils and mouth corners within a tolerance of positions read by a person, a blank picture gives "no face found", permissions, the 503 answer when the model is switched off). Browser: `scripts/check-face.py`, English and Arabic: points placed, confidence 97%, 2.0 to 2.8 seconds. Pictures: docs/screenshots/round3/smile-face-landmarks-en.png and -ar.png | Checked on one portrait only. Not measured on real patient photos (retractors, glasses, tilted heads). The training pictures of the weights are not published (Pending source) |

Totals after the third round: 84 automated tests on the build machine, run twice (110 after the fourth round, below). Clean run of the zip delivered at that point: 84 of 84 passed on 5 December 2026, from the delivered dental-hub-code.zip unzipped into an empty folder, as a normal user with the built in database (npm install, npm run build, npm run seed, npm test).
Browser regression after merging (scripts/screenshots5.py, all 14 steps): English 14 of 14, Arabic 14 of 14, no browser errors and no text without Arabic.


## Fourth round, 5 December 2026: what was added and how it was tested

| Item | State | Proof | Limits |
|---|---|---|---|
| CBCT segmentation by density rules, on our server: bone and dense material, overlays on the slices, 3D surfaces, STL per structure saved in the patient file | Works | `seg.test.ts` (5 tests: volumes and number of bodies on made shapes within a tolerance, upper and lower split when a gap exists, closed surfaces with a volume close to the voxel count, job states and permissions, another clinic sees nothing, the result stored as a study with STL files, the polite answer when no trained model is installed). The tests pass without the phantom folder. Browser: `scripts/check-seg.py`, English and Arabic, 7 steps. Measured: phantom 1.0 second and about 90 MB; a 400 x 400 x 300 scan 8.9 seconds and about 0.6 GB. Pictures: docs/screenshots/round4/cbct-segmentation-overlay-en.png, cbct-segmentation-surfaces-en.png | Not a trained model. Teeth are not separated one by one. The nerve canal is not found. Metal streaks count as dense material. Tried only on made shapes and a geometric phantom, never on a patient scan: on a real machine the levels may need setting by hand and roots may fall into "bone". Scans over about 50 million voxels are averaged down by 2 or 3 |
| Engine for a trained 3D network (DentalSegmentator) inside the server, with its download and export command | Written; the engine is tested with a stand in network | `seg.test.ts`: the sliding window engine against a result worked out independently, on a small network that the test writes itself | The real DentalSegmentator weights and the export step have not been run yet. Linear resizing, no mirroring, one fold. Slice direction against the training data unverified. Time per scan on a processor: Pending source |
| Patient portal login: activation code on a slip, mobile number and password, lockout, separate sessions, shared numbers, my account, staff side | Works | `portal.test.ts` (13 tests: right code, five wrong codes kill it, expired, used twice, login, the same answer for an unknown number, lockout and its end, session expiry by idle and by age, log out everywhere, change password, staff endpoints refuse a portal session, clinic A reads nothing of clinic B or of another patient, two patients on one number, disable, audit lines without secrets, the old link still works). Browser: `scripts/check-portal.py`, English and Arabic, 9 steps. Pictures: docs/screenshots/round4/portal-activation-slip-ar.png, portal-after-login-en.png | No online payment. No second login step. Forgotten password goes through the clinic. Common password list of 50 only; minimum 10 characters (OWASP advises 15 without a second step: Pending source for the owner's decision). The limit per address is kept in the server's memory. To run the browser check twice in a row the server needs `DH_PORTAL_TRIES=1000` |
| Messages sent from the system: outbox, email through the clinic's mailbox, WhatsApp Cloud API (off by default), rules, settings, outbox screen | Works against stand in servers | `messaging.test.ts` (8 tests with a local stand in mail server and a local stand in Cloud API server, no outside network: real headers and body with an Arabic subject, unsubscribe link on campaigns only, text inside the 24 hour window and template outside it, an error answer becomes failed with the reason, webhook with a right and a wrong signature, STOP opts out, retry and never twice, daily limit, quiet hours, no_marketing, secrets never returned and stored encrypted, permissions, another clinic sees nothing, audit lines). Browser: `scripts/check-msg.py`, English and Arabic, 5 steps. Pictures: docs/screenshots/round4/messaging-settings-ar.png, messaging-outbox-en.png | Real delivery through a real mail provider (including TLS) and through Meta has NOT been tried: no account or credentials exist in the workspace. WhatsApp costs money per message at Meta and is off; the Egypt rates are Pending source. No sending on a timer. No inbox screen. Email bounces are not read back. Leads keep the manual button |

Totals after the fourth round: 110 automated tests on the build machine, run twice (154 after the fifth round, below). Clean run of the zip delivered at that point: 110 of 110 passed on 5 December 2026, from the delivered dental-hub-code.zip unzipped into an empty folder, as a normal user with the built in database (npm install, npm run build, npm run seed, npm test).
Browser regression after merging (scripts/screenshots5.py, all 14 steps): English 14 of 14, Arabic 14 of 14, no browser errors and no text without Arabic.


## Fifth round, 5 December 2026: what was added and how it was tested

| Item | State | Proof | Limits |
|---|---|---|---|
| Speech to text on our server for "Dictate a note" (Whisper, own engine on onnxruntime-node) | Works; run with real weights in English | `stt.test.ts` (6 tests without a model: the sound path with resampling, windows and limits, bad input refused, permissions, the 503 answer, the decoding loop on a stand in network that the test writes itself; plus 1 test that exists only where a model is installed: the public domain Kennedy recording, 0 word errors of 22 with Whisper small, 155 of 155 on the build machine). `scripts/speech-proof.mjs`. Browser: `scripts/check-stt.py`, English and Arabic, with a pretend microphone that plays the recording, with the model and with the model switched off. Picture: docs/screenshots/round5/dictation-text-from-server-en.png | Arabic NOT tried (Pending source for Egyptian Arabic quality). No real microphone in a room, no dental dictation. Not a medical device; it mishears names, numbers and dental words. The proof weights came from copies on npm, checksums in the manifest; the usual download path has not been run yet. About 22 to 40 seconds per minute of speech with small on 2 shared cores |
| Two factor required for a group | Works | `security2.test.ts` (7 tests: the limited session reaches only the allowed addresses, set up lifts the limit, grace days, sessions that existed before, cannot switch off, IT reset, the guard for the person switching the rule on, another clinic unaffected, audit). Browser: `scripts/check-sec2.py` part A, English and Arabic. Picture: two-factor-forced-set-up-en.png | No single switch for the whole clinic. A limited session cannot change clinic |
| Portal: forgotten password by email, activation code by email, optional second step | Works against a stand in mail server | `portal2.test.ts` (7 tests: the email really arrives with the code, wrong, expired and reused codes, the daily limit, the same answer for unknown numbers, an opted out patient gets nothing, the route is hidden when the channel is off, second step on and off, all sessions end after a reset). Browser: `check-sec2.py` part B. Picture: portal-forgot-password-en.png | Needs the clinic's email channel and an email address on the patient's file. Real delivery through a real provider not tried |
| Automatic messages on a timer, six rules, each off by default | Works against a stand in mail server | `automsg.test.ts` (12 tests with a movable clock: once only, safe across restarts and late starts, moved and cancelled appointments, night hours, opt out, no address, off by default, the preview equals what is sent). Browser: `scripts/check-auto.py`, English and Arabic. Picture: auto-messages-dry-run-en.png | A patient with no address when a reminder was due is not reminded later for that time. Best timing: Pending source. WhatsApp cannot be chosen while its channel is off, and it is off |
| Inbox for email replies and reading of delivery failures | Works against a stand in mailbox server | `inbox.test.ts` (4 tests: the real client code reads a stand in IMAP server written for the tests, matching by reply headers and by address, unknown mail linked by staff, failure reports in four shapes mark the message failed and flag the address, a delay report only adds a note, permissions and the wall between clinics). Browser: `check-auto.py`. Picture: inbox-conversation-en.png | The stand in mailbox has no TLS and one folder. A real mailbox, real providers, real failure reports and large mailboxes not tried. Attachments are listed, not downloaded. OAuth login to a mailbox is not supported |
| Lab: cancellation at any stage by a request the lab answers; photos before shipping | Works | `hub_lab3.test.ts` (8 tests: before milling as before, request from milling on, accept with each of the three charges and what the next invoice bills, refuse, withdraw, delivered refused, one open request per case, the walls, audit on both sides, photos added, limited, checked by content, seen by the clinic, removed, kept after delivery, required before shipping). Browser: `scripts/check-lab3.py`, English and Arabic, 12 steps; `check-lab2.py` updated. Pictures: lab-cancel-request-answer-en.png, lab-photos-on-clinic-order-en.png | A delivered case cannot be cancelled (remake or credit note). No courier tracking |

Totals after the fifth round: 154 automated tests on the build machine (155 with the speech model installed; 216 after the sixth round, below). Clean run of the zip delivered at that point: 154 of 154 passed on 5 December 2026, from the delivered dental-hub-code.zip unzipped into an empty folder, as a normal user with the built in database (npm install, npm run build, npm run seed, npm test).
Browser regression after merging (scripts/screenshots5.py, all 14 steps): English 14 of 14, Arabic 14 of 14, no browser errors and no text without Arabic.


## Sixth round, 5 December 2026: what was added and how it was tested

| Item | State | Proof | Limits |
|---|---|---|---|
| Owner's Windows fixes kept: runtime packages, start() in main.js used by launcher.js, PostgreSQL's own words in the start error | Kept exactly as in his repository | `packaging.test.ts` (3 tests; each was broken on purpose and failed for the right reason, then restored). A production style start: build, `npm prune --omit=dev`, `node launcher.js` with the built in database as a normal user: health 17 of 17 migrations at the time, sample login 201, clean stop with no "Cannot find module" and no database lock left. Repeated on the delivered zip (below) | Proven on Windows by the owner's own GitHub Actions run of his portable build |
| Radiology centre as its own organisation | Works | `hub_rad.test.ts` (7 tests: link by code, what crosses field by field, live state, delivery copies once, corrected report as a new version, clinic pays without double billing, patient pays, cancel rules, the walls, audit on both sides, unlink). Browser: `scripts/check-rad.py`, English and Arabic | No cancellation request after the patient arrived. No credit note for a statement. Pictures added after the first delivery are not sent |
| Dental faculty as its own organisation | Works | `hub_fac.test.ts` (5 tests: the walls between student, supervisor, department and dean, step sign off with real logins, distribution order, attendance, reports, research export without identifying fields, the clinic link). Browser: `scripts/check-fac.py`, English and Arabic, the supervisor on a phone sized window | Materials are a plain record, not stock. No portal, CRM or lab orders for the faculty |
| Menus and server addresses by organisation type; link tables behind the wall | Works | `orgtypes.test.ts` (3 tests: every route called as every wrong type answers wrong_organisation_type, and the right type gets through; a route without a decision fails the test). `linkwall.test.ts` (5 tests: a third organisation sees nothing in the six tables, each party sees its own links, codes are invisible to others, the lookup finds an exact code only and cannot list). Browser: `scripts/check-orgtypes.py`, the menu of each of the five organisations, English and Arabic | The application role also owns the tables, so the lookup function is held to one code by a rule, not by extra rights (docs/ORG-TYPES.md). Seven global tables stay outside the wall, with reasons |
| Windows and Linux install, start up service, update, uninstall | Linux logic run; Windows written | `install.test.ts` (8 tests). `scripts/check-install.sh`: a real install, start, health, sample login, clean stop, power cut, update, rollback and uninstall on Linux, as a normal user, with the times in docs/STATUS.md | Not run on Windows by us; the workflow `.github/workflows/windows-install.yml` is the proof to run. systemd unit verified with systemd-analyze, not started by systemd here |
| CBCT implant planning | Works on the phantom | `implant3d.test.ts` (6 tests: distances against hand worked cases and a point count, margins, the grey value profile on a made volume, bad input, permissions, the wall, saved as a design version). Browser: `scripts/check-implant3d.py`, English and Arabic, 12 steps | Phantom and made volumes only. No panoramic curve, no bone thickness, no surgical guide |
| Full Arabic review | Done | `arabic.test.ts` (2 tests) runs `scripts/check-arabic.mjs`: 0 texts without Arabic, 0 English texts shown without a translation helper, 0 server sentences without Arabic, 0 long dashes. 14 browser scripts in Arabic with no text without Arabic | 115 keys defined twice with different Arabic: listed (`--dup`), not merged. Sample names stay as entered |
| Attachments of incoming mail | Works against a stand in mailbox | `attach.test.ts` (5 tests: one part fetched on demand by the real client code, type by content, refused types, size limits, Arabic file names per RFC 2231, a deleted message, saved to the patient file, audit, the wall) | No virus scanner. HEIC, TIFF, DICOM and Office files are downloaded only. Real providers not tried |
| Addresses to fix after a delivery failure | Works | `bounce2.test.ts` (3 tests: the list, correct with the careful resend rules, confirm, no email, delays, the badge) | "3 failures over 3 days" read as 3 delay reports in 3 days |
| One two factor switch per organisation | Works | `security3.test.ts` (4 tests: grace days, a member of no group is limited, the earliest deadline wins, the guard, another organisation unaffected, audit) | Off for every sample organisation |
| Arabic dictation on the owner's recording; corrected words shown; the model's own text kept | Works with Whisper small | `stt_ar.test.ts` (7 tests without a model: normalisation, scoring, spoken numbers to FDI numbers, the correction and its threshold, hints reach the engine), `stt_sizes.test.ts` (3 tests: tokenizer.json read like the older files, a folder with only tokenizer.json is complete, medium and large-v3-turbo in the manifest with no made up checksum), the saved original text in `ai.test.ts`. `scripts/speech-eval.mjs` and `scripts/check-stt-ar.py` on the owner's recording (numbers in docs/DICTATION.md and STATUS item 9) | One speaker, one recording. Medium and large-v3-turbo not downloadable or measured here (Pending source) |

Totals after the sixth round: 216 automated tests on the build machine, run three times (217 with the speech model installed; 242 after the seventh round, below). Clean run of the zip delivered at that point: 216 of 216 passed on 5 December 2026, from the delivered dental-hub-code.zip unzipped into an empty folder, as a normal user with the built in database (npm install, npm run build, npm run seed, npm test).
Browser regression after merging (scripts/screenshots5.py, all 14 steps): English 14 of 14, Arabic 14 of 14, no browser errors and no text without Arabic.


## Seventh round, 5 December 2026: what was added and how it was tested

| Item | State | Proof | Limits |
|---|---|---|---|
| Lab deliveries and pickups: drivers, courier companies, shipments, the driver's one day link, proof of delivery by QR, disagreement warning, on time numbers | Works | `hub_lab4.test.ts` (6 tests: shipment states and case stages, the driver link reaches only its run and dies after the day, receipt by QR through the receive path with one bill, the disagreement warning, pickups, the walls with no patient names on the driver page, audit on both sides, numbers). Browser: `scripts/check-lab4.py`, English and Arabic, 11 steps | No courier company is called: its tracking is a link to its own page |
| Radiology centre: cancellation request after arrival; credit notes on statements | Works | `hub_rad2.test.ts` (3 tests with the clinic's totals before and after each step). Browser: `scripts/check-rad2.py` and `check-rad.py`, English and Arabic | The credit is held per clinic against the centre, not per link card. Money already paid is not returned through the system |
| Faculty: patient portal, CRM, lab orders to a linked lab with the supervisor's approval | Works | `hub_fac2.test.ts` (5 tests: each module open to the faculty and closed to a lab and a centre, the student walls, the approval, the portal login of a faculty patient, a campaign that respects opt outs, the walls with the lab and a third organisation, audit). Browser: `scripts/check-fac2.py`, English and Arabic; `check-fac.py` and `check-orgtypes.py` still pass | No insurance claims for the faculty |
| First run set up, more organisations from the command line | Works | `setup.test.ts` (5 tests on an empty schema made and dropped by the test: the set up screen state, the one time code rule, default groups and lists, set up cannot run twice, org:create). Browser: `scripts/check-live.py` | The one time code from another computer was tested only on a machine whose address is not localhost |
| Import of patients, prices, staff and future appointments from CSV and Excel; undo; go live page | Works | `import.test.ts` (7 tests). Browser: `scripts/check-live.py`, 7 steps in Arabic and English | Not tried on a real export of Dentolize (Pending source). The logo line of the go live page is a note: there is no logo upload yet |

Totals after this round: 242 automated tests on the build machine, run twice on a database built from nothing (243 with the speech model installed). Clean run of the delivered zip: 242 of 242 passed on 5 December 2026, from the delivered dental-hub-code.zip unzipped into an empty folder, as a normal user with the built in database (npm install, npm run build, npm run seed, npm test).
Browser regression after merging (scripts/screenshots5.py, all 14 steps): English 14 of 14, Arabic 14 of 14, no browser errors and no text without Arabic.

## Eighth round, 5 December 2026: what was added and how it was tested

| Item | State | Proof | Limits |
|---|---|---|---|
| Import of the real Dentolize patient export: column preset, `+20_` phones, joined names, family numbers, warnings instead of lost rows, last appointment import | Works | `import_dentolize.test.ts` (3 tests on invented patients with the real export's 73 headings) and `import.test.ts` (7). Dry run of the owner's real file in a throwaway schema, dropped afterwards: patients 565 added, 1 duplicate, 42 with a warning; appointments 69 added, 461 canceled, missed or done, 4 waiting list, 25 with none, 7 already past | Price lists, procedures and staff from Dentolize: Pending source (only the patient export was seen) |
| CBCT: panoramic curve and cross sections, bone thickness cheek and tongue side, automatic canal search | Works on made volumes | `cbct2.test.ts` (8 tests). `scripts/measure-cbct2.mjs` on made jaws: canal path 0.10 to 0.16 mm mean error (0.32 mm in the hardest case, 0.67 mm worst), thickness within 0.13 mm (0.25 mm voxels) and 0.28 mm (0.5 mm voxels). Browser: `scripts/check-cbct2.py`, English and Arabic, also checks that the limits sit beside the numbers | Never tried on a patient scan. The canal width reads about 0.3 mm wide. The 1.5 mm cheek warning is Pending source |
| Restoration: contacts, bite, room for the material, undercuts | Works by rules | `cad4.test.ts` (5 tests on meshes with hand worked numbers). Browser: `scripts/check-cad4.py` (7 steps) and `check-cad3.py`, English and Arabic | Checks only, no correction. The bite needs the opposing scan already in its bite position. Limits other than zirconia and lithium disilicate are Pending source |
| Smile landmarks: accuracy on 25 real portraits and synthetic copies; straightened retry | Measured | `face2.test.ts` (9 tests). `scripts/face-eval.mjs`, numbers per condition in docs/SMILE-LANDMARKS.md. Browser: `scripts/check-face2.py`, English and Arabic | Real retractor photos, real patient photos and Egyptian patients are not measured |
| Phase 0 decisions; installed window | Done | docs/DECISIONS.md. Chromium: no installability errors for `manifest.webmanifest`, served as `application/manifest+json` | Install from the browser needs https or localhost; other clinic computers use Chrome's "Create shortcut, open as window" |

Totals after this round: 266 automated tests, 267 on the build machine where a speech model is installed, run twice on a database built from nothing.
Browser regression after merging (scripts/screenshots5.py, all 14 steps): English 14 of 14, Arabic 14 of 14, no browser errors and no text without Arabic. Also passed: check-cbct2, check-cad4, check-face2, check-day (English and Arabic), check-cad3, check-face, check-implant3d, check-orgtypes.
Clean run of the delivered zip: 266 of 266 passed on 5 December 2026, from dental-hub-code.zip unzipped into an empty folder, as a normal user with the built in database (npm install, npm run build, npm run seed, npm test).

## Demo round, 5 December 2026: what was added and how it was tested

| Item | State | Proof | Limits |
|---|---|---|---|
| Demo tour: Tour button and step bar through seven screens on one sample patient | Works | `tour.test.ts` (3 tests: one tour patient, every record of the steps belongs to it and to the clinic, server-measured results stored, the portal login works with the password shown, another clinic gets 404, a lab gets 403 wrong_organisation_type, booking today's visit twice keeps one). Browser: `scripts/check-tour.py`, English and Arabic, 7 of 7 steps | The CBCT, the face photo and the 3D scan are sample files, not this patient, and say so on screen. The atlas tooth is not prepared, so the crown check reports it coming through the crown |
| Speed on 2 cores | Measured | `scripts/measure-speed.py`, table in docs/SPEED.md | Face points of a tilted photo about 4 s; dictation 6.75 s for 11 s of speech |
| Clean Windows | Not run here | | This machine is Linux; the owner's laptop was not connected |

Totals after this round: 269 automated tests, 270 on the build machine where a speech model is installed, run twice on a database built from nothing. Browser regression after merging: screenshots5.py 14 of 14 in English and 14 of 14 in Arabic, check-tour.py 7 of 7 in both languages, no browser errors and no text without Arabic.
Clean run of the delivered zip: 269 of 269 passed on 5 December 2026, from dental-hub-code.zip unzipped into an empty folder, as a normal user with the built in database (npm install, npm run build, npm run seed, npm test). Then, with the development packages removed (npm prune --omit=dev) and a new empty data folder, `node launcher.js` with DH_SEED_ON_EMPTY=1 loaded the sample data on first start, a login answered 201 and /api/tour answered 200 with the tour patient; the server stopped cleanly on SIGTERM.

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
10. Model confidence thresholds: 0.35 for the owner's chosen model (its card gives the best mean F1 at 0.348), 0.25 for `pano-findings`. Both are set in `server/models/manifest.json`.
11. The class order of the owner's chosen model is taken from the list on its card (0 to 8). The fetch script rereads the names from the weights at conversion and rewrites the entry if the order differs.
12. The rule engine stays in the browser because it is our own small code and needs no model; trained models run on the server.

## Pending source

1. The Tax Authority e-invoice JSON layout used here, who must issue an e-invoice or an e-receipt, and whether dental services carry VAT. To be checked against the current Tax Authority SDK and rules.
2. The bone loss stage thresholds and the Steiner norms above: to be confirmed against a named reference before they are shown to patients.
3. Whether any module needs registration with the Egyptian Drug Authority, and the current state of the Personal Data Protection Law rules for links that carry patient data.
4. How each browser handles the audio of its speech recognition. The warning on screen states the Chrome behaviour.
5. The licence of the panoramic sample pictures, already marked in `SOURCES.md`.
6. The licence of the OralXrays-9 training pictures (the model card states none; the owner states non commercial), and the licences of OralSeg, GEPAR3D, ToothXpert and PXseg as stated by the owner. See `docs/AI-LICENSING.md`.
7. The owner's chosen model on a real run: its class order, its time at 1280 px on a clinic computer, and its results on the sample pictures. Not run by us.
8. `scripts/segment_service.py`: its nnU-Net dataset number and label numbers were written from memory and the script was never run.
9. Whether AGPL 3.0 on model weights stays without consequence for internal use if the software is ever given to another organisation. We are not lawyers.

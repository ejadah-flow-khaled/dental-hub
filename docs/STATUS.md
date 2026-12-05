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

48 automated tests pass. From a clean unzip of the delivered zip on an empty database: 48 of 48 passed on 5 December 2026: the delivered dental-hub-code.zip unzipped into an empty folder, run as a normal user with the built in database created as UTF8 (npm install, npm run build, npm run seed, npm test). The screens of the 11 clinic modules were opened in English and Arabic by a test browser with no errors (docs/screenshots). The main action of every module from 12 to 27 is carried out by `scripts/screenshots5.py`: English 14 of 14 steps pass; Arabic: 14 of 14 steps pass, and no screen text is left without Arabic.

Analysis of radiographs runs on the server (onnxruntime-node, on the processor). The owner's chosen model (EuricoGVP/YOLO26_Dental_Detection, 9 classes, AGPL 3.0) installs with `node scripts/fetch-models.mjs`; it is not installed on the build machine and was never run by us. A second model (6 classes) was installed and run there: the proof from the app is in docs/VERIFICATION.md section 5. Models are for internal use only: docs/AI-LICENSING.md.

The built in database is now created with UTF8 text (a bug found by the owner: it was SQL_ASCII and cut Arabic names by bytes).

No paid service, paid API or paid library is used anywhere. Every library in the repository is free open source with a permissive licence; the downloadable AI models carry AGPL 3.0 or non commercial terms and are for internal use only. The DICOM reader, image viewer and charts are our own code. Teeth in the tooth chart and gum chart are rendered from a real 3D anatomy atlas, and the sample radiographs are real and licensed: see SOURCES.md.

## Not built

The full list, module by module, is in docs/VERIFICATION.md. The largest items:

1. Tooth numbering. Automatic bone loss or lesion detection beyond what an installed model gives (bone level is measured by the dentist).
2. CBCT: the slice viewer exists (tested on a test phantom), but segmentation is not running (the optional engine is not installed and its wrapper is untested), and there is no 3D volume view, no virtual patient and no implant planning on CBCT.
3. No automatic face landmarks for smile design. Cephalometric tracing is clicked by the dentist, Steiner only, no superimposition.
4. Restoration design stops at stage 1 (margin line and prescription). Stages 2 and 3 are not built.
5. A lab, a faculty and a radiology centre run as screens inside one organisation. A separate lab organisation linked to clinics is not built.
6. Patient portal has no login and no online payment.
7. The tax e-invoice document is prepared, not signed and not sent.
8. No WhatsApp Business API, no inbox, no email. Messages are sent by a person.
9. Dictation uses the browser's speech recognition; there is no offline speech recognition.
10. Two factor login, encryption of files on disk, automatic backups.
11. Windows and Mac installers (the recipe is ready, it was never built here).

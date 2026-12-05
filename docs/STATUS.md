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
| 8 to 16 | Modules 12 to 27: first working versions (viewer tools, review of findings, reports, treatment plans, design studio, cases, lab production, faculty, radiology centre, patient portal, tax document, claims, campaigns, dictated notes) | Server tested. Screens type checked, browser run PENDING | docs/VERIFICATION.md section 4 |
| Desktop | Tauri shell and installer recipe | Written, not built here | docs/DESKTOP.md |

All 11 menu modules work with fake sample data: Dashboard, Calendar, Patients, Lab Orders, CRM, Finances, Inventory, Associates, Settings, Logs, Analytics.

47 automated tests pass. The screens of the 11 clinic modules were opened in English and Arabic by a test browser with no errors (docs/screenshots). The screens of modules 12 to 27 were built in the last round and their browser run is PENDING.

No paid service, paid API or paid library is used anywhere. Every library is free open source. The DICOM reader, image viewer and charts are our own code. Teeth in the tooth chart and gum chart are rendered from a real 3D anatomy atlas, and the sample radiographs are real and licensed: see SOURCES.md.

## Not built

The full list, module by module, is in docs/VERIFICATION.md. The largest items:

1. No trained AI model reads X-rays. None with an Apache 2.0 or MIT licence was found. Detection is rule based (dense material only) plus tools the dentist uses by hand.
2. Nothing works on CBCT: no slice viewer, no segmentation, no virtual patient, no implant planning in 3D.
3. No automatic landmarks for smile design or cephalometric tracing. The dentist clicks them.
4. Restoration design stops at stage 1 (margin line and prescription).
5. A lab, a faculty and a radiology centre run as screens inside one organisation. The link between separate organisations is not built.
6. Patient portal has no login and no online payment.
7. The tax e-invoice document is prepared, not signed and not sent.
8. No WhatsApp Business API, no inbox, no email. Messages are sent by a person.
9. Two factor login, encryption of files on disk, automatic backups.
10. Windows and Mac installers (the recipe is ready, it was never built here).

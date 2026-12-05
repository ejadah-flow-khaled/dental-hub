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
| Desktop | Tauri shell and installer recipe | Written, not built here | docs/DESKTOP.md |

All 11 menu modules work with fake sample data: Dashboard, Calendar, Patients, Lab Orders, CRM, Finances, Inventory, Associates, Settings, Logs, Analytics.

36 automated tests pass. Every screen was opened in English and Arabic by a test browser with no errors (docs/screenshots).

No paid service, paid API or paid library is used anywhere. Every library is free open source. The DICOM reader, image viewer and charts are our own code. Teeth in the tooth chart and gum chart are rendered from a real 3D anatomy atlas, and the sample radiographs are real and licensed: see SOURCES.md.

## Not built

1. Modules 12 to 27 of the wider hub (AI reading of X-rays, 3D planning, design tools, faculty and radiology centre flows). The patient, case and study records they need are in place.
2. 3D viewing of CBCT volumes.
3. Automatic bulk WhatsApp sending (needs the paid API).
4. E-receipt connection to the tax authority.
5. Windows and Mac installers (the recipe is ready, it runs on GitHub).

# Phase 1 report

## What was built, in plain language

- **Login** with a 12 hour session kept in a cookie the page's scripts cannot read.
- **Organisations and branches.** One person can belong to several organisations. Each membership names its branches and its permission groups.
- **The organisation wall.** The database itself refuses to show one organisation's rows to another (row level security). The server program checks again.
- **Permission groups.** 22 permissions so far, in 6 ready groups: IT, Branch Manager, CRM Specialist, Accountant, Doctor, Viewer. Later modules add their own permissions.
- **Patients.** A two layer identity (the person, and the patient file inside one organisation). List with search by Arabic or English name, phone or file number, date range, 7 filters, sortable columns, column chooser, 15 rows per page, export to a spreadsheet file, and totals.
- **Duplicate warning.** A new patient with the same phone, the same national ID or a very similar name and birth date shows the likely matches first. Staff decide. Nothing links on its own.
- **Patient file** with the Profile tab. The other 11 tabs are visible and marked with the phase that fills them.
- **Clinical entry rule.** The file shows whether clinical entry is open (an appointment that is Checked In or In Progress today) or locked.
- **Calendar.** Day view with one column per room and half hour rows, drag to move, room clash refused, week, month and list views, filters by patient, room and doctor, 10 statuses with a history of every status change.
- **Dashboard tab 1.** The day's appointments with status filters, "show overdue", medical alert and unpaid balance marks, and the day's invoices with total, paid, remaining and a paid percentage ring.
- **Logs.** Every view of a patient file and every change is written to a log that cannot be edited. Deleted patients, appointments and groups go to a deleted records log, and patients can be restored from it.
- **Arabic.** Every screen works in Arabic with the layout mirrored. Numbers, phones and times stay left to right.
- **WhatsApp and SMS without a paid service.** The patient file opens WhatsApp or the SMS app with the patient's number.
- **Single computer mode.** The server starts its own database. Only Node.js has to be installed.

## Test checklist you can run yourself

1. Log in as `it@smilepoint.test`. The dashboard shows today's appointments on one side and today's invoices on the other.
2. Press a status chip, for example "Confirmed". Only confirmed appointments stay.
3. Tick "Show overdue". Past appointments still open appear in a red band.
4. Press the language button. The whole screen mirrors, and names of doctors, rooms and visit types turn Arabic.
5. Open Calendar. Drag an appointment to an empty slot in another room. It moves. Drag it onto a taken slot. A message refuses it.
6. Click an empty slot, search a patient by part of the name, save. The new block appears.
7. Open Patients. Type سارة in the search box. Results arrive in under a second.
8. Press "Show analytics". Totals for all 16,000 patients appear.
9. Press "Columns" and hide a column. Reload the page. The column stays hidden.
10. Press "Export". A file opens in Excel with Arabic names shown correctly.
11. Press "New patient", type a phone number that an existing patient has. The duplicate warning appears.
12. Open any patient, press Edit, change the notes, save. Open Logs: your view and your edit are both there.
13. Delete that patient. Open Logs, Deleted records, press Restore. The patient is back.
14. Log out. Log in as `reception@smilepoint.test`. The branch list shows one branch, patient balances are hidden, and Settings shows no user management.
15. Log in as `viewer@smilepoint.test`. There is no "New patient" button.
16. Log in as `it@deltadental.test`. This second organisation sees 60 patients and none of the 16,000.

## Automated test results

9 of 9 checks pass. Measured answer times on the build machine with 16,000 patients and 32,000 invoices, in milliseconds: patient file 5, patient list with totals 44, Arabic name search 57, sort by balance 43, last page 51, dashboard 60, one week of calendar 26. The target was under 2,000.

## Assumptions

1. Session length is 12 hours. Two factor login arrives with security hardening in Phase 16.
2. File numbers count up per organisation, starting at 1.
3. Phone numbers must start with + and the country code.
4. The working day on the calendar runs from 08:00 to 22:00.
5. A room cannot hold two appointments at one time unless the user confirms the overlap. Canceled, No Show, Note and Waiting List entries do not block a room.
6. The national ID is stored as a one way fingerprint for matching plus an encrypted copy. The screen never shows it back.
7. Quick add offers New patient and New appointment. Tasks, alerts and the attendance clock are in the top bar but switched off until their phases.
8. The export file is CSV, which Excel opens directly.
9. The fake data pretends the time is 13:00 when it is loaded outside working hours, so today's appointments show a mix of statuses.
10. The server framework is NestJS and the screens are React, as in the approved plan. The database driver is plain SQL, with no extra data layer, for speed.

## Pending source

1. Speed on a real clinic computer (Core i5, 8 GB). The numbers above come from the build machine.
2. The desktop installer. It needs a Windows build machine. The build recipe arrives with the desktop shell step.
3. The bundled database on Windows. It was tested on Linux only. The same package ships a Windows build.

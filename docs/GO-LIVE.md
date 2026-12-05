# Going live

This page is for the person who installs Dental Hub for a real clinic, lab, radiology centre or faculty. It covers three things:

1. The first run set up: making your own organisation on an empty server.
2. Importing your existing lists from a file: patients, procedures and prices, staff, future appointments.
3. The go live list in Settings: what to finish before the first real day.

All names and numbers in the examples are invented.

## 1. First run set up

When the database has no organisation at all, Dental Hub does not open its normal pages. Every page shows the set up screen instead, and the server answers every address except the set up and health addresses with code 503 and the sentence "This server is not set up yet."

Installs that load the sample data (`DH_SEED_ON_EMPTY=1`) never show this screen, because the sample organisations are made on the first start.

### Who can fill it in

- On the server computer itself (the browser opens `http://localhost:4300`), the screen opens without any code.
- From another computer, the screen also asks for a one time set up code. The server prints this code in its log when it starts on an empty database, for example `3H7Y-SNDP`. Letters and spacing are not case sensitive. The code changes at every start, unless `DH_SETUP_CODE` is set on the server.
- Once one organisation exists, the screen and its address are closed for good. A second attempt gets "This server is already set up".

### What the screen asks

- Kind of organisation: a clinic, a clinic chain, a dental lab, a radiology centre or a dental faculty. The kind decides which pages the organisation gets (see ORG-TYPES.md).
- Names in English and Arabic, currency (three letters, `EGP` by default) and time zone (`Africa/Cairo` by default).
- The first branch: name, code (up to 6 letters, made from the name when left empty), address and phone.
- The first IT user: name, email and password (at least 8 characters with a letter and a digit, the same rule as My account).
- Two factor login for that user right after (recommended, on by default). When chosen, the screen goes straight to My account to set it up.
- For clinics, chains and faculties: whether to start with the standard list of procedures. The prices start at 0 for the clinic to fill in.

### What it makes

In one step, so either all of it is made or none of it:

- the organisation and its first branch;
- the default permission groups of that kind of organisation (the same groups the sample organisations start with);
- the first IT user, in the IT group, logged in at once;
- expense categories and three money boxes (cash, bank, wallet) with an opening balance of 0;
- for every kind except a lab: visit types and message templates;
- for clinics, chains and faculties: the tooth conditions, a default price list called "Standard" and, when chosen, the standard procedures at price 0.

No patient, invoice or other sample record is made. The set up is written to the audit log without the password.

### More organisations on one server

A group that runs several organisations on one server adds the others from the Dental Hub folder:

```
npm run org:list
npm run org:create
npm run org:create -- new-org.json
```

`org:create` asks the same questions in the terminal, or reads them from a JSON file with the same fields as the set up screen:

```json
{ "type": "dental_lab", "name": "Example Dental Lab", "name_ar": "معمل تجربة", "currency": "EGP", "timezone": "Africa/Cairo",
  "branch": { "name": "Main", "code": "MAIN" },
  "admin": { "name": "Lab IT", "email": "it@example-lab.test", "password": "Change2027x" } }
```

## 2. Importing from a file

Settings, tab Import. Open to anyone whose permission group has "Import patients, prices, staff and appointments from a file" (IT has it; the migration gave it to every group that can manage users). Undoing an import needs the right to manage permission groups, which IT has.

### Kinds of import

| Kind | Open to | Needed columns | What makes a row "already there" |
|---|---|---|---|
| Patients | clinics, chains, faculties, radiology centres | name | the same file number or the same mobile |
| Procedures and prices | clinics, chains, faculties | procedure, price | the same code or the same name |
| Staff | every kind | name, email, permission group | the person is already a user of the organisation |
| Future appointments | clinics, chains, faculties, radiology centres | date, time, and a patient file number or mobile | the same patient at the same time |

A lab gets only the staff import.

### Files

- Excel `.xlsx` or CSV. CSV may use commas, semicolons or tabs, with or without a byte order mark. The first row holds the headings.
- At most 50,000 rows and 30 MB per file. A bigger file is refused with "Split it into smaller files".
- Templates for each kind download from the same tab, as CSV or Excel, with English or Arabic headings. The CSV templates carry a byte order mark so Excel shows Arabic correctly.
- Headings do not have to match the template. The screen guesses which column is which from common English and Arabic headings (for example "Mobile", "الموبايل", "رقم الملف") and the person can change every choice before checking.

### How values are read

- Mobiles: an Egyptian number written locally (`0100 123 4567`, `01001234567`) is stored as `+201001234567`. Numbers that start with `00` or `+` keep their country code. Arabic digits are read as digits.
- Dates: `17/05/1990` (day first), `1990-05-17`, two digit years, and Excel dates.
- Times: `21:05`, `9:30 am`, `6:00 م`, `12:15 ص`, and Excel times.
- Gender: male or female in English or Arabic (male, m, female, f, ذكر, انثى and similar).
- Prices: digits with or without thousands separators.
- Procedure categories must be one of the list in Settings, Procedures and prices. With no category column, new procedures go under Restoration.
- Appointments: only times still in the future count. The patient is found by file number, then by mobile. The doctor, room and visit type are found by their English or Arabic names when given. With no length, the visit type's length is used, otherwise 30 minutes.

### The steps

1. Choose the kind and the file. The screen shows the headings, the first rows and the guessed columns.
2. Choose what happens to rows that are already there: skip them, or update them with the values in the file.
3. Check the file. This is a dry run: nothing is saved. The screen shows how many rows would be added, updated or skipped, and every row with an error, with its row number and the reason, in English or Arabic.
4. Import. The same check runs again and the import is saved in one step. Rows with errors are left out; correct them in the file and import it again with "Skip" chosen to add only them.
5. Staff imports show a temporary password for each new user, only this once. Each person changes it in My account.

Every import is written to the audit log with its counts, without the data of the rows.

### Undo

Each import is listed under Earlier imports. IT can undo one within 7 days. The undo removes the records it added and puts back the values it updated. It is refused when any of those records was used or changed since the import (an appointment, invoice or plan for an imported patient, a later edit, an appointment that moved on from open, or a new user who already did something). In that case the screen says so and the records are corrected one by one.

### Moving from Dentolize

The format below comes from a real Dentolize patient export (Patients, 566 rows, 73 columns, CSV in UTF-8, comma separated) that the owner sent on 5 December 2026. Only the headings were kept in the repository; the file itself and its patients are not in the repository or in any zip, and the tests run on invented patients with the same 73 headings.

When the Import tab reads a file that carries the Dentolize headings (`Phone Number Valid`, `Last Appointment Status`, `Price List Group`, `Remaining Pulses / Sessions`), it says "Dentolize export recognised" and maps the columns itself:

| Dentolize column | Dental Hub |
|---|---|
| `ID` | file number (the mostly empty `Patient ID` column is not used) |
| `First Name` + `Last Name` | name, joined |
| `Phone Number`, `Secondary Number` | mobile and second phone. Dentolize writes `+20_1xxxxxxxxx`; the underscore and an extra 0 after 20 are removed |
| `Email`, `Gender`, `Date of Birth`, `Address`, `Branch`, `Referral`, `Insurance Company` | the same fields. Dates are read day first (dd/mm/yyyy) |
| `Details` | notes |
| `Title`, `Nationality` and `Country` (when not Egypt), `Referral Details`, `patientTags`, `Doctor`, `Created`, `Remaining` | lines added to the notes, so nothing is lost. A remaining balance is written as a note, not as an invoice |
| `National ID` | never imported |

Rules that come from the real file:

- Families share one mobile number (30 rows in the real file). The same mobile with a different name is a new patient with a warning, not a duplicate. The same file number, or the same name with the same mobile, on two rows is a duplicate (1 row in the real file).
- A broken mobile number, second phone, email, birth date (for example a year before 1900) or gender does not lose the patient: the row is added without that field, the old value is written in the notes, and the row is listed with an amber "!" so the team can fix it later.
- A branch name in the file must match a branch here by name (`Sheraton Branch`, `Zayed - Branch`) or the row is refused with the reason. Name the branches here the same way, or rename them after the import.
- Importing the same file again adds nobody twice: a patient is found again by file number, or by mobile and name together, never by mobile alone.

Appointments: the patient export carries each patient's last appointment only. Import the same file a second time with the kind Appointments, after the patients. Only future appointments that are Open or Confirmed are added; Canceled, No Show and Completed are skipped, Waiting List is skipped (it has no booked time), and a patient with no appointment is skipped without an error. The time is read from the date column. A room name that does not exist here keeps the appointment and leaves the room empty; to keep the rooms, add rooms with the Dentolize names (for example `Diagnosis - 1`, `Clinic #1`) before the import.

Dry run of the real file on 5 December 2026, in a throwaway database that was deleted afterwards (counts only):

| Step | Added | Skipped | Errors | Kept with a warning |
|---|---|---|---|---|
| Patients, 566 rows | 565 | 0 | 1 duplicate | 42 (30 family numbers, 9 invalid mobiles, 2 invalid second phones, 2 impossible birth dates; one row has two) |
| Appointments, 566 rows | 69 future | 461 canceled, missed or done; 4 waiting list; 25 with no appointment | 7 open but already past | 69 room not found (the test clinic had no rooms) |

Price lists, procedures and staff from Dentolize: Pending source. We have only seen the patient export. Export them to Excel or CSV, open the Import tab, and choose which column is which.

## 3. The go live list

Settings, tab Go live, for IT. Each line is worked out from the data each time the tab opens, with a button to the page that fixes it:

- organisation profile: name, phone and address;
- logo on printed papers (a note only: printed papers carry the organisation name in this version);
- branches;
- users, each in a permission group (more than the first IT user);
- two factor login for every IT user;
- prices of the procedures (no procedure left at price 0), for clinics, chains and faculties;
- at least one dentist, rooms, visit types and message templates, for every kind except a lab;
- a money box in every branch;
- daily backups switched on (`DH_BACKUP_HOUR` set, which the installer does);
- a backup checked in the last 7 days (`npm run backup`, then `npm run backup:check`, which now writes `check.json` next to the backup it checked);
- the email channel tested from Settings, Messaging;
- no sample organisations on the server.

The banner at the top says "Ready to go live" when no line is left to do.

## Checking this work

- `server/src/test/setup.test.ts`: the set up on an empty schema of its own, the code rules, the checks of every answer, what is made, the second attempt, the command line tool, and the go live list of a fresh organisation.
- `server/src/test/import.test.ts`: reading values, guessing columns, every error reason, dry run equals import, update and undo, the undo limits, an Excel price list, staff passwords, appointment rules, the row limit, permissions, the wall between organisations, the lab, the templates, and the go live list on a server with the sample data.
- `scripts/check-live.py`: a browser check on an empty database, in Arabic and English. How to start its server is written at the top of the file.

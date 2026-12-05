# Phase 3 report: medical and clinical records

## What was built

1. **Medical history.** 15 yes or no questions that change treatment (allergies, blood thinners, diabetes, pregnancy and so on), 6 general health questions and 4 free text boxes. Any "yes" on the first group raises a red medical alert on the patient file and on the dashboard.
2. **Clinical examination.** Chief complaint, pain, oral hygiene, gums, bite class, jaw joint, caries risk, habits, notes.
3. **Gum chart (perio chart).** Six sites per tooth: pocket depth, gum margin, bleeding, plaque. Plus tooth mobility and root furcation. Typing one digit jumps to the next site. 4 mm and deeper turns amber, 6 mm and deeper turns red. A drawing shows the gum line and the pocket floor over the teeth. Totals: bleeding percent, plaque percent, average depth, deep sites, loose teeth, each compared with the previous exam. Click a tooth number to mark it missing.
4. **Visit notes.** Complaint, findings, diagnosis, treatment done, next visit plan.
5. **Prescriptions.** Medicine, dose, how often, days, with a print layout.
6. **Timeline.** One list of everything that happened to the patient: appointments, procedures, invoices, payments, notes, images, prescriptions, gum charts, lab orders, messages. Money lines are hidden from users without the money permission.
7. **Price offer.** A printable offer built from the planned procedures.

## The visit rule

Clinical examination, gum chart, visit notes and prescriptions can only be entered while the patient has an appointment that is Checked In or In Progress today. The server enforces it. The medical history is the one exception: reception may fill it before the visit.

## Test checklist

1. Open a patient who is only Confirmed. Tab Medical: switch "Penicillin allergy" to Yes, save. The red alert appears under the name.
2. Same patient, tab Perio: the warning banner shows and the boxes are locked.
3. Open a Checked In patient, tab Perio. Choose "+ New gum chart", type 3 2 3 in the first tooth. The cursor moves by itself. Type 6: it turns red. Save.
4. The totals at the top change, with the difference from the previous exam.
5. Tab Encounters: add a visit note.
6. Tab Chart, sub tab Prescriptions: add two medicines, save, press Print.
7. Tab Timeline: everything above is listed by day. Filter by type.
8. Tab Chart, sub tab Quotations: the planned procedures with a total and a Print button.

## Assumptions

1. Medical history may be filled without an open visit. Everything else clinical needs one.
2. Gum chart depths are whole millimetres from 0 to 15, margin from minus 9 to 15.
3. The medical question list is a general dental list, not a form approved by any authority.

## Pending source

1. The medical history wording a clinic's legal adviser wants patients to sign.
2. A drug list. Today the doctor types the medicine, with 11 common suggestions.

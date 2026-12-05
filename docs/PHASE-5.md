# Phase 5 report: CRM, reminders, messages, insurance approvals

## What was built

1. **Leads.** Name, phone, source, interest, owner, next follow up. Stages: new, contacted, interested, booked, became a patient, lost. A board where cards are dragged between stages, and a full list with filters, totals and export. A lost lead must have a reason. Logging a call moves a new lead to "contacted" by itself.
2. **Lead to patient.** One button opens a patient file from the lead and keeps the two linked. If the same phone already has a file, it links to that file and does not create a duplicate.
3. **Who sees what.** A user without the "see every owner" permission sees only their own leads.
4. **Reminders with no paid service.** Six ready lists: tomorrow's appointments, today's unconfirmed, birthdays, unpaid balances, recall after 6 months, lead follow up. Each row has the message already written from a template. The WhatsApp button opens WhatsApp with the text typed, the SMS button opens the phone's message app. Staff press send there. The system records it and greys the row for 20 hours so nobody is messaged twice.
5. **Templates.** Arabic and English, with words that fill in per person: {first_name} {name} {clinic} {branch} {doctor} {day} {date} {time} {balance} {interest}.
6. **Sent messages log.** Who sent what to whom and when.
7. **Insurance approval cycle.** Build a request from the patient's planned procedures, send it to the insurer, record the decision (approved amount, approval number, valid until), then use it on the invoice: it sets the insurance share. An approval is used once. Waiting more than 3 days is flagged, and approvals about to expire raise an alert.

## Test checklist

1. CRM, Board: drag a card from New to Contacted. Drag one to Lost: it asks for the reason.
2. Open a lead, press WhatsApp. WhatsApp opens with the text. The contact is logged.
3. Press "Create patient file". The new file opens and the lead shows "Open file".
4. CRM, Reminders, "Tomorrow's appointments": press WhatsApp on a row. It turns grey and says Sent.
5. CRM, Message templates: edit the reminder text, go back to Reminders: the new text is used.
6. Log in as `viewer@smilepoint.test`: the Leads list is empty, because the viewer owns none.
7. Finances, Insurance approvals: "+ Approval request", choose a Checked In patient with planned work, tick a procedure, choose the company, "Send to the insurer".
8. Open it, set Approved with an amount above the request: refused. Set a valid amount and approval number: saved.
9. Complete that procedure on the chart, press Create invoice, choose the approval in "Use an insurance approval". The insurance share fills in. The approval becomes Used.

## Automated tests

Lead visibility, lost needs a reason, contact moves the stage, delete and restore through the deleted records log. Reminder text has no empty placeholder and is recorded once. Whole approval cycle including "cannot approve more than requested" and "used once".

## Assumptions

1. Sending is by hand through WhatsApp or SMS links. This is free and needs no account, but it is one message at a time. Automatic bulk sending needs the paid WhatsApp Business API, which was ruled out.
2. A reminder counts as sent when the button is pressed. The system cannot know if the person pressed send inside WhatsApp.
3. Recall means no visit for 6 months and no future appointment.

## Pending source

1. Each insurer's real approval form and the fields it requires.
2. WhatsApp's rules on message volume from a normal number. Heavy use from one number can get it restricted.

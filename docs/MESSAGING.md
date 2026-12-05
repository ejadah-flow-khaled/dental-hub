# Sending email and WhatsApp from inside the system

Built on 5 December 2026. This file says what the feature does, how IT sets it up, what it costs, and what was and was not tested.

## 1. What it does

Until now the system only prepared a text and a person pressed send in WhatsApp or SMS. That free way is still there, unchanged.

New: the system can send by itself, through one outbox.

1. Every message the system is asked to send becomes one row in the outbox, with a state: Waiting, Being sent, Sent, Delivered, Read, Failed, Cancelled.
2. A worker inside the server (no separate program) sends the waiting rows a few at a time. A row is claimed inside a database transaction before it is sent, so two workers can never send the same message.
3. A temporary failure (the mail server is busy, the network is down) is tried again: after 1 minute, then after 5 minutes. After 3 tries the message is Failed, with the reason in plain words. A permanent refusal (wrong address) fails at the first try.
4. Every step is written in the log of user actions.

Two channels:

| Channel | How it leaves | Cost | State at the start |
|---|---|---|---|
| Email | Through the clinic's own mailbox (SMTP), using the open source package nodemailer | Nothing beyond the mailbox the clinic already has | Off until IT enters the mailbox details |
| WhatsApp from the system | Through Meta's official WhatsApp Business Platform (Cloud API), with the clinic's own Meta account | Meta charges per delivered message (section 4) | Off. We did not open an account, buy anything or switch it on |

No unofficial WhatsApp library is used (the kind that drives a personal WhatsApp account). Those break WhatsApp's terms and the number can be banned.

Where the new buttons are:

1. CRM, Reminders: "Email from the system" and "WhatsApp from the system" beside the old WhatsApp and SMS buttons.
2. Treatment plan link and patient portal link: the same buttons beside "Send by WhatsApp".
3. Campaigns: "Send all through the outbox", with a count and a confirmation.
4. Patient file: the patient's choice per channel, and "Send a message from the system".
5. CRM, tab Outbox: everything the system sent or is waiting to send. A failed message can be sent again, a waiting one can be cancelled.
6. Settings, tab Messaging: the set up, for IT only (new permission "Set up email and WhatsApp sending").

The buttons appear only after a channel is switched on.

## 2. The rules

Checked before a message is accepted. A refusal is a sentence on the screen, and nothing is written.

1. The channel must be set up and switched on.
2. A patient who stopped a channel gets nothing on it, not even reminders. The reception can set this on the patient file. The patient can do it alone with the unsubscribe link (email) or by writing STOP (WhatsApp, when the webhook is connected).
3. A patient who refused offers ("Accepts offer messages" unticked) never gets a campaign message, on any channel. Care messages (appointment reminder, plan link, invoice, portal link) are still allowed.
4. No email address or no mobile number: refused with that reason. In a campaign such patients stay in the list for a person to handle, and the result shows how many were refused and why.
5. Every campaign email carries an unsubscribe link and the headers mail programs use for their own "unsubscribe" button (List-Unsubscribe and List-Unsubscribe-Post). Care messages do not carry it.
6. WhatsApp: free text only in the 24 hours after the patient wrote to the clinic. Outside that, the message goes as a template Meta approved for the clinic's account, or it is refused.

Applied by the worker:

| Rule | Default | Who changes it |
|---|---|---|
| Quiet hours: campaign messages wait, care messages are sent | 21:00 to 09:00, clinic time | IT, in Settings |
| Most messages per minute | 20 | IT |
| Most messages per day for the clinic | 500 | IT |

Unsubscribe link: it stops ALL email from the clinic to that patient, including reminders, and says so on the page. The reception can switch it back on the patient file. Opening the link shows a page with one button; nothing changes until the button is pressed, so a link scanner in a mail program cannot unsubscribe anybody. The link is signed with a key that never leaves the server, so it cannot be guessed or changed to another patient.

What the default texts contain: the patient's first name, the clinic, the day and time of the appointment, the doctor's name, or the unpaid balance. No diagnosis, no procedure and no test result is in any default text. The free message box reminds staff not to write them.

## 3. Setting up email (IT)

Settings, tab Messaging.

1. Public address of the system: the address patients would reach the system at, for example `https://hub.clinic.example`. It is needed for the unsubscribe link. Without it campaign emails are refused; care emails work.
2. Tick "Send email from the system".
3. Mail server, port and protection, as the mail provider gives them. The usual pair is port 587 with STARTTLS. Port 465 uses "TLS from the start".
4. User name and password of the mailbox. Most providers ask for an "app password" made for this purpose instead of the normal password, and for two step login to be on first. Example in general words: a free mailbox at a large mail provider, with an app password, on port 587.
5. Sender name, sender address (the mailbox's own address) and the address replies should go to.
6. Press "Save and send a test email to me". The result is either "The test was sent to ..." or the mail server's answer in plain words, for example "The mail server refused the user name or the password".

Things the mail provider does, not this system: SPF, DKIM and DMARC records for the clinic's domain. Without them some mail lands in spam. A free mailbox has sending limits per day (Pending source for each provider); keep "Most messages per day" under that limit.

## 4. Switching WhatsApp on, and what Meta charges

This step is the owner's decision, because it costs money per message.

Facts read on Meta's pricing pages on 5 December 2026 (https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing):

1. Meta charges per delivered message. The rate depends on the country of the receiver and the kind of message (marketing, utility, authentication, service).
2. Since 1 October 2026 this also covers utility templates and free text replies inside the 24 hour window. Each business number has 1,000 free service messages per month.
3. The rates for Egypt: Pending source. Read them on Meta's rate card before switching on.

What the clinic needs from Meta (all free to create, Pending source for any verification fee): a Meta Business account, a WhatsApp Business Account with a phone number that is not used in the normal WhatsApp app, an app in Meta's developer pages, a permanent access token, and message templates approved by Meta.

Then, in Settings, tab Messaging:

1. Phone number ID and access token, from Meta's pages.
2. App secret, and a check word you choose. Both are for the webhook.
3. Webhook address: shown on the screen after the first save. Give it to Meta together with the check word, and subscribe to "messages". The system must be reachable from the internet at its public address for this. Without the webhook, messages are still sent, but the states Delivered and Read, replies and STOP do not arrive, and the 24 hour window is never seen as open, so only templates go out.
4. Approved templates: the name exactly as approved, its language code, what it is used for (reminder, plan link and so on) and the values it takes in order, from: first_name, name, clinic, date, time, doctor, link, text.
5. Tick "Send WhatsApp from the system" and send a test to your own number.

We cannot create or approve templates. Meta does.

## 5. Secrets

The mailbox password, the WhatsApp access token, the app secret and the check word are stored encrypted (AES 256 GCM). The key is derived from the secret file the server creates on its own machine (`.session-secret`, ignored by git). No screen and no API call returns them. They are not in the audit log and not in server logs.

Two consequences:

1. A copy of the database alone cannot read them.
2. If the server is moved without that file, or the file is lost, IT must type the four secrets again.

Nothing secret is in the repository. The tests use made up values.

## 6. For developers

One function is the way in for every module:

```ts
enqueueMessage(q, a, { patient_id, channel, to?, subject?, text, purpose, template?, vars?, ref?, kind? }): Promise<OutboxRow>
```

Call it inside the caller's transaction. It checks the rules and throws a BadRequestException with a readable sentence when it refuses. `purpose` is one of reminder, campaign, plan_link, portal, invoice, free_text.

Settings by environment variable, all optional: `DH_MSG_WORKER=off` stops the worker (and with it the automatic messages and the mailbox reader), `DH_AUTO_EVERY_SEC` is the pause between two looks at the automatic rules (default 60), `DH_IMAP_EVERY_SEC` the pause between two visits to a clinic's mailbox (default 120), `DH_MSG_TICK_MS` is the pause between rounds (default 5000), `DH_MSG_BACKOFF_SEC` the waits before the second and third try (default `60,300`), `DH_WA_BASE` points the WhatsApp calls at another address (used by the tests).

Code: `server/src/modules/messaging.ts` (rules, transports, worker), `messaging.controller.ts` (endpoints), migration `012_messaging.sql`, `web/src/pages/Messaging.tsx`, Arabic in `web/src/ar_msg.ts`. Automatic messages: `automsg.ts` (`planRule` decides, `runAutoOnce` writes, `previewRule` is the dry run). Inbox: `inbox.ts` (`fetchNew`, `readMail`, `readBounce`, `keepIncoming`). Both: `automsg.controller.ts`, migration `015_auto_messages.sql`, `web/src/pages/AutoMsg.tsx`, Arabic in `web/src/ar_auto.ts`.

## 7. What was tested, and how

Automated tests: `server/src/test/messaging.test.ts`, 8 tests, no outside network. A real mail server runs inside the test (the package smtp-server) and the test reads the message it received. A small HTTP server stands in for Meta.

| Tested | Result |
|---|---|
| Settings: IT only; secrets encrypted in the database, never returned, not in the audit line; another clinic sees nothing | Pass |
| Email arrives with the Arabic subject and text intact, right to left, branded; a care message has no unsubscribe line | Pass |
| Campaign email has the unsubscribe link and both headers; refused without a public address | Pass |
| Refusals: no address, channel stopped, offers refused, wrong clinic; a refusal writes nothing | Pass |
| Unsubscribe link: no login, cannot be changed to another patient, stops what was still waiting | Pass |
| Retry after 60 and 300 seconds, at most 3 tries, a refused address fails at once | Pass |
| Never twice: three worker rounds at the same moment over the same eight messages deliver each once | Pass |
| A message cut off by a server stop is closed as Failed and not sent again by itself | Pass |
| Daily limit, limit per minute, quiet hours for campaigns only | Pass |
| WhatsApp: off at the start; template outside the window with its values; free text inside; Meta's refusal shown with its code; temporary fault retried | Pass, against the stand in |
| Webhook: handshake, signature (a wrong or missing one is refused), Delivered and Read, a late older state ignored, replies stored, STOP opts out | Pass, against the stand in |

One fault was found by these tests and fixed: the worker could claim more rows than the daily limit allowed in one round.

Browser check: `scripts/check-msg.py` in English and Arabic, with `scripts/fake-mail-server.mjs` as the mail server. Five steps pass in both languages, with no browser error and no screen text without Arabic: set up and test email, a wrong port gives a plain sentence, a reminder sent from the system and seen as Sent in the outbox, a refused address seen as Failed with the reason, a campaign of 500 prepared messages (2 queued, 498 refused for having no email address).

## 8. What was NOT tried

1. Real delivery through a real mail provider. No mailbox or credentials exist in the build workspace, and it cannot reach outside mail servers. TLS and STARTTLS against a real provider were therefore not exercised; the tests use an unprotected connection to a server on the same machine.
2. Real delivery through Meta. No Meta account or token exists here. The request and webhook shapes follow Meta's pages as read on 5 December 2026 (API version v26.0); they were not run against Meta.
3. Whether mail lands in the inbox or in spam at any provider.

The first real test is the button "Save and send a test email to me" on the clinic's own server.

## 9. Not in this round

1. Leads (people who are not patients yet) are not sent to from the system; they keep the WhatsApp button, and there is no automatic rule for them.
2. No SMS from the system.
3. The direction and the subject of an email written by a person follow the language of the text itself. Automatic texts follow the patient (section 10).
4. Sending on a timer, the inbox and reading delivery failures were added after the first round: sections 10 to 12. Their own gaps are listed there.

## 10. Automatic messages on a timer

Added on 5 December 2026 (migration `015_auto_messages.sql`). The system can now create some messages by itself. Every rule is OFF until IT or a manager switches it on in Settings, tab "Messaging", section "Automatic messages" (permission "Switch automatic messages on and off").

| Rule | When | Default | Counts as |
|---|---|---|---|
| First appointment reminder | N hours before the appointment | 24 hours | Care |
| Second appointment reminder | N hours before the appointment | 2 hours | Care |
| Thank you after a visit | N hours after the visit is marked as finished, once per patient and day | 2 hours | Care |
| Recall | N months after the last finished visit, when no new appointment is booked | 6 months | An invitation: a patient who refused offers does not get it |
| Birthday greeting | On the day, when the sending hours open | none | A greeting: a patient who refused offers does not get it |
| Unpaid balance | Once per period of N days while a balance is unpaid | 30 days | Care |

The first five rows are the reminder lists the CRM already had (tomorrow's appointments, today's, birthdays, recall, unpaid balance) made able to send by themselves, plus the thank you. The list "Lead follow up" stays manual, because leads are not patients and have no opt out record.

How each rule is set:

1. Channel: email. WhatsApp can be chosen only after the owner has switched that channel on himself; until then it is not on offer.
2. Sending hours: 09:00 to 21:00 clinic time by default. A reminder that would fall outside them leaves at the closing time before it, never after the appointment. Other messages wait for the next opening time.
3. Text: the clinic's message template of that kind (CRM, Message templates), in Arabic or English, or one chosen for the rule, or the built in text. The built in texts name no diagnosis and no treatment.
4. Language: by the patient. The patient file has a new choice "Language of automatic messages"; when it is empty, Arabic is used for a name written in Arabic letters and English otherwise. A rule can also be fixed to one language.
5. "What would be sent in the next 48 hours": a dry run with the numbers on the screen, before the rule is switched on. It lists who would get the message and when, and who would be skipped and why. It writes nothing.

How it works, in plain words:

1. Once a minute the worker inside the server looks at who is due (reminders and the thank you every minute; recall, birthday and balance every tenth round). `DH_AUTO_EVERY_SEC` changes the minute.
2. Nothing is prepared ahead. A message is created at the moment it is due, from the appointment as it is at that moment. So a cancelled, finished or deleted appointment gets nothing, and a moved appointment is reminded at its new time (if the first reminder had already left, the patient gets one more with the new time).
3. Exactly once: before creating the message the scheduler writes one line per rule and appointment in the table `msg_auto_log`, under a unique key. A second round, a restart, or a second server finds the line and does nothing.
4. After the server was off: an appointment that already started gets nothing. A reminder whose time passed but whose appointment is still ahead goes once, inside the sending hours. One that cannot go before the appointment is skipped with the reason. A thank you is not sent for a visit that ended more than 48 hours ago, a recall only in the week after it became due, a birthday only on the day. So switching a rule on, or starting the server after a pause, does not send a burst of old messages.
5. Every skip is written with its reason: no email address, the patient stopped emails, the address came back, already sent by a person from the reminder list, the second reminder covers it, too close to the appointment.
6. The message then goes through the outbox like any other, with the same limits per minute and per day.
7. In the CRM reminder list the appointment is marked "Sent by the system", so staff do not send it again by hand. If a person already sent it, the scheduler skips it.
8. One line per day in the log of user actions sums up the day before: how many were put in the outbox, how many were skipped and why.

Reminder times: 24 hours and about 2 hours before are the common defaults in appointment systems; published work on reminders reports fewer missed visits with reminders, and with more than one reminder (for example the NIHR review at https://www.ncbi.nlm.nih.gov/books/n/ukhsdr0234/s7 and the University of Texas at Arlington note of March 2026 at https://uta.edu/news/news-releases/2026/03/18/good-call-earlier-reminders-cut-missed-doctor-visits). The best timing for these clinics is Pending source: watch the no show numbers after switching on and adjust the hours.

Not in this round: no automatic rule for leads; no rule that sends an invoice or a plan link by itself; the unpaid balance rule looks only at the balance, not at agreed instalments; a patient whose address was missing when the reminder was due is not reminded later for that same appointment time.

## 11. The inbox: replies by email

Added on 5 December 2026. IT can let the system read the clinic's mailbox over IMAP (Settings, Messaging, "Inbox: read the replies in the mailbox"). OFF by default.

1. Settings: mail server, port, protection (TLS from the start on port 993 is usual), user name, password, folder. The password is stored encrypted the same way as the sending password and is never shown again. "Save and test the connection" opens the mailbox and answers in plain words.
2. Only mail that arrives after the switch is read. Older mail is never imported.
3. Every two minutes (`DH_IMAP_EVERY_SEC`) the server asks for the new messages, at most 20 per visit (IT can change the number). Per message it fetches the headers, the structure and the plain text part. Attachments are listed by name and size and stay in the mailbox; they are not downloaded.
4. The mailbox is opened read only. Nothing is deleted or moved. A message is marked as read in the mailbox only if IT ticks that choice.
5. Whose message is it: first the message of ours that it answers (the reply headers), then the sender's address in the patient files. When several files share one address, the one written to last gets it. Mail from an address in no file waits in "Not linked to a patient" until a person links it.
6. An automatic reply (out of office) is kept in the conversation but does not count as unread.
7. The quoted copy of our own message under a reply is cut off; only the patient's own words are kept.
8. The screen: CRM, tab "Inbox". Conversations per patient with what came in and what the system sent, an unread count that also shows on the CRM menu item, mark as read or unread, give a conversation to a user, reply by email (the reply goes through the outbox like every message), search, and the list of mail not linked yet. The patient's communication history shows the replies too.
9. No automatic reply is ever sent by the system.
10. WhatsApp replies that the webhook stores appear in the same inbox when the owner has switched that channel on. Nothing in the inbox needs WhatsApp.

Reading is done with the open source package imapflow (MIT), and message headers are read with mailparser (MIT).

## 12. Mail that comes back (delivery failures)

When a mail server cannot deliver, it sends a report to the sender's mailbox. With the inbox on, the system reads these reports.

1. The standard report (RFC 3464, the kind Postfix, Exchange and Gmail send) is read from its machine part: who, what happened, the status code. Older free text reports (Exim, qmail) are recognised by their sender, subject and the header that names the failed address.
2. A permanent failure (status 5.x.x, for example "no such user") marks our message as Failed in the outbox with the reason, and flags the address in the patient file. From then on a send to that address is refused with the sentence "The last email to this address came back as not deliverable. Correct the address in the patient file first", for a person and for the automatic rules alike.
3. The flag goes away by itself when staff change the email address, or when they press "The address is right, send again" in the patient file.
4. A delay report (status 4.x.x, the mail server is still trying) is noted on the message; nothing fails and nothing is flagged.
5. A "delivered" report is not a failure and changes nothing.
6. Reports are not shown as unread mail.

## 13. What was tested for sections 10 to 12, and how

Automated tests, no outside network. Both files use a clinic of their own, because they switch messaging on and move the clock.

`server/src/test/automsg.test.ts`, 12 tests. The scheduler is called with a clock the test moves.

| Tested | Result |
|---|---|
| The clinic clock: summer and winter time in Cairo, the sending hours | Pass |
| Rules off by default; only IT and managers; cannot be switched on before email works; WhatsApp cannot be chosen while off; audit line; another clinic sees nothing | Pass |
| Exactly once: nothing one minute early, one message when due, none on later rounds, one when three rounds run at the same moment | Pass |
| Moved appointment reminded at the new time; cancelled, finished, deleted, checked in, no show: nothing | Pass |
| Night hours: leaves at closing time the evening before, never after the appointment | Pass |
| Late start: nothing for an appointment that already began; a still useful reminder goes once; one whose hours never open again is skipped with the reason | Pass |
| Skips with their reasons: no address, invalid address, opted out, address that came back, already sent by a person | Pass |
| Two reminders at their own times; only the nearer one when both are due together | Pass |
| The dry run equals what is then sent and skipped over the same 48 hours (17 appointments, the clock moved in steps of 15 minutes) | Pass |
| Thank you, recall, birthday, unpaid balance: once each, at their time, no burst at switch on | Pass |
| One summary line per day | Pass |
| For real time: the CRM list shows "sent by the system"; the email arrives at the stand in mail server in Arabic or English by the patient, with the chosen template; a reminder sent by a person is not sent again | Pass |

`server/src/test/inbox.test.ts`, 4 tests.

| Tested | Result |
|---|---|
| Mailbox settings: IT only, off at the start, password encrypted and never returned, not in the audit log; wrong password and wrong port answered in plain words | Pass |
| First visit takes nothing old; then replies matched by the message they answer and by address, a shared address, an unknown sender, an automatic reply, an attachment listed and never fetched, Arabic in base64 and in an older encoding, an HTML only message, a duplicate, our own copy; at most N per visit; the mailbox opened read only and no flag changed; marked as read only when IT chose it; a rebuilt mailbox; a later wrong password kept as a sentence | Pass |
| Delivery failures in four shapes (standard with the returned message, standard with returned headers, Exim, qmail): message Failed with the reason, address flagged; a delay: neither; a "delivered" report: nothing; a report for an unknown message; the refusal sentence; the flag cleared by staff | Pass |
| The inbox screen through its addresses: conversations, unread count and menu badge, read and unread, give to a user, reply through the outbox to the stand in mail server, link unknown mail, WhatsApp replies shown in the same place; permissions; another clinic sees nothing | Pass |

How the mailbox side was tested, exactly: the product's real IMAP client (imapflow) talks over a real network socket to a small stand in IMAP server written for these tests (`server/src/test/fakeimap.ts`). It logs in, opens the folder, and fetches headers, structure and single parts by UID; the test also checks which commands the client sent. The stand in was written by us from the IMAP rules, so it shares our reading of them. It has no TLS, one folder, and no search.

Browser check: `scripts/check-auto.py` in English and Arabic with `scripts/fake-mail-server.mjs` and `scripts/fake-imap-server.mjs`. Eleven steps pass in both languages, with no browser error and no screen text without Arabic: the six rules shown off, the dry run, the first reminder switched on and its email arriving, the CRM list saying the system sent it, the mailbox set up (a wrong password gives a clear sentence), a reply arriving in the conversation, an answer through the outbox, a conversation given to a user, unknown mail linked to the patient, a mail that came back shown in the patient file and in the outbox, everything switched off again.

Not tried, and said plainly:

1. Reading a real mailbox at a real provider. No mailbox or credentials exist in the workspace where this was written, and it cannot reach outside mail servers. So TLS and STARTTLS on the IMAP side, the login methods real providers ask for (for example an app password, or OAuth, which is NOT supported here), and the behaviour of a real IMAP server have not been exercised. The first real test is the button "Save and test the connection" on the clinic's own server.
2. Delivery reports from real mail servers. The reports in the tests were written by us in the shapes those servers use; they are not copies of real mail. A provider with an unusual report may not be recognised: such a report then appears as ordinary mail in "Not linked to a patient".
3. Large mailboxes and slow mail servers.
4. WhatsApp was not switched on anywhere, and no rule or default uses it.

## 14. Attachments of incoming mail (added on 5 December 2026)

Until now the inbox listed attachments by name and size and left them in the mailbox. Now a person can open them.

1. Nothing is fetched on the timer. When a person presses "Open" on one attachment, the server connects to the mailbox, opens the folder read only, and asks for that one part of that one message (by the message's UID and the part number). The rest of the message and the other attachments stay in the mailbox.
2. What the file is comes from its first bytes, never from its name or from the type the sender declared. A program renamed `photo.jpg` is still a program.
3. Always refused: programs and scripts (Windows, Linux and Mac programs, scripts, shortcuts, Java and Android packages, SVG drawings and web pages, because both can carry script), and any file whose name ends like a program or a script (for example `invoice.pdf.exe`), whatever is inside.
4. Refused unless IT allows them: archives (ZIP, RAR, 7z, GZIP and the like, because they can hide programs), and Office files that can carry macros (old Word and Excel files, and new ones with macros inside).
5. Size limits set by IT in Settings, Messaging, "Attachments of incoming mail": the largest attachment (15 MB by default) and the largest message with all its attachments (40 MB by default). A file over the limit is refused without being fetched. When IT raises a limit or allows archives, the person can open the file again.
6. A file that is allowed is kept once per clinic and content (its sha256), in the clinic's file folder, outside the database. A second message with the same picture uses the same copy.
7. The server never runs, opens or previews a file. Only pictures (JPEG, PNG, GIF, WEBP, BMP) and PDFs can be shown in the browser, from our own copy. Everything else is downloaded only. A download is always sent as an attachment with a safe file name (no folders, no control characters, no right to left tricks, the extension of what the file really is).
8. "Save to the patient file" turns a picture into a photo study and a PDF into a document study in the patient's imaging, titled "From email: name", with the sender, the date and the message in its note. It needs the permission to add studies, and the message must be linked to a patient first. It is saved once.
9. If the message was deleted or moved in the mailbox, the screen says so: "This message is no longer in the mailbox: it was deleted or moved there. The attachment cannot be fetched". Messages read before this change have no position in the mailbox, and the screen says to open them in the mailbox itself.
10. Every fetch, refusal, download, preview and save is written in the audit log, with the file's name and never its content. Another clinic cannot see the attachments or the files.
11. There is no virus scanner in this system. The rules above remove the usual ways a file attacks a computer (programs, scripts, macros, archives), but a PDF or a picture made to attack a weak viewer can still exist. Keep the clinic computers and their PDF viewers up to date, and keep the antivirus of the operating system on.

## 15. Email addresses to fix (added on 5 December 2026)

A mail that came back used to flag the patient's address and stop sending to it, and then nothing reminded anyone to fix it. Now there is a list: CRM, tab "Addresses to fix", with a count on the CRM menu badge, and the same item in the patient file.

1. An address goes on the list when a mail server refuses it for good: a delivery failure report that says "failed" with a 5.x.x code, or a refusal at the moment of sending ("user unknown", "address refused", 5.1.x). The patient's address is flagged and nothing more is sent to it.
2. A delay ("the mail server is still trying", 4.x.x) is never a failure and never flags the address: the mail servers keep trying by themselves, and a temporary failure at the moment of sending is tried again by the outbox (three tries). After 3 delay reports for the same address within 3 days the address goes on the list too, still without a flag, so a person can check it with the patient.
3. One item per patient. A second failure counts on the same item.
4. Actions, for anyone who may edit patients:
   - Correct the address. The flag is cleared, and the screen offers to send again the failed messages to the old address that still make sense. Not sent again: a reminder for an appointment that is over, cancelled or finished; a portal code (codes expire, so a new code is made from the patient's portal account); a test message; a campaign message older than 7 days; a treatment plan message older than 14 days (its link has expired). A message is never sent again twice.
   - The address is right: after a tick "I checked this address with the patient", the flag is cleared and sending is allowed again.
   - No email for this patient: the patient gets no email from now on.
   - Give to a person (only users of this clinic).
5. Whichever screen changes the patient (the list, the patient file, the patient's edit form), the item closes by itself, through a rule in the database.
6. Every step is written in the audit log. The list is behind the clinic's wall like every clinic table.
7. The automatic message rules still skip a flagged address and write why.

## 16. What was tested for sections 14 and 15, and how

| What | How | Result |
|---|---|---|
| Attachments | `attach.test.ts`, 5 tests. The stand in IMAP server of the tests (`server/src/test/fakeimap.ts`) now holds messages with a real MIME structure: a nested multipart, base64 and quoted printable parts, a picture shown inside an HTML message, a PDF whose Arabic name is encoded per RFC 2231, a second Arabic name split in two pieces (RFC 2231 continuations), a program disguised as `photo.jpg`, `invoice.pdf.exe`, a ZIP. The product's real IMAP client (imapflow) fetches single parts from it by UID. | Pass: names read, one part fetched at a time from a folder opened read only, bytes identical, kept once, refusals, size limits (a file over the limit is not fetched at all), deleted message, saving, audit, permissions, wall |
| Addresses to fix | `bounce2.test.ts`, 3 tests, with a stand in mail server that refuses one address at the moment of sending and the stand in IMAP server for failure reports. | Pass: item opened by a report and by a refusal at sending, delays counted, resend rules, confirm, no email, give to a person, closing by an edit elsewhere, badge, permissions, wall |
| Browser | `scripts/check-day.py`, English and Arabic, with the stand in mail server and mailbox | Pass, no browser errors, no text without Arabic |

Not tried, because no real account exists in the workspace: real mailboxes and real attachments from real providers (Gmail, Outlook and others), real failure reports from real mail servers, very large mailboxes, attachments over a few megabytes from a real server. The stand in IMAP server has no TLS and returns a whole part when a client asks for a piece of it; Dental Hub asks for whole parts, so this does not change the result, but a real server's behaviour with very large parts was not measured.

## Assumptions

1. Stopping email through the unsubscribe link stops all email to that patient, not only offers.
2. A free message counts as a care message.
3. Local mobile numbers get the country code 20 (Egypt) unless IT changes it.
4. The outbox worker handles 10 messages per round at most.

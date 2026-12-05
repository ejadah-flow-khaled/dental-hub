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

Settings by environment variable, all optional: `DH_MSG_WORKER=off` stops the worker, `DH_MSG_TICK_MS` is the pause between rounds (default 5000), `DH_MSG_BACKOFF_SEC` the waits before the second and third try (default `60,300`), `DH_WA_BASE` points the WhatsApp calls at another address (used by the tests).

Code: `server/src/modules/messaging.ts` (rules, transports, worker), `messaging.controller.ts` (endpoints), migration `012_messaging.sql`, `web/src/pages/Messaging.tsx`, Arabic in `web/src/ar_msg.ts`.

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

1. Nothing is sent on a timer. Reminders are still started by a person; the new button only changes who presses send.
2. No inbox screen. Replies on WhatsApp are stored and shown in the patient's message history, read only.
3. Leads (people who are not patients yet) are not sent to from the system; they keep the WhatsApp button.
4. Email replies and bounces are not read back. A bounce that arrives later in the mailbox is not seen by the system; only a refusal at sending time is.
5. No SMS from the system.
6. A patient has no language field, so the direction and the subject of an email follow the language of the text itself.

## Assumptions

1. Stopping email through the unsubscribe link stops all email to that patient, not only offers.
2. A free message counts as a care message.
3. Local mobile numbers get the country code 20 (Egypt) unless IT changes it.
4. The outbox worker handles 10 messages per round at most.

# Organisation types: who gets which part of Dental Hub

Written on 5 December 2026. Dental Hub holds five kinds of organisation: a clinic, a clinic chain, a dental lab, a dental faculty and a radiology centre. Each one is its own organisation with its own logins, and the database wall between organisations applies to all of them in the same way. This page says which menus, tabs and server addresses each kind gets, and why.

## How it is enforced

1. One list: `server/src/core/orgtypes.ts`. It names, for every server address, every generic list (`/api/r/:res`), every menu page and the tabs that differ by type, the kinds of organisation allowed.
2. The server: the guard that checks every request (`AuthGuard` in `server/src/core/auth.ts`) reads the address as Nest declares it, looks it up in the list, and refuses a request from a kind of organisation that is not allowed with HTTP 403, the code `wrong_organisation_type` and a plain sentence ("This part is for a dental lab. Your organisation is a clinic chain."). An address with no decision in the list is refused for every kind.
3. The web app keeps no list of its own. It reads `GET /api/org-types` once per organisation and hides the menu pages, the routes and the tabs that are not open to that kind. A page typed into the address bar that is not open sends the user to the first page that is.
4. The tests: `server/src/test/orgtypes.test.ts` reads every address Nest knows and every generic list, fails if any has no decision, and calls every address from an organisation of every kind that may not use it, expecting `wrong_organisation_type`. So a new address cannot be forgotten.

## The decisions in plain words

- A clinic and a clinic chain get everything a clinic does: patients, calendar, chart, plans, designs, cases, pictures and analysis, their own written radiology reports on their own pictures (Module 14), finances, CRM, campaigns, the patient portal, lab orders to an outside lab, and the clinic side of each link: a lab card with a link code, a radiology centre card, a teaching faculty card, referring a patient, the live state of the order or referral, and the results that come back. In a clinic the menu item "Radiology" is named "Radiology reports" and holds the clinic's own reports, the report templates and "Sent to a centre".
- A dental lab gets lab production (board, cases, products, prices per clinic, invoices to clinics, answers to cancellation requests, photos, its link code), stock, suppliers, expenses and money boxes, staff attendance and salaries, settings, logs and the hub numbers of analytics. A lab keeps no patient files, so it gets no patients, calendar, chart, finances of patients, CRM or messages to patients.
- A dental faculty gets its teaching screens (structure, students, requirements, cases with step sign off, screening clinic, attendance, materials, exams, dean and department reports, research export, its link code) and, because the faculty's teaching clinics treat patients, the patient file, calendar, chart, plans, designs, pictures, notes and dictation, finances of patients and messages to patients. Since the seventh round it also gets the patient portal, the CRM (leads used as the screening clinic's waiting list, reminders, campaigns, automatic messages) and lab orders to a linked lab (the clinic side of the lab link). Insurance claims stay with clinics.
- A radiology centre gets its work screens (referrals from linked clinics and by phone, booking and check in, prices for clinics, statements, statistics, its link code), patient files of its own, the calendar, pictures, analysis and written reports, finances of patients and messages to patients. It gets no chart, plans, designs or teaching.
- Every kind gets users, permission groups, branches, logs, alerts, staff attendance and salaries, the organisation profile, stock, suppliers, expenses and money boxes.
- The address that turned a clinic's own lab order into a lab case of the same organisation (`POST /api/lab-orders/:id/produce`) is retired: it is open to no kind. A clinic sends the order to a linked lab instead.

## Sample organisations

| Organisation | Kind | IT login (password `Demo@2026`) |
|---|---|---|
| Smile Point Clinics | clinic chain | `it@smilepoint.test` |
| Delta Dental Clinic | clinic | `it@deltadental.test` |
| Delta Dental Lab | dental lab | `it@deltalab.test`, also `manager@`, `tech.amr@`, `tech.dina@` on `deltalab.test` |
| Nile Scan Radiology Centre | radiology centre | `it@nilescan.test` |
| Nile Dental Faculty | dental faculty | `it@nilefaculty.test` |

Delta Dental Clinic stays a clinic: many tests use it as "another clinic" to prove the wall. Until 5 December 2026 the lab of the lab link tests was Delta Dental Clinic, a clinic that also ran lab production; now the lab is the new organisation Delta Dental Lab, with the 36 sample lab cases, and `it@deltadental.test` no longer sees lab production. The in clinic samples of lab production and of the faculty are no longer seeded into the clinics; the faculty, the lab and the centre each hold their own samples.

## Tables (printed from the list by `node scripts/org-types-table.mjs`)

### Menu pages

| Page | Clinic | Clinic chain | Dental lab | Faculty | Radiology centre |
|---|---|---|---|---|---|
| `/` | Yes | Yes | No | Yes | Yes |
| `/calendar` | Yes | Yes | No | Yes | Yes |
| `/patients` | Yes | Yes | No | Yes | Yes |
| `/lab` | Yes | Yes | No | Yes | No |
| `/plans` | Yes | Yes | No | Yes | No |
| `/design` | Yes | Yes | No | Yes | No |
| `/cases` | Yes | Yes | No | Yes | No |
| `/radiology` | Yes | Yes | No | No | Yes |
| `/labprod` | No | No | Yes | No | No |
| `/faculty` | No | No | No | Yes | No |
| `/outreach` | Yes | Yes | No | Yes | No |
| `/crm` | Yes | Yes | No | Yes | No |
| `/finances` | Yes | Yes | No | Yes | Yes |
| `/inventory` | Yes | Yes | Yes | Yes | Yes |
| `/associates` | Yes | Yes | Yes | Yes | Yes |
| `/settings` | Yes | Yes | Yes | Yes | Yes |
| `/logs` | Yes | Yes | Yes | Yes | Yes |
| `/analytics` | Yes | Yes | Yes | Yes | Yes |

### Tabs that differ by type

| Page: tab | Clinic | Clinic chain | Dental lab | Faculty | Radiology centre |
|---|---|---|---|---|---|
| radiology: Referrals | No | No | No | No | Yes |
| radiology: Reports | Yes | Yes | No | Yes | Yes |
| radiology: Report templates | Yes | Yes | No | Yes | Yes |
| radiology: Numbers | No | No | No | No | Yes |
| radiology: Linked clinics | No | No | No | No | Yes |
| radiology: Prices for clinics | No | No | No | No | Yes |
| radiology: Statements | No | No | No | No | Yes |
| radiology: Sent to a centre | Yes | Yes | No | No | No |
| associates: Labs | Yes | Yes | No | Yes | No |
| associates: Suppliers | Yes | Yes | Yes | Yes | Yes |
| associates: Insurance companies | Yes | Yes | No | No | No |
| associates: Referring doctors | Yes | Yes | No | No | Yes |
| associates: Attendance | Yes | Yes | Yes | Yes | Yes |
| associates: Salaries | Yes | Yes | Yes | Yes | Yes |
| associates: Radiology centres | Yes | Yes | No | No | No |
| associates: Teaching faculties | Yes | Yes | No | No | No |
| analytics: clinic | Yes | Yes | No | Yes | Yes |
| analytics: hub | Yes | Yes | Yes | Yes | Yes |
| outreach: Insurance claims | Yes | Yes | No | No | No |
| settings: Procedures and prices | Yes | Yes | No | Yes | Yes |
| settings: Rooms | Yes | Yes | No | Yes | Yes |
| settings: Visit types | Yes | Yes | No | Yes | Yes |
| settings: Messaging | Yes | Yes | No | Yes | Yes |
| settings: Dictation | Yes | Yes | No | Yes | No |

### Server route groups (first match wins)

| Area: route pattern | Clinic | Clinic chain | Dental lab | Faculty | Radiology centre |
|---|---|---|---|---|---|
| Account and sign in: `/^\/api\/(me\|auth\/.*\|org-types\|health)$/` | Yes | Yes | Yes | Yes | Yes |
| Account and sign in: `/^\/api\/users\/:id\/2fa-reset$/` | Yes | Yes | Yes | Yes | Yes |
| Account and sign in: two factor for the whole organisation (each organisation has its own switch): `/^\/api\/security\/two-factor-clinic$/` | Yes | Yes | Yes | Yes | Yes |
| Settings: users, groups, branches: `/^\/api\/(lookups\|permissions\|permission-groups.*\|users.*\|branches.*\|rooms)$/` | Yes | Yes | Yes | Yes | Yes |
| Logs: `/^\/api\/logs\/.*$/` | Yes | Yes | Yes | Yes | Yes |
| Staff, alerts and organisation profile: `/^\/api\/(badges\|alerts\|attendance.*\|salaries.*\|settings\/clinic)$/` | Yes | Yes | Yes | Yes | Yes |
| Money boxes, expenses, suppliers and stock: `/^\/api\/(treasury\/.*\|expenses\/:id\/(pay\|payments)\|expense-payments\/:id\|associates\/:id\/statement\|inventory\/.*)$/` | Yes | Yes | Yes | Yes | Yes |
| Procedure catalogue (read): `GET /^\/api\/catalog$/` | Yes | Yes | Yes | Yes | Yes |
| Hub analytics: `/^\/api\/analytics\/hub$/` | Yes | Yes | Yes | Yes | Yes |
| Clinic side of the lab link (clinics and the faculty): `/^\/api\/(associates\/:id\/hub-link\|lab-orders\/:id\/(send-to-hub\|at-lab\|cancel-request.*\|cancel-at-lab\|photos\/:photo)\|lab-price-lists\|lab-invoices)$/` | Yes | Yes | No | Yes | No |
| Clinic side of the radiology centre link: `/^\/api\/associates\/:id\/(rad-link\|rad-prices\|rad-statements)$/` | Yes | Yes | No | No | No |
| Clinic side of the radiology centre link: `/^\/api\/(rad-orders.*\|patients\/:id\/rad-referral-preview)$/` | Yes | Yes | No | No | No |
| Clinic side of the faculty link: `/^\/api\/(fac-partners\/.*\|faculty-referrals.*)$/` | Yes | Yes | No | No | No |
| Retired: a clinic order made into a case of the same organisation (now sent to a linked lab): `/^\/api\/lab-orders\/:id\/produce$/` | No | No | No | No | No |
| Lab production: `/^\/api\/labprod\/.*$/` | No | No | Yes | No | No |
| Faculty teaching: `/^\/api\/faculty\/.*$/` | No | No | No | Yes | No |
| Radiology centre work: `/^\/api\/(radiology\/.*\|rad-referrals\/.*)$/` | No | No | No | No | Yes |
| CRM leads: `/^\/api\/leads\/.*$/` | Yes | Yes | No | Yes | No |
| Campaigns: `/^\/api\/(campaigns\/.*\|campaign-messages\/:id)$/` | Yes | Yes | No | Yes | No |
| Patient portal (staff side): `/^\/api\/(portal-accounts.*\|portal-settings\|patients\/:id\/(portal-account\|portal-link))$/` | Yes | Yes | No | Yes | No |
| Tooth chart and gum chart: `/^\/api\/(patients\/:id\/(chart\|operations\|conditions\|perio\|oral-score)\|operations\/:id\|tooth-conditions\/:id\|perio\/:id)$/` | Yes | Yes | No | Yes | No |
| Plans, designs, cases, notes and dictation: `/^\/api\/(plans\/.*\|designs\/.*\|ceph\/.*\|cad\/.*\|implant\/check\|cases\/.*\|notes\/structure\|ai\/(transcribe.*\|face-landmarks)\|studies\/:id\/implant-plans)$/` | Yes | Yes | No | Yes | No |
| Patients and calendar: `/^\/api\/(patients.*\|appointments.*)$/` | Yes | Yes | No | Yes | Yes |
| Procedures and prices: `/^\/api\/(procedures.*\|price-lists.*\|conditions)$/` | Yes | Yes | No | Yes | Yes |
| Patient invoices and payments: `/^\/api\/(invoices.*\|payments.*)$/` | Yes | Yes | No | Yes | Yes |
| Pictures, analysis and written reports: `/^\/api\/(studies\/.*\|files\/.*\|findings\/:id\|share-links\/:id\|seg-jobs\/:id\|ai\/.*\|reports\/:id\/sign\|links\/:id\/revoke)$/` | Yes | Yes | No | Yes | Yes |
| Messages to patients: `/^\/api\/(reminders.*\|messages\/.*\|messaging\/.*)$/` | Yes | Yes | No | Yes | Yes |
| Dashboard and clinic analytics: `/^\/api\/(dashboard\/.*\|analytics)$/` | Yes | Yes | No | Yes | Yes |

### Generic lists (/api/r/:res)

| List | Clinic | Clinic chain | Dental lab | Faculty | Radiology centre |
|---|---|---|---|---|---|
| `associates` (Associates (suppliers and partners)) | Yes | Yes | Yes | Yes | Yes |
| `expense-categories` (Expenses) | Yes | Yes | Yes | Yes | Yes |
| `expenses` (Expenses) | Yes | Yes | Yes | Yes | Yes |
| `treasuries` (Money boxes) | Yes | Yes | Yes | Yes | Yes |
| `items` (Stock) | Yes | Yes | Yes | Yes | Yes |
| `tasks` (Tasks) | Yes | Yes | Yes | Yes | Yes |
| `studies` (Pictures) | Yes | Yes | No | Yes | Yes |
| `encounters` (Visit notes) | Yes | Yes | No | Yes | No |
| `prescriptions` (Prescriptions) | Yes | Yes | No | Yes | No |
| `rooms` (Calendar) | Yes | Yes | No | Yes | Yes |
| `visit-types` (Calendar) | Yes | Yes | No | Yes | Yes |
| `message-templates` (Messages to patients) | Yes | Yes | No | Yes | Yes |
| `report-templates` (Written reports) | Yes | Yes | No | Yes | Yes |
| `reports` (Written reports) | Yes | Yes | No | Yes | Yes |
| `cases` (Case collaboration) | Yes | Yes | No | Yes | No |
| `plans` (Treatment plans) | Yes | Yes | No | Yes | No |
| `designs` (Design and planning) | Yes | Yes | No | Yes | No |
| `implants` (Design and planning) | Yes | Yes | No | Yes | No |
| `ortho-records` (Design and planning) | Yes | Yes | No | Yes | No |
| `lab-orders` (Lab orders to an outside lab) | Yes | Yes | No | Yes | No |
| `leads` (CRM leads) | Yes | Yes | No | Yes | No |
| `insurance-approvals` (Insurance) | Yes | Yes | No | No | No |
| `claims` (Insurance) | Yes | Yes | No | No | No |
| `campaigns` (Campaigns) | Yes | Yes | No | Yes | No |
| `portal-requests` (Patient portal (staff side)) | Yes | Yes | No | Yes | No |
| `fac-partners` (Clinic side of the faculty link) | Yes | Yes | No | No | No |
| `lab-products` (Lab production) | No | No | Yes | No | No |
| `lab-cases` (Lab production) | No | No | Yes | No | No |
| `rad-referrals` (Radiology centre work) | No | No | No | No | Yes |
| every other `fac-...` list (the faculty module adds them) | No | No | No | Yes | No |

## The faculty's portal, CRM and lab orders (seventh round, 5 December 2026)

- Who uses them. The CRM, campaigns and the portal's staff side belong to the screening clinic, the dean and the faculty's administrator (sample groups: the screening clinic gets the CRM, campaigns, messages and the portal; the dean reads the CRM, campaigns, the portal and lab orders; both see the leads of every owner, so the waiting list is one list). Supervisors and department heads do not use the CRM. A student never reaches the CRM, campaigns, the portal's staff side, messages to patients or the clinic screens of lab orders: the guard refuses them with the code `not_for_students` whatever a permission group says (`STUDENT_CLOSED` and `studentRefusal` in server/src/core/orgtypes.ts), and the lab order list hides every order from a student.
- A student's lab order. A student asks for a lab order only for a patient of one of their own open cases (`POST /api/faculty/my/lab-requests`). It is saved as a draft marked "waiting for the supervisor". It cannot go to the lab, and its status cannot move past draft, until a supervisor who sees that case (same department, same group when the supervisor has one), a department head or the dean approves it (`POST /api/faculty/lab-requests/:id/approve`); the approval sends it to the linked lab at once. A supervisor can send it back with a note; the student corrects it and asks again. Only a dentist approves. This is the same idea as the step sign off.
- Who sees the lab orders. In the faculty the lab order list shows the dean and the administrator every order, a head or a supervisor the orders of the cases they may see, and nobody else any order. Billing follows the clinics' rule: the lab's bill comes back as one expense of the faculty.
- What a faculty patient sees in the portal. The same pages as a clinic patient (next visits in the teaching clinics, plans, invoices when the faculty issues them, signed reports, requests and photo check in), plus "your treating team": the treatment, the treating student and the supervisor of each open case and of cases closed in the last 60 days. A fee written on the screening row is not an invoice; it shows in the portal only when an invoice is made.

## The link tables behind the wall

Migration `021_link_walls.sql` puts the six link tables behind the organisation wall with row level security switched on and forced:

- `lab_links`, `fac_links`, `rad_links`: a row is visible and writable only when the current organisation is one of the two it joins.
- `lab_link_codes`, `fac_link_codes`, `rad_link_codes`: a code is visible only to its own organisation.
- The other side finds the organisation behind a code it was given through one database function, `hub_find_link_code(kind, code)`. It reduces the code to its 8 letters and digits, finds one exact match or nothing, returns only the organisation id, its name and its type, and can never list codes. It works through a second, read only rule on the code tables that shows the one row whose whole code the function was given, for that one statement, and clears it again.
- Wrong codes are counted per organisation: after 10 wrong codes in 10 minutes the next tries are refused for the rest of the 10 minutes (`DH_LINK_TRIES` changes the number). The count lives in the server's memory, so it starts again when the server restarts. There was no limiter for link codes before; this one is new.
- An honest note on the function: the application connects as the database role that also owns the tables (`dh_app`), and the wall is forced on that role too. The function is declared with a fixed search path and is granted to that role only (not to PUBLIC), but it does not run with more rights than the application itself; what keeps it to one exact code is the read only rule above. A separate owner role with more rights would need an administrator to create it on every installation, which the installer does not do in this round.

## Tables still outside the wall, and why

| Table | Why it is outside |
|---|---|
| `organisations` | The names of organisations are needed before an organisation is chosen (login, switching organisation) and across a link (the clinic sees the lab's name). It holds names, kind, currency and time zone only. |
| `users` | One login can belong to several organisations, and the login happens before an organisation is known. Each organisation reaches its people only through `memberships`, which is behind the wall. |
| `persons` | The identity of a patient (name, phone, birth date). Every query reaches it through `patients`, which is behind the wall. Fencing it directly is not safe in this round: a new person row is written before its patient row exists, and the wall would then hide the new row from the statement that writes it. Pending: a change of the order of writing, then a wall on `persons`. |
| `hub_links`, `share_links` | Patient and guest links opened without a login: the row is found by the hash of the token before any organisation is known. Each row carries its organisation, and every query after the lookup runs inside that organisation. |
| `msg_hooks` | The address Meta calls for WhatsApp delivery states is looked up by its secret hook id before an organisation is known (WhatsApp stays switched off). |
| `schema_migrations` | The list of database changes already applied. No organisation data. |

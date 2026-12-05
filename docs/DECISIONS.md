# Decisions

The Phase 0 plan left nine decisions for the owner. On 5 December 2026 the owner asked us to take them ourselves, write each one here with its reason, and keep building. Three rules decide every item:

1. Nothing that costs money: no purchase, no subscription, no top up.
2. A desktop version, if one is made, is a thin wrapper around the same web app, not a second program.
3. Everything lives inside the web app.

Each decision below stands until the owner changes it. A change is one line in this file and the work it names.

## 1. Product name

**Decision:** Dental Hub.

**Reason:** the name is already on every screen, both logos, the printed papers, the installer and the repository. A new name would cost a design round and change nothing in what the system does.

**Done:** nothing to change.

## 2. Build plan

**Decision:** Plan A, our own modular system. It runs on a computer the clinic already owns (local server mode). No paid hosting.

**Reason:** Plan A is what has been built across eight rounds. Plan B and any rented server cost money every month. Plan A's own install runs on Windows with a built in PostgreSQL, so a clinic needs no outside service to go live.

**Done:** the owner's Windows installer (`scripts/install.mjs`) installs the server as a Windows service with its own database. No cloud mode is built or offered.

## 3. Desktop shell

**Decision:** no separate desktop program. The desktop version is the web app installed from the browser as its own window, using a web app manifest. The Tauri shell in `desktop/` is parked: kept in the repository, not built, not shipped.

**Reason:**
- The manifest is part of the web app itself, so the window shows exactly the same code as the browser. There is nothing extra to build, sign, update or support.
- A Tauri or Electron installer needs a code signing certificate, which is paid, to avoid the "unknown publisher" warning on Windows. A Mac build needs a paid Apple developer account.
- The Tauri shell was never built or run anywhere.

**Done in this round:**
- `web/public/manifest.webmanifest` with the app name, the teal theme colour and 192 and 512 pixel icons made from `web/public/brand/app-icon.svg`.
- A link to it in `web/index.html`.
- Checked in Chromium on 5 December 2026. It found no installability errors, and the server sends the manifest as `application/manifest+json`.

**How a clinic uses it:**
- **On the server computer:** open the app in Chrome or Edge and choose Install. The address there is `http://localhost`, which the browser treats as safe.
- **On the other computers in the clinic:** they open the server by its network address over plain http, and browsers only offer Install on https. Use Chrome's "Create shortcut" with "Open as window" instead. It gives the same separate window without the address bar.

## 4. Visual direction

**Decision:** Direction 1 (Daylight).

**Reason:**
- The app is already built in it: a light grey background (`--ground: #F3F6F7`), white cards, the teal accent (`--accent: var(--teal-700)`), 14 pixel text and 44 pixel controls on touch screens.
- It is the only direction that meets the 44 pixel rule on desktop and tablet with one layout.

**Done:** nothing to change.

## 5. Phase order

**Decision:** no fixed phase order from now on. Each round takes the owner's ordered list, as rounds 5 to 8 did.

**Reason:** the Phase 0 question was whether imaging should move earlier. Imaging is already built: the X-ray viewer, the CBCT viewer, segmentation, implant planning, and this round's panoramic curve, bone thickness and canal search. So the old order no longer controls anything.

**Done:** nothing to change.

## 6. Where the code lives

**Decision:** the owner's public GitHub repository `dental-hub`. GitHub Actions builds and tests it.

**Reason:**
- GitHub Actions minutes are free for public repositories, so the Windows test and install workflows cost nothing.
- A private repository would make the Windows minutes count against a monthly allowance.
- Because the repository is public, no key, password or real patient data is ever committed (the owner's rule).

**Done:** the owner's two workflows (`windows-smoke.yml`, `windows-install.yml`) stay as he wrote them.

**Delivery:** code comes as a zip on Drive (`delivery-dental-hub`), because pushing from this workspace is not possible.

## 7. Data location

**Decision:** patient data and images stay on the clinic's own computer, inside the building. Backups go to a second disk in the same building. No copy goes to any outside server.

**Reason:** it costs nothing, it needs no hosting contract, and it keeps patient records under the clinic's own control.

**Checked in this round:**
- The web app loads nothing from outside hosts: no outside fonts, no CDN scripts.
- The server reaches outside hosts only for things a user switches on and fills in: a courier tracking link, and WhatsApp through Meta, which stays switched off because Meta charges per message.
- Email goes only through the clinic's own mail account.

**Done:** nothing to change.

## 8. Normal clinic computer

**Decision:** Windows 10 or 11 (64 bit), Core i5, 8 GB memory, SSD, built in graphics. The server computer: 16 GB memory, a second disk for backups.

**Reason:** this is the Phase 0 assumption, and every limit in the app is sized for it.

Two choices follow from it:
- The dictation model stays at Whisper small (it runs faster than speech on an idle machine). It changes only after the owner measures medium and large-v3-turbo, as he asked.
- The CBCT screens build the panoramic view and cross sections from the loaded volume without a second copy of it.

**Done:** nothing to change.

## 9. Three outside checks (lawyer, tax adviser, medical device consultant)

**Decision:** none is hired, because each costs money. Every feature that would depend on their answers stays in the safe position, and the question stays marked Pending source.

| Question | Safe position in the app until it is answered |
|---|---|
| Medical device rules for the AI and measuring tools | Every AI or rule result says on screen that it is an estimate to be checked by the dentist. Nothing is described as a diagnosis. The CBCT tools write their limits beside each number: the canal width reads about 0.3 mm wide, and every accuracy figure was measured on made jaws, not on a patient. |
| Egyptian tax and e-invoicing | The tax e-invoice document is prepared, not signed and not sent to the tax authority. |
| Software licences of the AI models | Internal use only, as the owner decided. AGPL parts are not sold or handed to another organisation. Whether internal use creates any duty stays Pending source (docs/AI-LICENSING.md, item 5). |

**Done in this round:** the CBCT limits are now written beside the numbers themselves, on the CBCT screen and in the printed plan.
- Each automatic canal shows its width with "reads about 0.3 mm wider than the canal", and its path accuracy with "on made jaws; not tested on a patient".
- Each bone thickness row has a column "How far off": up to 0.28 mm on made jaws, not tested on a patient.
- A nerve distance that uses an accepted automatic canal carries the same made-jaw note.

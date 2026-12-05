# Dental Hub brand guide

Version 1, 5 December 2026. This is the rule book for how the product looks: the name, the logo, the colours, the type, the icons and the shapes.
Everything here is original work made for this project. No third party logo, icon set, picture or font file was copied in. The fonts are free (OFL 1.1) and come from the npm packages already in the project.
"Dental Hub" and the tooth mark are working placeholders. The owner can replace the name, the mark or the colours: the last section says which files to change.

## 1. Name

| Language | Write it like this | Do not write |
|---|---|---|
| English | Dental Hub | DentalHub, Dental hub, DENTAL HUB, DH |
| Arabic | دنتال هب | دينتال هاب, دنتل هب, Dental Hub inside an Arabic sentence when the Arabic name fits |

1. Two words, one space. Capital D and capital H in English.
2. In the logo the first word is in ink and the second word is in teal. In running text the name has one colour, the colour of the text around it.
3. Weight 600 (semi bold). English letter spacing: minus 0.012 em. Arabic: no letter spacing, ever, because it breaks the joins between letters.
4. The old "DH" square is retired. Do not bring it back as a short form.

## 2. Logo

The mark is one tooth outline, the same on both sides of its middle line, with a second tone on its right half. Two halves that meet in the middle: the hub.
It was drawn on a 64 unit grid as one closed path with smooth curves, so it stays sharp from 16 pixels to a poster.

| File (in `web/public/brand/`) | What it is | Use it for |
|---|---|---|
| `mark.svg` | The tooth alone, teal and bright teal | Inside the app next to the live name, small spaces |
| `mark-white.svg` | The tooth alone, white and mint | Dark backgrounds, the imaging viewer |
| `logo-en.svg`, `logo-ar.svg` | Mark and name on one line | Documents, slides, the website, invoices |
| `logo-en-white.svg`, `logo-ar-white.svg` | The same for dark backgrounds | Dark slides, video |
| `app-icon.svg`, `logo-512.png` | White tooth on a teal rounded square, 512 pixels | App icon, phone home screen, social profile |
| `mark-512.png` | The teal tooth on a clear background, 512 pixels | Where SVG is not accepted |
| `logo-en.png`, `logo-ar.png` | The one line logo as a picture | The README, email signatures |
| `favicon.svg` (also at `web/public/favicon.svg`) | The app icon tuned for 16 pixels | Browser tab |

How the files are made: `python3 scripts/make-brand.py` draws all of them from one description. The names in the SVG logos are outlines, not text, so they look the same on a computer that does not have the fonts. Inside the app the name is live text next to `mark.svg`, so it follows the language switch.

Rules:
1. English: the mark is on the left of the name. Arabic: the mark is on the right, and the name reads right to left.
2. Clear space: keep at least half the height of the mark empty on every side.
3. Smallest size: 16 pixels for the mark or the app icon, 20 pixels of height for the one line logo.
4. On white or light grey use the teal mark. On dark use the white mark. On a photo, put the app icon (the teal square) instead of the bare mark.

Do not: stretch it, turn it, add a shadow or an outline, recolour one half only, put the teal mark on a teal background, write the name in another font next to the mark, or draw a face on the tooth.

## 3. Colour

One palette drives the whole app. Every colour has a name in `web/src/styles.css` (the `:root` block at the top) and the rules use the names.

### Brand teal

| Name | Hex | Use |
|---|---|---|
| Teal 700 `--accent` | #0F766E | The brand colour. Main buttons, links, the selected state, the left half of the mark |
| Teal 900 `--accent-ink` | #0B5750 | Button hover, text on teal tints |
| Teal 500 `--accent-bright` | #14A79A | The right half of the mark, charts. Never for text |
| Teal 200 | #A9D9D3 | Lines on teal tints, text selection |
| Teal 100 `--accent-soft` | #E3F3F1 | Background of the selected menu item and of teal chips |

### Text, surfaces and lines

| Name | Hex | Use |
|---|---|---|
| Ink `--ink` | #16202A | Main text |
| Muted `--muted` | #55616E | Secondary text, labels, table headings |
| Grey 600 | #6B7785 | Edges of neutral calendar blocks, small hints |
| Grey 500 | #8A949E | Edges and icons only, not body text |
| Ground `--ground` | #F3F6F7 | Page background |
| Surface `--surface` | #FFFFFF | Panels, tables, inputs |
| Surface 2 | #F8FAFB | Table headings |
| Hover | #F6FAFA | Row under the mouse |
| Chip | #EEF1F4 | Neutral chips and neutral calendar blocks |
| Line `--line` | #DDE3E8 | Borders of panels and inputs |
| Line soft | #E8ECF0 | Lines between table rows |
| Line strong | #B8C2CC | Border under the mouse, dividers that must show |

### Colours with a meaning

Each has four steps: text, a middle tone for edges, a soft background and a line. A meaning colour is never used for decoration.

| Meaning | Text | Middle | Soft background | Line |
|---|---|---|---|---|
| Danger: overdue, unpaid, delete, too close | #B42318 (on tints #8A1C12) | #B42318 | #FDECEA | #F0B4AD |
| Success: paid, completed, approved | #14532D | #2E7D4F | #E6F4EA | #A7D7B5 |
| Warning: waiting, part paid, low stock | #7A4600 | #C98A00 | #FFF4DB | #E7C678 |
| Info: in progress, booked | #1E3A8A | #1D4ED8 | #E7EEFB | #BFD0F7 |
| Violet: notes, special markers | #4C1D95 | #6D28D9 | #F1EAFB | #D6C7F5 |

### Dark imaging theme

Radiographs, CBCT slices and 3D scans are read on a dark screen, so the viewer has its own dark palette. Nothing else in the app is dark.

| Name | Hex | Use |
|---|---|---|
| Imaging background | #0B0E11 | Behind the picture |
| Imaging panel | #14191E | Buttons and side panels |
| Imaging line | #2B333B | Borders |
| Imaging ink | #E6EAEE | Text |
| Imaging muted | #8A949E | Secondary text |
| Imaging accent | #3FB5A8 | Selected tool, focus (a lighter teal that shows on dark) |
| Finding colours | #FFD166 suggestion, #FF8A7A low confidence, #34D399 confirmed by a dentist | Boxes drawn over the picture |

### Contrast checks

Computed with the WCAG 2 formula. AA needs 4.5 to 1 for normal text and 3 to 1 for large text and graphics. AAA needs 7 to 1.

| Pair | Colours | Ratio | Result |
|---|---|---|---|
| Ink on surface | #16202A on #FFFFFF | 16.5 : 1 | AAA |
| Ink on ground | #16202A on #F3F6F7 | 15.2 : 1 | AAA |
| Muted on surface | #55616E on #FFFFFF | 6.3 : 1 | AA |
| Muted on ground | #55616E on #F3F6F7 | 5.8 : 1 | AA |
| Teal 700 on surface (links, the name) | #0F766E on #FFFFFF | 5.5 : 1 | AA |
| White on teal 700 (main button) | #FFFFFF on #0F766E | 5.5 : 1 | AA |
| White on teal 900 (button hover) | #FFFFFF on #0B5750 | 8.4 : 1 | AAA |
| Teal 900 on teal 100 (selected menu item) | #0B5750 on #E3F3F1 | 7.4 : 1 | AAA |
| Teal 500 on surface | #14A79A on #FFFFFF | 3.0 : 1 | Graphics only, never text |
| Danger on surface | #B42318 on #FFFFFF | 6.6 : 1 | AA |
| Danger ink on danger soft | #8A1C12 on #FDECEA | 8.1 : 1 | AAA |
| Success on success soft | #14532D on #E6F4EA | 8.0 : 1 | AAA |
| Warning on warning soft | #7A4600 on #FFF4DB | 7.1 : 1 | AAA |
| Info on info soft | #1E3A8A on #E7EEFB | 8.9 : 1 | AAA |
| Violet on violet soft | #4C1D95 on #F1EAFB | 9.3 : 1 | AAA |
| Ink on chip | #16202A on #EEF1F4 | 14.5 : 1 | AAA |
| Grey 600 on surface | #6B7785 on #FFFFFF | 4.6 : 1 | AA |
| Grey 500 on surface | #8A949E on #FFFFFF | 3.1 : 1 | Large text and graphics only |
| Imaging ink on imaging background | #E6EAEE on #0B0E11 | 16.0 : 1 | AAA |
| Imaging muted on imaging background | #8A949E on #0B0E11 | 6.3 : 1 | AA |
| Imaging accent on imaging background | #3FB5A8 on #0B0E11 | 7.7 : 1 | AAA |
| Imaging ink on imaging panel | #E6EAEE on #14191E | 14.6 : 1 | AAA |

Colour is never the only carrier of meaning: a status also has its word, and a low confidence finding also has a dashed border and the words "Low confidence".

## 4. Type

| Item | Rule |
|---|---|
| English font | IBM Plex Sans (free, OFL 1.1), npm package `@fontsource/ibm-plex-sans`, served from the app, never from the internet |
| Arabic font | IBM Plex Sans Arabic (free, OFL 1.1), npm package `@fontsource/ibm-plex-sans-arabic`. Same family, so the two scripts match in weight and height |
| Weights | 400 text, 500 light emphasis, 600 headings, buttons and the name. No italics, no weight above 600 |
| Sizes | Page title 22, section title 16, card title 14, body 14, tables and chips 12 to 13, small notes 11. Nothing under 11 |
| Line height | 1.45 for text |
| Numbers | Always Western digits (0 to 9), with equal widths in tables (`.num`), and always left to right, also inside Arabic text: phone numbers, money, tooth numbers, dates |
| Arabic | Never letter spaced and never stretched with kashida. Arabic text is sized the same as English; the two fonts are already matched |

## 5. Icons

The menu icons are drawn in the app from path data (the `MENU` list in `web/src/App.tsx`), not taken from an icon library.

| Item | Rule |
|---|---|
| Grid | 20 by 20 units, drawn at 22 pixels, with about 3 units of empty margin |
| Style | Outline only, no fill. Stroke 1.6 units. Round line ends and round joins |
| Colour | The colour of the text next to it (`currentColor`): muted when idle, teal 900 when selected |
| Shapes | Simple geometry: straight lines, circles and one radius. One idea per icon, no detail smaller than 2 units |
| New icons | Draw on the same grid with the same stroke. Do not mix in filled icons, emoji or icons from another set |
| In buttons | Text first. A symbol alone is allowed only for well known actions in the viewer (zoom, rotate, mirror) and always has a spoken label |

## 6. Shape, space and depth

| Item | Value |
|---|---|
| Corner radius | 6 for chips, 10 for buttons, inputs and menu items, 12 to 14 for panels and cards, 99 for pills |
| Control height | 36 pixels with a mouse, 44 pixels on a touch screen. Table rows 34 and 44 |
| Spacing steps | 4, 8, 12, 16, 20, 24. Panels have 14 to 16 inside. Gaps between controls are 8 |
| Borders | 1 pixel, line colour. Panels are separated by borders, not by shadows |
| Shadow | Only for things that float above the page: menus, windows, drawers. One soft shadow, ink at 12 percent. Never on buttons or cards |
| Focus | A 2 pixel teal outline on anything reached with the keyboard |
| Motion | Short and small: 0.1 to 0.12 seconds, only for the menu opening and hovers |

## 7. Arabic and right to left

1. The whole screen mirrors: the menu moves to the right, text aligns right, arrows and "next" point left. The code uses start and end, never left and right.
2. These do not mirror: numbers, phone numbers, money, dates, tooth numbers, the tooth chart (it stays as the dentist sees the mouth), radiographs, charts with a time axis.
3. Arabic wording is Egyptian clinic language written for the staff, not a word for word translation.
4. Every new screen text needs its Arabic. The browser test fails when one is missing.

## 8. Do and do not

| Do | Do not |
|---|---|
| Use teal for the one main action on a screen | Colour several buttons teal on one screen |
| Use meaning colours only for their meaning | Use red or green as decoration |
| Keep panels white on the grey ground | Add gradients, glows or drop shadows on cards |
| Show real radiographs and real 3D models with their credit | Use cartoon teeth, clip art or stock smiles |
| Say plainly when something is an assisted suggestion | Present a suggestion as a diagnosis, in words or in colour |
| Keep numbers left to right in Arabic | Translate digits or mirror the tooth chart |

## 9. Changing the brand later

| To change | Edit |
|---|---|
| The colours | The `:root` block at the top of `web/src/styles.css`, and the colour names at the top of `scripts/make-brand.py`, then run the script |
| The mark | The `TOOTH` path in `scripts/make-brand.py`, then run the script. Every logo file, the app icon and the favicon are rebuilt |
| The name | The `Brand` piece in `web/src/App.tsx` (the live name), the two words in `scripts/make-brand.py`, the page title in `web/index.html` |

## Assumptions

1. The Arabic name is the English name written in Arabic letters, "دنتال هب", because the owner called the product Dental Hub in both languages. An Arabic name with a meaning of its own was not invented.
2. Teal 700 (#0F766E) from the approved Direction 1 stays the brand colour. The brighter teal 500 was added only for the second half of the mark.

## Pending source

1. Trademark check: nobody has checked whether "Dental Hub" or a similar tooth mark is registered in Egypt or elsewhere. Do this before the name goes on anything public.

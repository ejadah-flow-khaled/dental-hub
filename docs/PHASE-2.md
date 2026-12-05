# Phase 2 report: tooth chart, treatment plan, invoices and payments

## What was built, in plain language

1. **Procedures and prices.** A catalogue of 50 sample procedures in 12 categories (fillings, root canal, crowns, implants and so on), each with a code, an English and Arabic name and a price. Three price lists (Standard, Insurance at 80 percent, VIP at 120 percent). Prices are edited directly in a grid in Settings.
2. **Tooth chart (odontogram).** Our own drawing of every tooth, adult (32) and child (20), numbered the FDI way (the two digit numbering dentists use, 11 to 48). Screen left is always the patient's right and the chart never flips in Arabic. Each tooth shows a side view with roots and a five surface box.
3. **Charting.** Pick a procedure, click a tooth and it is added. Fillings ask for the surfaces first. Colour tells the status: amber dashed = planned, blue = in progress, teal = completed, grey = old work, red = a finding such as caries or fracture.
4. **Clinical entry rule.** The server refuses any chart change unless the patient has an appointment today that is Checked In or In Progress. The screen shows a warning banner and disables the buttons.
5. **Treatment list.** Every charted procedure with doctor, status, price, discount and net. Totals for planned, in progress and "completed, not invoiced".
6. **Invoices.** One click turns the completed, not yet invoiced procedures into an invoice, with an optional invoice discount and insurance share. An issued invoice is locked. Corrections happen through a credit note (a document that reduces an invoice without editing it).
7. **Payments.** Cash, card, bank transfer, wallet or insurance. Part payments are allowed. An over payment is kept as patient credit and is applied to the next invoice automatically. Deleting a payment needs its own permission and puts the balance back.
8. **Finances page.** Invoices list and payments list with search, date range, filters, sorting, column chooser, 15 rows per page, export to CSV (a file Excel opens) and a totals bar.
9. **Invoice page.** A clean print layout with a QR code. The patient file also has a QR code that opens the file after login.

## Test checklist

1. `npm run build`, `npm run seed`, `npm start`, open http://localhost:4300 and log in as `it@smilepoint.test` with `Demo@2026`.
2. Dashboard: open a patient whose status is Checked In. Open the Chart tab. The green banner says clinical entry is open.
3. Choose "Composite filling", click two surfaces on tooth 36, press Add. The surfaces turn amber on the chart and a row appears in the treatment list.
4. Choose category Crown, choose a crown, click tooth 11. It is added in one click.
5. Change both rows to Completed. "Completed, not invoiced" shows the sum.
6. Press Create invoice, then Issue invoice. The invoice page opens with a QR code.
7. Press Record payment, enter 500, save. Status becomes Part paid and Remaining drops by 500.
8. Press Credit note, enter an amount and a reason. Remaining drops again and the note is listed.
9. Open the patient again: tabs Operations, Invoices and Payments show the same numbers.
10. Open a patient whose appointment is only Confirmed. The Chart tab shows the amber warning and nothing can be added.
11. Finances: filter invoices by Unpaid, sort by Remaining, press Show analytics, press Export.
12. Settings, "Procedures and prices": change one VIP price, then check it in the chart with the VIP price list.
13. Switch to Arabic. The chart stays in the same orientation, everything else flips.
14. Log in as `viewer@smilepoint.test`. No prices, no money, no editing.
15. Logs: every action above is listed with user and time.

## Automated test results

17 of 17 tests pass (9 Phase 1, 8 Phase 2). Speed on the full sample data (16,000 patients, 32,000 invoices): chart 8 ms, invoices with totals 50 ms, unpaid filter 35 ms, payments with totals 86 ms.

Two faults were found by the screenshots and fixed in this phase:
1. The invoice list showed the money total where the row count belongs. A test now guards it.
2. After midnight Cairo time the dashboard opened on yesterday. It now takes the date from Cairo time.

## Assumptions

1. Prices are whole Egyptian pounds with no VAT line. Dental services are treated as exempt. Pending source: tax adviser.
2. Invoice and payment numbers run in one sequence per organisation, not per branch.
3. Over payments become patient credit, not change returned.
4. Discount per line needs the permission `chart.price`. Credit notes need `invoices.credit`.
5. A procedure on an invoice cannot be edited or deleted.
6. Tooth numbering is FDI only. Universal (1 to 32) numbering is not offered yet.

## Pending source

1. E-receipt (ETA) format and whether clinics of this size must issue it now.
2. The exact wording a printed invoice must carry (tax registration number, commercial register).
3. Insurance price agreements per company. The sample uses one Insurance list.

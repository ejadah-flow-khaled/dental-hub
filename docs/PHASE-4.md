# Phase 4 report: lab orders, expenses, treasury, inventory, associates

## What was built

1. **Lab orders.** Patient, lab, item, teeth, shade, due date, cost. Status steps: draft, sent, at the lab, received, try in, delivered, remake, canceled. An order cannot be sent without a lab. Sent and received dates fill themselves. Late orders are red and counted on the menu badge. The first time work comes back, the lab's bill becomes an unpaid expense automatically.
2. **Associates.** Labs, suppliers, insurance companies, referring doctors, each with a statement: bills, payments, open lab orders, approvals, and what we owe.
3. **Expenses.** Category, paid to, amount, date, due date. Part payment allowed. The amount can never go below what was already paid.
4. **Treasury per branch.** Each branch has a cash box, a bank account and a mobile wallet (more can be added). Every patient payment lands in the right box by itself: cash to the cash box, card and transfer to the bank, wallet to the wallet. Paying an expense takes money out and is refused if the box does not hold enough. Deposit, withdrawal, transfer between boxes, and "Close the day": staff type the counted amount, the system shows the expected amount and records the difference.
5. **Income tab.** All money in, with totals and export.
6. **Inventory.** Items with unit, cost and reorder level. Quantity per branch. Purchase, usage, transfer between branches, adjustment. Stock can never go below zero. Items at or under the reorder level are flagged and counted on the menu badge.
7. **Dashboard tabs.** "Payments" (today by method, box balances, list) and "Inventory" (reorder now, used today).

## Test checklist

1. Lab Orders: press "+ Lab order", choose a patient and "Zirconia crown", save as draft. Change status to Sent without a lab: refused. Choose a lab, then Sent, then Received.
2. Finances, Expenses: a new expense "Lab order N: Zirconia crown" exists, unpaid.
3. Press Pay on it, choose the cash box. The box balance on the Treasury tab drops by the same amount.
4. Try to pay an expense larger than the box balance: refused with the balance in the message.
5. Record a patient payment in cash. The cash box rises by that amount. Delete the payment: it drops back.
6. Treasury: Transfer 1,000 from cash to bank. Both balances change, the total stays.
7. Treasury: Close the day with a counted amount 20 lower. The difference of minus 20 is recorded.
8. Inventory: record Usage larger than the stock: refused. Record a Transfer to the other branch.
9. Associates, Labs: open Statement for a lab.

## Automated tests

Lab order rules and the automatic expense. Treasury: payment in, deletion out, overdraw refused, transfer keeps the total, closing difference, and one check over the whole organisation: money in the boxes from patients equals the patient payments. Stock never below zero.

## Assumptions

1. Card and bank transfer payments land in the branch bank box, insurance payments too.
2. One lab bill per lab order, created when the work is first received.
3. Stock is counted per item and branch. Batch numbers and expiry dates are not tracked.
4. Day closing records the difference. It does not block the next day.

## Pending source

1. Whether clinics want expiry date tracking for anaesthetic and implants (it is a common regulatory ask).
2. Bank reconciliation rules with real bank statements.

# Phase 6 report: analytics, salaries, tasks, alerts, attendance, settings, logs

## What was built

1. **Analytics.** Money by month (invoiced, collected, expenses), appointments and no show rate, new patients, revenue by doctor, by treatment type and by branch, payments by method, expenses by category, unpaid invoices by age, top procedures, where patients come from, leads by stage and by source with how many became patients, lab orders and average lab days. Date range, branch filter, print. Money charts need their own permission. Charts are drawn by our own code.
2. **Dashboard "Summary" tab.** The month so far.
3. **Salaries.** Base salary and commission percent per person. Commission is a percent of the doctor's completed work in the month. Bonus and deduction per month. "Pay" writes an expense, takes the money from the chosen box and freezes that month.
4. **Attendance.** A clock in and clock out button in the top bar, a list with hours, and days present on the salary sheet.
5. **Tasks.** Title, assigned to, due date, priority. A panel opens from the top bar with a red count of what is due.
6. **Alerts.** Late lab orders, items to reorder, overdue expenses, insurers that have not answered, approvals about to expire, tasks due. Red counts on the menu icons.
7. **Settings.** Clinic profile (prints on invoices), rooms, visit types, expense categories, treasury boxes, besides users, groups, branches and prices from earlier phases.
8. **Logs.** Every create, edit, delete, export, login, file view and share link opening is recorded and cannot be changed. Deleted records of every module can be restored from one screen.
9. **Permissions.** 88 permissions in 6 default groups: IT, Branch Manager, CRM Specialist, Accountant, Doctor, Viewer.

## Test checklist

1. Analytics: press "90 days". Every chart redraws. Log in as `reception@smilepoint.test`: Analytics is not in the menu.
2. Associates, Salaries: press Edit on a doctor, set a bonus, save. Net changes.
3. Press Pay, choose the bank box. The row shows Paid. Finances, Expenses shows "Salary 2026-12: name" as paid.
4. Press "Clock in" in the top bar. It turns green. Associates, Attendance lists it.
5. Press Tasks, add a task for today. The red count rises. Tick it: it leaves the list.
6. Press Alerts, click a line: it opens the right screen.
7. Settings, Clinic profile: type a tax registration number, save, open any invoice: it prints under the clinic name.
8. Delete a lab order. Logs, Deleted records: press Restore. It is back.

## Automated tests

Commission arithmetic, pay once, month frozen. Viewer blocked from every money screen. Another organisation cannot edit our records. Analytics returns 12 months.

## Assumptions

1. Commission is on completed work after discounts, not on money collected.
2. Attendance is a simple clock. No shifts, late rules or overtime.
3. Salary has no tax or social insurance calculation.

## Pending source

1. Egyptian payroll tax and social insurance rules. A payroll accountant must define them before this is used for real salaries.
2. The spec asked for about 110 permissions. 88 are defined. The remaining ones should come from real clinic needs, not be invented to reach a number.

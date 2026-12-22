# F14 — Salary Payments

> **Status: 🚧 IN PROGRESS** · Issue: [lIbincherian/TPLPayroll#81](https://github.com/lIbincherian/TPLPayroll/issues/81)
>
> Part 1 (payments, balances, the two payments pages, navigation, audit log) is built. See [Still to do](#still-to-do).

## Goal

Record what was actually paid to each employee and work out what is still owed, per salary week and overall. Adjustments change what is **owed**; payments record money **handed over**. The two stay separate.

## User Stories

1. As the payroll owner, I want to enter one amount for many people and change individual amounts, so that recording a payout to everyone takes one save.
2. As the payroll owner, I want to record a payment without choosing a week, so that it settles the oldest unpaid salary first.
3. As the payroll owner, I want to tie a payment to a salary week, so that I can settle that week ahead of older ones.
4. As the payroll owner, I want the total owed, paid and outstanding across all employees, so that I know what is still to be paid.
5. As the payroll owner, I want each employee's balance week by week and a list of their payments, so that I can answer their questions.
6. As the payroll owner, I want employees who left to stay listed until they are settled, so that nobody is forgotten.
7. As the payroll owner, I want to void a wrong payment or batch with a reason, so that the record stays honest.

## Rules

### Balances

Only payments are stored. Which week a payment settled is calculated on every read, in integer paise, by `lib/allocation.ts`:

1. Take the tracked weeks with an approved or revised run, current revision only, oldest first. Owed is net pay, or ₹0 when net pay is negative.
2. Leave out voided payments. Sort the rest by payment date, then batch created time, then payment id.
3. Payments tied to a week settle that week first. Any excess joins the overall pool. If the employee has no pay for that week any more, the whole payment joins the pool.
4. The pool settles weeks oldest first.
5. What remains is Paid ahead.

A week is `Nothing due` when it owes ₹0, `Paid` when its balance is ₹0, `Part paid` when some is paid, and otherwise `Unpaid`.

Always true: `owed − paid = outstanding − paid ahead`; nobody has both an outstanding balance and money paid ahead; the order the inputs arrive in makes no difference. "Paid" is every payment that isn't voided, money paid ahead included.

### Worked examples

| # | Weeks (net pay) | Payments | Result |
|---|---|---|---|
| 1 | W1 4,500, W2 5,000 | overall 2,000 × 3 | W1 paid; W2 part paid, balance 3,500 |
| 2 | W1 4,500, W2 5,000 | overall 2,000, then W2-tied 6,000 | W2 paid; W1 balance 1,500; paid ahead 0 |
| 3 | W1 3,000 | overall 4,000 | paid ahead 1,000. When W2 (2,500) is approved: W2 balance 1,500, paid ahead 0 |
| 4a | W1 corrected 4,500 → 4,000, W2 5,000 | W1-tied 4,500 | W1 paid; 500 moves to W2, balance 4,500 |
| 4b | W1 corrected 4,500 → 4,800, W2 5,000 | W1-tied 4,500 | W1 balance 300; W2 unpaid |
| 5 | employee removed from W1 by a correction, W2 1,500 | W1-tied 2,000 | W2 paid; paid ahead 500 |
| 6 | W1 −300, W2 2,000 | overall 2,000 | W1 nothing due; W2 paid; paid ahead 0 |

Each one is a named test in `src/features/salary-payments/__tests__/allocation.test.ts`.

### Start week

- Until the owner chooses the "Track payments from" week, nothing shows as owed and no payment can be recorded. Earlier weeks count as fully paid.
- It is a Thursday from the earliest approved week to the current IST pay week. It can move earlier within that range at any time, and later only while every payment is voided.

### Recording

- A single payment is a batch of one. A batch shares its date, week, note and an optional method (GPay, bank transfer or cash); each person has an amount, and optionally a reference and "Paid to".
- Amounts are above 0 with at most 2 decimals. The date is between the start week's Thursday and today (IST). Nobody is in a batch twice, and a batch has at most 1,000 people.
- A week-tied batch needs a tracked, approved week with everyone in its current revision; otherwise it is refused and the people are named.
- **More than owed:** compared with the week's balance when tied, otherwise with everything outstanding. Nothing is saved until the user confirms.
- **Resubmits:** the client makes the batch id once per entry. The same id with the same content is reported as already saved; with different content it is refused.
- Recording, voiding, start-week changes and the on/off switch share one advisory lock, and each writes one audit entry (`SALARY_PAYMENT`) in the same transaction.

### Voiding

Payments can't be edited or deleted. Voiding needs a reason and works for one payment or for what is still active in its batch. Voided payments stay visible, struck through, and stop counting.

### Turning payments off

- "Salary payments" in Settings (`Settings.salaryPaymentsEnabled`) is on by default, also when there is no settings row. It saves on toggle, and the menu follows without a reload.
- Off hides Payments and refuses recording, voiding and start-week changes with `PAYMENTS_OFF`. Nothing is deleted: payments, voids, balances and the start week are the same when it is turned on again.
- Payroll carries on, so weeks approved while payments are off show as owed afterwards, until their payments are recorded.
- The switch is read inside the lock, before any other database check. Recording first looks for a saved batch, so a resubmit of one is still reported as already saved.
- Each real change writes one `SALARY_PAYMENT` audit entry with the old and new values. The audit log keeps showing payment entries while payments are off.
- If the switch can't be read, the menu and profile still show Payments, the payment pages show their load error, and nothing can be saved.

## Screens

| Screen | What it does |
|---|---|
| `/payments`, not set up | One card to choose the start week |
| `/payments` | Totals (Paid ahead on its own), the employee list with Owing, Paid ahead and All filters and search, and changing the start week |
| Batch entry on `/payments` | Shared details, then a tick and an amount per person. Ticking fills `min(default amount, balance)`; an amount the user typed is never overwritten |
| `/payments/[employeeId]` | Week-by-week balances, every payment, recording one payment, and voiding |
| Both pages, payments turned off | One card that says so, with a link to Settings. No employee or payment data is loaded, so an unknown employee gets the card too |
| `/settings`, "Salary payments" | The on/off switch and what turning it off does |

"Payments" follows "Adjustments" in the sidebar and the mobile menu, and the employee profile links to that employee's payments. Both links are hidden while payments are off.

## E2E Tests (`e2e/salary-payments/`)

1. Set up → batch with one changed amount and an overpayment confirmation → employee page → void → Paid ahead used by a newly approved week → audit log.
2. The payment screens fit a 375 px phone without the page scrolling sideways.
3. Payments turned off in Settings: the menu link goes without a reload, direct links show the card, and the balance is the same once turned on again.
4. An entry that was open when payments were turned off is refused and keeps what was typed.
5. An unknown employee gives the not-found page.

## Still to do

Left out of part 1, for a follow-up issue:

- **Payroll run page:** Paid, Balance and Status per employee, "Record payments for this week", and a one-line note for weeks that aren't tracked.
- **The `/payments?record=1&week=YYYY-MM-DD` link** that opens the batch entry for a week.
- **Summary Excel and PDF:** `Paid` and `Balance` columns after `Net Pay`, and filling in `Paid Name (if diff.)` and `Payment Date`. Both files keep their 16 columns until then.
- **`getWeekSettlements(weekStart, employeeIds)`**, the per-week read those two need, with the joined payment dates and names.

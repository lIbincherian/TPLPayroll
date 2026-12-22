import { test, expect, type Page } from '@playwright/test'
import prisma, { cleanupTestData, createEmployee, getAuditRows, seedApiWeek, utcDate } from '../utils/db'
import { generateAndApprovePayroll } from '../utils/payroll-ui'

// Salary payments (F14): set up → batch → employee page → void → money paid ahead used by a newly approved week.
//
// Two pre-history weeks. Week 1 (3-9 Jul 2025) is seeded with an approved run; week 2 is approved in the UI.
//   Asha Nair    E2E-PAY-9001  4,500 in week 1, 48 h x 62.50 = 3,000 in week 2
//   Biju Thomas  E2E-PAY-9002  3,000 in week 1, not in week 2
//   Celin Dsouza E2E-PAY-9003  2,000 in week 1, resigned
//
// The list also holds the base's real employees, so every check is on a test employee's own row.

const WEEK_1 = '2025-07-03'
const WEEK_2 = '2025-07-10'
const ASHA = 'E2E-PAY-9001'
const BIJU = 'E2E-PAY-9002'
const CELIN = 'E2E-PAY-9003'

const ZERO_TOTALS = { totalRegularPay: 0, totalOvertimePay: 0, totalAdditions: 0, totalDeductions: 0, totalNetPayable: 0 }

let originalSettings: { paymentsTrackedFromWeekStart: Date | null; salaryPaymentsEnabled: boolean; updatedAt: Date } | null = null
let ids: Record<string, string> = {}

test.describe.configure({ mode: 'serial' })

/** Puts the Settings row back exactly as the run found it, updatedAt included, or removes it if there was none. */
async function restoreSettings() {
  if (originalSettings) {
    await prisma.$executeRaw`UPDATE "Settings" SET "paymentsTrackedFromWeekStart" = ${originalSettings.paymentsTrackedFromWeekStart}, "salaryPaymentsEnabled" = ${originalSettings.salaryPaymentsEnabled}, "updatedAt" = ${originalSettings.updatedAt} WHERE id = 'singleton'`
  } else {
    await prisma.settings.deleteMany({ where: { id: 'singleton' } })
  }
}

async function seedApprovedRun(weekStart: string, pay: Record<string, number>) {
  const start = utcDate(weekStart)
  const end = new Date(start.getTime() + 6 * 86_400_000)
  const run = await prisma.payrollRun.create({
    data: { payrollWeekStartDate: start, payrollWeekEndDate: end, approvedWeekStart: start, status: 'APPROVED', ...ZERO_TOTALS },
  })
  const revision = await prisma.payrollRevision.create({
    data: { payrollRunId: run.id, revisionNumber: 1, status: 'APPROVED', ...ZERO_TOTALS },
  })
  await prisma.payrollRunEmployee.createMany({
    data: Object.entries(pay).map(([code, netPayable]) => ({
      payrollRunId: run.id,
      payrollRevisionId: revision.id,
      employeeId: ids[code],
      weeklySalaryUsed: 500,
      hourlyRateUsed: 62.5,
      regularHours: 48,
      overtimeHours: 0,
      regularPay: netPayable,
      overtimePay: 0,
      additions: 0,
      deductions: 0,
      netPayable,
    })),
  })
}

test.beforeAll(async () => {
  originalSettings = await prisma.settings.findUnique({
    where: { id: 'singleton' },
    select: { paymentsTrackedFromWeekStart: true, salaryPaymentsEnabled: true, updatedAt: true },
  })
})

test.beforeEach(async () => {
  await cleanupTestData()
  await prisma.settings.updateMany({ where: { id: 'singleton' }, data: { paymentsTrackedFromWeekStart: null, salaryPaymentsEnabled: true } })
  const asha = await createEmployee({ employeeId: ASHA, employeeName: 'Asha Nair' })
  const biju = await createEmployee({ employeeId: BIJU, employeeName: 'Biju Thomas' })
  const celin = await createEmployee({ employeeId: CELIN, employeeName: 'Celin Dsouza', dateOfResignation: '2025-07-09' })
  ids = { [ASHA]: asha.id, [BIJU]: biju.id, [CELIN]: celin.id }
  await seedApprovedRun(WEEK_1, { [ASHA]: 4500, [BIJU]: 3000, [CELIN]: 2000 })
  await seedApiWeek({
    weekStartISO: WEEK_2,
    employees: [asha],
    days: [[8, 8, 8, 0, 8, 8, 8].map((reg) => ({ reg, ot: 0 }))],
  })
})

// afterEach, not afterAll: it also runs when a test fails, before the next spec reads Settings.
test.afterEach(async () => {
  await cleanupTestData()
  await restoreSettings()
})

const row = (page: Page, code: string) => page.getByTestId(`payment-row-${code}`)
const batchRow = (page: Page, code: string) => page.getByTestId(`batch-row-${code}`)

async function setUp(page: Page) {
  await page.goto('/payments')
  await expect(page.getByTestId('start-week-card')).toContainText('All earlier weeks will count as paid')
  await page.getByLabel('First week').selectOption(WEEK_1)
  await page.getByRole('button', { name: 'Start tracking payments' }).click()
  await expect(page.getByTestId('payments-view')).toBeVisible()
}

test('set up, batch with one changed amount, employee page, void, and money paid ahead used by the next week', async ({ page }) => {
  await test.step('nothing is owed before a start week is chosen', async () => {
    await page.goto(`/payments/${ids[ASHA]}`)
    await expect(page.getByTestId('payments-not-set-up')).toBeVisible()
    await setUp(page)
    await expect(row(page, ASHA).getByTestId('row-balance')).toHaveText('₹4,500')
    await expect(row(page, CELIN)).toContainText('Resigned')
  })

  await test.step('a batch without a method, with a default amount and one changed amount', async () => {
    await page.getByRole('button', { name: 'Record payments' }).click()
    await expect(page.getByLabel('Method (optional)')).toHaveValue('')
    await page.getByLabel('Default amount (₹)').fill('2500')
    await page.getByRole('searchbox').fill('E2E-PAY')
    for (const code of [ASHA, BIJU, CELIN]) await batchRow(page, code).getByRole('checkbox').check()
    await expect(page.getByLabel('Amount for Celin Dsouza')).toHaveValue('2000')
    // 5,500 is 1,000 more than Asha is owed.
    await page.getByLabel('Amount for Asha Nair').fill('5500')
    await expect(page.getByTestId('batch-totals')).toContainText('3 people · ₹10,000')
    await page.getByRole('button', { name: 'Save payments' }).click()

    const warning = page.getByTestId('overpayment-dialog')
    await expect(warning).toContainText('Asha Nair')
    await expect(warning).toContainText('₹1,000 extra')
    expect(await prisma.salaryPayment.count({ where: { employeeId: ids[ASHA] } })).toBe(0)
    await warning.getByRole('button', { name: 'Go back' }).click()
    await expect(page.getByLabel('Amount for Asha Nair')).toHaveValue('5500')
    await page.getByRole('button', { name: 'Save payments' }).click()
    await warning.getByRole('button', { name: 'Save anyway' }).click()

    await expect(page.getByTestId('payments-view')).toBeVisible()
    await expect(row(page, BIJU).getByTestId('row-balance')).toHaveText('₹500')
    await expect(row(page, CELIN)).toHaveCount(0)
    await page.getByRole('button', { name: /^Paid ahead/ }).click()
    await expect(row(page, ASHA).getByTestId('row-balance')).toContainText('₹1,000')
  })

  await test.step('the employee page, from the profile link', async () => {
    await page.goto(`/employees/${ids[BIJU]}`)
    await page.locator('main').getByRole('link', { name: 'Payments', exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`/payments/${ids[BIJU]}$`))
    await expect(page.getByTestId(`week-${WEEK_1}`)).toContainText('Part paid')
    await expect(page.getByTestId(`week-${WEEK_1}`).getByTestId('week-balance')).toHaveText('₹500')
    await expect(page.getByTestId('total-outstanding')).toHaveText('₹500')
  })

  await test.step('voiding one payment restores the balance and keeps the record', async () => {
    await page.getByRole('button', { name: /^Void ₹2,500/ }).click()
    const dialog = page.getByTestId('void-dialog')
    await expect(dialog).toContainText('3 people, ₹10,000')
    await dialog.getByRole('button', { name: 'Void payment' }).click()
    await expect(dialog).toContainText('Give a reason for voiding.')
    await dialog.getByLabel('Reason').fill('Paid to the wrong person')
    await dialog.getByRole('button', { name: 'Void payment' }).click()
    await expect(dialog).toHaveCount(0)
    await expect(page.getByTestId('total-outstanding')).toHaveText('₹3,000')
    const item = page.getByTestId('payment-item')
    await expect(item).toContainText('Voided: Paid to the wrong person')
    await expect(item.getByText('Overall', { exact: true })).toBeVisible()
    await expect(item.getByTestId('payment-amount-cell')).toHaveCSS('text-decoration-line', 'line-through')
  })

  await test.step('approving the next week uses the money paid ahead', async () => {
    await generateAndApprovePayroll(page, WEEK_2)
    await page.goto(`/payments/${ids[ASHA]}`)
    const week2 = page.getByTestId(`week-${WEEK_2}`)
    await expect(week2).toContainText('Part paid')
    await expect(week2.getByTestId('week-balance')).toHaveText('₹2,000')
    await expect(page.getByTestId('total-paid-ahead')).toHaveText('₹0')
  })

  await test.step('the audit log has one readable entry per action', async () => {
    const rows = await getAuditRows('SALARY_PAYMENT')
    expect(rows.map((r) => r.actionType)).toEqual(['UPDATE', 'CREATE', 'VOID'])
    await page.goto('/audit-log')
    await page.getByRole('combobox').first().selectOption({ label: 'Salary payment' })
    await expect(page.getByText(/^Payments tracked from 3 Jul/)).toBeVisible()
    await expect(page.getByText(/^Recorded ₹10,000 for 3 employees on [^(]+\(Overall\)$/)).toBeVisible()
    await page.getByRole('combobox').nth(1).selectOption({ label: 'Void' })
    await expect(page.getByText(/^Recorded ₹10,000/)).toHaveCount(0)
    await expect(page.getByText(/^Voided ₹2,500 for Biju Thomas, paid on [^(]+: Paid to the wrong person$/)).toBeVisible()
  })
})

test('the payment screens fit a phone without the page scrolling sideways', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const expectNoSidewaysScroll = async () =>
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)

  await setUp(page)
  await expectNoSidewaysScroll()
  await page.getByRole('button', { name: 'Record payments' }).click()
  await batchRow(page, ASHA).getByRole('checkbox').check()
  await expect(page.getByLabel('Amount for Asha Nair')).toHaveValue('4500')
  await expectNoSidewaysScroll()
  await page.goto(`/payments/${ids[ASHA]}`)
  await expect(page.getByTestId('employee-payments')).toBeVisible()
  await page.getByRole('button', { name: 'Record a payment' }).click()
  await expectNoSidewaysScroll()
  await page.getByLabel('Amount (₹)').fill('100')
  await page.getByLabel('Method (optional)').selectOption('GPAY')
  await page.getByRole('button', { name: 'Save payment' }).click()
  await expect(page.getByTestId('payment-item')).toContainText('GPay · Overall')
  await expectNoSidewaysScroll()
})

test('turning payments off in Settings hides them and keeps every payment for when they are on again', async ({ page }) => {
  const menuLink = page.locator('aside').getByRole('link', { name: 'Payments', exact: true })
  const paymentsSwitch = page.getByRole('switch', { name: 'Salary payments' })

  await setUp(page)
  await page.goto(`/payments/${ids[BIJU]}`)
  await page.getByRole('button', { name: 'Record a payment' }).click()
  await page.getByLabel('Amount (₹)').fill('1000')
  await page.getByRole('button', { name: 'Save payment' }).click()
  await expect(page.getByTestId('total-outstanding')).toHaveText('₹2,000')

  await test.step('off: the menu link goes without a reload', async () => {
    await page.goto('/settings')
    await expect(menuLink).toBeVisible()
    await page.evaluate(() => Object.assign(window, { notReloaded: true }))
    await paymentsSwitch.click()
    await expect(paymentsSwitch).toHaveAttribute('aria-checked', 'false')
    await expect(menuLink).toHaveCount(0)
    expect(await page.evaluate(() => 'notReloaded' in window)).toBe(true)
  })

  await test.step('off: direct links show only the card, and the profile has no link', async () => {
    for (const path of ['/payments', `/payments/${ids[BIJU]}`, '/payments/no-such-employee']) {
      const response = await page.goto(path)
      expect(response?.status()).toBe(200)
      expect(await response?.text()).not.toContain('Biju Thomas')
      await expect(page.getByRole('heading', { level: 1, name: 'Payments are turned off' })).toBeVisible()
    }
    await page.goto(`/employees/${ids[BIJU]}`)
    await expect(page.getByRole('heading', { level: 1, name: 'Biju Thomas' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Payments', exact: true })).toHaveCount(0)
  })

  await test.step('on again: the link is back and the balance is the same', async () => {
    await page.goto('/payments')
    await page.getByRole('link', { name: 'Open Settings' }).click()
    await paymentsSwitch.click()
    await expect(menuLink).toBeVisible()
    await menuLink.click()
    await expect(row(page, BIJU).getByTestId('row-balance')).toHaveText('₹2,000')
  })
})

test('an entry open when payments are turned off is refused and keeps what was typed', async ({ page, context }) => {
  await setUp(page)
  await page.goto(`/payments/${ids[BIJU]}`)
  await page.getByRole('button', { name: 'Record a payment' }).click()
  await page.getByLabel('Amount (₹)').fill('1000')

  const settings = await context.newPage()
  await settings.goto('/settings')
  const paymentsSwitch = settings.getByRole('switch', { name: 'Salary payments' })
  await paymentsSwitch.click()
  await expect(paymentsSwitch).toHaveAttribute('aria-checked', 'false')

  await page.getByRole('button', { name: 'Save payment' }).click()
  await expect(page.getByText(/Payments are turned off, so nothing was saved/)).toBeVisible()
  await expect(page.getByLabel('Amount (₹)')).toHaveValue('1000')
  expect(await prisma.salaryPayment.count({ where: { employeeId: ids[BIJU] } })).toBe(0)
})

test('an unknown employee gives the not-found page', async ({ page }) => {
  const response = await page.goto('/payments/no-such-employee')
  expect(response?.status()).toBe(404)
})

import { test, expect } from '@playwright/test'
import prisma, { cleanupTestData, seedApiWeek } from '../utils/db'
import { openPayrollSummary } from '../utils/payroll-ui'
import { testEmployeeId } from '../utils/test-namespace'

// #37: an employee onboarded today with an earlier "Wage effective from" date is paid for the earlier week
// they have attendance in. Without the date the first wage row would start today and payroll for that week
// would find no wage. WEEK is a pre-history test week (a Thursday), so it never touches the real data.
const WEEK = '2026-04-02'
const EMPLOYEE_ID = testEmployeeId('WEF', 1)
const NAME = 'Meera Wagefrom'

test.beforeAll(async () => {
  await cleanupTestData()
})

test.afterAll(async () => {
  await cleanupTestData()
})

test('onboarding with an earlier wage effective date includes the employee in that week\'s payroll', async ({ page }) => {
  await page.goto('/employees/new')
  await page.getByPlaceholder('EMP-042').fill(EMPLOYEE_ID)
  await page.getByPlaceholder('Lakshmi Venkatesh').fill(NAME)
  await page.getByPlaceholder('Guard').fill('Guard')
  await page.getByPlaceholder('800').fill('800')
  await page.getByLabel('Wage effective from').fill(WEEK)
  await page.getByRole('button', { name: 'Save Employee' }).click()
  await expect(page).toHaveURL(/\/employees\/[0-9a-f-]{36}$/, { timeout: 30000 })

  const employee = await prisma.employee.findUniqueOrThrow({
    where: { employeeId: EMPLOYEE_ID },
    include: { wageHistory: true },
  })
  expect(employee.wageHistory.map((w) => w.effectiveFrom.toISOString())).toEqual([`${WEEK}T00:00:00.000Z`])

  await seedApiWeek({
    weekStartISO: WEEK,
    employees: [employee],
    days: [Array(7).fill({ reg: 8, ot: 0 })],
  })

  await openPayrollSummary(page, WEEK)
  await expect(page.locator(`text=${NAME}`)).toBeVisible()
})

// #57: the edit form takes the date a changed wage applies from. Any day of a Thu–Wed pay week is stored as that
// week's Thursday, because payroll pays one wage for the whole week.
test('editing the daily wage with a date applies it from its pay week and closes the old wage the day before', async ({ page }) => {
  const employee = await prisma.employee.create({
    data: {
      employeeId: testEmployeeId('WEF', 2),
      employeeName: 'Asha Wageedit',
      designation: 'Guard',
      wageHistory: {
        create: {
          weeklySalary: 800,
          hourlyRate: 100,
          effectiveFrom: new Date('2026-04-02T00:00:00Z'),
          changeSource: 'SEED',
        },
      },
    },
  })
  // Seven days ahead is the latest date allowed, so it is after any approved week in the real data.
  const picked = new Date(`${new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10)}T00:00:00Z`)
  const date = picked.toISOString().slice(0, 10)
  const thursday = new Date(picked.getTime() - ((picked.getUTCDay() - 4 + 7) % 7) * 86_400_000)
  const appliesFrom = thursday.toISOString().slice(0, 10)
  const dayBefore = new Date(thursday.getTime() - 86_400_000).toISOString().slice(0, 10)
  const label = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' })
    .format(thursday)
    .replace(',', '')

  await page.goto(`/employees/${employee.id}/edit`)
  await expect(page.getByLabel('Wage effective from')).toHaveCount(0)
  await page.getByPlaceholder('800').fill('1000')
  const field = page.getByLabel('Wage effective from')
  await expect(field).toHaveValue(/^\d{4}-\d{2}-\d{2}$/)
  await field.fill(date)
  await expect(page.getByText(`Applies from ${label}, the start of that pay week.`)).toBeVisible()
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page).toHaveURL(new RegExp(`/employees/${employee.id}$`), { timeout: 30000 })

  const rows = await prisma.employeeWageHistory.findMany({
    where: { employeeId: employee.id },
    orderBy: { effectiveFrom: 'asc' },
  })
  expect(rows.map((r) => [Number(r.weeklySalary), r.effectiveFrom.toISOString().slice(0, 10), r.effectiveTo?.toISOString().slice(0, 10)])).toEqual([
    [800, '2026-04-02', dayBefore],
    [1000, appliesFrom, undefined],
  ])
})

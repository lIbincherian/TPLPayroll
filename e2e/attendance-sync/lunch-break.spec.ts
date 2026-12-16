import { test, expect } from '@playwright/test'
import { cleanupTestData, createEmployee, getAuditRows, getPunchRows } from '../utils/db'
import { clearMockScenario, expectedCompletedWeek, mockDay, setMockPunches, weekDates } from '../utils/etimeoffice-mock'
import { approveWeekInUi, cellText, dayCell, openReview, runCron } from '../utils/attendance-ui'

const week = expectedCompletedWeek()
const dates = weekDates(week.start)

const KIRAN = 'E2E-HLP-9201' // 08:00–18:00: splits
const LEELA = 'E2E-HLP-9202' // 07:30–17:45: splits
const MOHAN = 'E2E-HLP-9203' // 14:30–23:45: long, but doesn't cover lunch

test.describe.configure({ mode: 'serial' })

test.beforeEach(async ({ request }) => {
  clearMockScenario()
  await cleanupTestData()
  await createEmployee({ employeeId: KIRAN, employeeName: 'Kiran Shetty' })
  await createEmployee({ employeeId: LEELA, employeeName: 'Leela Menon' })
  await createEmployee({ employeeId: MOHAN, employeeName: 'Mohan Das' })

  setMockPunches([
    ...mockDay('9201', dates[0], ['08:00', '18:00']),
    ...mockDay('9202', dates[1], ['07:30', '17:45']),
    ...mockDay('9203', dates[0], ['14:30', '23:45']),
  ])
  const loaded = await runCron(request)
  expect(loaded.body).toMatchObject({ outcome: 'LOADED' })
})

test.afterAll(() => {
  clearMockScenario()
})

test.describe('#74: Add lunch break to "One pair over 9 hours" days', () => {
  test('select all → preview → apply splits the long pairs and skips the one that does not cover lunch', async ({ page }) => {
    await openReview(page, week.start)
    await expect(dayCell(page, KIRAN, dates[0])).toHaveAttribute('data-unusual', 'true')

    const button = page.getByTestId('add-lunch-break-button')
    await expect(button).toContainText('3')
    await button.click()

    const dialog = page.getByTestId('lunch-break-dialog')
    await expect(dialog).toBeVisible()
    // The preview: before → after for each day that splits
    const kiranRow = page.getByTestId(`lunch-break-day-${KIRAN}-${dates[0]}`)
    await expect(kiranRow).toContainText('08:00–18:00')
    await expect(kiranRow.getByTestId('lunch-break-after')).toHaveText('08:00–13:00, 14:00–18:00')
    await expect(kiranRow).toContainText('10.00 → 9.00')
    // The day that doesn't cover 13:00–14:00 is listed with the reason and can't be picked
    const ineligible = page.getByTestId('lunch-break-ineligible')
    await expect(ineligible).toContainText('Mohan Das')
    await expect(ineligible).toContainText("doesn't cover 13:00–14:00")

    const apply = page.getByTestId('lunch-break-apply')
    await expect(apply).toBeDisabled()
    await page.getByTestId('lunch-break-select-all').check()
    await expect(apply).toHaveText('Add lunch break to 2 days')
    await apply.click()

    await expect(page.getByTestId('lunch-break-applied-count')).toHaveText('Lunch break added to 2 days.')
    await page.getByTestId('lunch-break-done').click()
    await expect(dialog).toBeHidden()

    // The grid shows the split days, no longer unusual, with recalculated hours
    const kiran = await cellText(page, KIRAN, dates[0])
    expect(kiran).toContain('08:00–13:00')
    expect(kiran).toContain('14:00–18:00')
    expect(kiran).toContain('8.00')
    expect(kiran).toContain('+1.00')
    await expect(dayCell(page, KIRAN, dates[0])).not.toHaveAttribute('data-unusual', 'true')
    expect(await cellText(page, LEELA, dates[1])).toContain('07:30–13:00')
    expect(await cellText(page, MOHAN, dates[0])).toContain('14:30–23:45')
    await expect(page.getByTestId('add-lunch-break-button')).toContainText('1')

    // Stored: device punches keep their times, the break is two MANUAL punches with the bulk note
    const punches = await getPunchRows(week.start, { employeeCode: KIRAN })
    expect(punches.map((p) => [p.pairIndex, p.position, p.currentTime, p.source, p.note])).toEqual([
      [0, 'IN', '08:00', 'API', null],
      [0, 'OUT', '13:00', 'MANUAL', 'Lunch break added (bulk)'],
      [1, 'IN', '14:00', 'MANUAL', 'Lunch break added (bulk)'],
      [1, 'OUT', '18:00', 'API', null],
    ])
    const audits = await getAuditRows('ATTENDANCE_PUNCH', 'CREATE')
    expect(audits.filter((a) => (a.detailsJson as { bulk?: string }).bulk === 'LUNCH_BREAK')).toHaveLength(4)
  })

  test('picking one day changes only that day', async ({ page }) => {
    await openReview(page, week.start)
    await page.getByTestId('add-lunch-break-button').click()
    await page.getByTestId(`lunch-break-day-${LEELA}-${dates[1]}`).locator('input[type="checkbox"]').check()
    await page.getByTestId('lunch-break-apply').click()
    await expect(page.getByTestId('lunch-break-applied-count')).toHaveText('Lunch break added to 1 day.')
    await page.getByTestId('lunch-break-done').click()

    expect(await cellText(page, LEELA, dates[1])).toContain('14:00–17:45')
    expect(await cellText(page, KIRAN, dates[0])).toContain('08:00–18:00')
  })

  test('is not offered once the week is approved', async ({ page }) => {
    await openReview(page, week.start)
    await approveWeekInUi(page)
    await expect(page.getByTestId('punch-review')).toHaveAttribute('data-locked', 'true')
    await expect(page.getByTestId('add-lunch-break-button')).toHaveCount(0)
  })
})

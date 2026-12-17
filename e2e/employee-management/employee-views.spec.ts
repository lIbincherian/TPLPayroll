import { test, expect } from '@playwright/test'
import prisma from '../../src/lib/prisma'
import { cleanupTestData } from '../utils/db'
import { testEmployeeId } from '../utils/test-namespace'

// Item 9: the Employees screen's spreadsheet-style list view and tile view. Both tests search for this spec's own
// "E2E-VIEW-" employees first, so they run on exactly these rows whatever else the database holds.
const SCOPE = 'E2E-VIEW'
const PEOPLE = [
  { n: 1, name: 'Anand Viewlist', site: 'North Gate', bank: 'Canara Bank', blood: 'O+', whatsapp: '9845000001' },
  { n: 2, name: 'Bindu Viewlist', site: 'South Gate', bank: 'State Bank of India', blood: 'A+', whatsapp: '9845000002' },
  { n: 3, name: 'Chetan Viewlist', site: 'South Gate', bank: 'Canara Bank', blood: 'B+', whatsapp: null },
]

test.beforeAll(async () => {
  await cleanupTestData()
  for (const p of PEOPLE) {
    await prisma.employee.create({
      data: {
        employeeId: testEmployeeId('VIEW', p.n),
        serialNumber: String(p.n),
        employeeName: p.name,
        designation: 'Security Guard',
        site: p.site,
        isActive: true,
        bankName: p.bank,
        bloodGroup: p.blood,
        whatsappNumber: p.whatsapp,
        wageHistory: {
          create: { weeklySalary: 900 + p.n, hourlyRate: 100, effectiveFrom: new Date('2025-01-01T00:00:00Z'), changeSource: 'SEED' },
        },
      },
    })
  }
})

test.afterAll(async () => {
  await cleanupTestData()
})

test.beforeEach(async ({ page }) => {
  await page.goto('/employees')
  await expect(page.getByRole('heading', { name: 'Team Directory' })).toBeVisible({ timeout: 10000 })
  await page.locator('#employee-search').fill(SCOPE)
  await expect(page.getByText('Showing 1–3 of 3')).toBeVisible({ timeout: 10000 })
})

test('list view: sheet columns, pinned name, column filter and column picker', async ({ page }) => {
  await expect(page.getByRole('button', { name: 'List' })).toHaveAttribute('aria-pressed', 'true')
  const grid = page.getByTestId('employee-grid')
  for (const header of ['Sr.', 'Employee ID', 'Employee Name', 'Salary (Daily)', 'Bank Name', 'Remarks']) {
    await expect(grid.getByRole('columnheader', { name: header, exact: true })).toBeVisible()
  }
  await expect(grid.getByRole('columnheader', { name: 'Blood Group', exact: true })).toHaveCount(0)

  // Employee Name stays pinned while the rest scroll sideways.
  const nameCell = page.getByTestId('employee-row').first().locator('td').nth(3)
  await expect(nameCell).toHaveText('Anand Viewlist')
  const before = await nameCell.boundingBox()
  await grid.evaluate((el) => el.scrollBy({ left: 600 }))
  const after = await nameCell.boundingBox()
  expect(after?.x).toBeCloseTo(before?.x ?? 0, 0)

  // Filter one column.
  await page.getByLabel('Filter Bank Name').fill('canara')
  await expect(page.getByText('Showing 1–2 of 2')).toBeVisible()
  await expect(page.getByTestId('employee-row').locator('td:nth-child(4)')).toHaveText(['Anand Viewlist', 'Chetan Viewlist'])

  // Add a column; it stays after a reload in the same browser.
  await page.getByTestId('column-picker-button').click()
  await page.getByTestId('column-picker').getByLabel('Blood Group').check()
  await expect(grid.getByRole('columnheader', { name: 'Blood Group', exact: true })).toBeVisible()

  await page.reload()
  await page.locator('#employee-search').fill(SCOPE)
  await expect(page.getByText('Showing 1–3 of 3')).toBeVisible({ timeout: 10000 })
  await expect(page.getByTestId('employee-grid').getByRole('columnheader', { name: 'Blood Group', exact: true })).toBeVisible()
})

test('tile view: one card per employee, remembered, opening the profile', async ({ page }) => {
  await page.getByRole('button', { name: 'Tiles' }).click()
  await expect(page.getByTestId('employee-grid')).toHaveCount(0)
  const tiles = page.getByTestId('employee-tile')
  await expect(tiles).toHaveCount(3)

  const first = tiles.first()
  await expect(first).toContainText('Anand Viewlist')
  await expect(first).toContainText(testEmployeeId('VIEW', 1))
  await expect(first).toContainText('Security Guard')
  await expect(first).toContainText('North Gate')
  await expect(first).toContainText('Active')
  await expect(first.getByRole('link', { name: 'WhatsApp Anand Viewlist' })).toHaveAttribute('href', 'https://wa.me/919845000001')

  await page.reload()
  await expect(page.getByRole('button', { name: 'Tiles' })).toHaveAttribute('aria-pressed', 'true')
  await page.locator('#employee-search').fill(SCOPE)
  await expect(page.getByTestId('employee-tile')).toHaveCount(3, { timeout: 10000 })

  await page.getByTestId('employee-tile').nth(1).click()
  await expect(page).toHaveURL(/\/employees\/[0-9a-f-]{36}$/, { timeout: 30000 })
  await expect(page.getByText('Bindu Viewlist').first()).toBeVisible()
})

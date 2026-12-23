import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

const m = vi.hoisted(() => ({
  prisma: { settings: { findUnique: vi.fn(), upsert: vi.fn(), update: vi.fn() } },
  updateSettingsAction: vi.fn(),
  setSalaryPaymentsEnabledAction: vi.fn(),
}))
vi.mock('@/lib/prisma', () => ({ default: m.prisma }))
vi.mock('@/features/settings/actions/settings.actions', () => ({ updateSettingsAction: m.updateSettingsAction }))
vi.mock('@/features/salary-payments/actions/salary-payments.actions', () => ({
  setSalaryPaymentsEnabledAction: m.setSalaryPaymentsEnabledAction,
}))

import { SettingsForm } from '@/features/settings/components/SettingsForm'
import { getSettings, isSalaryPaymentsEnabled } from '@/features/settings/services/settings.service'
import type { AppSettings } from '@/features/settings/types/settings.types'

const ON: AppSettings = {
  payrollWeekStartDay: 'THURSDAY',
  currency: 'INR',
  docExpiryThresholdDays: 7,
  employeeSheetSyncEnabled: false,
  employeeSheetSyncFirstAppliedAt: null,
  salaryPaymentsEnabled: true,
}

const paymentsSwitch = () => screen.getByRole('switch', { name: 'Salary payments' })
const sheetSwitch = () => screen.getByRole('switch', { name: 'Employee Master sheet sync' })

beforeEach(() => vi.resetAllMocks())

describe('SettingsForm salary payments switch', () => {
  it('sits straight after the sheet sync section and says what turning it off does', () => {
    render(<SettingsForm initialSettings={ON} />)
    const headings = screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent)
    expect(headings.indexOf('Salary payments')).toBe(headings.indexOf('Employee Master sheet sync') + 1)
    expect(screen.getByText(/hides Payments and stops new entries/)).toHaveTextContent(
      /Nothing is deleted\. Payroll carries on, so weeks approved while it is off show as owed when you turn it on again, until you record their payments\./,
    )
  })

  it('saves on toggle, and is busy without touching the other switch', async () => {
    let finish!: (result: unknown) => void
    m.setSalaryPaymentsEnabledAction.mockReturnValue(new Promise((resolve) => (finish = resolve)))
    render(<SettingsForm initialSettings={ON} />)
    expect(paymentsSwitch()).toHaveAttribute('aria-checked', 'true')

    fireEvent.click(paymentsSwitch())
    expect(paymentsSwitch()).toBeDisabled()
    expect(sheetSwitch()).toBeEnabled()

    finish({ ok: true, data: { enabled: false } })
    await waitFor(() => expect(paymentsSwitch()).toHaveAttribute('aria-checked', 'false'))
    expect(paymentsSwitch()).toBeEnabled()
    expect(sheetSwitch()).toHaveAttribute('aria-checked', 'false')
    expect(m.setSalaryPaymentsEnabledAction).toHaveBeenCalledExactlyOnceWith(false)
    expect(m.updateSettingsAction).not.toHaveBeenCalled()
  })

  it('the sheet sync switch leaves this one alone', async () => {
    m.updateSettingsAction.mockResolvedValue({ ok: true, data: { ...ON, employeeSheetSyncEnabled: true } })
    render(<SettingsForm initialSettings={ON} />)
    fireEvent.click(sheetSwitch())
    expect(paymentsSwitch()).toBeEnabled()
    await waitFor(() => expect(sheetSwitch()).toHaveAttribute('aria-checked', 'true'))
    expect(paymentsSwitch()).toHaveAttribute('aria-checked', 'true')
    expect(m.setSalaryPaymentsEnabledAction).not.toHaveBeenCalled()
  })

  it.each([
    ['refused', () => m.setSalaryPaymentsEnabledAction.mockResolvedValue({ ok: false, error: 'Nope' }), 'Nope'],
    ['lost', () => m.setSalaryPaymentsEnabledAction.mockRejectedValue(new Error('x')), 'The setting was not changed'],
  ])('a %s save shows the error and leaves the switch as it was', async (_name, fail, message) => {
    fail()
    render(<SettingsForm initialSettings={ON} />)
    fireEvent.click(paymentsSwitch())
    expect(await screen.findByRole('alert')).toHaveTextContent(message)
    expect(paymentsSwitch()).toHaveAttribute('aria-checked', 'true')
    expect(paymentsSwitch()).toBeEnabled()
  })
})

describe('the salary payments switch, read', () => {
  it.each([
    ['no row', null, true],
    ['a row with it on', { salaryPaymentsEnabled: true }, true],
    ['a row with it off', { salaryPaymentsEnabled: false }, false],
  ])('%s', async (_name, row, expected) => {
    m.prisma.settings.findUnique.mockResolvedValue(row)
    expect(await isSalaryPaymentsEnabled()).toBe(expected)
    expect(m.prisma.settings.upsert).not.toHaveBeenCalled()
  })

  it('throws when the read fails', async () => {
    m.prisma.settings.findUnique.mockRejectedValue(new Error('database unavailable'))
    await expect(isSalaryPaymentsEnabled()).rejects.toThrow('database unavailable')
  })

  it('getSettings includes it', async () => {
    m.prisma.settings.findUnique.mockResolvedValue({ payrollWeekStartDay: 'THURSDAY', salaryPaymentsEnabled: false })
    expect(await getSettings()).toMatchObject({ salaryPaymentsEnabled: false })
  })
})

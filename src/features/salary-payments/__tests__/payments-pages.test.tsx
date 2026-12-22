import { render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { isSalaryPaymentsEnabled, reads } = vi.hoisted(() => ({
  isSalaryPaymentsEnabled: vi.fn(),
  reads: { getPaymentsOverview: vi.fn(), getEmployeePayments: vi.fn(), getPaymentEmployee: vi.fn() },
}))
vi.mock('@/features/settings/services/settings.service', () => ({ isSalaryPaymentsEnabled }))
vi.mock('../services/balance.service', () => reads)
vi.mock('../actions/salary-payments.actions', () => ({}))
vi.mock('@/components/layout/AppShell', () => ({ AppShell: ({ children }: { children: ReactNode }) => <main>{children}</main> }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND')
  },
}))

import PaymentsPage from '@/app/payments/page'
import EmployeePaymentsPage from '@/app/payments/[employeeId]/page'

const employeePage = () => EmployeePaymentsPage({ params: Promise.resolve({ employeeId: 'ghost' }) })

beforeEach(() => vi.resetAllMocks())

describe.each([
  ['/payments', PaymentsPage, "Couldn't load payments."],
  ['/payments/[employeeId]', employeePage, "Couldn't load this employee's payments."],
])('%s', (_name, page, loadError) => {
  const expectNoReads = () => Object.values(reads).forEach((read) => expect(read).not.toHaveBeenCalled())

  it('shows only the turned-off card while payments are off, and loads nothing', async () => {
    isSalaryPaymentsEnabled.mockResolvedValue(false)
    render(await page())
    expect(screen.getAllByRole('heading')).toHaveLength(1)
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Payments are turned off')
    expect(screen.getByText(/Saved payments are kept/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open Settings' })).toHaveAttribute('href', '/settings')
    expectNoReads()
  })

  it('shows its load error when the switch cannot be read, and loads nothing', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    isSalaryPaymentsEnabled.mockRejectedValue(new Error('database unavailable'))
    render(await page())
    expect(screen.getByText(loadError)).toBeInTheDocument()
    expect(screen.queryByTestId('payments-turned-off')).not.toBeInTheDocument()
    expectNoReads()
    log.mockRestore()
  })
})

it('an unknown employee is still a 404 while payments are on', async () => {
  isSalaryPaymentsEnabled.mockResolvedValue(true)
  reads.getPaymentEmployee.mockResolvedValue(null)
  await expect(employeePage()).rejects.toThrow('NEXT_NOT_FOUND')
})

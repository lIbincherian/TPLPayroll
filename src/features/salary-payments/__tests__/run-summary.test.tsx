import { render, screen, within } from '@testing-library/react'
import type { ReactElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { isSalaryPaymentsEnabled, getWeekSettlements } = vi.hoisted(() => ({
  isSalaryPaymentsEnabled: vi.fn(),
  getWeekSettlements: vi.fn(),
}))
vi.mock('@/features/settings/services/settings.service', () => ({ isSalaryPaymentsEnabled }))
vi.mock('../services/balance.service', () => ({ getWeekSettlements }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))

import { RunSummarySection, RunSummaryWithPayments } from '../components/RunSummarySection'
import { W1 } from './support/fixtures'

const employee = (id: string, netPayable: number) => ({
  id, employeeCode: `TPL-${id}`, name: `Name ${id}`, gPay: '9876543210', bankAccount: null, netPayable,
})
const run = { weekStart: W1, employees: [employee('anita', 3000), employee('bala', 1000)], totalNetPayable: 4000 }

const settlement = (paidPaise: number, balancePaise: number, status: string) => ({
  paidPaise, balancePaise, status, paymentDates: [], paidToNames: [],
})
const TRACKED = {
  state: 'TRACKED',
  employees: { anita: settlement(120050, 179950, 'PART_PAID'), bala: settlement(100000, 0, 'PAID') },
}

const heads = () => screen.getAllByRole('columnheader').map((th) => th.textContent)
const TODAY = ['ID', 'Employee', 'GPay', 'Bank', 'Net Pay']
const recordLink = () => screen.queryByRole('link', { name: 'Record payments for this week' })

/** Today's table, with nothing about payments in it. */
function expectPayrollOnly() {
  expect(heads()).toEqual(TODAY)
  expect(screen.getByTestId('run-row-TPL-anita')).toHaveTextContent('TPL-anitaName anita9876543210—₹3,000')
  expect(screen.getByTestId('run-totals')).toHaveTextContent('Totals₹4,000')
  expect(recordLink()).toBeNull()
}

beforeEach(() => vi.resetAllMocks())

describe('the payroll summary once the payment figures are read', () => {
  it('shows paid, balance and a worded status per employee, with totals and the button', async () => {
    getWeekSettlements.mockResolvedValue(TRACKED)
    render(await RunSummaryWithPayments(run))
    expect(getWeekSettlements).toHaveBeenCalledWith(W1, ['anita', 'bala'])
    expect(heads()).toEqual([...TODAY, 'Paid', 'Balance', 'Status'])
    const row = within(screen.getByTestId('run-row-TPL-anita'))
    expect(row.getByTestId('run-paid')).toHaveTextContent('₹1,200.50')
    expect(row.getByTestId('run-balance')).toHaveTextContent('₹1,799.50')
    expect(row.getByTestId('run-status')).toHaveTextContent('Part paid')
    // What a phone shows in place of the columns.
    expect(row.getByTestId('run-payment-folded')).toHaveTextContent('Paid ₹1,200.50Balance ₹1,799.50Part paid')
    const totals = within(screen.getByTestId('run-totals'))
    expect(totals.getByTestId('run-paid')).toHaveTextContent('₹2,200.50')
    expect(totals.getByTestId('run-balance')).toHaveTextContent('₹1,799.50')
    expect(recordLink()).toHaveAttribute('href', `/payments?record=1&week=${W1}`)
  })

  it('shows ₹0 totals for a tracked week without employees', async () => {
    getWeekSettlements.mockResolvedValue({ state: 'TRACKED', employees: {} })
    render(await RunSummaryWithPayments({ weekStart: W1, employees: [], totalNetPayable: 0 }))
    expect(within(screen.getByTestId('run-totals')).getByTestId('run-paid')).toHaveTextContent('₹0')
    expect(within(screen.getByTestId('run-totals')).getByTestId('run-balance')).toHaveTextContent('₹0')
  })

  it.each([
    ['BEFORE_TRACKING', { state: 'BEFORE_TRACKING', employees: TRACKED.employees }, /before the first tracked week/],
    ['NOT_SET_UP', { state: 'NOT_SET_UP' }, /Payment tracking isn't set up/],
  ])('%s: one note and no payment columns or button', async (_name, week, note) => {
    getWeekSettlements.mockResolvedValue(week)
    render(await RunSummaryWithPayments(run))
    expect(screen.getByTestId('run-payments-note')).toHaveTextContent(note)
    expectPayrollOnly()
  })

  it('shows the payroll and an error with Try again when the figures cannot be read', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    getWeekSettlements.mockRejectedValue(new Error('database unavailable'))
    render(await RunSummaryWithPayments(run))
    expect(screen.getByRole('alert')).toHaveTextContent("Couldn't load the payments for this week.")
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
    expectPayrollOnly()
    expect(log).toHaveBeenCalled()
    log.mockRestore()
  })
})

describe('the payroll summary before the payment figures are read', () => {
  it('off: only the payroll, and nothing is loaded', async () => {
    isSalaryPaymentsEnabled.mockResolvedValue(false)
    render(await RunSummarySection(run))
    expectPayrollOnly()
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.queryByTestId('run-payments-note')).toBeNull()
    expect(getWeekSettlements).not.toHaveBeenCalled()
  })

  it('shows the error when the switch cannot be read', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    isSalaryPaymentsEnabled.mockRejectedValue(new Error('database unavailable'))
    render(await RunSummarySection(run))
    expect(screen.getByRole('alert')).toHaveTextContent("Couldn't load the payments for this week.")
    expectPayrollOnly()
    expect(getWeekSettlements).not.toHaveBeenCalled()
    log.mockRestore()
  })

  it('loading: the payroll figures show at once, with an announced placeholder for the payments', async () => {
    isSalaryPaymentsEnabled.mockResolvedValue(true)
    const suspense = (await RunSummarySection(run)) as ReactElement<{ fallback: ReactElement }>
    render(suspense.props.fallback)
    expect(screen.getByRole('status')).toHaveTextContent('Loading payments for this week')
    expect(screen.getByTestId('run-row-TPL-anita')).toHaveTextContent('₹3,000')
    expect(recordLink()).toBeNull()
  })
})

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ReactElement, ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { isSalaryPaymentsEnabled, reads, router } = vi.hoisted(() => ({
  router: { refresh: vi.fn(), replace: vi.fn() },
  isSalaryPaymentsEnabled: vi.fn(),
  reads: { getPaymentsOverview: vi.fn(), getEmployeePayments: vi.fn(), getPaymentEmployee: vi.fn() },
}))
vi.mock('@/features/settings/services/settings.service', () => ({ isSalaryPaymentsEnabled }))
vi.mock('../services/balance.service', () => reads)
vi.mock('../actions/salary-payments.actions', () => ({}))
vi.mock('@/components/layout/AppShell', () => ({ AppShell: ({ children }: { children: ReactNode }) => <main>{children}</main> }))
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND')
  },
}))

import PaymentsPage from '@/app/payments/page'
import EmployeePaymentsPage from '@/app/payments/[employeeId]/page'
import { sumTotals } from '../lib/payment-list'
import type { PaymentsOverview } from '../types/salary-payments.types'
import { listEmployee, W1, W2, W3 } from './support/fixtures'

type Search = Record<string, string | string[]>
const paymentsPage = (search: Search = {}) => PaymentsPage({ searchParams: Promise.resolve(search) })

const employeePage = () => EmployeePaymentsPage({ params: Promise.resolve({ employeeId: 'ghost' }) })

beforeEach(() => vi.resetAllMocks())

describe.each([
  ['/payments', () => paymentsPage(), "Couldn't load payments."],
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

describe('/payments opened by a link to batch entry', () => {
  const anita = listEmployee({
    id: 'anita',
    name: 'Anita Rao',
    outstandingPaise: 550000,
    weeks: [{ weekStart: W1, balancePaise: 300000 }, { weekStart: W2, balancePaise: 250000 }],
  })
  const overview: PaymentsOverview = {
    today: '2026-12-22',
    trackedFrom: W1,
    startWeekOptions: [W3, W2, W1],
    hasActivePayments: false,
    weeks: [W2, W1],
    totals: sumTotals([anita]),
    employees: [anita],
  }

  /** Renders the page with its suspended body loaded. */
  async function open(search: Search) {
    isSalaryPaymentsEnabled.mockResolvedValue(true)
    reads.getPaymentsOverview.mockResolvedValue(overview)
    const shell = (await paymentsPage(search)) as ReactElement<{ children: ReactElement<{ children: ReactElement }> }>
    const body = shell.props.children.props.children as ReactElement<object, (props: object) => Promise<ReactElement>>
    return render(await body.type(body.props))
  }
  const salaryWeek = () => screen.getByLabelText<HTMLSelectElement>('Salary week')
  const NOTICE = /The week in the link can't be used/

  it('starts on the week in the link, with its balances', async () => {
    await open({ record: '1', week: W2 })
    expect(salaryWeek().value).toBe(W2)
    expect(screen.getByTestId('batch-row-TPL-anita')).toHaveTextContent('₹2,500')
    expect(screen.queryByText(NOTICE)).toBeNull()
  })

  it.each([['2020-01-02'], ['abc'], [''], [W3], [[W1, W2]]])('opens on Overall with a notice for week=%s', async (week) => {
    await open({ record: '1', week })
    expect(salaryWeek().selectedOptions[0]).toHaveTextContent('Overall')
    expect(screen.getByText(NOTICE)).toBeInTheDocument()
    fireEvent.change(salaryWeek(), { target: { value: W1 } })
    expect(screen.queryByText(NOTICE)).toBeNull()
  })

  it('opens on Overall without a notice when there is no week, and as the list without record=1', async () => {
    await open({ record: '1' })
    expect(salaryWeek().value).toBe('')
    expect(screen.queryByText(NOTICE)).toBeNull()
    cleanup()
    await open({ week: W2 })
    expect(screen.getByTestId('payments-view')).toBeInTheDocument()
  })

  it('clears the link from the address when the entry is closed, but not for an entry opened by hand', async () => {
    const { unmount } = await open({ record: '1', week: W2 })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByTestId('payments-view')).toBeInTheDocument()
    expect(router.replace).toHaveBeenCalledExactlyOnceWith('/payments', { scroll: false })
    unmount()

    router.replace.mockClear()
    await open({})
    fireEvent.click(screen.getByRole('button', { name: 'Record payments' }))
    expect(salaryWeek().value).toBe('')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(router.replace).not.toHaveBeenCalled()
  })

  it('shows the usual cards when payments are off or not set up', async () => {
    isSalaryPaymentsEnabled.mockResolvedValue(false)
    render(await paymentsPage({ record: '1', week: W2 }))
    expect(screen.getByText('Payments are turned off')).toBeInTheDocument()
    expect(reads.getPaymentsOverview).not.toHaveBeenCalled()
    cleanup()
    overview.trackedFrom = null
    await open({ record: '1', week: W2 })
    expect(screen.getByTestId('start-week-card')).toBeInTheDocument()
    overview.trackedFrom = W1
  })
})

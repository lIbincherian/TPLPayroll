import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { refresh, actions } = vi.hoisted(() => ({
  refresh: vi.fn(),
  actions: {
    recordPaymentsAction: vi.fn(),
    setTrackingStartAction: vi.fn(),
    voidPaymentAction: vi.fn(),
    voidBatchAction: vi.fn(),
  },
}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))
vi.mock('../actions/salary-payments.actions', () => actions)
vi.mock('sonner', () => ({ toast: { success: vi.fn(), info: vi.fn(), error: vi.fn() } }))

import { EmployeePaymentsView } from '../components/EmployeePaymentsView'
import { PaymentsView } from '../components/PaymentsView'
import { StartWeekCard } from '../components/StartWeekCard'
import { sumTotals } from '../lib/payment-list'
import type { EmployeePayments, PaymentRecord, PaymentsOverview } from '../types/salary-payments.types'
import { listEmployee, W1, W2, W3 } from './support/fixtures'

const anita = listEmployee({
  id: 'anita',
  name: 'Anita Rao',
  owedPaise: 550000,
  outstandingPaise: 550000,
  unpaidWeeks: 2,
  weeks: [{ weekStart: W1, balancePaise: 300000 }, { weekStart: W2, balancePaise: 250000 }],
})
const bala = listEmployee({
  id: 'bala',
  name: 'Bala Singh',
  status: 'RESIGNED',
  owedPaise: 80000,
  outstandingPaise: 80000,
  unpaidWeeks: 1,
  weeks: [{ weekStart: W1, balancePaise: 80000 }],
})
const chitra = listEmployee({ id: 'chitra', name: 'Chitra Devi', status: 'INACTIVE', paidPaise: 50000, paidAheadPaise: 50000 })
const employees = [anita, bala, chitra]

const overview: PaymentsOverview = {
  today: '2026-12-22',
  trackedFrom: W1,
  startWeekOptions: [W3, W2, W1],
  hasActivePayments: true,
  weeks: [W2, W1],
  totals: sumTotals(employees),
  employees,
}

const saved = { ok: true, data: { status: 'SAVED', batchId: 'x', count: 1, totalPaise: 100 } }

beforeEach(() => vi.resetAllMocks())

function openBatch() {
  render(<PaymentsView overview={overview} trackedFrom={W1} />)
  fireEvent.click(screen.getByRole('button', { name: 'Record payments' }))
}
const amountOf = (name: string) => screen.getByLabelText<HTMLInputElement>(`Amount for ${name}`)
const saveBatch = () => fireEvent.click(screen.getByRole('button', { name: 'Save payments' }))
const chooseMethod = () => fireEvent.change(screen.getByLabelText('Method (optional)'), { target: { value: 'CASH' } })

describe('StartWeekCard', () => {
  it('says earlier weeks count as paid and needs a choice before saving', async () => {
    render(<StartWeekCard weeks={[W2, W1]} />)
    expect(screen.getByText(/All earlier weeks will count as paid/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Start tracking payments' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Choose the first week')
    expect(actions.setTrackingStartAction).not.toHaveBeenCalled()

    actions.setTrackingStartAction.mockResolvedValue({ ok: true, data: { changed: true } })
    fireEvent.change(screen.getByLabelText('First week'), { target: { value: W1 } })
    fireEvent.click(screen.getByRole('button', { name: 'Start tracking payments' }))
    await waitFor(() => expect(refresh).toHaveBeenCalled())
    expect(actions.setTrackingStartAction).toHaveBeenCalledWith(W1)
  })
})

describe('PaymentsView', () => {
  it('starts on Owing with people who left, and shows paid ahead on its own', () => {
    render(<PaymentsView overview={overview} trackedFrom={W1} />)
    expect(screen.getByTestId('payment-row-TPL-bala')).toHaveTextContent('Resigned')
    expect(screen.queryByTestId('payment-row-TPL-chitra')).toBeNull()
    expect(screen.getByTestId('total-outstanding')).toHaveTextContent('₹6,300')
    expect(screen.getByTestId('total-paid-ahead')).toHaveTextContent('₹500')

    fireEvent.click(screen.getByRole('button', { name: /Paid ahead/ }))
    expect(screen.getByTestId('payment-row-TPL-chitra')).toHaveTextContent('Inactive')
    expect(screen.getByTestId('payment-row-TPL-chitra')).toHaveTextContent('Paid ahead')
    expect(screen.queryByTestId('payment-row-TPL-anita')).toBeNull()
    // Filters don't change the totals.
    expect(screen.getByTestId('total-outstanding')).toHaveTextContent('₹6,300')
  })

  it('links each row to the employee payments page', () => {
    render(<PaymentsView overview={overview} trackedFrom={W1} />)
    expect(screen.getByRole('link', { name: 'Anita Rao' })).toHaveAttribute('href', '/payments/anita')
  })

  it('gives the reason the start week cannot move later', () => {
    render(<PaymentsView overview={{ ...overview, trackedFrom: W2 }} trackedFrom={W2} />)
    fireEvent.click(screen.getByRole('button', { name: 'Change start week' }))
    expect(screen.getByText(/can't move later while there are recorded payments/)).toBeInTheDocument()
    const options = within(screen.getByLabelText('First week')).getAllByRole<HTMLOptionElement>('option')
    expect(options.map((o) => [o.value, o.disabled])).toEqual([[W3, true], [W2, false], [W1, false]])
  })
})

describe('the batch grid', () => {
  it('select all ticks only people with a balance, and an edited amount survives a new default', () => {
    openBatch()
    fireEvent.change(screen.getByLabelText('Default amount (₹)'), { target: { value: '1000' } })
    fireEvent.click(screen.getByLabelText(/Select all with a balance/))
    expect(amountOf('Anita Rao').value).toBe('1000')
    expect(amountOf('Bala Singh').value).toBe('800')
    expect(screen.getByLabelText('Pay Chitra Devi')).not.toBeChecked()

    fireEvent.change(amountOf('Anita Rao'), { target: { value: '1234' } })
    fireEvent.change(screen.getByLabelText('Default amount (₹)'), { target: { value: '500' } })
    expect(amountOf('Anita Rao').value).toBe('1234')
    expect(amountOf('Bala Singh').value).toBe('500')
    expect(screen.getByTestId('batch-totals')).toHaveTextContent('2 people · ₹1,734')
  })

  it('counts people hidden by the search', () => {
    openBatch()
    fireEvent.click(screen.getByLabelText('Pay Anita Rao'))
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'bala' } })
    expect(screen.queryByLabelText('Pay Anita Rao')).toBeNull()
    expect(screen.getByTestId('batch-totals')).toHaveTextContent('1 person · ₹5,500')
    expect(screen.getByTestId('batch-totals')).toHaveTextContent('1 hidden by the search')
  })

  it('changing to a week someone is not in unticks them and says who', () => {
    openBatch()
    fireEvent.click(screen.getByLabelText(/Select all with a balance/))
    fireEvent.change(screen.getByLabelText('Salary week'), { target: { value: W2 } })
    expect(screen.getByText(/Unticked, not in the payroll for .*: Bala Singh\./)).toBeInTheDocument()
    expect(amountOf('Anita Rao').value).toBe('2500')
    expect(screen.queryByLabelText('Pay Bala Singh')).toBeNull()
  })

  it('saves without a method, as null', async () => {
    openBatch()
    expect(screen.getByLabelText<HTMLSelectElement>('Method (optional)').selectedOptions[0]).toHaveTextContent('Not recorded')
    fireEvent.click(screen.getByLabelText('Pay Anita Rao'))
    actions.recordPaymentsAction.mockResolvedValueOnce(saved)
    saveBatch()
    await screen.findByTestId('payments-view')
    expect(actions.recordPaymentsAction).toHaveBeenCalledWith(expect.objectContaining({ method: null }))
  })

  it('needs a valid date and valid amounts before it saves', () => {
    openBatch()
    fireEvent.click(screen.getByLabelText('Pay Chitra Devi'))
    fireEvent.change(screen.getByLabelText('Payment date'), { target: { value: '' } })
    saveBatch()
    expect(screen.getByLabelText('Payment date')).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByLabelText('Payment date')).toHaveFocus()
    expect(screen.getByTestId('payment-form-error')).toHaveTextContent('Choose a payment date.')
    fireEvent.change(screen.getByLabelText('Payment date'), { target: { value: '2026-12-22' } })
    expect(screen.queryByTestId('payment-form-error')).toBeNull()

    // The search hides the row with the bad amount: saving shows it again and goes there.
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'anita' } })
    saveBatch()
    expect(screen.getByTestId('payment-form-error')).toHaveTextContent('Check the amount for Chitra Devi.')
    expect(amountOf('Chitra Devi')).toHaveAttribute('aria-invalid', 'true')
    expect(amountOf('Chitra Devi')).toHaveFocus()
    fireEvent.change(amountOf('Chitra Devi'), { target: { value: '5' } })
    expect(screen.queryByTestId('payment-form-error')).toBeNull()
    expect(actions.recordPaymentsAction).not.toHaveBeenCalled()
  })

  it('keeps everything typed and the same batch id through a failure, a warning and the confirmation', async () => {
    openBatch()
    chooseMethod()
    fireEvent.click(screen.getByLabelText('Pay Bala Singh'))
    fireEvent.change(amountOf('Bala Singh'), { target: { value: '900' } })
    fireEvent.change(screen.getByLabelText('Reference for Bala Singh, optional'), { target: { value: 'UTR 7' } })

    actions.recordPaymentsAction.mockRejectedValueOnce(new Error('offline'))
    saveBatch()
    expect(await screen.findByRole('alert')).toHaveTextContent("can't be recorded twice")
    expect(amountOf('Bala Singh').value).toBe('900')

    const warning = {
      ok: true,
      data: {
        status: 'NEEDS_CONFIRMATION',
        overpayments: [{ employeeId: 'bala', employeeCode: 'TPL-bala', name: 'Bala Singh', amountPaise: 90000, balancePaise: 80000, excessPaise: 10000 }],
      },
    }
    actions.recordPaymentsAction.mockResolvedValueOnce(warning)
    saveBatch()
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent('Bala Singh')
    expect(dialog).toHaveTextContent('₹100 extra')
    expect(dialog).toHaveTextContent(/other unpaid weeks first, and the rest becomes Paid ahead/)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Go back' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(amountOf('Bala Singh').value).toBe('900')
    expect(screen.getByLabelText<HTMLInputElement>('Reference for Bala Singh, optional').value).toBe('UTR 7')

    actions.recordPaymentsAction.mockResolvedValueOnce(warning).mockResolvedValueOnce(saved)
    saveBatch()
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Save anyway' }))
    expect(await screen.findByTestId('payments-view')).toBeInTheDocument()
    expect(refresh).toHaveBeenCalled()

    const inputs = actions.recordPaymentsAction.mock.calls.map(([input]) => input)
    expect(new Set(inputs.map((input) => input.batchId)).size).toBe(1)
    expect(inputs.map((input) => input.confirmOverpayment)).toEqual([false, false, false, true])

    // A new entry after the save gets a new id.
    actions.recordPaymentsAction.mockResolvedValueOnce(saved)
    fireEvent.click(screen.getByRole('button', { name: 'Record payments' }))
    chooseMethod()
    fireEvent.click(screen.getByLabelText('Pay Anita Rao'))
    saveBatch()
    await screen.findByTestId('payments-view')
    expect(actions.recordPaymentsAction.mock.lastCall![0].batchId).not.toBe(inputs[0].batchId)
  })

  it('asks before it throws an entry away', async () => {
    openBatch()
    fireEvent.click(screen.getByLabelText('Pay Anita Rao'))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(await screen.findByRole('alertdialog')).toHaveTextContent("The amounts for 1 person haven't been saved.")
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }))
    expect(amountOf('Anita Rao').value).toBe('5500')

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Discard' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Record payments' })).toHaveFocus())
  })

  it('makes the browser ask before a reload loses ticked people', () => {
    const leave = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
    openBatch()
    expect(leave()).toBe(false)
    fireEvent.click(screen.getByLabelText('Pay Anita Rao'))
    expect(leave()).toBe(true)
    fireEvent.click(screen.getByLabelText('Pay Anita Rao'))
    expect(leave()).toBe(false)
  })
})

// ─── Employee page ────────────────────────────────────────────────────────────

const payment = (over: Partial<PaymentRecord>): PaymentRecord => ({
  id: 'p1',
  batchId: 'b1',
  paymentDate: '2026-12-20',
  method: 'GPAY',
  weekStart: null,
  amountPaise: 200000,
  transactionReference: null,
  paidTo: null,
  note: null,
  voidReason: null,
  batchActive: { count: 1, totalPaise: 200000 },
  ...over,
})

const week = (over: Partial<EmployeePayments['weeks'][number]>): EmployeePayments['weeks'][number] => ({
  weekStart: W1,
  netPayPaise: 300000,
  owedPaise: 300000,
  paidPaise: 0,
  balancePaise: 300000,
  status: 'UNPAID',
  correctionInProgress: false,
  ...over,
})

const data = (over: Partial<EmployeePayments>): EmployeePayments => ({
  today: '2026-12-22',
  trackedFrom: W1,
  owedPaise: 300000,
  paidPaise: 0,
  outstandingPaise: 300000,
  paidAheadPaise: 0,
  weeks: [week({})],
  payments: [],
  ...over,
})

describe('EmployeePaymentsView', () => {
  it('notes a negative net pay with its amount and owes nothing for it', () => {
    render(
      <EmployeePaymentsView
        employeeId="anita"
        data={data({ weeks: [week({ netPayPaise: -30000, owedPaise: 0, balancePaise: 0, status: 'NOTHING_DUE' })] })}
      />,
    )
    const row = screen.getByTestId(`week-${W1}`)
    expect(row).toHaveTextContent('Net pay was −₹300. Nothing is owed')
    expect(within(row).getByTestId('week-balance')).toHaveTextContent('₹0')
    expect(within(row).getAllByText('Nothing due').length).toBeGreaterThan(0)
  })

  it('hints at a correction in progress only on that week', () => {
    render(
      <EmployeePaymentsView
        employeeId="anita"
        data={data({ weeks: [week({ weekStart: W2, correctionInProgress: true }), week({})] })}
      />,
    )
    expect(screen.getByTestId(`week-${W2}`)).toHaveTextContent('Correction in progress')
    expect(screen.getByTestId(`week-${W1}`)).not.toHaveTextContent('Correction in progress')
  })

  it('keeps voided payments in the list, struck through, with the reason and no Void button', () => {
    render(
      <EmployeePaymentsView
        employeeId="anita"
        data={data({
          payments: [payment({ voidReason: 'Wrong person', paidTo: 'Ravi', transactionReference: 'UTR 1', note: 'Payout' })],
        })}
      />,
    )
    const item = screen.getByTestId('payment-item')
    expect(item).toHaveTextContent('Voided: Wrong person')
    expect(item).toHaveTextContent('GPay · Overall')
    for (const text of ['Ravi', 'UTR 1', 'Payout']) expect(item).toHaveTextContent(text)
    expect(within(item).getByTestId('payment-amount-cell')).toHaveClass('line-through')
    expect(within(item).queryByRole('button')).toBeNull()
  })

  it('reads well when no method was recorded', async () => {
    render(<EmployeePaymentsView employeeId="anita" data={data({ payments: [payment({ method: null })] })} />)
    expect(screen.getByText('Overall')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /^Void ₹2,000/ }))
    expect(await screen.findByRole('alertdialog')).toHaveTextContent('Paid on 20 Dec 2026. Voided payments stay')
  })

  it('says the method in the void dialog when there is one', async () => {
    render(<EmployeePaymentsView employeeId="anita" data={data({ payments: [payment({})] })} />)
    fireEvent.click(screen.getByRole('button', { name: /^Void ₹2,000/ }))
    expect(await screen.findByRole('alertdialog')).toHaveTextContent('Paid on 20 Dec 2026 (GPay). Voided payments stay')
  })

  it('voids a whole batch after saying how many people and how much, and needs a reason', async () => {
    render(
      <EmployeePaymentsView
        employeeId="anita"
        data={data({ payments: [payment({ batchActive: { count: 3, totalPaise: 650000 } })] })}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /^Void ₹2,000/ }))
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent('3 people, ₹6,500')
    fireEvent.click(within(dialog).getByRole('radio', { name: /The whole batch/ }))
    expect(dialog).toHaveTextContent('Void 3 payments, ₹6,500 in total?')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Void 3 payments' }))
    expect(dialog).toHaveTextContent('Give a reason for voiding.')
    expect(actions.voidBatchAction).not.toHaveBeenCalled()

    actions.voidBatchAction.mockResolvedValue({ ok: true, data: { count: 3, totalPaise: 650000 } })
    fireEvent.change(within(dialog).getByLabelText('Reason'), { target: { value: 'Paid twice' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Void 3 payments' }))
    await waitFor(() => expect(actions.voidBatchAction).toHaveBeenCalledWith('b1', 'Paid twice'))
    await waitFor(() => expect(refresh).toHaveBeenCalled())
  })

  it('records a single payment as a batch of one and shows a refusal without clearing the form', async () => {
    render(<EmployeePaymentsView employeeId="anita" data={data({})} />)
    fireEvent.click(screen.getByRole('button', { name: 'Record a payment' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save payment' }))
    expect(screen.getByLabelText('Amount (₹)')).toHaveFocus()
    fireEvent.change(screen.getByLabelText('Amount (₹)'), { target: { value: '1500.50' } })
    fireEvent.change(screen.getByLabelText('Method (optional)'), { target: { value: 'BANK_TRANSFER' } })
    fireEvent.change(screen.getByLabelText('Salary week'), { target: { value: W1 } })

    actions.recordPaymentsAction.mockResolvedValueOnce({ ok: false, error: 'Refused.', code: 'X' })
    fireEvent.click(screen.getByRole('button', { name: 'Save payment' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Refused.')
    expect(screen.getByLabelText<HTMLInputElement>('Amount (₹)').value).toBe('1500.50')

    actions.recordPaymentsAction.mockResolvedValueOnce(saved)
    fireEvent.click(screen.getByRole('button', { name: 'Save payment' }))
    await waitFor(() => expect(screen.queryByTestId('record-payment-form')).toBeNull())
    expect(screen.getByRole('button', { name: 'Record a payment' })).toHaveFocus()
    expect(actions.recordPaymentsAction).toHaveBeenLastCalledWith(
      expect.objectContaining({
        weekStart: W1,
        method: 'BANK_TRANSFER',
        payments: [{ employeeId: 'anita', amount: '1500.50', transactionReference: '', paidTo: '' }],
      }),
    )
  })
})

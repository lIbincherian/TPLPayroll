'use client'

import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { ArrowsClockwise, Plus, Prohibit } from '@phosphor-icons/react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { formatDate } from '@/features/attendance-sync/lib/format'
import { formatPaise, METHOD_LABELS, paymentTarget, weekLabel } from '../lib/format'
import type { EmployeePayments, PaymentRecord } from '../types/salary-payments.types'
import { PRIMARY_BUTTON_CLASS } from './fields'
import { PaymentsTotals } from './PaymentsTotals'
import { RecordPaymentForm } from './RecordPaymentForm'
import { VoidPaymentDialog } from './VoidPaymentDialog'
import { WeekPaymentStatusLabel } from './WeekPaymentStatusLabel'

const HEAD_CLASS = 'px-3 py-3 text-xs font-medium uppercase tracking-wider text-zinc-500 sm:px-4'
const MONEY_CLASS = 'whitespace-nowrap font-mono text-sm tabular-nums'

// ─── Weeks ────────────────────────────────────────────────────────────────────

/** On a phone, net pay, paid and status fold under the week. */
function WeeksTable({ weeks }: { weeks: EmployeePayments['weeks'] }) {
  return (
    <table className="w-full divide-y divide-zinc-100 text-sm" data-testid="weeks-table">
      <thead>
        <tr className="bg-zinc-50/50">
          <th scope="col" className={cn(HEAD_CLASS, 'text-left')}>Week</th>
          <th scope="col" className={cn(HEAD_CLASS, 'hidden text-right md:table-cell')}>Net pay</th>
          <th scope="col" className={cn(HEAD_CLASS, 'hidden text-right md:table-cell')}>Paid</th>
          <th scope="col" className={cn(HEAD_CLASS, 'text-right')}>Balance</th>
          <th scope="col" className={cn(HEAD_CLASS, 'hidden text-left md:table-cell')}>Status</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-zinc-100">
        {weeks.map((week) => (
          <tr key={week.weekStart} data-testid={`week-${week.weekStart}`}>
            <td className="px-3 py-3 align-top sm:px-4">
              <span className="text-sm font-medium text-zinc-900">{weekLabel(week.weekStart)}</span>
              {week.netPayPaise < 0 && (
                <span className="mt-0.5 block text-xs text-zinc-600">
                  Net pay was {formatPaise(week.netPayPaise)}. Nothing is owed, and other weeks aren&apos;t reduced.
                </span>
              )}
              {week.correctionInProgress && (
                <span className="mt-0.5 flex items-start gap-1 text-xs text-amber-700">
                  <ArrowsClockwise size={13} className="mt-0.5 shrink-0" />
                  Correction in progress. These figures change once it is approved.
                </span>
              )}
              <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-zinc-500 md:hidden">
                <WeekPaymentStatusLabel status={week.status} />
                <span>
                  <span className="font-mono tabular-nums">{formatPaise(week.paidPaise)}</span> paid of{' '}
                  <span className="font-mono tabular-nums">{formatPaise(week.owedPaise)}</span>
                </span>
              </span>
            </td>
            <td className={cn(MONEY_CLASS, 'hidden px-4 py-3 text-right align-top text-zinc-600 md:table-cell')}>
              {formatPaise(week.netPayPaise)}
            </td>
            <td className={cn(MONEY_CLASS, 'hidden px-4 py-3 text-right align-top text-zinc-600 md:table-cell')}>
              {formatPaise(week.paidPaise)}
            </td>
            <td className={cn(MONEY_CLASS, 'px-3 py-3 text-right align-top font-medium text-zinc-900 sm:px-4')} data-testid="week-balance">
              {formatPaise(week.balancePaise)}
            </td>
            <td className="hidden px-4 py-3 align-top md:table-cell">
              <WeekPaymentStatusLabel status={week.status} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

// ─── Payments ─────────────────────────────────────────────────────────────────

function PaymentItem({ payment, onVoid }: { payment: PaymentRecord; onVoid: () => void }) {
  const voided = payment.voidReason !== null
  const struck = voided && 'text-zinc-500 line-through'
  const details = [
    { label: 'Reference', value: payment.transactionReference },
    { label: 'Paid to', value: payment.paidTo },
    { label: 'Note', value: payment.note },
  ].filter((detail) => detail.value)

  return (
    <li
      data-testid="payment-item"
      data-voided={voided}
      className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 px-3 py-3 sm:px-4 md:grid-cols-[8rem_minmax(0,1fr)_9rem_4.5rem]"
    >
      <span className={cn('text-sm font-medium text-zinc-900', struck)}>{formatDate(payment.paymentDate)}</span>
      <span className={cn(MONEY_CLASS, 'text-right font-medium text-zinc-900 md:order-3', struck)} data-testid="payment-amount-cell">
        {formatPaise(payment.amountPaise)}
      </span>
      <div className="min-w-0 text-sm text-zinc-600 md:order-2">
        <p className={cn(struck)}>
          {METHOD_LABELS[payment.method]} · {paymentTarget(payment.weekStart)}
        </p>
        {details.length > 0 && (
          <dl className={cn('mt-0.5 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-zinc-500', struck)}>
            {details.map((detail) => (
              <div key={detail.label} className="min-w-0 break-words">
                <dt className="inline">{detail.label}: </dt>
                <dd className="inline text-zinc-700">{detail.value}</dd>
              </div>
            ))}
          </dl>
        )}
        {voided && (
          <p className="mt-1 flex items-start gap-1 break-words text-xs text-rose-700">
            <Prohibit size={13} weight="bold" className="mt-0.5 shrink-0" />
            <span className="min-w-0">
              <span className="font-medium">Voided</span>: {payment.voidReason}
            </span>
          </p>
        )}
      </div>
      <div className="text-right md:order-4">
        {!voided && (
          <Button
            variant="outline"
            className="h-9 rounded-xl px-3 text-xs sm:h-8"
            onClick={onVoid}
            aria-label={`Void ${formatPaise(payment.amountPaise)} paid on ${formatDate(payment.paymentDate)}`}
          >
            Void
          </Button>
        )}
      </div>
    </li>
  )
}

// ─── The page body ────────────────────────────────────────────────────────────

interface EmployeePaymentsViewProps {
  employeeId: string
  data: EmployeePayments
}

/** One person's position: totals, week by week, and every payment with its void. */
export function EmployeePaymentsView({ employeeId, data }: EmployeePaymentsViewProps) {
  const [recording, setRecording] = useState(false)
  const [voiding, setVoiding] = useState<PaymentRecord | null>(null)
  const recordButton = useRef<HTMLButtonElement>(null)

  /** Closes the form, with the keyboard where it was opened from. */
  function closeForm() {
    flushSync(() => setRecording(false))
    recordButton.current?.focus()
  }

  return (
    <div className="space-y-8" data-testid="employee-payments">
      <PaymentsTotals totals={data} />

      {recording ? (
        <RecordPaymentForm
          employeeId={employeeId}
          trackedFrom={data.trackedFrom}
          today={data.today}
          outstandingPaise={data.outstandingPaise}
          weeks={data.weeks}
          onClose={closeForm}
        />
      ) : (
        <Button ref={recordButton} className={PRIMARY_BUTTON_CLASS} onClick={() => setRecording(true)}>
          <Plus size={16} weight="bold" />
          Record a payment
        </Button>
      )}

      <section aria-labelledby="weeks-title">
        <h2 id="weeks-title" className="mb-3 text-base font-semibold text-zinc-900">
          Salary weeks
        </h2>
        {data.weeks.length > 0 ? (
          <WeeksTable weeks={data.weeks} />
        ) : (
          <p className="border-y border-zinc-200/60 py-8 text-sm text-zinc-500">
            No approved salary since {weekLabel(data.trackedFrom)}, the first tracked week.
          </p>
        )}
      </section>

      <section aria-labelledby="payments-title">
        <h2 id="payments-title" className="mb-3 text-base font-semibold text-zinc-900">
          Payments
        </h2>
        {data.payments.length > 0 ? (
          <ul className="divide-y divide-zinc-100 border-y border-zinc-200/60" data-testid="payments-list">
            {data.payments.map((payment) => (
              <PaymentItem key={payment.id} payment={payment} onVoid={() => setVoiding(payment)} />
            ))}
          </ul>
        ) : (
          <p className="border-y border-zinc-200/60 py-8 text-sm text-zinc-500">
            No payments recorded yet. Record the first one with the button above.
          </p>
        )}
      </section>

      {voiding && <VoidPaymentDialog payment={voiding} onClose={() => setVoiding(null)} />}
    </div>
  )
}

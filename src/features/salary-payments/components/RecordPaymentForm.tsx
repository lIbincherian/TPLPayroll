'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { ISODate } from '@/features/attendance-sync/types/attendance-sync.types'
import { useRecordPayments } from '../hooks/useRecordPayments'
import { balanceToPay } from '../lib/allocation'
import { formatPaise } from '../lib/format'
import { parsePaymentAmount } from '../lib/money'
import { SHORT_TEXT_MAX_LENGTH } from '../types/salary-payments.types'
import {
  AMOUNT_CLASS,
  CLEAR_OF_TOP_BAR_CLASS,
  CONTROL_CLASS,
  Field,
  focusField,
  FormError,
  SAVE_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
} from './fields'
import { OverpaymentDialog } from './OverpaymentDialog'
import {
  checkPaymentHead,
  firstInvalidHeadField,
  NoteField,
  PaymentHeadFields,
  type PaymentHead,
  type PaymentHeadErrors,
} from './PaymentHeadFields'

interface RecordPaymentFormProps {
  employeeId: string
  trackedFrom: ISODate
  today: ISODate
  outstandingPaise: number
  weeks: Array<{ weekStart: ISODate; balancePaise: number }>
  onClose: () => void
}

/** Records one payment to one person: a batch of one, under the same rules. */
export function RecordPaymentForm({ employeeId, trackedFrom, today, outstandingPaise, weeks, onClose }: RecordPaymentFormProps) {
  const router = useRouter()
  const [head, setHead] = useState<PaymentHead>({ paymentDate: today, method: '', weekStart: '', note: '' })
  const [amount, setAmount] = useState('')
  const [transactionReference, setTransactionReference] = useState('')
  const [paidTo, setPaidTo] = useState('')
  const [headErrors, setHeadErrors] = useState<PaymentHeadErrors>({})
  const [amountError, setAmountError] = useState<string | null>(null)
  const { pending, error, setError, overpayments, clearOverpayments, save } = useRecordPayments(close)

  function close() {
    // Also after a lost connection: the payment may have been saved, so the list must be current.
    router.refresh()
    onClose()
  }

  const balancePaise = balanceToPay({ outstandingPaise, weeks }, head.weekStart || null) ?? 0

  function submit(confirmOverpayment = false) {
    const errors = checkPaymentHead(head, trackedFrom, today)
    const parsed = parsePaymentAmount(amount)
    setHeadErrors(errors)
    setAmountError(parsed.ok ? null : parsed.error)
    setError(null)
    const invalidField = parsed.ok ? firstInvalidHeadField(errors) : 'payment-amount'
    if (invalidField) focusField(invalidField)
    if (invalidField || !head.method) return
    void save(
      {
        paymentDate: head.paymentDate,
        method: head.method,
        weekStart: head.weekStart || null,
        note: head.note,
        payments: [{ employeeId, amount, transactionReference, paidTo }],
      },
      confirmOverpayment,
    )
  }

  return (
    <section
      aria-labelledby="record-payment-title"
      className={cn('rounded-2xl border border-zinc-200/60 bg-white p-4 sm:p-6', CLEAR_OF_TOP_BAR_CLASS)}
    >
      <h2 id="record-payment-title" className="mb-4 text-base font-semibold text-zinc-900">
        Record a payment
      </h2>
      <form
        noValidate
        data-testid="record-payment-form"
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Field
            id="payment-amount"
            label="Amount (₹)"
            error={amountError}
            hint={`${head.weekStart ? 'Week balance' : 'Outstanding'}: ${formatPaise(balancePaise)}`}
          >
            <input
              id="payment-amount"
              type="text"
              inputMode="decimal"
              autoComplete="off"
              autoFocus
              value={amount}
              onChange={(e) => {
                setAmount(e.target.value)
                setAmountError(null)
              }}
              disabled={pending}
              aria-invalid={amountError ? true : undefined}
              aria-describedby="payment-amount-help"
              className={cn(CONTROL_CLASS, AMOUNT_CLASS)}
            />
          </Field>
          <PaymentHeadFields
            head={head}
            errors={headErrors}
            trackedFrom={trackedFrom}
            today={today}
            weeks={weeks.map((week) => week.weekStart)}
            disabled={pending}
            onChange={(change) => {
              setHead({ ...head, ...change })
              setHeadErrors({})
            }}
          />
          <Field id="payment-reference" label="Reference (optional)" className="xl:col-span-2">
            <input
              id="payment-reference"
              type="text"
              autoComplete="off"
              maxLength={SHORT_TEXT_MAX_LENGTH}
              value={transactionReference}
              onChange={(e) => setTransactionReference(e.target.value)}
              disabled={pending}
              className={CONTROL_CLASS}
            />
          </Field>
          <Field id="payment-paid-to" label="Paid to (if someone else)" className="xl:col-span-2">
            <input
              id="payment-paid-to"
              type="text"
              autoComplete="off"
              maxLength={SHORT_TEXT_MAX_LENGTH}
              value={paidTo}
              onChange={(e) => setPaidTo(e.target.value)}
              disabled={pending}
              className={CONTROL_CLASS}
            />
          </Field>
          <NoteField
            value={head.note}
            disabled={pending}
            className="sm:col-span-2 xl:col-span-4"
            onChange={(note) => setHead({ ...head, note })}
          />
        </div>
        <div className="mt-4">
          <FormError message={error} />
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <Button type="button" variant="outline" className={SECONDARY_BUTTON_CLASS} disabled={pending} onClick={close}>
            Cancel
          </Button>
          <Button type="submit" className={SAVE_BUTTON_CLASS} disabled={pending} focusableWhenDisabled>
            {pending ? 'Saving…' : 'Save payment'}
          </Button>
        </div>
      </form>
      {overpayments && (
        <OverpaymentDialog
          overpayments={overpayments}
          weekTied={head.weekStart !== ''}
          pending={pending}
          onBack={clearOverpayments}
          onConfirm={() => submit(true)}
        />
      )}
    </section>
  )
}

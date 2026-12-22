import type { ISODate } from '@/features/attendance-sync/types/attendance-sync.types'
import { formatDate } from '@/features/attendance-sync/lib/format'
import { METHOD_LABELS, weekLabel } from '../lib/format'
import { NOTE_MAX_LENGTH, PAYMENT_METHODS, type PaymentMethod } from '../types/salary-payments.types'
import { CONTROL_CLASS, Field } from './fields'

export interface PaymentHead {
  paymentDate: string
  method: PaymentMethod | ''
  /** '' = overall. */
  weekStart: ISODate | ''
  note: string
}

export type PaymentHeadErrors = Partial<Record<'paymentDate' | 'method', string>>

/** The control to go to first when the details are refused; null when they are fine. */
export function firstInvalidHeadField(errors: PaymentHeadErrors): string | null {
  if (errors.paymentDate) return 'payment-date'
  return errors.method ? 'payment-method' : null
}

export function checkPaymentHead(head: PaymentHead, trackedFrom: ISODate, today: ISODate): PaymentHeadErrors {
  const errors: PaymentHeadErrors = {}
  if (!head.paymentDate) errors.paymentDate = 'Choose a payment date.'
  else if (head.paymentDate < trackedFrom || head.paymentDate > today) {
    errors.paymentDate = `Choose a date from ${formatDate(trackedFrom)} to today.`
  }
  if (!head.method) errors.method = 'Choose how it was paid.'
  return errors
}

interface FieldsProps {
  head: PaymentHead
  errors: PaymentHeadErrors
  trackedFrom: ISODate
  today: ISODate
  weeks: ISODate[]
  disabled: boolean
  onChange: (change: Partial<PaymentHead>) => void
}

/** Date, method and week: the fields a batch and a single payment share. */
export function PaymentHeadFields({ head, errors, trackedFrom, today, weeks, disabled, onChange }: FieldsProps) {
  return (
    <>
      <Field id="payment-date" label="Payment date" error={errors.paymentDate}>
        <input
          id="payment-date"
          type="date"
          value={head.paymentDate}
          min={trackedFrom}
          max={today}
          onChange={(e) => onChange({ paymentDate: e.target.value })}
          disabled={disabled}
          aria-invalid={errors.paymentDate ? true : undefined}
          aria-describedby={errors.paymentDate ? 'payment-date-help' : undefined}
          className={CONTROL_CLASS}
        />
      </Field>
      <Field id="payment-method" label="Method" error={errors.method}>
        <select
          id="payment-method"
          value={head.method}
          onChange={(e) => onChange({ method: e.target.value as PaymentMethod | '' })}
          disabled={disabled}
          aria-invalid={errors.method ? true : undefined}
          aria-describedby={errors.method ? 'payment-method-help' : undefined}
          className={CONTROL_CLASS}
        >
          <option value="">Choose a method</option>
          {PAYMENT_METHODS.map((method) => (
            <option key={method} value={method}>
              {METHOD_LABELS[method]}
            </option>
          ))}
        </select>
      </Field>
      <Field
        id="payment-week"
        label="Salary week"
        hint={head.weekStart ? 'Settles this week first.' : 'Settles the oldest unpaid week first.'}
      >
        <select
          id="payment-week"
          value={head.weekStart}
          onChange={(e) => onChange({ weekStart: e.target.value })}
          disabled={disabled}
          aria-describedby="payment-week-help"
          className={CONTROL_CLASS}
        >
          <option value="">Overall</option>
          {weeks.map((week) => (
            <option key={week} value={week}>
              {weekLabel(week)}
            </option>
          ))}
        </select>
      </Field>
    </>
  )
}

interface NoteFieldProps {
  value: string
  disabled: boolean
  className: string
  onChange: (note: string) => void
}

export function NoteField({ value, disabled, className, onChange }: NoteFieldProps) {
  return (
    <Field id="payment-note" label="Note (optional)" className={className}>
      <input
        id="payment-note"
        type="text"
        value={value}
        maxLength={NOTE_MAX_LENGTH}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        className={CONTROL_CLASS}
      />
    </Field>
  )
}

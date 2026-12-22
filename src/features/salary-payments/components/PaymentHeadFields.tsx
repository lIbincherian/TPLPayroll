import type { ISODate } from '@/features/attendance-sync/types/attendance-sync.types'
import { formatDate } from '@/features/attendance-sync/lib/format'
import { METHOD_LABELS, weekLabel } from '../lib/format'
import { NOTE_MAX_LENGTH, PAYMENT_METHODS, type PaymentMethod } from '../types/salary-payments.types'
import { CONTROL_CLASS, Field } from './fields'

export interface PaymentHead {
  paymentDate: string
  /** '' = not recorded. */
  method: PaymentMethod | ''
  /** '' = overall. */
  weekStart: ISODate | ''
  note: string
}

export const PAYMENT_DATE_ID = 'payment-date'

/** What is wrong with the date, the only shared field that can be refused; null when it is fine. */
export function checkPaymentDate(paymentDate: string, trackedFrom: ISODate, today: ISODate): string | null {
  if (!paymentDate) return 'Choose a payment date.'
  if (paymentDate < trackedFrom || paymentDate > today) return `Choose a date from ${formatDate(trackedFrom)} to today.`
  return null
}

interface FieldsProps {
  head: PaymentHead
  dateError: string | null
  trackedFrom: ISODate
  today: ISODate
  weeks: ISODate[]
  disabled: boolean
  onChange: (change: Partial<PaymentHead>) => void
}

/** Date, method and week: the fields a batch and a single payment share. */
export function PaymentHeadFields({ head, dateError, trackedFrom, today, weeks, disabled, onChange }: FieldsProps) {
  return (
    <>
      <Field id={PAYMENT_DATE_ID} label="Payment date" error={dateError}>
        <input
          id={PAYMENT_DATE_ID}
          type="date"
          value={head.paymentDate}
          min={trackedFrom}
          max={today}
          onChange={(e) => onChange({ paymentDate: e.target.value })}
          disabled={disabled}
          aria-invalid={dateError ? true : undefined}
          aria-describedby={dateError ? `${PAYMENT_DATE_ID}-help` : undefined}
          className={CONTROL_CLASS}
        />
      </Field>
      <Field id="payment-method" label="Method (optional)">
        <select
          id="payment-method"
          value={head.method}
          onChange={(e) => onChange({ method: e.target.value as PaymentMethod | '' })}
          disabled={disabled}
          className={CONTROL_CLASS}
        >
          <option value="">Not recorded</option>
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

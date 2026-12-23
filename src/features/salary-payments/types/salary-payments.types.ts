import { z } from 'zod'
import { isThursdayISO, toISODate, toUtcDate } from '@/features/attendance-sync/lib/week'
import type { ISODate } from '@/features/attendance-sync/types/attendance-sync.types'
import type { EmployeeStatus } from '@/features/employee-management/types/employee.types'
import type { WeekAllocation, WeekPaymentStatus } from '../lib/allocation'
import { parsePaymentAmount } from '../lib/money'

// ─── Values ───────────────────────────────────────────────────────────────────

export const PAYMENT_METHODS = ['GPAY', 'BANK_TRANSFER', 'CASH'] as const
export type PaymentMethod = (typeof PAYMENT_METHODS)[number]

export const NOTE_MAX_LENGTH = 500
export const SHORT_TEXT_MAX_LENGTH = 100
/** Far above the workforce; it only stops a huge request from holding the payments lock. */
export const MAX_PAYMENTS_PER_BATCH = 1000

// ─── Input schemas ────────────────────────────────────────────────────────────

/** Trimmed; blank becomes null. */
const optionalText = (label: string, max: number) =>
  z
    .string()
    .trim()
    .max(max, `${label} can have at most ${max} characters.`)
    .nullish()
    .transform((value) => value || null)

const isoDate = z.string().refine((value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = toUtcDate(value)
  return !Number.isNaN(date.getTime()) && toISODate(date) === value
}, 'Choose a payment date.')

const thursday = z.string().refine(isThursdayISO, 'A payroll week starts on a Thursday.')

const voidReason = z
  .string()
  .trim()
  .min(1, 'Give a reason for voiding.')
  .max(NOTE_MAX_LENGTH, `The reason can have at most ${NOTE_MAX_LENGTH} characters.`)

export const RecordPaymentsSchema = z.object({
  /** Made by the client once per entry and kept across retries. */
  batchId: z.guid('The batch id is not valid.').transform((id) => id.toLowerCase()),
  paymentDate: isoDate,
  /** null = not recorded. */
  method: z.enum(PAYMENT_METHODS, 'The payment method is not valid.').nullable(),
  /** The salary week the payments are tied to; null = overall. */
  weekStart: thursday.nullable(),
  note: optionalText('The note', NOTE_MAX_LENGTH),
  payments: z
    .array(
      z.object({
        employeeId: z.string().min(1, 'Choose an employee.'),
        /** Rupees as a decimal string, so no float is involved. Parsed to paise. */
        amount: z.string().transform((value, ctx) => {
          const parsed = parsePaymentAmount(value)
          if (parsed.ok) return parsed.paise
          ctx.addIssue({ code: 'custom', message: parsed.error })
          return z.NEVER
        }),
        transactionReference: optionalText('The reference', SHORT_TEXT_MAX_LENGTH),
        paidTo: optionalText('"Paid to"', SHORT_TEXT_MAX_LENGTH),
      }),
    )
    .min(1, 'Choose at least one person to pay.')
    .max(MAX_PAYMENTS_PER_BATCH, `A batch can have at most ${MAX_PAYMENTS_PER_BATCH} people.`)
    .refine(
      (payments) => new Set(payments.map((payment) => payment.employeeId)).size === payments.length,
      'An employee is in this batch twice.',
    ),
  /** The user saw the overpayment warning and chose to save anyway. */
  confirmOverpayment: z.boolean(),
})

export type RecordPaymentsInput = z.input<typeof RecordPaymentsSchema>
export type ParsedRecordPayments = z.output<typeof RecordPaymentsSchema>

export const SetTrackingStartSchema = z.object({ weekStart: thursday })
export const SetSalaryPaymentsEnabledSchema = z.boolean('Choose on or off.')
export const VoidPaymentSchema = z.object({ paymentId: z.string().min(1), reason: voidReason })
export const VoidBatchSchema = z.object({ batchId: z.string().min(1), reason: voidReason })

// ─── Results ──────────────────────────────────────────────────────────────────

export interface Overpayment {
  employeeId: string
  employeeCode: string
  name: string
  amountPaise: number
  balancePaise: number
  excessPaise: number
}

export type RecordPaymentsResult =
  | { status: 'SAVED' | 'ALREADY_SAVED'; batchId: string; count: number; totalPaise: number }
  | { status: 'NEEDS_CONFIRMATION'; overpayments: Overpayment[] }

export interface VoidResult {
  count: number
  totalPaise: number
}

// ─── Reads ────────────────────────────────────────────────────────────────────

/** The only employee fields that leave the server on the payments screens. */
export interface PaymentEmployee {
  id: string
  /** The human employee ID, for example "TPLKLD101". */
  employeeCode: string
  name: string
  status: EmployeeStatus
}

export interface PaymentsTotals {
  owedPaise: number
  paidPaise: number
  outstandingPaise: number
  paidAheadPaise: number
}

export interface EmployeeBalance extends PaymentEmployee, PaymentsTotals {
  /** Tracked approved weeks, oldest first. */
  weeks: WeekAllocation[]
  /** Date of the latest payment that isn't voided. */
  lastPaymentDate: ISODate | null
}

/** What was paid to one employee for one week. */
export interface WeekSettlement {
  /** Only what settled this week; money paid ahead isn't in it. */
  paidPaise: number
  balancePaise: number
  status: WeekPaymentStatus
  /** Distinct dates of the payments that settled the week, oldest first. */
  paymentDates: ISODate[]
  /** Distinct "Paid to" names of those payments. */
  paidToNames: string[]
}

/** OFF = payments are turned off; NOT_SET_UP = no start week is chosen. The others are by employee id. */
export type WeekSettlements =
  | { state: 'OFF' }
  | { state: 'NOT_SET_UP' }
  | { state: 'BEFORE_TRACKING' | 'TRACKED'; employees: Record<string, WeekSettlement> }

/** What a link to batch entry asked for. */
export interface EntryLink {
  /** The salary week to start on; null = overall. */
  weekStart: ISODate | null
  /** The link named a week that can't be paid here. */
  weekUnusable: boolean
}

export interface TrackedWeek {
  weekStart: ISODate
  correctionInProgress: boolean
}

export interface BalanceBook {
  /** null = payment tracking isn't set up; then nothing is owed and both lists are empty. */
  trackedFrom: ISODate | null
  /** Tracked weeks with an approved run, oldest first. */
  weeks: TrackedWeek[]
  /** By name. */
  employees: EmployeeBalance[]
}

/** One row of the payments page and of the batch grid. */
export interface PaymentListEmployee extends PaymentEmployee, PaymentsTotals {
  weeks: Array<{ weekStart: ISODate; balancePaise: number }>
  unpaidWeeks: number
  lastPaymentDate: ISODate | null
}

export interface PaymentsOverview {
  today: ISODate
  trackedFrom: ISODate | null
  /** Weeks the owner can track from, newest first. */
  startWeekOptions: ISODate[]
  /** The start week can't move later while this is true. */
  hasActivePayments: boolean
  /** Tracked approved weeks, newest first. */
  weeks: ISODate[]
  totals: PaymentsTotals
  employees: PaymentListEmployee[]
}

export interface PaymentRecord {
  id: string
  batchId: string
  paymentDate: ISODate
  /** null = not recorded. */
  method: PaymentMethod | null
  weekStart: ISODate | null
  amountPaise: number
  transactionReference: string | null
  paidTo: string | null
  note: string | null
  /** null = active. */
  voidReason: string | null
  /** What voiding the whole batch would void now. */
  batchActive: { count: number; totalPaise: number }
}

export interface EmployeePayments extends PaymentsTotals {
  today: ISODate
  trackedFrom: ISODate
  /** Newest first. */
  weeks: Array<Omit<WeekAllocation, 'coverage'> & { correctionInProgress: boolean }>
  /** Newest first, voided ones included. */
  payments: PaymentRecord[]
}

// ─── Service errors ───────────────────────────────────────────────────────────

export class SalaryPaymentError extends Error {
  constructor(
    public readonly code:
      | 'VALIDATION_ERROR'
      | 'PAYMENTS_OFF'
      | 'NOT_SET_UP'
      | 'START_WEEK_IN_FUTURE'
      | 'START_WEEK_TOO_EARLY'
      | 'START_WEEK_LOCKED'
      | 'DATE_OUT_OF_RANGE'
      | 'EMPLOYEE_NOT_FOUND'
      | 'WEEK_NOT_TRACKED'
      | 'WEEK_NOT_APPROVED'
      | 'EMPLOYEE_NOT_IN_WEEK'
      | 'BATCH_CONFLICT'
      | 'PAYMENT_NOT_FOUND'
      | 'ALREADY_VOIDED',
    message: string,
  ) {
    super(message)
    this.name = 'SalaryPaymentError'
  }
}

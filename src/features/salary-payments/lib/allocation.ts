import type { ISODate } from '@/features/attendance-sync/types/attendance-sync.types'

// Which week each payment settled, worked out from scratch on every read. Pure, in integer paise.

export type WeekPaymentStatus = 'NOTHING_DUE' | 'PAID' | 'PART_PAID' | 'UNPAID'

/** One employee's net pay for one tracked, approved week (current revision). Negative net pay owes nothing. */
export interface PayWeekInput {
  weekStart: ISODate
  netPayPaise: number
}

export interface PaymentInput {
  id: string
  paymentDate: ISODate
  /** ISO timestamp of the batch the payment was recorded in. */
  batchCreatedAt: string
  /** The salary week the payment is tied to; null = overall. */
  weekStart: ISODate | null
  amountPaise: number
  voided: boolean
}

export interface WeekAllocation {
  weekStart: ISODate
  netPayPaise: number
  owedPaise: number
  paidPaise: number
  balancePaise: number
  status: WeekPaymentStatus
  /** The payments that settled this week and how much of each did. */
  coverage: Array<{ paymentId: string; amountPaise: number }>
}

export interface EmployeeAllocation {
  /** Oldest first. */
  weeks: WeekAllocation[]
  owedPaise: number
  /** Every non-voided payment, money paid ahead included. */
  paidPaise: number
  outstandingPaise: number
  paidAheadPaise: number
}

function compare(a: string, b: string): number {
  if (a === b) return 0
  return a < b ? -1 : 1
}

/** The status of a week that owes `owed` and has `paid` settled against it. */
export function weekStatus(owed: number, paid: number): WeekPaymentStatus {
  if (owed === 0) return 'NOTHING_DUE'
  if (paid === owed) return 'PAID'
  return paid > 0 ? 'PART_PAID' : 'UNPAID'
}

/**
 * What a payment is compared with: the tied week's balance, or everything outstanding when it is overall. null when
 * the employee has no pay for that week.
 */
export function balanceToPay(
  employee: { outstandingPaise: number; weeks: Array<Pick<WeekAllocation, 'weekStart' | 'balancePaise'>> },
  weekStart: ISODate | null,
): number | null {
  if (weekStart === null) return employee.outstandingPaise
  return employee.weeks.find((week) => week.weekStart === weekStart)?.balancePaise ?? null
}

/**
 * Settles one employee's weeks with their payments: payments tied to a week pay that week first, then whatever
 * is left of every payment settles weeks oldest first, and the rest is paid ahead.
 */
export function allocatePayments(weekInputs: PayWeekInput[], paymentInputs: PaymentInput[]): EmployeeAllocation {
  const weeks: WeekAllocation[] = [...weekInputs]
    .sort((a, b) => compare(a.weekStart, b.weekStart))
    .map((week) => ({
      ...week,
      owedPaise: Math.max(0, week.netPayPaise),
      paidPaise: 0,
      balancePaise: Math.max(0, week.netPayPaise),
      status: 'UNPAID',
      coverage: [],
    }))
  const weekByStart = new Map(weeks.map((week) => [week.weekStart, week]))

  const payments = paymentInputs
    .filter((payment) => !payment.voided)
    .sort(
      (a, b) =>
        compare(a.paymentDate, b.paymentDate) ||
        compare(a.batchCreatedAt, b.batchCreatedAt) ||
        compare(a.id, b.id),
    )
    .map((payment) => ({ ...payment, leftPaise: payment.amountPaise }))

  const settle = (payment: (typeof payments)[number], week: WeekAllocation) => {
    const amountPaise = Math.min(payment.leftPaise, week.balancePaise)
    if (amountPaise === 0) return
    payment.leftPaise -= amountPaise
    week.paidPaise += amountPaise
    week.balancePaise -= amountPaise
    week.coverage.push({ paymentId: payment.id, amountPaise })
  }

  for (const payment of payments) {
    const ownWeek = payment.weekStart === null ? undefined : weekByStart.get(payment.weekStart)
    if (ownWeek) settle(payment, ownWeek)
  }
  for (const payment of payments) {
    for (const week of weeks) settle(payment, week)
  }
  for (const week of weeks) week.status = weekStatus(week.owedPaise, week.paidPaise)

  const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)
  return {
    weeks,
    owedPaise: sum(weeks.map((week) => week.owedPaise)),
    paidPaise: sum(payments.map((payment) => payment.amountPaise)),
    outstandingPaise: sum(weeks.map((week) => week.balancePaise)),
    paidAheadPaise: sum(payments.map((payment) => payment.leftPaise)),
  }
}

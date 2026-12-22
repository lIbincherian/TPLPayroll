import type { ISODate } from '@/features/attendance-sync/types/attendance-sync.types'
import type { PaymentListEmployee } from '../types/salary-payments.types'
import { decimalToPaise, paiseToInput, parsePaymentAmount } from './money'

// What the batch grid puts in the amount boxes. Pure, so the rules are tested without the screen.

export interface GridEntry {
  amount: string
  /** The user typed this amount, so nothing may overwrite it. */
  edited: boolean
  transactionReference: string
  paidTo: string
}

/** The ticked people, by employee id. */
export type GridEntries = Record<string, GridEntry>

/** What the payment is compared with: the chosen week's balance, or everything outstanding. null = not in the week. */
export function gridBalance(employee: PaymentListEmployee, weekStart: ISODate | null): number | null {
  if (weekStart === null) return employee.outstandingPaise
  return employee.weeks.find((week) => week.weekStart === weekStart)?.balancePaise ?? null
}

/** min(default, balance). No default fills the balance; no balance, or a default that isn't an amount, fills nothing. */
export function suggestedAmount(defaultAmount: string, balancePaise: number): string {
  if (balancePaise <= 0) return ''
  if (defaultAmount.trim() === '') return paiseToInput(balancePaise)
  const defaultPaise = decimalToPaise(defaultAmount)
  if (defaultPaise === null || defaultPaise <= 0) return ''
  return paiseToInput(Math.min(defaultPaise, balancePaise))
}

export function tick(entries: GridEntries, employeeId: string, defaultAmount: string, balancePaise: number): GridEntries {
  return {
    ...entries,
    [employeeId]: {
      amount: suggestedAmount(defaultAmount, balancePaise),
      edited: false,
      transactionReference: '',
      paidTo: '',
    },
  }
}

export function untick(entries: GridEntries, employeeId: string): GridEntries {
  return Object.fromEntries(Object.entries(entries).filter(([id]) => id !== employeeId))
}

/**
 * Applies a new default amount or week: refills the ticked amounts the user hasn't edited, and unticks people who
 * aren't in the week. Returns who was unticked so the screen can name them.
 */
export function refill(
  entries: GridEntries,
  employees: PaymentListEmployee[],
  defaultAmount: string,
  weekStart: ISODate | null,
): { entries: GridEntries; removed: PaymentListEmployee[] } {
  const next: GridEntries = {}
  const removed: PaymentListEmployee[] = []
  for (const employee of employees) {
    const entry = entries[employee.id]
    if (!entry) continue
    const balance = gridBalance(employee, weekStart)
    if (balance === null) removed.push(employee)
    else next[employee.id] = entry.edited ? entry : { ...entry, amount: suggestedAmount(defaultAmount, balance) }
  }
  return { entries: next, removed }
}

/** Count and total over everyone ticked, shown or hidden by the search. Amounts that aren't valid yet add nothing. */
export function gridTotals(entries: GridEntries): { count: number; totalPaise: number } {
  const all = Object.values(entries)
  return {
    count: all.length,
    totalPaise: all.reduce((total, entry) => {
      const parsed = parsePaymentAmount(entry.amount)
      return parsed.ok ? total + parsed.paise : total
    }, 0),
  }
}

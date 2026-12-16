import type { SlipAdjustmentLine } from '../types/report.types'

/** One adjustment application as the payslip loads it: the amount applied that week and its adjustment. */
export type SlipAdjustmentApplication = {
  appliedAmount: number | { toNumber(): number }
  payrollAdjustment: {
    adjustmentType: string
    reason: string
    createdAt: Date
  }
}

const toPaise = (amount: number): number => Math.round(amount * 100)

const amountOf = (value: number | { toNumber(): number }): number =>
  typeof value === 'number' ? value : value.toNumber()

/**
 * The itemised Additions and Deductions of one payslip: one line per approved, non-reversed application
 * the revision applied (the caller loads only those), additions first, each type oldest adjustment first.
 *
 * A type's lines are kept only when they add up, to the paisa, to the total the payroll stored for that
 * type; otherwise that type falls back to its total alone, so the slip never shows a breakdown that
 * disagrees with what was paid. Returns no lines when there is nothing to itemise.
 */
export function buildSlipAdjustmentLines(
  applications: SlipAdjustmentApplication[],
  totals: { additions: number; deductions: number },
): { lines: SlipAdjustmentLine[]; mismatched: Array<'ADDITION' | 'DEDUCTION'> } {
  const sorted = [...applications].sort(
    (a, b) => a.payrollAdjustment.createdAt.getTime() - b.payrollAdjustment.createdAt.getTime(),
  )

  const lines: SlipAdjustmentLine[] = []
  const mismatched: Array<'ADDITION' | 'DEDUCTION'> = []

  for (const type of ['ADDITION', 'DEDUCTION'] as const) {
    const ofType: SlipAdjustmentLine[] = sorted
      .filter((app) => (app.payrollAdjustment.adjustmentType === 'ADDITION' ? 'ADDITION' : 'DEDUCTION') === type)
      .map((app) => ({
        type,
        reason: app.payrollAdjustment.reason.trim() || (type === 'ADDITION' ? 'Addition' : 'Deduction'),
        amount: amountOf(app.appliedAmount),
      }))
    if (ofType.length === 0) {
      continue
    }

    const sum = ofType.reduce((s, line) => s + toPaise(line.amount), 0)
    const total = toPaise(type === 'ADDITION' ? totals.additions : totals.deductions)
    if (sum !== total) {
      mismatched.push(type)
      continue
    }
    lines.push(...ofType)
  }

  return { lines, mismatched }
}

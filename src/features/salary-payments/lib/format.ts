import { formatNetPay } from '@/features/payroll-generation/lib/format-net-pay'
import { formatWeekLabel, weekFromStartISO } from '@/features/attendance-sync/lib/week'
import type { ISODate } from '@/features/attendance-sync/types/attendance-sync.types'
import type { PaymentMethod } from '../types/salary-payments.types'

export const METHOD_LABELS: Record<PaymentMethod, string> = {
  GPAY: 'GPay',
  BANK_TRANSFER: 'Bank transfer',
  CASH: 'Cash',
}

/** 451250 → "₹4,512.50", -30000 → "−₹300". */
export function formatPaise(paise: number): string {
  return `${paise < 0 ? '−' : ''}₹${formatNetPay(Math.abs(paise) / 100)}`
}

/** "3 – 9 Dec 2026"-style label of the pay week that starts on this Thursday. */
export function weekLabel(weekStart: ISODate): string {
  return formatWeekLabel(weekFromStartISO(weekStart))
}

/** How it was paid and which salary it is for: "Cash", "Overall". Without a method, only the salary. */
export function paymentDetails(method: PaymentMethod | null, weekStart: ISODate | null): string[] {
  return method === null ? [paymentTarget(weekStart)] : [METHOD_LABELS[method], paymentTarget(weekStart)]
}

/** Which salary a payment is for. */
export function paymentTarget(weekStart: ISODate | null): string {
  return weekStart === null ? 'Overall' : weekLabel(weekStart)
}

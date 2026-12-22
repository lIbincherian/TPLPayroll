'use server'

import { setTrackingStart, recordPayments, voidBatch, voidPayment } from '../services/payment.service'
import {
  SalaryPaymentError,
  type RecordPaymentsInput,
  type RecordPaymentsResult,
  type VoidResult,
} from '../types/salary-payments.types'

// ─── Action result wrapper ────────────────────────────────────────────────────

type ActionResult<T> = { ok: true; data: T } | { ok: false; error: string; code?: string }

async function run<T>(work: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    return { ok: true, data: await work() }
  } catch (e) {
    if (e instanceof SalaryPaymentError) return { ok: false, error: e.message, code: e.code }
    console.error('[SalaryPaymentsAction]', e)
    return { ok: false, error: 'Something went wrong and nothing is confirmed as saved. Try again.' }
  }
}

export async function setTrackingStartAction(weekStart: string): Promise<ActionResult<{ changed: boolean }>> {
  return run(() => setTrackingStart({ weekStart }))
}

export async function recordPaymentsAction(input: RecordPaymentsInput): Promise<ActionResult<RecordPaymentsResult>> {
  return run(() => recordPayments(input))
}

export async function voidPaymentAction(paymentId: string, reason: string): Promise<ActionResult<VoidResult>> {
  return run(() => voidPayment({ paymentId, reason }))
}

export async function voidBatchAction(batchId: string, reason: string): Promise<ActionResult<VoidResult>> {
  return run(() => voidBatch({ batchId, reason }))
}

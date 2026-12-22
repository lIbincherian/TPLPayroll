import type { Prisma } from '@prisma/client'
import type { z } from 'zod'
import prisma from '@/lib/prisma'
import { formatDate, plural } from '@/features/attendance-sync/lib/format'
import { getCurrentPayrollWeek, todayInIST, toISODate, toUtcDate } from '@/features/attendance-sync/lib/week'
import type { ISODate } from '@/features/attendance-sync/types/attendance-sync.types'
import { isSalaryPaymentsEnabled } from '@/features/settings/services/settings.service'
import { balanceToPay } from '../lib/allocation'
import { formatPaise, METHOD_LABELS, paymentDetails, weekLabel } from '../lib/format'
import { paiseToDecimal } from '../lib/money'
import { oldestStartWeek } from '../lib/start-week'
import {
  RecordPaymentsSchema,
  SalaryPaymentError,
  SetSalaryPaymentsEnabledSchema,
  SetTrackingStartSchema,
  VoidBatchSchema,
  VoidPaymentSchema,
  type Overpayment,
  type ParsedRecordPayments,
  type PaymentMethod,
  type RecordPaymentsInput,
  type RecordPaymentsResult,
  type VoidResult,
} from '../types/salary-payments.types'
import { columnToPaise, earliestApprovedWeek, loadBalances } from './balance.service'

const LOCK_KEY = 'salary-payments'
const PAYMENTS_TRANSACTION_TIMEOUT_MS = 30_000
const PAYMENTS_MAX_WAIT_MS = 20_000

type Tx = Prisma.TransactionClient

/**
 * Recording, voiding, start-week changes and the on/off switch run here: one transaction that first takes the
 * shared payments lock, so everything the work reads is settled and two saves never overlap.
 */
function withPaymentsLock<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${LOCK_KEY}))`
      return work(tx)
    },
    { timeout: PAYMENTS_TRANSACTION_TIMEOUT_MS, maxWait: PAYMENTS_MAX_WAIT_MS },
  )
}

/** Reads the switch inside the lock, so an entry never saves after payments were turned off. A failed read saves nothing. */
async function assertPaymentsOn(tx: Tx): Promise<void> {
  if (await isSalaryPaymentsEnabled(tx)) return
  throw new SalaryPaymentError(
    'PAYMENTS_OFF',
    'Payments are turned off, so nothing was saved. You can turn them on in Settings.',
  )
}

function parse<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const parsed = schema.safeParse(input)
  if (parsed.success) return parsed.data
  throw new SalaryPaymentError('VALIDATION_ERROR', parsed.error.issues[0].message)
}

async function writeAudit(
  tx: Tx,
  actionType: 'CREATE' | 'UPDATE' | 'VOID',
  entityId: string,
  details: { summary: string } & Record<string, Prisma.InputJsonValue | null>,
): Promise<void> {
  await tx.auditLog.create({
    data: { actionType, entityType: 'SALARY_PAYMENT', entityId, detailsJson: details as Prisma.InputJsonObject },
  })
}

function sumPaise(rows: Array<{ amountPaise: number }>): number {
  return rows.reduce((total, row) => total + row.amountPaise, 0)
}

// ─── On/off switch ────────────────────────────────────────────────────────────

/** Turns salary payments on or off. Only the switch changes; payments, voids and the start week stay as they are. */
export async function setSalaryPaymentsEnabled(input: boolean): Promise<{ enabled: boolean }> {
  const enabled = parse(SetSalaryPaymentsEnabledSchema, input)

  return withPaymentsLock(async (tx) => {
    const previous = await isSalaryPaymentsEnabled(tx)
    if (previous === enabled) return { enabled }

    const data = { salaryPaymentsEnabled: enabled }
    await tx.settings.upsert({ where: { id: 'singleton' }, update: data, create: { id: 'singleton', ...data } })
    await writeAudit(tx, 'UPDATE', 'payments-switch', {
      summary: `Salary payments turned ${enabled ? 'on' : 'off'}`,
      oldEnabled: previous,
      newEnabled: enabled,
    })
    return { enabled }
  })
}

// ─── Start week ───────────────────────────────────────────────────────────────

/** Sets the first tracked week. It can move earlier, back to the earliest approved week; later only while no payment is active. */
export async function setTrackingStart(input: { weekStart: ISODate }): Promise<{ changed: boolean }> {
  const { weekStart } = parse(SetTrackingStartSchema, input)

  return withPaymentsLock(async (tx) => {
    await assertPaymentsOn(tx)
    const currentWeek = getCurrentPayrollWeek(todayInIST()).start
    if (weekStart > currentWeek) {
      throw new SalaryPaymentError('START_WEEK_IN_FUTURE', "Payments can't be tracked from a week that hasn't started.")
    }
    const settings = await tx.settings.findUnique({
      where: { id: 'singleton' },
      select: { paymentsTrackedFromWeekStart: true },
    })
    const previous = settings?.paymentsTrackedFromWeekStart ? toISODate(settings.paymentsTrackedFromWeekStart) : null
    if (previous === weekStart) return { changed: false }

    const oldest = oldestStartWeek(await earliestApprovedWeek(tx), currentWeek, previous)
    if (weekStart < oldest) {
      throw new SalaryPaymentError(
        'START_WEEK_TOO_EARLY',
        `There is no approved payroll before ${weekLabel(oldest)}, so payments can't be tracked from an earlier week.`,
      )
    }

    if (previous !== null && weekStart > previous) {
      const active = await tx.salaryPayment.findFirst({ where: { voidedAt: null }, select: { id: true } })
      if (active) {
        throw new SalaryPaymentError(
          'START_WEEK_LOCKED',
          "The start week can't move later while there are recorded payments. Void them first.",
        )
      }
    }

    const data = { paymentsTrackedFromWeekStart: toUtcDate(weekStart) }
    await tx.settings.upsert({ where: { id: 'singleton' }, update: data, create: { id: 'singleton', ...data } })
    await writeAudit(tx, 'UPDATE', 'payments-start-week', {
      summary: previous
        ? `Payments tracked from ${weekLabel(weekStart)} (was ${weekLabel(previous)})`
        : `Payments tracked from ${weekLabel(weekStart)}`,
      oldWeekStart: previous,
      newWeekStart: weekStart,
    })
    return { changed: true }
  })
}

// ─── Recording ────────────────────────────────────────────────────────────────

/** The saved batch this id already has, checked against the request; null when the id is new. */
async function findSavedBatch(tx: Tx, batch: ParsedRecordPayments): Promise<RecordPaymentsResult | null> {
  const saved = await tx.salaryPaymentBatch.findUnique({ where: { id: batch.batchId }, include: { payments: true } })
  if (!saved) return null

  // Same fields in the same order on both sides; the order of the rows doesn't matter.
  const content = (
    head: [ISODate, string | null, ISODate | null, string | null],
    rows: Array<[string, number, string | null, string | null]>,
  ) => JSON.stringify([head, rows.sort((a, b) => (a[0] < b[0] ? -1 : 1))])

  const savedContent = content(
    [
      toISODate(saved.paymentDate),
      saved.method,
      saved.payrollWeekStartDate ? toISODate(saved.payrollWeekStartDate) : null,
      saved.note,
    ],
    saved.payments.map((p) => [p.employeeId, columnToPaise(p.amount), p.transactionReference, p.paidTo]),
  )
  const newContent = content(
    [batch.paymentDate, batch.method, batch.weekStart, batch.note],
    batch.payments.map((p) => [p.employeeId, p.amount, p.transactionReference, p.paidTo]),
  )
  if (savedContent !== newContent) {
    throw new SalaryPaymentError(
      'BATCH_CONFLICT',
      'This entry was already saved with different details, so nothing was saved now. Close it and check the recorded payments before entering more.',
    )
  }
  return {
    status: 'ALREADY_SAVED',
    batchId: batch.batchId,
    count: batch.payments.length,
    totalPaise: batch.payments.reduce((total, payment) => total + payment.amount, 0),
  }
}

/**
 * Saves a batch of payments; a single payment is a batch of one. A resubmit of a saved batch reports it as saved
 * and writes nothing. Paying anyone more than their balance saves nothing until the request is confirmed.
 */
export async function recordPayments(input: RecordPaymentsInput): Promise<RecordPaymentsResult> {
  const batch = parse(RecordPaymentsSchema, input)

  return withPaymentsLock(async (tx) => {
    // Before every other check: the first save changed the balances those checks use, and a saved batch is still
    // reported as saved after payments are turned off.
    const saved = await findSavedBatch(tx, batch)
    if (saved) return saved
    await assertPaymentsOn(tx)

    const book = await loadBalances(tx, { employeeIds: batch.payments.map((payment) => payment.employeeId) })
    if (book.trackedFrom === null) {
      throw new SalaryPaymentError('NOT_SET_UP', 'Choose the week to track payments from before recording a payment.')
    }
    if (batch.paymentDate < book.trackedFrom || batch.paymentDate > todayInIST()) {
      throw new SalaryPaymentError(
        'DATE_OUT_OF_RANGE',
        `The payment date must be between ${formatDate(book.trackedFrom)} and today.`,
      )
    }

    const employees = new Map(book.employees.map((employee) => [employee.id, employee]))
    const rows = batch.payments.map((payment) => {
      const employee = employees.get(payment.employeeId)
      if (!employee) {
        throw new SalaryPaymentError('EMPLOYEE_NOT_FOUND', 'Someone in this batch is no longer an employee record.')
      }
      return { ...payment, employee }
    })

    if (batch.weekStart !== null) {
      const { weekStart } = batch
      if (weekStart < book.trackedFrom) {
        throw new SalaryPaymentError(
          'WEEK_NOT_TRACKED',
          `${weekLabel(weekStart)} is before the first tracked week, so it counts as paid.`,
        )
      }
      if (!book.weeks.some((week) => week.weekStart === weekStart)) {
        throw new SalaryPaymentError('WEEK_NOT_APPROVED', `Payroll for ${weekLabel(weekStart)} isn't approved.`)
      }
      const missing = rows.filter((row) => balanceToPay(row.employee, weekStart) === null)
      if (missing.length > 0) {
        const names = missing.map((row) => `${row.employee.name} (${row.employee.employeeCode})`).join(', ')
        throw new SalaryPaymentError('EMPLOYEE_NOT_IN_WEEK', `Not in the payroll for ${weekLabel(weekStart)}: ${names}.`)
      }
    }

    if (!batch.confirmOverpayment) {
      const overpayments = rows.flatMap((row): Overpayment[] => {
        const balancePaise = balanceToPay(row.employee, batch.weekStart) ?? 0
        if (row.amount <= balancePaise) return []
        return [
          {
            employeeId: row.employeeId,
            employeeCode: row.employee.employeeCode,
            name: row.employee.name,
            amountPaise: row.amount,
            balancePaise,
            excessPaise: row.amount - balancePaise,
          },
        ]
      })
      if (overpayments.length > 0) return { status: 'NEEDS_CONFIRMATION', overpayments }
    }

    await tx.salaryPaymentBatch.create({
      data: {
        id: batch.batchId,
        paymentDate: toUtcDate(batch.paymentDate),
        method: batch.method,
        payrollWeekStartDate: batch.weekStart ? toUtcDate(batch.weekStart) : null,
        note: batch.note,
      },
    })
    const created = await tx.salaryPayment.createManyAndReturn({
      data: rows.map((row) => ({
        batchId: batch.batchId,
        employeeId: row.employeeId,
        amount: paiseToDecimal(row.amount),
        transactionReference: row.transactionReference,
        paidTo: row.paidTo,
      })),
      select: { id: true, employeeId: true },
    })
    const paymentIds = new Map(created.map((payment) => [payment.employeeId, payment.id]))

    const totalPaise = rows.reduce((total, row) => total + row.amount, 0)
    const who = rows.length === 1 ? rows[0].employee.name : plural(rows.length, 'employee')
    await writeAudit(tx, 'CREATE', batch.batchId, {
      summary: `Recorded ${formatPaise(totalPaise)} for ${who} on ${formatDate(batch.paymentDate)} (${paymentDetails(batch.method, batch.weekStart).join(', ')})`,
      batchId: batch.batchId,
      paymentDate: batch.paymentDate,
      method: batch.method,
      weekStart: batch.weekStart,
      note: batch.note,
      total: paiseToDecimal(totalPaise),
      confirmedOverpayment: batch.confirmOverpayment,
      payments: rows.map((row) => ({
        paymentId: paymentIds.get(row.employeeId) ?? null,
        employeeId: row.employee.employeeCode,
        employeeName: row.employee.name,
        amount: paiseToDecimal(row.amount),
      })),
    })
    return { status: 'SAVED', batchId: batch.batchId, count: rows.length, totalPaise }
  })
}

// ─── Voiding ──────────────────────────────────────────────────────────────────

const VOID_FIELDS = {
  id: true,
  batchId: true,
  amount: true,
  voidedAt: true,
  employee: { select: { employeeId: true, employeeName: true } },
  batch: { select: { paymentDate: true, method: true } },
} satisfies Prisma.SalaryPaymentSelect

type VoidRow = Prisma.SalaryPaymentGetPayload<{ select: typeof VOID_FIELDS }>

/** Marks these active payments voided and writes the one audit entry for it. */
async function voidRows(tx: Tx, rows: VoidRow[], entityId: string, reason: string): Promise<VoidResult> {
  await tx.salaryPayment.updateMany({
    where: { id: { in: rows.map((row) => row.id) } },
    data: { voidedAt: new Date(), voidReason: reason },
  })

  const { batch, batchId } = rows[0]
  const payments = rows.map((row) => ({ row, amountPaise: columnToPaise(row.amount) }))
  const totalPaise = sumPaise(payments)
  const who = rows.length === 1 ? rows[0].employee.employeeName : plural(rows.length, 'employee')
  const method = batch.method === null ? '' : ` (${METHOD_LABELS[batch.method as PaymentMethod]})`
  await writeAudit(tx, 'VOID', entityId, {
    summary: `Voided ${formatPaise(totalPaise)} for ${who}, paid on ${formatDate(toISODate(batch.paymentDate))}${method}: ${reason}`,
    batchId,
    reason,
    total: paiseToDecimal(totalPaise),
    payments: payments.map(({ row, amountPaise }) => ({
      paymentId: row.id,
      employeeId: row.employee.employeeId,
      employeeName: row.employee.employeeName,
      amount: paiseToDecimal(amountPaise),
    })),
  })
  return { count: rows.length, totalPaise }
}

export async function voidPayment(input: { paymentId: string; reason: string }): Promise<VoidResult> {
  const { paymentId, reason } = parse(VoidPaymentSchema, input)

  return withPaymentsLock(async (tx) => {
    await assertPaymentsOn(tx)
    const payment = await tx.salaryPayment.findUnique({ where: { id: paymentId }, select: VOID_FIELDS })
    if (!payment) throw new SalaryPaymentError('PAYMENT_NOT_FOUND', "This payment doesn't exist.")
    if (payment.voidedAt) throw new SalaryPaymentError('ALREADY_VOIDED', 'This payment is already voided.')
    return voidRows(tx, [payment], payment.id, reason)
  })
}

/** Voids the batch's active payments. Earlier voids keep their own reason and time. */
export async function voidBatch(input: { batchId: string; reason: string }): Promise<VoidResult> {
  const { batchId, reason } = parse(VoidBatchSchema, input)

  return withPaymentsLock(async (tx) => {
    await assertPaymentsOn(tx)
    const payments = await tx.salaryPayment.findMany({ where: { batchId }, select: VOID_FIELDS })
    if (payments.length === 0) throw new SalaryPaymentError('PAYMENT_NOT_FOUND', "This batch doesn't exist.")
    const active = payments.filter((payment) => payment.voidedAt === null)
    if (active.length === 0) throw new SalaryPaymentError('ALREADY_VOIDED', 'This batch is already voided.')
    return voidRows(tx, active, batchId, reason)
  })
}

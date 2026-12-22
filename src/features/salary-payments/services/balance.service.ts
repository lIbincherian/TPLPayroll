import type { Prisma } from '@prisma/client'
import prisma from '@/lib/prisma'
import { getCurrentPayrollWeek, todayInIST, toISODate, toUtcDate } from '@/features/attendance-sync/lib/week'
import type { ISODate } from '@/features/attendance-sync/types/attendance-sync.types'
import type { EmployeeStatus } from '@/features/employee-management/types/employee.types'
import { isSalaryPaymentsEnabled } from '@/features/settings/services/settings.service'
import { allocatePayments, weekStatus, type PaymentInput, type PayWeekInput } from '../lib/allocation'
import { decimalToPaise } from '../lib/money'
import { sumTotals } from '../lib/payment-list'
import { startWeekOptions } from '../lib/start-week'
import type {
  BalanceBook,
  EmployeeBalance,
  EmployeePayments,
  PaymentEmployee,
  PaymentMethod,
  PaymentsOverview,
  WeekSettlement,
  WeekSettlements,
} from '../types/salary-payments.types'

type Db = Prisma.TransactionClient

/** Net pay of a week counts once its run is approved or revised; correction drafts are never the current revision. */
const APPROVED_RUN = { status: { in: ['APPROVED', 'REVISED'] } }

const EMPLOYEE_FIELDS = {
  id: true,
  employeeId: true,
  employeeName: true,
  isActive: true,
  dateOfResignation: true,
} satisfies Prisma.EmployeeSelect

type EmployeeRow = Prisma.EmployeeGetPayload<{ select: typeof EMPLOYEE_FIELDS }>

function employeeStatus(row: EmployeeRow): EmployeeStatus {
  if (row.dateOfResignation !== null) return 'RESIGNED'
  return row.isActive ? 'ACTIVE' : 'INACTIVE'
}

function toPaymentEmployee(row: EmployeeRow): PaymentEmployee {
  return { id: row.id, employeeCode: row.employeeId, name: row.employeeName, status: employeeStatus(row) }
}

/** A Decimal(10, 2) column in paise, read from its text. */
export function columnToPaise(value: Prisma.Decimal): number {
  const paise = decimalToPaise(value.toFixed(2))
  if (paise === null) throw new Error(`Not an amount: ${value.toString()}`)
  return paise
}

function groupBy<T>(rows: T[], key: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>()
  for (const row of rows) {
    const group = groups.get(key(row))
    if (group) group.push(row)
    else groups.set(key(row), [row])
  }
  return groups
}

/**
 * The only source of balances: reads the tracked weeks and payments and settles them with `allocatePayments`.
 * Pass the transaction client to decide on balances under the payments lock.
 *
 * Without `employeeIds` it lists active employees plus anyone with tracked pay or any payment, voided ones
 * included. With `employeeIds` it lists exactly those employees that exist. The queries run one after another
 * because a transaction has one connection.
 */
export async function loadBalances(db: Db, options: { employeeIds?: string[] } = {}): Promise<BalanceBook> {
  const settings = await db.settings.findUnique({
    where: { id: 'singleton' },
    select: { paymentsTrackedFromWeekStart: true },
  })
  const trackedFrom = settings?.paymentsTrackedFromWeekStart ?? null
  if (!trackedFrom) return { trackedFrom: null, weeks: [], employees: [] }

  const onlyThese = options.employeeIds ? { employeeId: { in: options.employeeIds } } : {}

  const runs = await db.payrollRun.findMany({
    where: { ...APPROVED_RUN, approvedWeekStart: { gte: trackedFrom } },
    orderBy: { approvedWeekStart: 'asc' },
    select: {
      payrollWeekStartDate: true,
      correctionSessions: { where: { status: 'IN_PROGRESS' }, select: { id: true } },
      revisions: {
        where: { isCurrent: true },
        select: { runEmployees: { where: onlyThese, select: { employeeId: true, netPayable: true } } },
      },
    },
  })
  const payments = await db.salaryPayment.findMany({
    where: onlyThese,
    select: {
      id: true,
      employeeId: true,
      amount: true,
      voidedAt: true,
      batch: { select: { paymentDate: true, createdAt: true, payrollWeekStartDate: true } },
    },
  })

  const pay = runs.flatMap((run) =>
    run.revisions.flatMap((revision) =>
      revision.runEmployees.map((row) => ({
        employeeId: row.employeeId,
        weekStart: toISODate(run.payrollWeekStartDate),
        netPayPaise: columnToPaise(row.netPayable),
      })),
    ),
  )
  const payByEmployee = groupBy<PayWeekInput & { employeeId: string }>(pay, (row) => row.employeeId)
  const paymentsByEmployee = groupBy(payments, (row) => row.employeeId)

  const rows = await db.employee.findMany({
    where: options.employeeIds
      ? { id: { in: options.employeeIds } }
      : {
          OR: [
            { isActive: true, dateOfResignation: null },
            { id: { in: [...new Set([...payByEmployee.keys(), ...paymentsByEmployee.keys()])] } },
          ],
        },
    orderBy: [{ employeeName: 'asc' }, { employeeId: 'asc' }],
    select: EMPLOYEE_FIELDS,
  })

  return {
    trackedFrom: toISODate(trackedFrom),
    weeks: runs.map((run) => ({
      weekStart: toISODate(run.payrollWeekStartDate),
      correctionInProgress: run.correctionSessions.length > 0,
    })),
    employees: rows.map((row) => {
      const inputs = (paymentsByEmployee.get(row.id) ?? []).map(
        (payment): PaymentInput => ({
          id: payment.id,
          paymentDate: toISODate(payment.batch.paymentDate),
          batchCreatedAt: payment.batch.createdAt.toISOString(),
          weekStart: payment.batch.payrollWeekStartDate ? toISODate(payment.batch.payrollWeekStartDate) : null,
          amountPaise: columnToPaise(payment.amount),
          voided: payment.voidedAt !== null,
        }),
      )
      const weeks = (payByEmployee.get(row.id) ?? []).map(({ weekStart, netPayPaise }) => ({ weekStart, netPayPaise }))
      return {
        ...toPaymentEmployee(row),
        ...allocatePayments(weeks, inputs),
        lastPaymentDate: inputs.reduce<ISODate | null>(
          (latest, p) => (p.voided || (latest !== null && latest >= p.paymentDate) ? latest : p.paymentDate),
          null,
        ),
      }
    }),
  }
}

/** Net pay of a week before tracking counts as paid in full, so there are no payments to name. */
async function settledBeforeTracking(weekStart: ISODate, employeeIds: string[]): Promise<Map<string, WeekSettlement>> {
  const rows = await prisma.payrollRunEmployee.findMany({
    where: {
      employeeId: { in: employeeIds },
      payrollRevision: { isCurrent: true },
      payrollRun: { ...APPROVED_RUN, approvedWeekStart: toUtcDate(weekStart) },
    },
    select: { employeeId: true, netPayable: true },
  })
  return new Map(
    rows.map((row) => {
      const paidPaise = Math.max(0, columnToPaise(row.netPayable))
      const status = weekStatus(paidPaise, paidPaise)
      return [row.employeeId, { paidPaise, balancePaise: 0, status, paymentDates: [], paidToNames: [] }]
    }),
  )
}

/** The week as `loadBalances` settled it, with the dates and names of the payments that did. */
async function settledByPayments(weekStart: ISODate, employees: EmployeeBalance[]): Promise<Map<string, WeekSettlement>> {
  const settled = employees.flatMap(({ id, weeks }) => {
    const week = weeks.find((w) => w.weekStart === weekStart)
    return week ? [{ id, week }] : []
  })
  const rows = await prisma.salaryPayment.findMany({
    where: { id: { in: settled.flatMap(({ week }) => week.coverage.map((part) => part.paymentId)) } },
    select: { id: true, paidTo: true, batch: { select: { paymentDate: true } } },
  })
  const payments = new Map(rows.map((row) => [row.id, { date: toISODate(row.batch.paymentDate), paidTo: row.paidTo }]))

  return new Map(
    settled.map(({ id, week }) => {
      const used = week.coverage
        .map(({ paymentId }) => {
          const payment = payments.get(paymentId)
          if (!payment) throw new Error(`Payment ${paymentId} not found`)
          return payment
        })
        .sort((a, b) => a.date.localeCompare(b.date))
      return [
        id,
        {
          paidPaise: week.paidPaise,
          balancePaise: week.balancePaise,
          status: week.status,
          paymentDates: [...new Set(used.map((payment) => payment.date))],
          paidToNames: [...new Set(used.flatMap((payment) => payment.paidTo ?? []))],
        },
      ]
    }),
  )
}

/**
 * What was paid for one week, per employee: the only source of payment figures for the payroll run page and the
 * summary files. Throws when an employee has no figures for the week, so a gap never reads as ₹0.
 */
export async function getWeekSettlements(weekStart: ISODate, employeeIds: string[]): Promise<WeekSettlements> {
  if (!(await isSalaryPaymentsEnabled())) return { state: 'OFF' }

  const book = await loadBalances(prisma, { employeeIds })
  if (book.trackedFrom === null) return { state: 'NOT_SET_UP' }

  const tracked = weekStart >= book.trackedFrom
  const settled = tracked
    ? await settledByPayments(weekStart, book.employees)
    : await settledBeforeTracking(weekStart, employeeIds)
  const employees = employeeIds.map((id) => {
    const settlement = settled.get(id)
    if (!settlement) throw new Error(`No payment figures for employee ${id} in the week of ${weekStart}`)
    return [id, settlement] as const
  })
  return { state: tracked ? 'TRACKED' : 'BEFORE_TRACKING', employees: Object.fromEntries(employees) }
}

/** The earliest week with an approved payroll; null when there is none. */
export async function earliestApprovedWeek(db: Db): Promise<ISODate | null> {
  const run = await db.payrollRun.findFirst({
    where: { ...APPROVED_RUN, approvedWeekStart: { not: null } },
    orderBy: { approvedWeekStart: 'asc' },
    select: { payrollWeekStartDate: true },
  })
  return run ? toISODate(run.payrollWeekStartDate) : null
}

/** Everything the payments page and its batch grid show. */
export async function getPaymentsOverview(): Promise<PaymentsOverview> {
  const today = todayInIST()
  const [book, earliest] = await Promise.all([loadBalances(prisma), earliestApprovedWeek(prisma)])

  return {
    today,
    trackedFrom: book.trackedFrom,
    startWeekOptions: startWeekOptions(earliest, getCurrentPayrollWeek(today).start, book.trackedFrom),
    hasActivePayments: book.employees.some((employee) => employee.paidPaise > 0),
    weeks: book.weeks.map((week) => week.weekStart).reverse(),
    totals: sumTotals(book.employees),
    employees: book.employees.map(({ weeks, ...employee }) => ({
      ...employee,
      weeks: weeks.map(({ weekStart, balancePaise }) => ({ weekStart, balancePaise })),
      unpaidWeeks: weeks.filter((week) => week.balancePaise > 0).length,
    })),
  }
}

/** The person whose payments page this is; null when the id is unknown. */
export async function getPaymentEmployee(id: string): Promise<PaymentEmployee | null> {
  const row = await prisma.employee.findUnique({ where: { id }, select: EMPLOYEE_FIELDS })
  return row ? toPaymentEmployee(row) : null
}

/** One employee's weeks and payments; null when payment tracking isn't set up. */
export async function getEmployeePayments(employeeId: string): Promise<EmployeePayments | null> {
  const book = await loadBalances(prisma, { employeeIds: [employeeId] })
  const [balance] = book.employees
  if (book.trackedFrom === null || !balance) return null

  const rows = await prisma.salaryPayment.findMany({
    where: { employeeId },
    include: { batch: { include: { payments: { where: { voidedAt: null }, select: { amount: true } } } } },
    orderBy: [{ batch: { paymentDate: 'desc' } }, { batch: { createdAt: 'desc' } }, { id: 'desc' }],
  })
  const correcting = new Set(book.weeks.filter((week) => week.correctionInProgress).map((week) => week.weekStart))

  return {
    today: todayInIST(),
    trackedFrom: book.trackedFrom,
    ...sumTotals([balance]),
    weeks: balance.weeks
      .map(({ weekStart, netPayPaise, owedPaise, paidPaise, balancePaise, status }) => ({
        weekStart,
        netPayPaise,
        owedPaise,
        paidPaise,
        balancePaise,
        status,
        correctionInProgress: correcting.has(weekStart),
      }))
      .reverse(),
    payments: rows.map((row) => ({
      id: row.id,
      batchId: row.batchId,
      paymentDate: toISODate(row.batch.paymentDate),
      method: row.batch.method as PaymentMethod | null,
      weekStart: row.batch.payrollWeekStartDate ? toISODate(row.batch.payrollWeekStartDate) : null,
      amountPaise: columnToPaise(row.amount),
      transactionReference: row.transactionReference,
      paidTo: row.paidTo,
      note: row.batch.note,
      voidReason: row.voidReason,
      batchActive: {
        count: row.batch.payments.length,
        totalPaise: row.batch.payments.reduce((total, payment) => total + columnToPaise(payment.amount), 0),
      },
    })),
  }
}

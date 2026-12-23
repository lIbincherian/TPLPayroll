import { Prisma } from '@prisma/client'
import { vi } from 'vitest'
import { toUtcDate } from '@/features/attendance-sync/lib/week'

// An in-memory stand-in for the Prisma calls the salary payment services make. It applies the filters those
// calls use and rolls a transaction back when it throws. The real queries run in
// src/__tests__/db/f14-payments.db.test.ts.

interface Settings { id: string; paymentsTrackedFromWeekStart: Date | null; salaryPaymentsEnabled: boolean }
interface Employee { id: string; employeeId: string; employeeName: string; isActive: boolean; dateOfResignation: Date | null; bankAccount: string }
interface Run { weekStart: string; approved: boolean; correcting: boolean; revisions: Array<{ isCurrent: boolean; pay: Record<string, string> }> }
interface Batch { id: string; paymentDate: Date; method: string | null; payrollWeekStartDate: Date | null; note: string | null; createdAt: Date }
interface Payment { id: string; batchId: string; employeeId: string; amount: Prisma.Decimal; transactionReference: string | null; paidTo: string | null; voidedAt: Date | null; voidReason: string | null }
interface Audit { actionType: string; entityType: string; entityId: string; detailsJson: { summary: string } & Record<string, unknown> }

const SETTINGS_DEFAULTS: Settings = { id: 'singleton', paymentsTrackedFromWeekStart: null, salaryPaymentsEnabled: true }

export function createMemoryDb() {
  const tables = {
    settings: null as Settings | null,
    employees: [] as Employee[],
    runs: [] as Run[],
    batches: [] as Batch[],
    payments: [] as Payment[],
    audits: [] as Audit[],
  }
  /** Every call in order, to check that the lock comes first. */
  const calls: string[] = []
  let sequence = 0

  const batchOf = (payment: Payment) => {
    const batch = tables.batches.find((b) => b.id === payment.batchId)!
    return { ...batch, payments: tables.payments.filter((p) => p.batchId === batch.id && p.voidedAt === null) }
  }
  const withRelations = (payment: Payment) => ({
    ...payment,
    batch: batchOf(payment),
    employee: tables.employees.find((e) => e.id === payment.employeeId)!,
  })

  type PaymentWhere = { id?: { in: string[] }; batchId?: string; employeeId?: string | { in: string[] }; voidedAt?: null }
  const paymentMatches = (where: PaymentWhere) => (p: Payment) =>
    (!where.id || where.id.in.includes(p.id)) &&
    (!where.batchId || where.batchId === p.batchId) &&
    (!where.employeeId ||
      (typeof where.employeeId === 'string' ? where.employeeId === p.employeeId : where.employeeId.in.includes(p.employeeId))) &&
    (where.voidedAt === undefined || p.voidedAt === null)

  const record = <A extends unknown[], R>(name: string, fn: (...args: A) => R) =>
    vi.fn(async (...args: A) => {
      calls.push(name)
      return fn(...args)
    })

  const client = {
    $executeRaw: record('lock', () => 1),
    settings: {
      findUnique: record('settings.findUnique', () => tables.settings && { ...tables.settings }),
      upsert: record('settings.upsert', ({ update, create }: { update: Partial<Settings>; create: Partial<Settings> }) => {
        tables.settings = tables.settings ? { ...tables.settings, ...update } : { ...SETTINGS_DEFAULTS, ...create }
      }),
    },
    employee: {
      findMany: record(
        'employee.findMany',
        ({ where }: { where: { id?: { in: string[] }; OR?: [unknown, { id: { in: string[] } }] } }) =>
          tables.employees
            .filter((e) =>
              where.id
                ? where.id.in.includes(e.id)
                : (e.isActive && e.dateOfResignation === null) || where.OR![1].id.in.includes(e.id),
            )
            .sort((a, b) => (a.employeeName < b.employeeName ? -1 : 1)),
      ),
      findUnique: record(
        'employee.findUnique',
        ({ where }: { where: { id: string } }) => tables.employees.find((e) => e.id === where.id) ?? null,
      ),
    },
    payrollRun: {
      findMany: record(
        'payrollRun.findMany',
        ({ where, select }: {
          where: { approvedWeekStart: { gte: Date } }
          select: { revisions: { select: { runEmployees: { where: { employeeId?: { in: string[] } } } } } }
        }) => {
          const only = select.revisions.select.runEmployees.where.employeeId?.in
          return tables.runs
            .filter((run) => run.approved && toUtcDate(run.weekStart) >= where.approvedWeekStart.gte)
            .sort((a, b) => (a.weekStart < b.weekStart ? -1 : 1))
            .map((run) => ({
              payrollWeekStartDate: toUtcDate(run.weekStart),
              correctionSessions: run.correcting ? [{ id: 'session' }] : [],
              revisions: run.revisions
                .filter((revision) => revision.isCurrent)
                .map((revision) => ({
                  runEmployees: Object.entries(revision.pay)
                    .filter(([id]) => !only || only.includes(id))
                    .map(([employeeId, net]) => ({ employeeId, netPayable: new Prisma.Decimal(net) })),
                })),
            }))
        },
      ),
      findFirst: record('payrollRun.findFirst', () => {
        const [first] = tables.runs.filter((run) => run.approved).map((run) => run.weekStart).sort()
        return first ? { payrollWeekStartDate: toUtcDate(first) } : null
      }),
    },
    payrollRunEmployee: {
      findMany: record(
        'payrollRunEmployee.findMany',
        ({ where }: { where: { employeeId: { in: string[] }; payrollRun: { approvedWeekStart: Date } } }) =>
          tables.runs
            .filter((run) => run.approved && toUtcDate(run.weekStart).getTime() === where.payrollRun.approvedWeekStart.getTime())
            .flatMap((run) => run.revisions.filter((revision) => revision.isCurrent))
            .flatMap((revision) => Object.entries(revision.pay))
            .filter(([id]) => where.employeeId.in.includes(id))
            .map(([employeeId, net]) => ({ employeeId, netPayable: new Prisma.Decimal(net) })),
      ),
    },
    salaryPaymentBatch: {
      findUnique: record('salaryPaymentBatch.findUnique', ({ where }: { where: { id: string } }) => {
        const batch = tables.batches.find((b) => b.id === where.id)
        return batch ? { ...batch, payments: tables.payments.filter((p) => p.batchId === batch.id) } : null
      }),
      create: record('salaryPaymentBatch.create', ({ data }: { data: Omit<Batch, 'createdAt'> }) => {
        sequence += 1
        tables.batches.push({ ...data, createdAt: new Date(Date.UTC(2026, 11, 22, 0, 0, sequence)) })
      }),
    },
    salaryPayment: {
      findMany: record('salaryPayment.findMany', ({ where }: { where: PaymentWhere }) =>
        tables.payments.filter(paymentMatches(where)).map(withRelations),
      ),
      findFirst: record(
        'salaryPayment.findFirst',
        ({ where }: { where: PaymentWhere }) => tables.payments.find(paymentMatches(where)) ?? null,
      ),
      findUnique: record('salaryPayment.findUnique', ({ where }: { where: { id: string } }) => {
        const payment = tables.payments.find((p) => p.id === where.id)
        return payment ? withRelations(payment) : null
      }),
      createManyAndReturn: record(
        'salaryPayment.createManyAndReturn',
        ({ data }: { data: Array<Omit<Payment, 'id' | 'amount' | 'voidedAt' | 'voidReason'> & { amount: string }> }) =>
          data.map((row) => {
            sequence += 1
            const payment = {
              ...row,
              id: `payment-${String(sequence).padStart(4, '0')}`,
              amount: new Prisma.Decimal(row.amount),
              voidedAt: null,
              voidReason: null,
            }
            tables.payments.push(payment)
            return payment
          }),
      ),
      updateMany: record(
        'salaryPayment.updateMany',
        ({ where, data }: { where: PaymentWhere; data: { voidedAt: Date; voidReason: string } }) => {
          tables.payments = tables.payments.map((p) => (paymentMatches(where)(p) ? { ...p, ...data } : p))
        },
      ),
    },
    auditLog: {
      create: record('auditLog.create', ({ data }: { data: Audit }) => {
        tables.audits.push(data)
      }),
    },
  }

  const prisma = {
    ...client,
    $transaction: vi.fn(async <T,>(work: (tx: typeof client) => Promise<T>) => {
      const before = {
        ...tables,
        batches: [...tables.batches],
        payments: [...tables.payments],
        audits: [...tables.audits],
      }
      try {
        return await work(client)
      } catch (error) {
        Object.assign(tables, before)
        throw error
      }
    }),
  }

  function reset() {
    Object.assign(tables, { settings: null, employees: [], runs: [], batches: [], payments: [], audits: [] })
    calls.length = 0
  }

  function addEmployee(id: string, name: string, over: Partial<Employee> = {}) {
    tables.employees.push({
      id,
      employeeId: `TPL-${id}`,
      employeeName: name,
      isActive: true,
      dateOfResignation: null,
      bankAccount: 'SECRET-ACCOUNT',
      ...over,
    })
  }

  function addRun(weekStart: string, pay: Record<string, string>, over: Partial<Run> = {}) {
    const run = { weekStart, approved: true, correcting: false, revisions: [{ isCurrent: true, pay }], ...over }
    tables.runs.push(run)
    return run
  }

  function trackFrom(weekStart: string) {
    tables.settings = { ...SETTINGS_DEFAULTS, ...tables.settings, paymentsTrackedFromWeekStart: toUtcDate(weekStart) }
  }

  return { prisma, tables, calls, reset, addEmployee, addRun, trackFrom }
}

// @vitest-environment node
//
// Real-database tests for the F14 salary payments (the shared lock, CHECK constraints, current revision).
//
//   F14_TEST_DB_URL=postgres://postgres:postgres@localhost:5432/f14_test_tmp npx vitest run src/__tests__/db/f14-payments.db.test.ts
//
// Skipped (and reported as skipped) when F14_TEST_DB_URL is not set. The URL must point at localhost, at a database with
// the migrations applied. Rows use their own employees (TPLF14T8xxx) and the weeks of April 2020, and are removed
// afterwards; the Settings row is put back as it was. Run with --no-file-parallelism next to other DB test files.
import { randomUUID } from 'crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { PrismaClient } from '@prisma/client'
import type { RecordPaymentsInput } from '@/features/salary-payments/types/salary-payments.types'

const URL = process.env.F14_TEST_DB_URL ?? ''
const isLocal = /^postgres(ql)?:\/\/[^@]*@(localhost|127\.0\.0\.1)[:/]/.test(URL)
const enabled = URL !== '' && isLocal

if (URL !== '' && !isLocal) {
  describe('F14 payments (real database)', () => {
    it('refuses a database that is not on localhost', () => {
      throw new Error('F14_TEST_DB_URL must point at a local database (localhost or 127.0.0.1).')
    })
  })
}

const PREFIX = 'TPLF14T'
const WEEK = '2020-04-02' // a Thursday
const ZERO_TOTALS = { totalRegularPay: 0, totalOvertimePay: 0, totalAdditions: 0, totalDeductions: 0, totalNetPayable: 0 }

describe.skipIf(!enabled)('F14 payments (real database)', { timeout: 120000 }, () => {
  let prisma: PrismaClient
  let payments: typeof import('@/features/salary-payments/services/payment.service')
  let balances: typeof import('@/features/salary-payments/services/balance.service')
  let originalSettings: { paymentsTrackedFromWeekStart: Date | null; salaryPaymentsEnabled: boolean } | null = null
  let anita: string
  let bala: string
  let runId: string
  const batchIds: string[] = []

  const newBatchId = () => {
    const id = randomUUID()
    batchIds.push(id)
    return id
  }

  const entry = (amount: string, over: Partial<RecordPaymentsInput> = {}): RecordPaymentsInput => ({
    batchId: newBatchId(),
    paymentDate: '2020-04-10',
    method: 'CASH',
    weekStart: null,
    payments: [
      { employeeId: anita, amount },
      { employeeId: bala, amount },
    ],
    confirmOverpayment: false,
    ...over,
  })

  const outstanding = async (id: string) =>
    (await balances.loadBalances(prisma, { employeeIds: [id] })).employees[0].outstandingPaise / 100

  const auditCount = (actionType: string) =>
    prisma.auditLog.count({ where: { entityType: 'SALARY_PAYMENT', actionType } })

  async function cleanup() {
    const ids = (await prisma.employee.findMany({ where: { employeeId: { startsWith: PREFIX } }, select: { id: true } })).map((e) => e.id)
    await prisma.salaryPayment.deleteMany({ where: { employeeId: { in: ids } } })
    await prisma.salaryPaymentBatch.deleteMany({ where: { id: { in: batchIds } } })
    await prisma.auditLog.deleteMany({ where: { entityType: 'SALARY_PAYMENT' } })
    await prisma.payrollRunEmployee.deleteMany({ where: { employeeId: { in: ids } } })
    const inWeek = { payrollRun: { payrollWeekStartDate: new Date(`${WEEK}T00:00:00Z`) } }
    await prisma.payrollRevision.deleteMany({ where: inWeek })
    await prisma.payrollRun.deleteMany({ where: inWeek.payrollRun })
    await prisma.employee.deleteMany({ where: { id: { in: ids } } })
  }

  async function addRevision(revisionNumber: number, isCurrent: boolean, pay: Record<string, number>) {
    const revision = await prisma.payrollRevision.create({
      data: { payrollRunId: runId, revisionNumber, status: isCurrent ? 'APPROVED' : 'DRAFT', isCurrent, ...ZERO_TOTALS },
    })
    await prisma.payrollRunEmployee.createMany({
      data: Object.entries(pay).map(([employeeId, netPayable]) => ({
        payrollRunId: runId,
        payrollRevisionId: revision.id,
        employeeId,
        weeklySalaryUsed: 0,
        hourlyRateUsed: 0,
        regularHours: 0,
        overtimeHours: 0,
        regularPay: 0,
        overtimePay: 0,
        additions: 0,
        deductions: 0,
        netPayable,
      })),
    })
    return revision
  }

  beforeAll(async () => {
    process.env.DIRECT_DATABASE_URL = URL
    process.env.DATABASE_URL = URL
    prisma = (await import('@/lib/prisma')).default
    payments = await import('@/features/salary-payments/services/payment.service')
    balances = await import('@/features/salary-payments/services/balance.service')
    originalSettings = await prisma.settings.findUnique({
      where: { id: 'singleton' },
      select: { paymentsTrackedFromWeekStart: true, salaryPaymentsEnabled: true },
    })
  }, 60000)

  afterAll(async () => {
    await cleanup()
    if (originalSettings) await prisma.settings.update({ where: { id: 'singleton' }, data: originalSettings })
    else await prisma.settings.deleteMany({ where: { id: 'singleton' } })
    await prisma.$disconnect()
  })

  beforeEach(async () => {
    await cleanup()
    const tracked = { paymentsTrackedFromWeekStart: new Date(`${WEEK}T00:00:00Z`), salaryPaymentsEnabled: true }
    await prisma.settings.upsert({ where: { id: 'singleton' }, update: tracked, create: { id: 'singleton', ...tracked } })
    const create = (n: number, employeeName: string) =>
      prisma.employee.create({ data: { employeeId: `${PREFIX}${8000 + n}`, employeeName, designation: 'MASON' } })
    anita = (await create(1, 'Anita Test')).id
    bala = (await create(2, 'Bala Test')).id
    const run = await prisma.payrollRun.create({
      data: {
        payrollWeekStartDate: new Date(`${WEEK}T00:00:00Z`),
        payrollWeekEndDate: new Date('2020-04-08T00:00:00Z'),
        approvedWeekStart: new Date(`${WEEK}T00:00:00Z`),
        status: 'APPROVED',
        ...ZERO_TOTALS,
      },
    })
    runId = run.id
    await addRevision(1, true, { [anita]: 4500, [bala]: 3000 })
  })

  it('two simultaneous identical submits leave one batch, one set of payments and one audit entry', async () => {
    const input = entry('3000')
    const results = await Promise.all([payments.recordPayments(input), payments.recordPayments(input)])
    expect(results.map((r) => r.status).sort()).toEqual(['ALREADY_SAVED', 'SAVED'])
    expect(await prisma.salaryPaymentBatch.count({ where: { id: input.batchId } })).toBe(1)
    expect(await prisma.salaryPayment.count({ where: { batchId: input.batchId } })).toBe(2)
    expect(await auditCount('CREATE')).toBe(1)
    expect(await outstanding(bala)).toBe(0)
    // Bala's balance is cleared, and a later resubmit is still "already saved", not an overpayment.
    expect((await payments.recordPayments(input)).status).toBe('ALREADY_SAVED')
  })

  it('two different batches at once cannot both use the same balance unnoticed', async () => {
    const results = await Promise.all([payments.recordPayments(entry('3000')), payments.recordPayments(entry('3000'))])
    expect(results.map((r) => r.status).sort()).toEqual(['NEEDS_CONFIRMATION', 'SAVED'])
    expect(await prisma.salaryPayment.count({ where: { employeeId: bala } })).toBe(1)
  })

  it('parallel voids of one payment produce one void and one audit entry', async () => {
    const input = entry('1000')
    await payments.recordPayments(input)
    const payment = await prisma.salaryPayment.findFirstOrThrow({ where: { batchId: input.batchId, employeeId: anita } })
    const results = await Promise.allSettled([
      payments.voidPayment({ paymentId: payment.id, reason: 'First' }),
      payments.voidPayment({ paymentId: payment.id, reason: 'Second' }),
    ])
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(results.find((r) => r.status === 'rejected')).toMatchObject({ reason: { code: 'ALREADY_VOIDED' } })
    expect(await auditCount('VOID')).toBe(1)
    expect(await outstanding(anita)).toBe(4500)
    expect(await outstanding(bala)).toBe(2000)
  })

  it('voiding a batch restores every balance and keeps the rows', async () => {
    const input = entry('1000')
    await payments.recordPayments(input)
    expect(await payments.voidBatch({ batchId: input.batchId, reason: 'Paid twice' })).toEqual({ count: 2, totalPaise: 200000 })
    expect([await outstanding(anita), await outstanding(bala)]).toEqual([4500, 3000])
    const page = await balances.getEmployeePayments(anita)
    expect(page!.payments).toMatchObject([{ voidReason: 'Paid twice', amountPaise: 100000, batchActive: { count: 0 } }])
  })

  it('a draft revision leaves balances alone, the approved one changes them, and payments never change', async () => {
    const input = entry('3000', { weekStart: WEEK })
    await payments.recordPayments(input)
    const rows = () => prisma.salaryPayment.findMany({ where: { batchId: input.batchId }, orderBy: { id: 'asc' } })
    const before = await rows()

    const draft = await addRevision(2, false, { [anita]: 4800, [bala]: 2500 })
    expect([await outstanding(anita), await outstanding(bala)]).toEqual([1500, 0])

    await prisma.payrollRevision.updateMany({ where: { payrollRunId: runId, revisionNumber: 1 }, data: { isCurrent: false, status: 'SUPERSEDED' } })
    await prisma.payrollRevision.update({ where: { id: draft.id }, data: { isCurrent: true, status: 'APPROVED' } })
    await prisma.payrollRun.update({ where: { id: runId }, data: { status: 'REVISED', currentRevisionNumber: 2 } })

    const { employees } = await balances.loadBalances(prisma, { employeeIds: [anita, bala] })
    expect(employees.map((e) => [e.outstandingPaise, e.paidAheadPaise])).toEqual([[180000, 0], [0, 50000]])
    expect(await rows()).toEqual(before)
  })

  it('turned off refuses entries, and turned on again leaves payments and balances unchanged', async () => {
    const input = entry('1000')
    await payments.recordPayments(input)
    const state = async () => ({
      payments: await prisma.salaryPayment.findMany({ where: { batchId: input.batchId }, orderBy: { id: 'asc' } }),
      balances: await balances.loadBalances(prisma, { employeeIds: [anita, bala] }),
    })
    const before = await state()

    await payments.setSalaryPaymentsEnabled(false)
    const refused = { code: 'PAYMENTS_OFF' }
    await expect(payments.recordPayments(entry('500'))).rejects.toMatchObject(refused)
    await expect(payments.voidBatch({ batchId: input.batchId, reason: 'Wrong' })).rejects.toMatchObject(refused)
    await expect(payments.voidPayment({ paymentId: before.payments[0].id, reason: 'Wrong' })).rejects.toMatchObject(refused)
    await expect(payments.setTrackingStart({ weekStart: WEEK })).rejects.toMatchObject(refused)
    expect((await payments.recordPayments(input)).status).toBe('ALREADY_SAVED')

    await payments.setSalaryPaymentsEnabled(true)
    expect(await state()).toEqual(before)
    expect(await auditCount('UPDATE')).toBe(2)
  })

  describe('CHECK constraints', () => {
    const insertBatch = (id: string, method: string | null) =>
      prisma.$executeRaw`INSERT INTO "SalaryPaymentBatch" ("id", "paymentDate", "method") VALUES (${id}, '2020-04-10', ${method})`

    it('accepts a batch without a method, and a resubmit of it is already saved', async () => {
      const input = entry('1000', { method: null })
      expect((await payments.recordPayments(input)).status).toBe('SAVED')
      expect((await payments.recordPayments(input)).status).toBe('ALREADY_SAVED')
      await expect(payments.recordPayments({ ...input, method: 'CASH' })).rejects.toMatchObject({ code: 'BATCH_CONFLICT' })
      expect(await prisma.salaryPaymentBatch.findUnique({ where: { id: input.batchId } })).toMatchObject({ method: null })
    })

    it('rejects an unknown or empty method', async () => {
      for (const method of ['CHEQUE', '']) {
        await expect(insertBatch(newBatchId(), method)).rejects.toThrow(/SalaryPaymentBatch_method_known/)
      }
    })

    it.each([
      ['a zero amount', 0, null, null, 'SalaryPayment_amount_positive'],
      ['a negative amount', -5, null, null, 'SalaryPayment_amount_positive'],
      ['voidedAt without voidReason', 5, new Date(), null, 'SalaryPayment_void_fields_together'],
      ['voidReason without voidedAt', 5, null, 'Why', 'SalaryPayment_void_fields_together'],
    ])('rejects %s', async (_name, amount, voidedAt, voidReason, constraint) => {
      const batchId = newBatchId()
      await insertBatch(batchId, 'CASH')
      await expect(
        prisma.salaryPayment.create({ data: { batchId, employeeId: anita, amount, voidedAt, voidReason } }),
      ).rejects.toThrow(constraint)
    })
  })
})

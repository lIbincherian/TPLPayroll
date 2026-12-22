import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { createMemoryDb } from './support/memory-db'

const holder = vi.hoisted(() => ({ db: null as unknown }))
vi.mock('@/lib/prisma', async () => {
  const { createMemoryDb } = await import('./support/memory-db')
  const db = createMemoryDb()
  holder.db = db
  return { default: db.prisma }
})

import prisma from '@/lib/prisma'
import { getEmployeePayments, getPaymentsOverview, loadBalances } from '../services/balance.service'
import { recordPayments, setTrackingStart, voidBatch, voidPayment } from '../services/payment.service'
import type { RecordPaymentsInput } from '../types/salary-payments.types'
import { W1, W2, W3 } from './support/fixtures'

const db = () => holder.db as ReturnType<typeof createMemoryDb>

const BATCH_A = '11111111-1111-4111-8111-111111111111'
const BATCH_B = '22222222-2222-4222-8222-222222222222'

function entry(payments: Array<[string, string]>, over: Partial<RecordPaymentsInput> = {}): RecordPaymentsInput {
  return {
    batchId: BATCH_A,
    paymentDate: '2026-12-20',
    method: 'GPAY',
    weekStart: null,
    note: null,
    payments: payments.map(([employeeId, amount]) => ({ employeeId, amount })),
    confirmOverpayment: false,
    ...over,
  }
}

async function balance(id: string) {
  const book = await loadBalances(prisma, { employeeIds: [id] })
  const { outstandingPaise, paidAheadPaise } = book.employees[0]
  return { outstanding: outstandingPaise / 100, ahead: paidAheadPaise / 100 }
}

function expectNothingSaved() {
  expect(db().tables.batches).toHaveLength(0)
  expect(db().tables.payments).toHaveLength(0)
  expect(db().tables.audits).toHaveLength(0)
}

beforeEach(() => {
  // 22 Dec 2026 is a Tuesday; the pay week started on Thursday the 17th.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-22T06:00:00Z') })
  db().reset()
  db().addEmployee('anita', 'Anita Rao')
  db().addEmployee('bala', 'Bala Singh')
  db().addRun(W1, { anita: '3000.00', bala: '2000.50' })
  db().addRun(W2, { anita: '2500.00' })
  db().trackFrom(W1)
})

afterEach(() => vi.useRealTimers())

describe('recordPayments: validation', () => {
  it('is refused before tracking is set up', async () => {
    db().tables.settings = null
    await expect(recordPayments(entry([['anita', '100']]))).rejects.toMatchObject({ code: 'NOT_SET_UP' })
    expectNothingSaved()
  })

  it.each<[string, RecordPaymentsInput, RegExp]>([
    ['a batch id that is not a UUID', entry([['anita', '100']], { batchId: 'abc' }), /batch id/],
    ['no payments', entry([]), /at least one person/],
    ['amount 0', entry([['anita', '0']]), /above 0/],
    ['a negative amount', entry([['anita', '-1']]), /above 0/],
    ['three decimals', entry([['anita', '1.234']]), /2 decimals/],
    ['an amount that does not fit', entry([['anita', '100000000']]), /too large/],
    ['an unknown method', entry([['anita', '100']], { method: 'CHEQUE' as never }), /method is not valid/],
    ['a date that does not exist', entry([['anita', '100']], { paymentDate: '2026-02-30' }), /payment date/],
    ['a week that is not a Thursday', entry([['anita', '100']], { weekStart: '2026-12-04' }), /Thursday/],
    ['an employee twice', entry([['anita', '100'], ['anita', '200']]), /twice/],
    ['a note over 500 characters', entry([['anita', '100']], { note: 'x'.repeat(501) }), /500/],
  ])('refuses %s', async (_name, input, message) => {
    await expect(recordPayments(input)).rejects.toMatchObject({ code: 'VALIDATION_ERROR', message: expect.stringMatching(message) })
    expectNothingSaved()
  })

  it.each(['2026-12-02', '2026-12-23'])('refuses the date %s, outside the start week to today', async (paymentDate) => {
    await expect(recordPayments(entry([['anita', '100']], { paymentDate }))).rejects.toMatchObject({ code: 'DATE_OUT_OF_RANGE' })
    expectNothingSaved()
  })

  it.each(['2026-12-03', '2026-12-22'])('accepts the boundary date %s', async (paymentDate) => {
    await expect(recordPayments(entry([['anita', '100']], { paymentDate }))).resolves.toMatchObject({ status: 'SAVED' })
  })

  it('refuses an unknown employee and saves none of the batch', async () => {
    await expect(recordPayments(entry([['anita', '100'], ['ghost', '100']]))).rejects.toMatchObject({ code: 'EMPLOYEE_NOT_FOUND' })
    expectNothingSaved()
  })
})

describe('recordPayments: tied to a week', () => {
  it('refuses a week before tracking', async () => {
    db().trackFrom(W2)
    await expect(recordPayments(entry([['anita', '100']], { weekStart: W1 }))).rejects.toMatchObject({ code: 'WEEK_NOT_TRACKED' })
    expectNothingSaved()
  })

  it('refuses a week whose payroll is not approved', async () => {
    db().addRun(W3, { anita: '100.00' }, { approved: false })
    await expect(recordPayments(entry([['anita', '100']], { weekStart: W3 }))).rejects.toMatchObject({ code: 'WEEK_NOT_APPROVED' })
    expectNothingSaved()
  })

  it('refuses people missing from the current revision and names them', async () => {
    await expect(recordPayments(entry([['anita', '100'], ['bala', '100']], { weekStart: W2 }))).rejects.toMatchObject({
      code: 'EMPLOYEE_NOT_IN_WEEK',
      message: expect.stringMatching(/Bala Singh \(TPL-bala\)\.$/),
    })
    expectNothingSaved()
  })
})

describe('recordPayments: saving', () => {
  it('saves the batch, its payments and one audit entry with a summary', async () => {
    const result = await recordPayments(
      entry([['anita', '2000'], ['bala', '1500.5']], { note: '  Week payout  ' }),
    )
    expect(result).toEqual({ status: 'SAVED', batchId: BATCH_A, count: 2, totalPaise: 350050 })
    expect(db().tables.batches[0]).toMatchObject({ id: BATCH_A, method: 'GPAY', payrollWeekStartDate: null, note: 'Week payout' })
    expect(db().tables.payments.map((p) => [p.employeeId, p.amount.toFixed(2)])).toEqual([['anita', '2000.00'], ['bala', '1500.50']])
    expect(db().tables.audits).toHaveLength(1)
    expect(db().tables.audits[0]).toMatchObject({
      actionType: 'CREATE',
      entityType: 'SALARY_PAYMENT',
      entityId: BATCH_A,
      detailsJson: {
        summary: 'Recorded ₹3,500.50 for 2 employees on 20 Dec 2026 (GPay, Overall)',
        batchId: BATCH_A,
        payments: [{ paymentId: db().tables.payments[0].id, employeeId: 'TPL-anita', amount: '2000.00' }, {}],
      },
    })
    expect(await balance('anita')).toEqual({ outstanding: 3500, ahead: 0 })
    expect(await balance('bala')).toEqual({ outstanding: 500, ahead: 0 })
  })

  it('stores blank optional text as null', async () => {
    await recordPayments(
      entry([], { note: '  ', payments: [{ employeeId: 'anita', amount: '1', transactionReference: ' ', paidTo: ' Ravi ' }] }),
    )
    expect(db().tables.batches[0].note).toBeNull()
    expect(db().tables.payments[0]).toMatchObject({ transactionReference: null, paidTo: 'Ravi' })
  })

  it('needs no method: stores null, and the audit entries read well without one', async () => {
    const input = entry([['anita', '100']], { method: null })
    await recordPayments(input)
    expect(await recordPayments(input)).toMatchObject({ status: 'ALREADY_SAVED' })
    expect(db().tables.batches[0].method).toBeNull()
    await voidBatch({ batchId: BATCH_A, reason: 'Mistake' })
    expect(db().tables.audits.map((audit) => audit.detailsJson.summary)).toEqual([
      'Recorded ₹100 for Anita Rao on 20 Dec 2026 (Overall)',
      'Voided ₹100 for Anita Rao, paid on 20 Dec 2026: Mistake',
    ])
  })

  it('refuses an empty method', async () => {
    await expect(recordPayments(entry([['anita', '100']], { method: '' as never }))).rejects.toMatchObject({ code: 'VALIDATION_ERROR' })
  })

  it('takes the lock before it reads anything', async () => {
    await recordPayments(entry([['anita', '100']]))
    expect(db().calls[0]).toBe('lock')
  })
})

describe('recordPayments: more than owed', () => {
  it('saves nothing and returns who, how much and by how much', async () => {
    const result = await recordPayments(entry([['anita', '100'], ['bala', '2500']]))
    expect(result).toEqual({
      status: 'NEEDS_CONFIRMATION',
      overpayments: [
        { employeeId: 'bala', employeeCode: 'TPL-bala', name: 'Bala Singh', amountPaise: 250000, balancePaise: 200050, excessPaise: 49950 },
      ],
    })
    expectNothingSaved()
  })

  it('saves once confirmed, and the extra is paid ahead', async () => {
    const input = entry([['bala', '2500']])
    await recordPayments(input)
    expect(await recordPayments({ ...input, confirmOverpayment: true })).toMatchObject({ status: 'SAVED' })
    expect(await balance('bala')).toEqual({ outstanding: 0, ahead: 499.5 })
  })

  it('compares a week-tied payment with that week, and its extra settles the other weeks first', async () => {
    const input = entry([['anita', '2600']], { weekStart: W2 })
    expect(await recordPayments(input)).toMatchObject({
      status: 'NEEDS_CONFIRMATION',
      overpayments: [{ balancePaise: 250000, excessPaise: 10000 }],
    })
    await recordPayments({ ...input, confirmOverpayment: true })
    expect(await balance('anita')).toEqual({ outstanding: 2900, ahead: 0 })
  })

  it('paying the exact balance needs no confirmation', async () => {
    expect(await recordPayments(entry([['anita', '5500']]))).toMatchObject({ status: 'SAVED' })
  })
})

describe('recordPayments: resubmits', () => {
  it('reports a batch that cleared the balance as already saved, not as an overpayment', async () => {
    const input = entry([['anita', '5500'], ['bala', '2000.50']])
    await recordPayments(input)
    const again = await recordPayments({ ...input, payments: [...input.payments].reverse() })
    expect(again).toEqual({ status: 'ALREADY_SAVED', batchId: BATCH_A, count: 2, totalPaise: 750050 })
    expect(db().tables.batches).toHaveLength(1)
    expect(db().tables.payments).toHaveLength(2)
    expect(db().tables.audits).toHaveLength(1)
  })

  it('treats 100 and 100.00, and blank and missing text, as the same content', async () => {
    await recordPayments(entry([['anita', '100']]))
    expect(await recordPayments(entry([['anita', '100.00']], { note: '' }))).toMatchObject({ status: 'ALREADY_SAVED' })
  })

  it('is checked before the date, so a resubmit works after the start week moved', async () => {
    await recordPayments(entry([['anita', '100']]))
    db().trackFrom('2026-12-24')
    expect(await recordPayments(entry([['anita', '100']]))).toMatchObject({ status: 'ALREADY_SAVED' })
  })

  it.each<[string, RecordPaymentsInput]>([
    ['amount', entry([['anita', '101']])],
    ['person', entry([['bala', '100']])],
    ['date', entry([['anita', '100']], { paymentDate: '2026-12-19' })],
    ['method', entry([['anita', '100']], { method: 'CASH' })],
    ['method, now missing', entry([['anita', '100']], { method: null })],
    ['week', entry([['anita', '100']], { weekStart: W1 })],
    ['note', entry([['anita', '100']], { note: 'other' })],
  ])('refuses the same id with a different %s and leaves the saved batch alone', async (_what, changed) => {
    await recordPayments(entry([['anita', '100']]))
    const before = JSON.stringify(db().tables)
    await expect(recordPayments(changed)).rejects.toMatchObject({ code: 'BATCH_CONFLICT' })
    expect(JSON.stringify(db().tables)).toBe(before)
  })
})

describe('voiding', () => {
  beforeEach(async () => {
    await recordPayments(entry([['anita', '2000'], ['bala', '1000']]))
    db().tables.audits.length = 0
    db().calls.length = 0
  })

  it.each(['', '   '])('needs a reason (%j)', async (reason) => {
    const [payment] = db().tables.payments
    await expect(voidPayment({ paymentId: payment.id, reason })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' })
    await expect(voidBatch({ batchId: BATCH_A, reason })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' })
    expect(db().tables.audits).toHaveLength(0)
  })

  it('voids one payment, restores its balance, changes nothing else and writes one entry', async () => {
    const [before, other] = db().tables.payments
    expect(await voidPayment({ paymentId: before.id, reason: ' Wrong person ' })).toEqual({ count: 1, totalPaise: 200000 })
    expect(db().tables.payments).toEqual([{ ...before, voidedAt: new Date(), voidReason: 'Wrong person' }, other])
    expect(await balance('anita')).toEqual({ outstanding: 5500, ahead: 0 })
    expect(db().calls[0]).toBe('lock')
    expect(db().tables.audits).toEqual([
      expect.objectContaining({
        actionType: 'VOID',
        entityType: 'SALARY_PAYMENT',
        entityId: before.id,
        detailsJson: expect.objectContaining({
          summary: 'Voided ₹2,000 for Anita Rao, paid on 20 Dec 2026 (GPay): Wrong person',
          reason: 'Wrong person',
          batchId: BATCH_A,
        }),
      }),
    ])
  })

  it('voiding the batch leaves an earlier void with its own reason and time', async () => {
    const [first] = db().tables.payments
    await voidPayment({ paymentId: first.id, reason: 'First' })
    const earlier = db().tables.payments[0]
    vi.setSystemTime(new Date('2026-12-22T07:00:00Z'))
    expect(await voidBatch({ batchId: BATCH_A, reason: 'Rest' })).toEqual({ count: 1, totalPaise: 100000 })
    expect(db().tables.payments[0]).toEqual(earlier)
    expect(db().tables.payments[1].voidReason).toBe('Rest')
    expect(await balance('bala')).toEqual({ outstanding: 2000.5, ahead: 0 })
    expect(db().tables.audits).toHaveLength(2)
  })

  it('refuses to void what is already voided, without an audit entry', async () => {
    await voidBatch({ batchId: BATCH_A, reason: 'All' })
    await expect(voidBatch({ batchId: BATCH_A, reason: 'Again' })).rejects.toMatchObject({ code: 'ALREADY_VOIDED' })
    await expect(voidPayment({ paymentId: db().tables.payments[0].id, reason: 'Again' })).rejects.toMatchObject({ code: 'ALREADY_VOIDED' })
    expect(db().tables.audits).toHaveLength(1)
  })

  it('refuses what does not exist', async () => {
    await expect(voidPayment({ paymentId: 'nope', reason: 'x' })).rejects.toMatchObject({ code: 'PAYMENT_NOT_FOUND' })
    await expect(voidBatch({ batchId: BATCH_B, reason: 'x' })).rejects.toMatchObject({ code: 'PAYMENT_NOT_FOUND' })
  })
})

describe('setTrackingStart', () => {
  it('sets the first week and writes one entry', async () => {
    db().tables.settings = null
    expect(await setTrackingStart({ weekStart: W2 })).toEqual({ changed: true })
    expect(db().calls[0]).toBe('lock')
    expect(db().tables.audits).toEqual([
      expect.objectContaining({
        actionType: 'UPDATE',
        entityType: 'SALARY_PAYMENT',
        detailsJson: expect.objectContaining({ oldWeekStart: null, newWeekStart: W2, summary: expect.stringMatching(/^Payments tracked from /) }),
      }),
    ])
  })

  it('refuses a day that is not a Thursday and a week that has not started', async () => {
    await expect(setTrackingStart({ weekStart: '2026-12-04' })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' })
    await expect(setTrackingStart({ weekStart: '2026-12-24' })).rejects.toMatchObject({ code: 'START_WEEK_IN_FUTURE' })
    expect(await setTrackingStart({ weekStart: W3 })).toEqual({ changed: true })
  })

  it('refuses a week before the earliest approved payroll', async () => {
    db().trackFrom(W2)
    await expect(setTrackingStart({ weekStart: '2026-11-26' })).rejects.toMatchObject({ code: 'START_WEEK_TOO_EARLY' })
    await expect(setTrackingStart({ weekStart: '0001-01-04' })).rejects.toThrow()
    expect(db().tables.audits).toHaveLength(0)
    expect(await setTrackingStart({ weekStart: W1 })).toEqual({ changed: true })
  })

  it('choosing the same week changes nothing and writes no entry', async () => {
    expect(await setTrackingStart({ weekStart: W1 })).toEqual({ changed: false })
    expect(db().tables.audits).toHaveLength(0)
  })

  it('weeks before the start week are never owed', async () => {
    await setTrackingStart({ weekStart: W2 })
    expect(await balance('anita')).toEqual({ outstanding: 2500, ahead: 0 })
    expect(await balance('bala')).toEqual({ outstanding: 0, ahead: 0 })
  })

  it('moves earlier with an active payment, but later only once every payment is voided', async () => {
    db().trackFrom(W2)
    await recordPayments(entry([['anita', '100']]))
    expect(await setTrackingStart({ weekStart: W1 })).toEqual({ changed: true })
    await expect(setTrackingStart({ weekStart: W2 })).rejects.toMatchObject({ code: 'START_WEEK_LOCKED' })
    await voidBatch({ batchId: BATCH_A, reason: 'Mistake' })
    expect(await setTrackingStart({ weekStart: W2 })).toEqual({ changed: true })
  })
})

describe('reads', () => {
  it('shows nothing as owed before tracking is set up', async () => {
    db().tables.settings = null
    const overview = await getPaymentsOverview()
    expect(overview).toMatchObject({ trackedFrom: null, employees: [], totals: { owedPaise: 0, outstandingPaise: 0 } })
    expect(overview.startWeekOptions).toEqual([W3, W2, W1])
    expect(await getEmployeePayments('anita')).toBeNull()
  })

  it('uses only the current revision and says when a correction is open', async () => {
    db().tables.runs[1].correcting = true
    db().tables.runs[1].revisions.push({ isCurrent: false, pay: { anita: '9999.00' } })
    const data = await getEmployeePayments('anita')
    expect(data!.weeks.map((w) => [w.weekStart, w.netPayPaise, w.correctionInProgress])).toEqual([
      [W2, 250000, true],
      [W1, 300000, false],
    ])
  })

  it('gives the employee page and the list row the same balance', async () => {
    await recordPayments(entry([['anita', '1200']]))
    const row = (await getPaymentsOverview()).employees.find((e) => e.id === 'anita')!
    const page = (await getEmployeePayments('anita'))!
    expect(row).toMatchObject({ outstandingPaise: 430000, unpaidWeeks: 2, lastPaymentDate: '2026-12-20' })
    expect(page.outstandingPaise).toBe(row.outstandingPaise)
  })

  it('lists people who left while they have tracked pay or any payment, and leaves out the rest', async () => {
    db().addEmployee('left-owed', 'Chitra Devi', { dateOfResignation: new Date('2026-12-09') })
    db().addEmployee('left-voided', 'Dev Kapoor', { isActive: false })
    db().addEmployee('left-settled', 'Esha Menon', { isActive: false })
    db().tables.runs[0].revisions[0].pay['left-owed'] = '700.00'
    await recordPayments(entry([['left-voided', '50']], { confirmOverpayment: true }))
    await voidBatch({ batchId: BATCH_A, reason: 'Mistake' })
    const { employees } = await getPaymentsOverview()
    expect(employees.map((e) => [e.id, e.status, e.outstandingPaise])).toEqual([
      ['anita', 'ACTIVE', 550000],
      ['bala', 'ACTIVE', 200050],
      ['left-owed', 'RESIGNED', 70000],
      ['left-voided', 'INACTIVE', 0],
    ])
  })

  it('never sends bank details', async () => {
    await recordPayments(entry([['anita', '100']]))
    expect(JSON.stringify([await getPaymentsOverview(), await getEmployeePayments('anita')])).not.toContain('SECRET-ACCOUNT')
  })
})

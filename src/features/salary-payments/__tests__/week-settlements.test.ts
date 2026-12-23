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
import { getEmployeePayments, getWeekSettlements } from '../services/balance.service'
import { recordPayments, setSalaryPaymentsEnabled, voidPayment } from '../services/payment.service'
import { W1, W2, W3 } from './support/fixtures'

const db = () => holder.db as ReturnType<typeof createMemoryDb>

let batches = 0
/** Records one payment for Anita. */
async function pay(amount: string, paymentDate: string, over: { weekStart?: string; paidTo?: string } = {}) {
  batches += 1
  await recordPayments({
    batchId: `11111111-1111-4111-8111-${String(batches).padStart(12, '0')}`,
    paymentDate,
    method: null,
    weekStart: over.weekStart ?? null,
    payments: [{ employeeId: 'anita', amount, paidTo: over.paidTo }],
    confirmOverpayment: true,
  })
}

async function settled(weekStart: string, id = 'anita') {
  const week = await getWeekSettlements(weekStart, [id])
  if (week.state !== 'TRACKED' && week.state !== 'BEFORE_TRACKING') throw new Error(week.state)
  return week.employees[id]
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-24T06:00:00Z') })
  db().reset()
  db().addEmployee('anita', 'Anita Rao')
  db().addEmployee('bala', 'Bala Singh')
  db().addRun(W1, { anita: '3000.00', bala: '-300.00' })
  db().addRun(W2, { anita: '2500.50' })
})
afterEach(() => vi.useRealTimers())

describe('getWeekSettlements', () => {
  it('is OFF before anything else, and loads nothing but the switch', async () => {
    await setSalaryPaymentsEnabled(false)
    for (const setUp of [() => {}, () => db().trackFrom(W1)]) {
      setUp()
      db().calls.length = 0
      expect(await getWeekSettlements(W1, ['anita'])).toEqual({ state: 'OFF' })
      expect(db().calls).toEqual(['settings.findUnique'])
    }
  })

  it('is NOT_SET_UP without a start week, also without a settings row', async () => {
    expect(await getWeekSettlements(W1, ['anita'])).toEqual({ state: 'NOT_SET_UP' })
  })

  it('counts a week before tracking as paid at net pay, at least 0', async () => {
    db().trackFrom(W2)
    expect(await getWeekSettlements(W1, ['anita', 'bala'])).toEqual({
      state: 'BEFORE_TRACKING',
      employees: {
        anita: { paidPaise: 300000, balancePaise: 0, status: 'PAID', paymentDates: [], paidToNames: [] },
        bala: { paidPaise: 0, balancePaise: 0, status: 'NOTHING_DUE', paymentDates: [], paidToNames: [] },
      },
    })
  })

  it('reads only the current revision of a week before tracking', async () => {
    db().addRun(W3, {}, { revisions: [{ isCurrent: false, pay: { anita: '9.00' } }, { isCurrent: true, pay: { anita: '7.00' } }] })
    db().trackFrom('2026-12-24')
    expect((await settled(W3)).paidPaise).toBe(700)
  })

  it('lists each date once, oldest first, and each name once, skipping payments without one', async () => {
    db().trackFrom(W1)
    await pay('500', '2026-12-20', { paidTo: 'Ravi' })
    await pay('400', '2026-12-18')
    await pay('300', '2026-12-20', { paidTo: 'Ravi' })
    await pay('200', '2026-12-21', { paidTo: 'Meena' })
    expect(await settled(W1)).toEqual({
      paidPaise: 140000,
      balancePaise: 160000,
      status: 'PART_PAID',
      paymentDates: ['2026-12-18', '2026-12-20', '2026-12-21'],
      paidToNames: ['Ravi', 'Meena'],
    })
  })

  it('puts dates in order when a later payment was tied to the week', async () => {
    db().trackFrom(W1)
    await pay('100', '2026-12-22', { weekStart: W1 })
    await pay('100', '2026-12-18')
    expect((await settled(W1)).paymentDates).toEqual(['2026-12-18', '2026-12-22'])
  })

  it('leaves out voided payments, payments of other weeks and money paid ahead', async () => {
    db().trackFrom(W1)
    await pay('1000', '2026-12-18', { paidTo: 'Voided' })
    await voidPayment({ paymentId: db().tables.payments[0].id, reason: 'Wrong' })
    await pay('3000', '2026-12-19', { weekStart: W1, paidTo: 'First week' })
    await pay('9000', '2026-12-20', { weekStart: W2, paidTo: 'Second week' })
    expect(await settled(W1)).toMatchObject({ paidPaise: 300000, status: 'PAID', paymentDates: ['2026-12-19'], paidToNames: ['First week'] })
    expect(await settled(W2)).toEqual({
      paidPaise: 250050, balancePaise: 0, status: 'PAID', paymentDates: ['2026-12-20'], paidToNames: ['Second week'],
    })
  })

  it('gives the figures the employee page shows', async () => {
    db().trackFrom(W1)
    await pay('4000', '2026-12-19')
    const page = await getEmployeePayments('anita')
    for (const week of page!.weeks) {
      const { paidPaise, balancePaise, status } = week
      expect(await settled(week.weekStart)).toMatchObject({ paidPaise, balancePaise, status })
    }
  })

  it('throws for an employee without figures instead of leaving them out', async () => {
    db().trackFrom(W2)
    await expect(getWeekSettlements(W2, ['anita', 'bala'])).rejects.toThrow('No payment figures for employee bala')
    await expect(getWeekSettlements(W1, ['anita', 'ghost'])).rejects.toThrow('No payment figures for employee ghost')
  })

  it('gives an empty result for a tracked week without employees', async () => {
    db().trackFrom(W1)
    expect(await getWeekSettlements(W1, [])).toEqual({ state: 'TRACKED', employees: {} })
  })

  it('throws when the switch cannot be read', async () => {
    vi.mocked(prisma.settings.findUnique).mockRejectedValueOnce(new Error('database unavailable'))
    await expect(getWeekSettlements(W1, ['anita'])).rejects.toThrow('database unavailable')
  })
})

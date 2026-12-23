import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { createMemoryDb } from './support/memory-db'

const holder = vi.hoisted(() => ({ db: null as unknown }))
const { revalidatePath } = vi.hoisted(() => ({ revalidatePath: vi.fn() }))
vi.mock('next/cache', () => ({ revalidatePath }))
vi.mock('@/lib/prisma', async () => {
  const { createMemoryDb } = await import('./support/memory-db')
  const db = createMemoryDb()
  holder.db = db
  return { default: db.prisma }
})

import prisma from '@/lib/prisma'
import { setSalaryPaymentsEnabledAction } from '../actions/salary-payments.actions'
import { loadBalances } from '../services/balance.service'
import {
  recordPayments,
  setSalaryPaymentsEnabled,
  setTrackingStart,
  voidBatch,
  voidPayment,
} from '../services/payment.service'
import type { RecordPaymentsInput } from '../types/salary-payments.types'
import { W1, W2 } from './support/fixtures'

const db = () => holder.db as ReturnType<typeof createMemoryDb>

const SAVED_BATCH = '11111111-1111-4111-8111-111111111111'
const NEW_BATCH = '22222222-2222-4222-8222-222222222222'

const entry = (batchId: string, amount = '1000'): RecordPaymentsInput => ({
  batchId,
  paymentDate: '2026-12-20',
  method: 'GPAY',
  weekStart: null,
  payments: [{ employeeId: 'anita', amount }],
  confirmOverpayment: false,
})

const WRITES = /create|update|upsert/i
const writes = () => db().calls.filter((call) => WRITES.test(call))

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-22T06:00:00Z') })
  revalidatePath.mockReset()
  db().reset()
  db().addEmployee('anita', 'Anita Rao')
  db().addRun(W1, { anita: '3000.00' })
  db().addRun(W2, { anita: '2500.00' })
  db().trackFrom(W1)
  await recordPayments(entry(SAVED_BATCH))
})

afterEach(() => vi.useRealTimers())

const ENTRIES: Array<[string, () => Promise<unknown>]> = [
  ['setTrackingStart', () => setTrackingStart({ weekStart: W2 })],
  ['recordPayments', () => recordPayments(entry(NEW_BATCH))],
  ['voidPayment', () => voidPayment({ paymentId: db().tables.payments[0].id, reason: 'Wrong' })],
  ['voidBatch', () => voidBatch({ batchId: SAVED_BATCH, reason: 'Wrong' })],
]

describe('while payments are off', () => {
  beforeEach(async () => {
    await setSalaryPaymentsEnabled(false)
    db().calls.length = 0
  })

  it.each(ENTRIES)('%s is refused inside the lock and writes nothing', async (name, act) => {
    const before = structuredClone({ ...db().tables, payments: db().tables.payments.length })
    await expect(act()).rejects.toMatchObject({
      code: 'PAYMENTS_OFF',
      message: expect.stringMatching(/turned off.*nothing was saved.*Settings/),
    })
    expect(db().calls).toEqual(
      name === 'recordPayments'
        ? ['lock', 'salaryPaymentBatch.findUnique', 'settings.findUnique']
        : ['lock', 'settings.findUnique'],
    )
    expect({ ...db().tables, payments: db().tables.payments.length }).toEqual(before)
  })

  it('a resubmit of a saved batch is still already saved, with no new write', async () => {
    await expect(recordPayments(entry(SAVED_BATCH))).resolves.toMatchObject({ status: 'ALREADY_SAVED' })
    expect(writes()).toEqual([])
  })
})

it.each(ENTRIES)('%s fails and writes nothing when the switch cannot be read', async (_name, act) => {
  db().calls.length = 0
  db().prisma.settings.findUnique.mockRejectedValueOnce(new Error('database unavailable'))
  await expect(act()).rejects.toThrow('database unavailable')
  expect(writes()).toEqual([])
})

describe('setSalaryPaymentsEnabled', () => {
  it('writes only the switch and one audit entry per real change', async () => {
    db().tables.audits = []
    await setSalaryPaymentsEnabled(false)
    await setSalaryPaymentsEnabled(false)
    await setSalaryPaymentsEnabled(true)

    const change = (enabled: boolean) => ({
      where: { id: 'singleton' },
      update: { salaryPaymentsEnabled: enabled },
      create: { id: 'singleton', salaryPaymentsEnabled: enabled },
    })
    expect(db().prisma.settings.upsert.mock.calls.slice(-2)).toEqual([[change(false)], [change(true)]])
    expect(db().tables.audits).toEqual([
      {
        actionType: 'UPDATE',
        entityType: 'SALARY_PAYMENT',
        entityId: 'payments-switch',
        detailsJson: { summary: 'Salary payments turned off', oldEnabled: true, newEnabled: false },
      },
      {
        actionType: 'UPDATE',
        entityType: 'SALARY_PAYMENT',
        entityId: 'payments-switch',
        detailsJson: { summary: 'Salary payments turned on', oldEnabled: false, newEnabled: true },
      },
    ])
  })

  it('takes the lock before it reads the current value', async () => {
    db().calls.length = 0
    await setSalaryPaymentsEnabled(false)
    expect(db().calls).toEqual(['lock', 'settings.findUnique', 'settings.upsert', 'auditLog.create'])
  })

  it('without a settings row, on is no change and off creates the row', async () => {
    db().tables.settings = null
    db().tables.audits = []
    await setSalaryPaymentsEnabled(true)
    expect(db().tables.settings).toBeNull()
    expect(db().tables.audits).toEqual([])

    await setSalaryPaymentsEnabled(false)
    expect(db().tables.settings).toEqual({ id: 'singleton', paymentsTrackedFromWeekStart: null, salaryPaymentsEnabled: false })
    expect(db().tables.audits).toHaveLength(1)
  })

  it('off and on again leaves payments, voids, balances and the start week as they were', async () => {
    await recordPayments(entry(NEW_BATCH, '500'))
    await voidBatch({ batchId: NEW_BATCH, reason: 'Wrong' })
    const state = async () => ({
      settings: db().tables.settings,
      batches: db().tables.batches.map((row) => ({ ...row })),
      payments: db().tables.payments.map((row) => ({ ...row })),
      balances: await loadBalances(prisma, {}),
    })
    const before = await state()
    await setSalaryPaymentsEnabled(false)
    await setSalaryPaymentsEnabled(true)
    expect(await state()).toEqual(before)
  })
})

describe('setSalaryPaymentsEnabledAction', () => {
  it('refreshes every page after a change', async () => {
    await expect(setSalaryPaymentsEnabledAction(false)).resolves.toEqual({ ok: true, data: { enabled: false } })
    expect(revalidatePath).toHaveBeenCalledExactlyOnceWith('/', 'layout')
  })

  it('refuses anything but a boolean', async () => {
    db().calls.length = 0
    await expect(setSalaryPaymentsEnabledAction('off' as never)).resolves.toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })
    expect(db().calls).toEqual([])
    expect(revalidatePath).not.toHaveBeenCalled()
  })

  it('reports a failure without refreshing', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    db().prisma.settings.findUnique.mockRejectedValueOnce(new Error('database unavailable'))
    await expect(setSalaryPaymentsEnabledAction(false)).resolves.toMatchObject({ ok: false })
    expect(revalidatePath).not.toHaveBeenCalled()
    log.mockRestore()
  })
})

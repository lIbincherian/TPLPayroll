/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MemoryDb } from './support/memory-db'

// #61: an instalment whose week was never run is offered, moved and paid in the next week that is. These run the
// real adjustment and payroll services against the in-memory database.

vi.mock('@/lib/prisma', async () => {
  const { createMemoryDb } = await import('./support/memory-db')
  return { default: createMemoryDb() }
})
vi.mock('@/features/payroll-adjustments/services/adjustment-lock.service', () => ({ lockAdjustmentRows: vi.fn() }))
vi.mock('@/features/attendance-sync/services/week-lock.service', () => ({
  lockWeekRow: vi.fn(async (tx: any, { weekStart }: { weekStart: Date }) =>
    tx.attendanceUpload.findFirst({ where: { payrollWeekStartDate: weekStart } }),
  ),
}))
vi.mock('@/features/attendance-sync/services/week-list.service', () => ({ listAttendanceWeeks: vi.fn() }))

import prismaImport from '@/lib/prisma'
import {
  approveAdjustmentApplication,
  getAdjustmentDetail,
  getAdjustmentsForWeekReview,
  skipAdjustmentApplication,
} from '../services/adjustment.service'
import { approvePayroll, calculatePayroll } from '@/features/payroll-generation/services/payroll.service'
import { loadSettlementInput, planSettlement } from '@/features/payroll-correction/services/adjustment-settlement'

const db = prismaImport as unknown as MemoryDb
// A transaction client is never the default client, which is how the skip tells the two apart.
const transaction = db.$transaction as (arg: unknown) => Promise<unknown>
db.$transaction = (arg: unknown) =>
  transaction(typeof arg === 'function' ? (tx: object) => (arg as (tx: unknown) => unknown)(new Proxy(tx, {})) : arg)

const W = (n: number) => new Date(Date.UTC(2026, 9, 22 + 7 * n)) // week 0 = 22 Oct 2026
const E = (n: number) => new Date(Date.UTC(2026, 9, 28 + 7 * n))
type Row = Record<string, any>

const KINDS: Record<string, Row> = {
  ONE_TIME: { recurrenceType: 'ONE_TIME', recurrenceEndType: null },
  FIXED_WEEKS: { recurrenceEndType: 'FIXED_WEEKS', totalRecurrenceWeeks: 4, totalBalance: 400, remainingBalance: 400 },
  TOTAL_BALANCE: { recurrenceEndType: 'TOTAL_BALANCE', totalBalance: 400, remainingBalance: 400 },
  END_WEEK: { recurrenceEndType: 'END_WEEK', endPayrollWeekStartDate: W(1), endPayrollWeekEndDate: E(1) },
}

function seed(kind: keyof typeof KINDS, over: Row = {}, weeks = [0]) {
  db.seed('payrollAdjustment', [
    {
      id: 'adj', employeeId: 'emp', adjustmentType: 'DEDUCTION', recurrenceType: 'RECURRING', amount: 100, reason: 'r',
      startPayrollWeekStartDate: W(0), startPayrollWeekEndDate: E(0), endPayrollWeekStartDate: null,
      endPayrollWeekEndDate: null, totalRecurrenceWeeks: null, totalBalance: null, remainingBalance: null,
      status: 'ACTIVE', ...KINDS[kind], ...over,
    },
  ])
  db.seed('payrollAdjustmentApplication', weeks.map((n) => ({
    id: `app-${n}`, payrollAdjustmentId: 'adj', employeeId: 'emp', payrollWeekStartDate: W(n), payrollWeekEndDate: E(n),
    appliedAmount: 100, approvalStatus: 'PENDING',
  })))
}

/** A week with approved attendance for these employees. */
function loadWeek(n: number, employees = ['emp', 'other']) {
  db.seed('attendanceUpload', [{
    id: `up-${n}`, payrollWeekStartDate: W(n), payrollWeekEndDate: E(n), isActiveForPayrollWeek: true,
    source: 'ETIMEOFFICE', status: 'APPROVED', approvedAt: W(n),
  }])
  db.seed('attendanceRecord', employees.map((employeeId) => ({
    attendanceUploadId: `up-${n}`, employeeId, regularHours: 8, overtimeHours: 0,
    employee: { id: employeeId, employeeId, employeeName: employeeId, wageHistory: [{ hourlyRate: 100, weeklySalary: 800 }] },
  })))
}

/** Reviews week `n` the way the UI does, then calculates and approves its payroll. Returns emp's deduction. */
async function run(n: number, action: 'approve' | 'skip' = 'approve') {
  for (const item of await getAdjustmentsForWeekReview(W(n))) {
    if (action === 'approve') await approveAdjustmentApplication(item.applicationId, item.isOverdue ? W(n) : undefined)
    else await skipAdjustmentApplication(item.applicationId, undefined, item.isOverdue ? W(n) : undefined)
  }
  const summary = await calculatePayroll(W(n), E(n))
  await approvePayroll(summary)
  return summary.employees.find((e) => e.employeeId === 'emp')?.deductions
}

const adj = () => db.rows('payrollAdjustment')[0]
const apps = () => db.rows('payrollAdjustmentApplication')
const pendingWeeks = () => apps().filter((a) => a.approvalStatus === 'PENDING').map((a) => a.payrollWeekStartDate)
const app = (id = 'app-0') => apps().find((a) => a.id === id)!

beforeEach(() => {
  db.reset()
  db.seed('employee', [
    { id: 'emp', employeeId: 'E1', employeeName: 'Emp' },
    { id: 'other', employeeId: 'E2', employeeName: 'Other' },
  ])
})

describe('an instalment whose week was never run', () => {
  it('is offered in the next week that is run, marked overdue with its original week', async () => {
    seed('FIXED_WEEKS')
    expect(await getAdjustmentsForWeekReview(W(4))).toEqual([
      expect.objectContaining({ applicationId: 'app-0', isOverdue: true, payrollWeekStartDate: W(0), payrollWeekEndDate: E(0) }),
    ])
    expect((await getAdjustmentsForWeekReview(W(0)))[0].isOverdue).toBe(false)
    expect(app().payrollWeekStartDate).toEqual(W(0)) // looking moves nothing
  })

  it('approved: deducted once from that week, next scheduled for the week after it', async () => {
    seed('FIXED_WEEKS')
    loadWeek(4)
    expect(await run(4)).toBe(100)
    expect(adj()).toMatchObject({ remainingBalance: 300, status: 'ACTIVE' })
    expect(app()).toMatchObject({ approvalStatus: 'APPROVED', payrollWeekStartDate: W(4), payrollWeekEndDate: E(4) })
    expect(app().payrollRunId).toBe(db.rows('payrollRun')[0].id)
    expect(pendingWeeks()).toEqual([W(5)])
  })

  it('skipped: carried to the week after that run, nothing deducted', async () => {
    seed('FIXED_WEEKS')
    loadWeek(4)
    expect(await run(4, 'skip')).toBe(0)
    expect(app()).toMatchObject({ approvalStatus: 'SKIPPED', payrollWeekStartDate: W(4), carriedForwardToPayrollWeekStartDate: W(5) })
    expect(pendingWeeks()).toEqual([W(5)])
    expect(adj().remainingBalance).toBe(400)
  })

  it.each([
    ['ONE_TIME', [100, 0, 0, 0, 0, 0]],
    ['FIXED_WEEKS', [100, 100, 100, 100, 0, 0]],
    ['TOTAL_BALANCE', [100, 100, 100, 100, 0, 0]],
    ['END_WEEK', [100, 0, 0, 0, 0, 0]], // its end week (1) had passed: one last instalment
  ])('%s across gaps, and with skipped weeks run late', async (kind, expected) => {
    seed(kind)
    const deducted = []
    for (const n of [2, 5, 1, 9, 10, 13]) {
      loadWeek(n)
      deducted.push(await run(n))
    }
    // Week 1 is run after week 5: everything pending is later than it, so it takes nothing and the rest shifts.
    expect(deducted.filter((x) => x === 100)).toHaveLength(expected.filter((x) => x === 100).length)
    expect(deducted[2]).toBe(0)
    if (kind === 'FIXED_WEEKS' || kind === 'TOTAL_BALANCE') expect(adj().remainingBalance).toBe(0)
    expect(adj().status).toBe('COMPLETED')
    const perWeek = apps().map((a) => a.payrollWeekStartDate.getTime())
    expect(new Set(perWeek).size).toBe(perWeek.length)
  })

  it('END_WEEK whose end has not passed goes on until it', async () => {
    seed('END_WEEK', { endPayrollWeekStartDate: W(5), endPayrollWeekEndDate: E(5) })
    loadWeek(4)
    loadWeek(5)
    expect([await run(4), await run(5)]).toEqual([100, 100])
    expect(adj().status).toBe('COMPLETED')
  })

  it('one instalment per week: the week\'s own comes first, then nothing more, the overdue one waits', async () => {
    seed('FIXED_WEEKS', {}, [0, 1, 4])
    loadWeek(4)
    const items = await getAdjustmentsForWeekReview(W(4))
    expect(items.map((i) => i.applicationId)).toEqual(['app-4'])
    await approveAdjustmentApplication('app-4')
    expect(await getAdjustmentsForWeekReview(W(4))).toEqual([])
    await expect(approveAdjustmentApplication('app-0', W(4))).rejects.toMatchObject({ code: 'ADJUSTMENT_NOT_APPLICABLE' })
    expect(adj().remainingBalance).toBe(300)
    expect((await getAdjustmentsForWeekReview(W(3))).map((i) => i.applicationId)).toEqual(['app-0'])
  })
})

describe('what is refused', () => {
  it.each(['COMPLETED', 'CANCELLED'])('a PENDING row of a %s adjustment: never offered, approved, skipped or carried', async (status) => {
    seed('FIXED_WEEKS', { status })
    loadWeek(0)
    loadWeek(4, ['other'])
    expect(await getAdjustmentsForWeekReview(W(0))).toEqual([])
    expect(await getAdjustmentsForWeekReview(W(4))).toEqual([])
    for (const week of [undefined, W(4)]) {
      await expect(approveAdjustmentApplication('app-0', week)).rejects.toMatchObject({ code: 'ADJUSTMENT_NOT_APPLICABLE' })
      await expect(skipAdjustmentApplication('app-0', undefined, week)).rejects.toMatchObject({ code: 'ADJUSTMENT_NOT_APPLICABLE' })
    }
    await run(4)
    expect(apps()).toHaveLength(1)
    expect(app()).toMatchObject({ approvalStatus: 'PENDING', payrollWeekStartDate: W(0) })
  })

  it('moving into a week that is already run, not loaded, or without the employee', async () => {
    seed('FIXED_WEEKS')
    loadWeek(2, ['other'])
    loadWeek(3)
    db.seed('payrollRun', [{ id: 'r', payrollWeekStartDate: W(3), payrollWeekEndDate: E(3), status: 'REVISED' }])
    for (const n of [1, 2, 3]) {
      await expect(approveAdjustmentApplication('app-0', W(n))).rejects.toMatchObject({ code: 'ADJUSTMENT_NOT_APPLICABLE' })
    }
    expect(adj().remainingBalance).toBe(400)
    expect(app().payrollWeekStartDate).toEqual(W(0))
  })

  it('a row of a week under correction', async () => {
    seed('FIXED_WEEKS')
    loadWeek(4)
    db.seed('payrollRun', [{ id: 'r', payrollWeekStartDate: W(0), payrollWeekEndDate: E(0), status: 'APPROVED' }])
    db.seed('payrollCorrectionSession', [{ id: 's', payrollRunId: 'r', status: 'IN_PROGRESS' }])
    await expect(approveAdjustmentApplication('app-0', W(4))).rejects.toMatchObject({ code: 'CORRECTION_IN_PROGRESS' })
  })

  it('a failure after the move puts the row back', async () => {
    seed('FIXED_WEEKS')
    loadWeek(4)
    db.failOn('payrollAdjustment.update')
    await expect(approveAdjustmentApplication('app-0', W(4))).rejects.toThrow()
    expect(app()).toMatchObject({ approvalStatus: 'PENDING', payrollWeekStartDate: W(0) })
  })
})

it('a left-out employee: the overdue instalment is carried to the week after the run, not deducted', async () => {
  seed('FIXED_WEEKS', {}, [0, 1])
  loadWeek(4, ['other'])
  const summary = await calculatePayroll(W(4), E(4))
  await approvePayroll(summary)
  expect(app()).toMatchObject({ approvalStatus: 'SKIPPED', payrollWeekStartDate: W(4), carriedForwardToPayrollWeekStartDate: W(5) })
  expect(app('app-1')).toMatchObject({ approvalStatus: 'PENDING', payrollWeekStartDate: W(1) })
  expect(adj()).toMatchObject({ remainingBalance: 400, skippedCarryForwardCount: 1 })
})

it('a later correction of the run settles the moved instalment in the run\'s week, unchanged', async () => {
  seed('FIXED_WEEKS')
  loadWeek(4)
  await run(4)
  const [payrollRun] = db.rows('payrollRun')
  const input = await loadSettlementInput(db as never, payrollRun as never)
  const { plans, problems } = planSettlement({ ...input, snapshot: null, paidEmployeeIds: new Set(['emp']) })
  expect(problems).toEqual([])
  expect(plans).toEqual([expect.objectContaining({ applicationId: 'app-0', cell: 'KEEP', newAmount: 100 })])
})

describe('the missing-instalment warning', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-12-01T06:00:00Z'), toFake: ['Date'] }) // last completed week: 19 Nov = W(4)
    return () => vi.useRealTimers()
  })
  it.each([
    ['FIXED_WEEKS', 0, true],
    ['FIXED_WEEKS', 3, true],
    ['FIXED_WEEKS', 4, false],
    ['FIXED_WEEKS', 5, false],
    ['ONE_TIME', 0, false],
  ])('%s waiting in week %i: %s', async (kind, week, expected) => {
    seed(kind, {}, [week])
    vi.spyOn(db.payrollAdjustment, 'findUnique').mockResolvedValueOnce({
      ...adj(), employee: { employeeName: 'Emp', employeeId: 'E1' }, adjustmentApplications: apps(),
    })
    expect((await getAdjustmentDetail('adj')).missingInstalment).toBe(expected)
  })
})

it('scheduling passes over weeks that already had their instalment', async () => {
  seed('TOTAL_BALANCE', {}, [0, 1, 2])
  await approveAdjustmentApplication('app-1')
  await approveAdjustmentApplication('app-2')
  await approveAdjustmentApplication('app-0')
  expect(adj().remainingBalance).toBe(100)
  expect(pendingWeeks()).toEqual([W(3)])
})

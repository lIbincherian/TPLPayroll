// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/prisma', async () => ({ default: (await import('./service-fixtures')).buildDb() }))
vi.mock('@/features/attendance-sync/services/etimeoffice.client', () => ({ fetchPunchData: vi.fn() }))

import prisma from '@/lib/prisma'
import { addLunchBreaks } from '@/features/attendance-sync/services/punch-review.service'
import type { ReviewMode } from '@/features/attendance-sync/types/attendance-sync.types'
import {
  auditRows,
  baseSignatureOf,
  dayPunches,
  freezeClock,
  installPunchStore,
  makeEmployee,
  makeRun,
  makeSession,
  makeUpload,
  resetDb,
  serveEmployeeLookup,
  serveUpload,
  type Db,
  type PunchRow,
  type PunchStore,
} from './service-fixtures'

const db = prisma as unknown as Db

const WEEK_ID = '2026-11-05'
const LIVE: ReviewMode = { kind: 'LIVE' }
const CORRECTION: ReviewMode = { kind: 'CORRECTION', payrollRunId: 'run-1', correctionId: 'session-1', revisionNumber: 2 }

const asha = makeEmployee({ id: 'emp-36', employeeId: 'TPLGOAHLP036', employeeName: 'Asha Rao' })
const ravi = makeEmployee({ id: 'emp-5', employeeId: 'TPLGOAHLP005', employeeName: 'Ravi Kumar' })

let store: PunchStore

function seed(rows: PunchRow[], employees = [asha, ravi]) {
  store = installPunchStore(db, rows)
  db.employee.findMany.mockResolvedValue(employees)
  serveEmployeeLookup(db, employees)
}

const punches = (idPrefix: string, employeeId: string, date: string, times: string[], correctionId: string | null = null) =>
  dayPunches({ idPrefix, employeeId, date, times, correctionId })

/** A day as the dialog would send it: at the version stored now. */
const target = (employeeId: string, date: string, mode: ReviewMode = LIVE) => ({
  employeeId,
  date,
  baseSignature: baseSignatureOf(store, employeeId, date, mode.kind === 'CORRECTION' ? mode.correctionId : null),
})

const live = (employeeId: string, date: string, correctionId: string | null = null) =>
  store
    .day(employeeId, date, correctionId)
    .filter((r) => r.currentTime !== null)
    .sort((a, b) => a.pairIndex - b.pairIndex || (a.position === 'IN' ? -1 : 1))
    .map((r) => [r.pairIndex, r.position, r.currentTime, r.source, r.note])

beforeEach(() => {
  resetDb(db)
  freezeClock('2026-11-13T03:00:00Z')
  serveUpload(db, makeUpload({ id: 'upload-1', status: 'REVIEW' }))
  seed([])
})

afterEach(() => {
  vi.useRealTimers()
})

describe('addLunchBreaks (#74)', () => {
  it('splits 08:00–18:00 into 08:00–13:00, 14:00–18:00 with two MANUAL punches noted as the bulk lunch break', async () => {
    seed(punches('p', 'emp-36', '2026-11-05', ['08:00', '18:00']))

    const result = await addLunchBreaks({ weekId: WEEK_ID, mode: LIVE, days: [target('emp-36', '2026-11-05')] })

    expect(result.applied).toEqual([
      { employeeId: 'emp-36', date: '2026-11-05', before: '08:00–18:00', after: '08:00–13:00, 14:00–18:00' },
    ])
    expect(result.skipped).toEqual([])
    expect(live('emp-36', '2026-11-05')).toEqual([
      [0, 'IN', '08:00', 'API', null],
      [0, 'OUT', '13:00', 'MANUAL', 'Lunch break added (bulk)'],
      [1, 'IN', '14:00', 'MANUAL', 'Lunch break added (bulk)'],
      [1, 'OUT', '18:00', 'API', null],
    ])
    // The device punch keeps its time and original.
    expect(store.rows.find((r) => r.id === 'p-1')).toMatchObject({ originalTime: '18:00', currentTime: '18:00', pairIndex: 1 })

    const day = result.review.employees.find((e) => e.employeeId === 'emp-36')!.days[0]
    expect(day).toMatchObject({ totalHours: 9, isUnusual: false, incomplete: false })
  })

  it('audits the moved OUT and each inserted punch, inside the transaction', async () => {
    seed(punches('p', 'emp-36', '2026-11-05', ['08:00', '18:00']))

    await addLunchBreaks({ weekId: WEEK_ID, mode: LIVE, days: [target('emp-36', '2026-11-05')] })

    const audits = auditRows(db.tx)
    expect(audits.map((a) => [a.actionType, a.detailsJson.position])).toEqual([
      ['UPDATE', 'OUT'],
      ['CREATE', 'OUT'],
      ['CREATE', 'IN'],
    ])
    expect(audits[1].detailsJson).toMatchObject({
      summary: 'Added OUT 13:00 (lunch break) for Asha Rao (TPLGOAHLP036) on 2026-11-05',
      bulk: 'LUNCH_BREAK',
      old: null,
      new: { time: '13:00', note: 'Lunch break added (bulk)' },
    })
    expect(audits[0]).toMatchObject({ entityId: 'p-1' })
    expect(audits[0].detailsJson).toMatchObject({ oldPairIndex: 0, pairIndex: 1 })
    expect(db.attendancePunch.create).not.toHaveBeenCalled()
  })

  it('applies the days it can and lists the others with the reason', async () => {
    seed([
      ...punches('a', 'emp-36', '2026-11-05', ['08:00', '18:00']),
      ...punches('b', 'emp-36', '2026-11-06', ['14:30', '23:45']),
      ...punches('c', 'emp-5', '2026-11-05', ['07:00', '17:30']),
    ])

    const result = await addLunchBreaks({
      weekId: WEEK_ID,
      mode: LIVE,
      days: [target('emp-36', '2026-11-05'), target('emp-36', '2026-11-06'), target('emp-5', '2026-11-05')],
    })

    expect(result.applied.map((a) => [a.employeeId, a.date])).toEqual([
      ['emp-36', '2026-11-05'],
      ['emp-5', '2026-11-05'],
    ])
    expect(result.skipped).toEqual([
      { employeeId: 'emp-36', date: '2026-11-06', message: "The pair doesn't cover 13:00–14:00." },
    ])
    expect(live('emp-36', '2026-11-06')).toEqual([
      [0, 'IN', '14:30', 'API', null],
      [0, 'OUT', '23:45', 'API', null],
    ])
  })

  it('skips a day that changed after the list was opened, and writes nothing for it', async () => {
    seed(punches('p', 'emp-36', '2026-11-05', ['08:00', '18:00']))
    const stale = target('emp-36', '2026-11-05')
    store.rows.find((r) => r.id === 'p-1')!.currentTime = '18:30'

    const result = await addLunchBreaks({ weekId: WEEK_ID, mode: LIVE, days: [stale] })

    expect(result.applied).toEqual([])
    expect(result.skipped[0].message).toMatch(/changed somewhere else/)
    expect(db.tx.attendancePunch.create).not.toHaveBeenCalled()
    expect(auditRows(db.tx)).toEqual([])
  })

  it('skips an employee who is no longer in the review', async () => {
    seed(punches('p', 'emp-36', '2026-11-05', ['08:00', '18:00']))

    const result = await addLunchBreaks({
      weekId: WEEK_ID,
      mode: LIVE,
      days: [{ employeeId: 'nobody', date: '2026-11-05', baseSignature: '0.x' }],
    })

    expect(result.skipped).toEqual([
      { employeeId: 'nobody', date: '2026-11-05', message: "The employee is no longer in this week's review." },
    ])
  })

  it('puts the moved OUT after every stored slot, including a deleted pair', async () => {
    seed([
      ...punches('p', 'emp-36', '2026-11-05', ['08:00', '18:00']),
      ...punches('d', 'emp-36', '2026-11-05', ['', '']).map((r, i) => ({
        ...r,
        pairIndex: 3,
        originalTime: i === 0 ? '19:00' : '20:00',
        currentTime: null,
      })),
    ])

    await addLunchBreaks({ weekId: WEEK_ID, mode: LIVE, days: [target('emp-36', '2026-11-05')] })

    expect(live('emp-36', '2026-11-05')).toEqual([
      [0, 'IN', '08:00', 'API', null],
      [0, 'OUT', '13:00', 'MANUAL', 'Lunch break added (bulk)'],
      [4, 'IN', '14:00', 'MANUAL', 'Lunch break added (bulk)'],
      [4, 'OUT', '18:00', 'API', null],
    ])
  })

  it.each(['APPROVED', 'SYNC_FAILED'])('refuses a live week that is %s (WEEK_LOCKED)', async (status) => {
    seed(punches('p', 'emp-36', '2026-11-05', ['08:00', '18:00']))
    serveUpload(db, makeUpload({ id: 'upload-1', status }))

    await expect(
      addLunchBreaks({ weekId: WEEK_ID, mode: LIVE, days: [target('emp-36', '2026-11-05')] }),
    ).rejects.toMatchObject({ code: 'WEEK_LOCKED' })
    expect(db.$transaction).not.toHaveBeenCalled()
  })

  it('refuses an empty request, a date outside the week and a repeated day', async () => {
    seed(punches('p', 'emp-36', '2026-11-05', ['08:00', '18:00']))
    const day = target('emp-36', '2026-11-05')

    await expect(addLunchBreaks({ weekId: WEEK_ID, mode: LIVE, days: [] })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' })
    await expect(
      addLunchBreaks({ weekId: WEEK_ID, mode: LIVE, days: [{ ...day, date: '2026-11-12' }] }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' })
    await expect(addLunchBreaks({ weekId: WEEK_ID, mode: LIVE, days: [day, day] })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    })
    expect(db.$transaction).not.toHaveBeenCalled()
  })

  describe('in a correction', () => {
    beforeEach(() => {
      serveUpload(db, makeUpload({ id: 'upload-1', status: 'APPROVED' }))
      db.payrollRun.findFirst.mockResolvedValue(makeRun())
      db.payrollCorrectionSession.findUnique.mockResolvedValue(makeSession({ draftRevisionId: 'draft-1' }))
      db.tx.payrollCorrectionSession.findUnique.mockResolvedValue(makeSession({ draftRevisionId: 'draft-1' }))
    })

    it('splits the clone, leaves the live punches alone, and clears the draft revision', async () => {
      seed([
        ...punches('p', 'emp-36', '2026-11-05', ['08:00', '18:00']),
        ...punches('c', 'emp-36', '2026-11-05', ['08:00', '18:00'], 'session-1'),
      ])

      const result = await addLunchBreaks({
        weekId: WEEK_ID,
        mode: CORRECTION,
        days: [target('emp-36', '2026-11-05', CORRECTION)],
      })

      expect(result.applied).toHaveLength(1)
      expect(live('emp-36', '2026-11-05', 'session-1')).toHaveLength(4)
      expect(live('emp-36', '2026-11-05')).toEqual([
        [0, 'IN', '08:00', 'API', null],
        [0, 'OUT', '18:00', 'API', null],
      ])
      expect(db.tx.attendancePunch.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ correctionId: 'session-1', source: 'MANUAL' }),
      })
      expect(db.tx.payrollCorrectionSession.update).toHaveBeenCalledWith({
        where: { id: 'session-1' },
        data: { draftRevisionId: null },
      })
      expect(auditRows(db.tx)[0].detailsJson).toMatchObject({ correctionId: 'session-1' })
    })

    it('refuses when the correction is no longer in progress', async () => {
      seed(punches('c', 'emp-36', '2026-11-05', ['08:00', '18:00'], 'session-1'))
      db.payrollCorrectionSession.findUnique.mockResolvedValue(makeSession({ status: 'APPLIED' }))

      await expect(
        addLunchBreaks({ weekId: WEEK_ID, mode: CORRECTION, days: [target('emp-36', '2026-11-05', CORRECTION)] }),
      ).rejects.toMatchObject({ code: 'CORRECTION_NOT_ACTIVE' })
    })
  })
})

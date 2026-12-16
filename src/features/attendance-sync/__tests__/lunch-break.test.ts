import { describe, expect, it } from 'vitest'
import { buildDayView } from '../lib/hours'
import { isLongPairDay, planLunchBreak } from '../lib/lunch-break'
import type { StoredPunchRow } from '../types/attendance-sync.types'

/** A day from `IN, OUT, IN, OUT, …` times; `null` leaves a slot empty (a missing punch). */
function day(times: Array<string | null>, date = '2026-11-05') {
  const rows: StoredPunchRow[] = times.map((time, i) => ({
    id: `p-${i}`,
    pairIndex: Math.floor(i / 2),
    position: i % 2 === 0 ? 'IN' : 'OUT',
    source: 'API',
    originalTime: time,
    currentTime: time,
    note: null,
  }))
  return buildDayView(date, rows)
}

describe('planLunchBreak (#74)', () => {
  it('splits 08:00–18:00 into 08:00–13:00, 14:00–18:00 (10 h → 9 h)', () => {
    const plan = planLunchBreak(day(['08:00', '18:00']))
    expect(plan).toEqual({
      ok: true,
      pairIndex: 0,
      inPunchId: 'p-0',
      outPunchId: 'p-1',
      inTime: '08:00',
      outTime: '18:00',
      before: '08:00–18:00',
      after: '08:00–13:00, 14:00–18:00',
      hoursBefore: 10,
      hoursAfter: 9,
    })
  })

  it('skips a pair that starts after the break starts (14:30–23:45)', () => {
    expect(planLunchBreak(day(['14:30', '23:45']))).toMatchObject({ ok: false, reason: 'DOES_NOT_SPAN_LUNCH' })
  })

  it('skips a pair that ends before the break ends (04:00–13:30)', () => {
    expect(planLunchBreak(day(['04:00', '13:30']))).toMatchObject({ ok: false, reason: 'DOES_NOT_SPAN_LUNCH' })
  })

  it('skips a pair starting at 13:00 or ending at 14:00: a punch on the window edge would leave an empty pair', () => {
    expect(planLunchBreak(day(['13:00', '22:30']))).toMatchObject({ ok: false, reason: 'DOES_NOT_SPAN_LUNCH' })
    expect(planLunchBreak(day(['04:30', '14:00']))).toMatchObject({ ok: false, reason: 'DOES_NOT_SPAN_LUNCH' })
  })

  it('skips a day with more than one pair, such as one with a punch already inside the break', () => {
    const plan = planLunchBreak(day(['06:00', '13:30', '13:45', '17:00']))
    expect(plan).toMatchObject({ ok: false, reason: 'NOT_ONE_PAIR', before: '06:00–13:30, 13:45–17:00' })
  })

  it('skips an incomplete day', () => {
    expect(planLunchBreak(day(['08:00', null]))).toMatchObject({ ok: false, reason: 'INCOMPLETE' })
  })

  it('skips a pair that is not over 9 hours', () => {
    expect(planLunchBreak(day(['08:00', '17:00']))).toMatchObject({ ok: false, reason: 'NOT_LONG_PAIR' })
  })

  it('every skip carries a message for staff', () => {
    const plan = planLunchBreak(day(['14:30', '23:45']))
    expect(plan.ok).toBe(false)
    if (!plan.ok) expect(plan.message).toMatch(/13:00–14:00/)
  })

  it('the split day is no longer flagged and passes validation', () => {
    const split = day(['08:00', '13:00', '14:00', '18:00'])
    expect(split.isUnusual).toBe(false)
    expect(split.totalHours).toBe(9)
  })
})

describe('isLongPairDay', () => {
  it('is true exactly for complete days with a pair over 9 hours', () => {
    expect(isLongPairDay(day(['08:00', '18:00']))).toBe(true)
    expect(isLongPairDay(day(['14:30', '23:45']))).toBe(true)
    expect(isLongPairDay(day(['08:00', '17:00']))).toBe(false)
    expect(isLongPairDay(day(['06:00', '11:00', '12:00', '17:00']))).toBe(false)
    expect(isLongPairDay(day(['08:00', '18:00', '19:00', null]))).toBe(false)
    expect(isLongPairDay(day([]))).toBe(false)
  })

  it('matches the "One pair over 9 hours" flag', () => {
    const flagged = day(['08:00', '18:00'])
    expect(flagged.unusualReason).toMatch(/^One pair over 9 hours/)
  })
})

import { describe, expect, it } from 'vitest'
import {
  closeWageRowAt,
  defaultWageChangeDate,
  payWeekStartOf,
  resolveWageChangeDate,
  wageAppliesFromLabel,
  WAGE_DATE_IN_APPROVED_WEEK,
  WAGE_DATE_NOT_AFTER_CURRENT,
  WAGE_DATE_REQUIRED,
  WAGE_EFFECTIVE_TOO_FAR_AHEAD,
} from '../lib/wage-effective-from'

const d = (iso: string) => new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso)
const base = { currentFrom: d('2026-01-01'), latestApprovedWeekStart: d('2026-11-19'), now: d('2026-12-01') }

describe('defaultWageChangeDate', () => {
  it('is the Thursday after the latest approved week', () => {
    expect(defaultWageChangeDate(base)).toEqual(d('2026-11-26'))
  })
  it('is the current payroll week (IST) when none is approved', () => {
    const none = { ...base, latestApprovedWeekStart: null }
    expect(defaultWageChangeDate(none)).toEqual(d('2026-11-26'))
    // Wednesday 20:00 UTC is already Thursday in India.
    expect(defaultWageChangeDate({ ...none, now: d('2026-12-02T20:00:00Z') })).toEqual(d('2026-12-03'))
  })
  it.each(['2026-11-26', '2026-11-28'])('is that week when the current wage starts %s, in the same pay week', (from) => {
    expect(defaultWageChangeDate({ ...base, currentFrom: d(from) })).toEqual(d('2026-11-26'))
  })
  it('is nothing when the current wage starts in a later pay week', () => {
    expect(defaultWageChangeDate({ ...base, currentFrom: d('2026-12-03') })).toBeNull()
  })
})

describe('payWeekStartOf', () => {
  it.each([
    ['2026-12-17', '2026-12-17'], // Thursday
    ['2026-12-21', '2026-12-17'], // Monday
    ['2026-12-23', '2026-12-17'], // Wednesday, the last day of the week
    ['2026-12-24', '2026-12-24'], // the next Thursday
    ['2027-01-02', '2026-12-31'], // across the new year
  ])('%s is in the pay week from %s', (day, thursday) => {
    expect(payWeekStartOf(d(day))).toEqual(d(thursday))
  })
  it('ignores the time of day', () => {
    expect(payWeekStartOf(d('2026-12-21T18:45:00Z'))).toEqual(d('2026-12-17'))
  })
})

describe('wageAppliesFromLabel', () => {
  it('names the Thursday the change applies from', () => {
    expect(wageAppliesFromLabel('2026-12-21')).toBe('Applies from Thu 17 Dec')
    expect(wageAppliesFromLabel('2026-12-17')).toBe('Applies from Thu 17 Dec')
  })
  it.each(['', undefined, null, '21/12/2026'])('is null for %s', (value) => {
    expect(wageAppliesFromLabel(value)).toBeNull()
  })
})

describe('resolveWageChangeDate', () => {
  it('snaps a mid-week date to the Thursday that starts its pay week', () => {
    expect(resolveWageChangeDate(d('2026-11-30T15:30:00Z'), base)).toEqual({ ok: true, date: d('2026-11-26'), replacesCurrent: false })
    expect(resolveWageChangeDate(d('2026-12-02'), base)).toEqual({ ok: true, date: d('2026-11-26'), replacesCurrent: false })
    expect(resolveWageChangeDate(d('2026-12-03'), base)).toEqual({ ok: true, date: d('2026-12-03'), replacesCurrent: false })
  })
  it('a blank date uses the default, or asks for one', () => {
    expect(resolveWageChangeDate(undefined, base)).toEqual({ ok: true, date: d('2026-11-26'), replacesCurrent: false })
    expect(resolveWageChangeDate(null, { ...base, currentFrom: d('2026-11-26') })).toEqual({
      ok: true,
      date: d('2026-11-26'),
      replacesCurrent: true,
    })
    expect(resolveWageChangeDate(null, { ...base, currentFrom: d('2026-12-03') })).toEqual({ ok: false, error: WAGE_DATE_REQUIRED })
  })
  it('a second change in the same pay week replaces the row that starts that week', () => {
    const sameWeek = { ...base, currentFrom: d('2026-11-26') }
    expect(resolveWageChangeDate(d('2026-11-30'), sameWeek)).toEqual({ ok: true, date: d('2026-11-26'), replacesCurrent: true })
  })
  it.each([
    ['2026-12-08', null],
    ['2026-12-09', WAGE_EFFECTIVE_TOO_FAR_AHEAD],
    ['2026-11-26', null],
    ['2026-12-01', null], // Tuesday of the first unapproved week
    ['2026-11-25', WAGE_DATE_IN_APPROVED_WEEK],
    ['2026-11-19', WAGE_DATE_IN_APPROVED_WEEK],
    ['2026-11-05', WAGE_DATE_IN_APPROVED_WEEK], // a week with no run, before an approved one
  ])('%s: %s', (iso, error) => {
    const result = resolveWageChangeDate(d(iso), base)
    expect(result.ok ? null : result.error).toBe(error)
  })
  it.each(['2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29', '2026-12-02'])(
    'current wage from 28 Nov 10:00 (a mid-week joining date), new from %s: replaces that row',
    (iso) => {
      const result = resolveWageChangeDate(d(iso), { ...base, currentFrom: d('2026-11-28T10:00:00Z') })
      expect(result).toEqual({ ok: true, date: d('2026-11-26'), replacesCurrent: true })
    },
  )
  it('refuses a date in a pay week before the current wage starts', () => {
    const later = { ...base, now: d('2026-12-05'), currentFrom: d('2026-12-05') }
    expect(resolveWageChangeDate(d('2026-12-02'), later)).toEqual({ ok: false, error: WAGE_DATE_NOT_AFTER_CURRENT })
    expect(resolveWageChangeDate(d('2026-12-04'), later)).toEqual({ ok: true, date: d('2026-12-03'), replacesCurrent: true })
  })
})

describe('closeWageRowAt', () => {
  it('is the day before, but never before the row starts', () => {
    expect(closeWageRowAt(d('2026-11-26'), d('2026-01-01'))).toEqual(d('2026-11-25'))
    expect(closeWageRowAt(d('2026-11-29'), d('2026-11-28T10:00:00Z'))).toEqual(d('2026-11-28T10:00:00Z'))
  })
})

import { describe, expect, it } from 'vitest'
import {
  closeWageRowAt,
  defaultWageChangeDate,
  resolveWageChangeDate,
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
  it.each(['2026-11-26', '2026-11-28'])('is nothing when the current wage starts %s', (from) => {
    expect(defaultWageChangeDate({ ...base, currentFrom: d(from) })).toBeNull()
  })
})

describe('resolveWageChangeDate', () => {
  it('stores the date at UTC midnight', () => {
    expect(resolveWageChangeDate(d('2026-11-30T15:30:00Z'), base)).toEqual({ ok: true, date: d('2026-11-30') })
  })
  it('a blank date uses the default, or asks for one', () => {
    expect(resolveWageChangeDate(undefined, base)).toEqual({ ok: true, date: d('2026-11-26') })
    expect(resolveWageChangeDate(null, { ...base, currentFrom: d('2026-11-26') })).toEqual({ ok: false, error: WAGE_DATE_REQUIRED })
  })
  it.each([
    ['2026-12-08', null],
    ['2026-12-09', WAGE_EFFECTIVE_TOO_FAR_AHEAD],
    ['2026-11-26', null],
    ['2026-11-25', WAGE_DATE_IN_APPROVED_WEEK],
    ['2026-11-19', WAGE_DATE_IN_APPROVED_WEEK],
    ['2026-11-05', WAGE_DATE_IN_APPROVED_WEEK], // a week with no run, before an approved one
  ])('%s: %s', (iso, error) => {
    const result = resolveWageChangeDate(d(iso), base)
    expect(result.ok ? null : result.error).toBe(error)
  })
  it.each([
    ['2026-11-28', WAGE_DATE_NOT_AFTER_CURRENT],
    ['2026-11-27', WAGE_DATE_NOT_AFTER_CURRENT],
    ['2026-11-29', null],
  ])('current wage from 28 Nov 10:00, new from %s: %s', (iso, error) => {
    const result = resolveWageChangeDate(d(iso), { ...base, currentFrom: d('2026-11-28T10:00:00Z') })
    expect(result.ok ? null : result.error).toBe(error)
  })
})

describe('closeWageRowAt', () => {
  it('is the day before, but never before the row starts', () => {
    expect(closeWageRowAt(d('2026-11-26'), d('2026-01-01'))).toEqual(d('2026-11-25'))
    expect(closeWageRowAt(d('2026-11-29'), d('2026-11-28T10:00:00Z'))).toEqual(d('2026-11-28T10:00:00Z'))
  })
})

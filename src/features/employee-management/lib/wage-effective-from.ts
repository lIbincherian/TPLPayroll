import { getCurrentPayrollWeek, todayInIST, toISODate, toUtcDate } from '@/features/attendance-sync/lib/week'

// The first wage-history row of a new employee (onboarding or import) starts on this date, so
// payroll for earlier weeks finds a wage. Stored dates are UTC midnight.

export const MAX_WAGE_EFFECTIVE_DAYS_AHEAD = 7
export const WAGE_EFFECTIVE_TOO_FAR_AHEAD = "Wage effective date can't be more than one week in the future."

const DAY_MS = 24 * 60 * 60 * 1000

export function toUtcMidnight(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()))
}

/** Explicit date, else the date of joining, else the 1st of the current month, at UTC midnight. */
export function resolveInitialWageEffectiveFrom(
  explicit?: Date | null,
  dateOfJoining?: Date | null,
  now: Date = new Date(),
): Date {
  if (explicit) return toUtcMidnight(explicit)
  if (dateOfJoining) return toUtcMidnight(dateOfJoining)
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
}

/** True when the date is more than 7 days after today (compared as UTC dates). */
export function isWageEffectiveTooFarAhead(date: Date, now: Date = new Date()): boolean {
  const limit = toUtcMidnight(now).getTime() + MAX_WAGE_EFFECTIVE_DAYS_AHEAD * DAY_MS
  return toUtcMidnight(date).getTime() > limit
}

// ─── Changing the wage of an existing employee ────────────────────────────────

export const WAGE_DATE_REQUIRED = 'Enter the date the new wage applies from. It must be after the current wage started.'
export const WAGE_DATE_NOT_AFTER_CURRENT =
  'The current wage starts in a later pay week. Pick a date in that week or after it.'
export const WAGE_DATE_IN_APPROVED_WEEK =
  'Payroll is already approved up to this date. Pick a later date, or use a payroll correction for the approved week.'

export interface WageChangeContext {
  /** Start of the current wage row; null when the employee has none. */
  currentFrom: Date | null
  /** Start of the latest payroll week with an approved or revised run; null when there is none. */
  latestApprovedWeekStart: Date | null
  now?: Date
}

function addUtcDays(date: Date, days: number): Date {
  return new Date(toUtcMidnight(date).getTime() + days * DAY_MS)
}

/**
 * The first payroll week that is not approved: the Thursday after the latest approved one (earlier weeks without
 * a run do not count), or the current week's when none is approved yet.
 */
export function firstUnapprovedWeekStart(latestApprovedWeekStart: Date | null, now: Date = new Date()): Date {
  if (latestApprovedWeekStart) return addUtcDays(latestApprovedWeekStart, 7)
  return toUtcDate(getCurrentPayrollWeek(todayInIST(now)).start)
}

/**
 * The Thursday that starts the Thu–Wed pay week a date falls in, at UTC midnight. A wage change applies from here,
 * the start of the payroll it becomes part of.
 */
export function payWeekStartOf(date: Date): Date {
  return toUtcDate(getCurrentPayrollWeek(toISODate(toUtcMidnight(date))).start)
}

const SNAP_LABEL = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' })

/** "Applies from Thu 17 Dec" for a 'YYYY-MM-DD' form value; null when the value is not a date. */
export function wageAppliesFromLabel(value: string | null | undefined): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const date = new Date(`${value}T00:00:00Z`)
  if (Number.isNaN(date.getTime())) return null
  return `Applies from ${SNAP_LABEL.format(payWeekStartOf(date)).replace(',', '')}`
}

export type WageChangeDate =
  | {
      ok: true
      /** The Thursday the new wage applies from. */
      date: Date
      /**
       * The current wage row already starts in this pay week (an earlier change this week, or a first wage that starts
       * on a mid-week joining date): its amount is replaced instead of closing it and adding a row.
       */
      replacesCurrent: boolean
    }
  | { ok: false; error: string }

/** Whether a change from `date` (a Thursday) adds a row after the current one, replaces it, or comes before it. */
function placeAfterCurrent(date: Date, currentFrom: Date | null): 'new' | 'replace' | 'before' {
  if (!currentFrom) return 'new'
  const current = toUtcMidnight(currentFrom)
  if (current < date) return 'new'
  return current < addUtcDays(date, 7) ? 'replace' : 'before'
}

/** The date a wage change applies from when none is given; null when the current wage starts in a later week. */
export function defaultWageChangeDate({ currentFrom, latestApprovedWeekStart, now }: WageChangeContext): Date | null {
  const date = firstUnapprovedWeekStart(latestApprovedWeekStart, now)
  return placeAfterCurrent(date, currentFrom) === 'before' ? null : date
}

/**
 * The date a wage change applies from, or the reason it is refused. Any day of a Thu–Wed pay week snaps to that
 * week's Thursday, because payroll pays one wage for the whole week.
 */
export function resolveWageChangeDate(explicit: Date | null | undefined, context: WageChangeContext): WageChangeDate {
  const { currentFrom, latestApprovedWeekStart, now } = context
  let date: Date
  if (!explicit) {
    date = firstUnapprovedWeekStart(latestApprovedWeekStart, now)
    const place = placeAfterCurrent(date, currentFrom)
    if (place === 'before') return { ok: false, error: WAGE_DATE_REQUIRED }
    return { ok: true, date, replacesCurrent: place === 'replace' }
  }
  const picked = toUtcMidnight(explicit)
  if (isWageEffectiveTooFarAhead(picked, now)) return { ok: false, error: WAGE_EFFECTIVE_TOO_FAR_AHEAD }
  date = payWeekStartOf(picked)
  if (latestApprovedWeekStart && date < addUtcDays(latestApprovedWeekStart, 7)) {
    return { ok: false, error: WAGE_DATE_IN_APPROVED_WEEK }
  }
  const place = placeAfterCurrent(date, currentFrom)
  if (place === 'before') return { ok: false, error: WAGE_DATE_NOT_AFTER_CURRENT }
  return { ok: true, date, replacesCurrent: place === 'replace' }
}

/**
 * `effectiveTo` of the row a wage change closes: the day before the new one. Older rows start at a time of day
 * rather than UTC midnight, so it is never earlier than the row's own start.
 */
export function closeWageRowAt(newFrom: Date, currentFrom: Date | null): Date {
  const dayBefore = addUtcDays(newFrom, -1)
  return currentFrom && currentFrom > dayBefore ? currentFrom : dayBefore
}

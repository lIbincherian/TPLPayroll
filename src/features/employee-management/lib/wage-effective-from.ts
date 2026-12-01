import { getCurrentPayrollWeek, todayInIST, toUtcDate } from '@/features/attendance-sync/lib/week'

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
export const WAGE_DATE_NOT_AFTER_CURRENT = 'Wage effective date must be after the date the current wage started.'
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

/** The date a wage change applies from when none is given; null when the current wage starts on or after it. */
export function defaultWageChangeDate({ currentFrom, latestApprovedWeekStart, now }: WageChangeContext): Date | null {
  const date = firstUnapprovedWeekStart(latestApprovedWeekStart, now)
  return currentFrom && toUtcMidnight(currentFrom) >= date ? null : date
}

/** The date a wage change applies from, at UTC midnight, or the reason it is refused. */
export function resolveWageChangeDate(
  explicit: Date | null | undefined,
  context: WageChangeContext,
): { ok: true; date: Date } | { ok: false; error: string } {
  if (!explicit) {
    const date = defaultWageChangeDate(context)
    return date ? { ok: true, date } : { ok: false, error: WAGE_DATE_REQUIRED }
  }
  const { currentFrom, latestApprovedWeekStart, now } = context
  const date = toUtcMidnight(explicit)
  if (isWageEffectiveTooFarAhead(date, now)) return { ok: false, error: WAGE_EFFECTIVE_TOO_FAR_AHEAD }
  if (latestApprovedWeekStart && date < addUtcDays(latestApprovedWeekStart, 7)) {
    return { ok: false, error: WAGE_DATE_IN_APPROVED_WEEK }
  }
  if (currentFrom && date <= toUtcMidnight(currentFrom)) return { ok: false, error: WAGE_DATE_NOT_AFTER_CURRENT }
  return { ok: true, date }
}

/**
 * `effectiveTo` of the row a wage change closes: the day before the new one. Older rows start at a time of day
 * rather than UTC midnight, so it is never earlier than the row's own start.
 */
export function closeWageRowAt(newFrom: Date, currentFrom: Date | null): Date {
  const dayBefore = addUtcDays(newFrom, -1)
  return currentFrom && currentFrom > dayBefore ? currentFrom : dayBefore
}

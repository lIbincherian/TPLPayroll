import { addDaysISO } from '@/features/attendance-sync/lib/week'
import type { ISODate } from '@/features/attendance-sync/types/attendance-sync.types'

/** The earliest week that can be tracked from: the earliest approved week, or the start week in use when older. */
export function oldestStartWeek(
  earliestApproved: ISODate | null,
  current: ISODate,
  trackedFrom: ISODate | null,
): ISODate {
  return [earliestApproved, trackedFrom].reduce<ISODate>(
    (min, week) => (week !== null && week < min ? week : min),
    current,
  )
}

/**
 * The weeks the owner can track payments from, newest first: every Thursday from the earliest approved week (or
 * the start week in use, when that is older) to the current pay week. Only the current week when neither exists.
 */
export function startWeekOptions(
  earliestApproved: ISODate | null,
  current: ISODate,
  trackedFrom: ISODate | null,
): ISODate[] {
  const oldest = oldestStartWeek(earliestApproved, current, trackedFrom)
  const weeks: ISODate[] = []
  for (let week = current; week >= oldest; week = addDaysISO(week, -7)) weeks.push(week)
  return weeks
}

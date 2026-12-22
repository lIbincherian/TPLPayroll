import { addDaysISO } from '@/features/attendance-sync/lib/week'
import type { ISODate } from '@/features/attendance-sync/types/attendance-sync.types'

/**
 * The weeks the owner can track payments from, newest first: every Thursday from the earliest approved week (or
 * the start week in use, when that is older) to the current pay week. Only the current week when neither exists.
 */
export function startWeekOptions(
  earliestApproved: ISODate | null,
  current: ISODate,
  trackedFrom: ISODate | null,
): ISODate[] {
  const oldest = [earliestApproved, trackedFrom].reduce<ISODate>(
    (min, week) => (week !== null && week < min ? week : min),
    current,
  )
  const weeks: ISODate[] = []
  for (let week = current; week >= oldest; week = addDaysISO(week, -7)) weeks.push(week)
  return weeks
}

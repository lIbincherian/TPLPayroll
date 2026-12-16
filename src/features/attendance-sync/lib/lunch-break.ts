import { LUNCH_BREAK_END, LUNCH_BREAK_START, UNUSUAL_SINGLE_PAIR_MAX_HOURS } from './constants'
import { calculateDailyHours, formatPunchesCell, validateDayPairs } from './hours'
import { diffMinutes, toMinutes } from './time'
import type { DayView, HHmm } from '../types/attendance-sync.types'

/** Why a day the lunch-break action looked at is left as it is. */
export type LunchBreakSkipReason =
  | 'INCOMPLETE'
  | 'NOT_ONE_PAIR'
  | 'NOT_LONG_PAIR'
  | 'DOES_NOT_SPAN_LUNCH'
  | 'INVALID_RESULT'

export const LUNCH_BREAK_SKIP_MESSAGES: Record<LunchBreakSkipReason, string> = {
  INCOMPLETE: 'The day has a missing punch. Fix it in the day editor first.',
  NOT_ONE_PAIR: 'The day has more than one pair, so a break may already be there.',
  NOT_LONG_PAIR: `The pair is no longer over ${UNUSUAL_SINGLE_PAIR_MAX_HOURS} hours.`,
  DOES_NOT_SPAN_LUNCH: `The pair doesn't cover ${LUNCH_BREAK_START}–${LUNCH_BREAK_END}.`,
  INVALID_RESULT: "The split day wouldn't be valid.",
}

export type LunchBreakPlan =
  | {
      ok: true
      /** The pair that is split, and its two stored punches. */
      pairIndex: number
      inPunchId: string
      outPunchId: string
      inTime: HHmm
      outTime: HHmm
      /** "08:00–18:00" → "08:00–13:00, 14:00–18:00" */
      before: string
      after: string
      hoursBefore: number
      hoursAfter: number
    }
  | { ok: false; reason: LunchBreakSkipReason; message: string; before: string }

/**
 * A day the lunch-break action offers: complete, with a single pair over UNUSUAL_SINGLE_PAIR_MAX_HOURS. These are
 * exactly the days flagged "One pair over 9 hours" (a day with such a pair is never under the minimum hours).
 */
export function isLongPairDay(day: DayView): boolean {
  if (day.incomplete) return false
  return day.pairs.some(
    (pair) =>
      pair.in?.time != null &&
      pair.out?.time != null &&
      diffMinutes(pair.in.time, pair.out.time) > UNUSUAL_SINGLE_PAIR_MAX_HOURS * 60,
  )
}

/**
 * How the lunch break would split this day, or why it is skipped. A day is split only when it is complete and
 * has exactly one pair, over UNUSUAL_SINGLE_PAIR_MAX_HOURS long, that starts before LUNCH_BREAK_START and ends
 * after LUNCH_BREAK_END: `IN–OUT` becomes `IN–13:00, 14:00–OUT`. A day with a second pair (where a break may
 * already be punched) or a pair that doesn't cover the whole window is not guessed at.
 */
export function planLunchBreak(day: DayView): LunchBreakPlan {
  const complete = day.pairs.flatMap((pair) =>
    pair.in?.time != null && pair.out?.time != null ? [{ in: pair.in.time, out: pair.out.time }] : [],
  )
  const before = complete.length > 0 ? formatPunchesCell(complete) : '-'
  const skip = (reason: LunchBreakSkipReason): LunchBreakPlan => ({
    ok: false,
    reason,
    message: LUNCH_BREAK_SKIP_MESSAGES[reason],
    before,
  })

  if (day.incomplete) return skip('INCOMPLETE')
  if (day.pairs.length !== 1) return skip('NOT_ONE_PAIR')

  const pair = day.pairs[0]
  const inPunch = pair.in
  const outPunch = pair.out
  if (!inPunch?.time || !outPunch?.time) return skip('INCOMPLETE')
  const inTime = inPunch.time
  const outTime = outPunch.time

  if (diffMinutes(inTime, outTime) <= UNUSUAL_SINGLE_PAIR_MAX_HOURS * 60) return skip('NOT_LONG_PAIR')
  if (toMinutes(inTime) >= toMinutes(LUNCH_BREAK_START) || toMinutes(outTime) <= toMinutes(LUNCH_BREAK_END)) {
    return skip('DOES_NOT_SPAN_LUNCH')
  }

  const split = [
    { in: inTime, out: LUNCH_BREAK_START },
    { in: LUNCH_BREAK_END, out: outTime },
  ]
  if (!validateDayPairs(split).valid) return skip('INVALID_RESULT')

  return {
    ok: true,
    pairIndex: pair.pairIndex,
    inPunchId: inPunch.id,
    outPunchId: outPunch.id,
    inTime,
    outTime,
    before,
    after: formatPunchesCell(split),
    hoursBefore: calculateDailyHours(complete).totalHours,
    hoursAfter: calculateDailyHours(split).totalHours,
  }
}


'use client'

import { useMemo, useState } from 'react'
import { ArrowRight, CheckCircle, ForkKnife, SpinnerGap } from '@phosphor-icons/react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import { addLunchBreaksAction } from '../actions/attendance-sync.actions'
import { LUNCH_BREAK_END, LUNCH_BREAK_START, UNUSUAL_SINGLE_PAIR_MAX_HOURS } from '../lib/constants'
import { formatDayShort, formatHours, plural } from '../lib/format'
import { isLongPairDay, planLunchBreak, type LunchBreakPlan } from '../lib/lunch-break'
import type { AddLunchBreaksResult, ISODate, PunchReview } from '../types/attendance-sync.types'

/** One "One pair over 9 hours" day of the review, with how the lunch break would change it. */
export interface LunchBreakCandidate {
  key: string
  employeeId: string
  employeeCode: string
  employeeName: string
  date: ISODate
  signature: string
  plan: LunchBreakPlan
}

/** Every long-pair day in the review, in grid order (employee, then date). */
export function findLunchBreakCandidates(review: PunchReview): LunchBreakCandidate[] {
  return review.employees.flatMap((employee) =>
    employee.days.filter(isLongPairDay).map((day) => ({
      key: `${employee.employeeId}|${day.date}`,
      employeeId: employee.employeeId,
      employeeCode: employee.employeeCode,
      employeeName: employee.employeeName,
      date: day.date,
      signature: day.signature,
      plan: planLunchBreak(day),
    })),
  )
}

interface LunchBreakDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  review: PunchReview
  /** The saves were committed: the grid takes the returned review. */
  onApplied: (result: AddLunchBreaksResult) => void
}

type Outcome = { applied: number; skipped: Array<{ key: string; label: string; message: string }> }

/**
 * Bulk "Add lunch break": lists the review's "One pair over 9 hours" days with a before → after preview,
 * lets staff pick some or all of them, and splits each picked day's pair around the lunch break in one save.
 * Days that can't be split cleanly are listed with the reason and can't be picked.
 */
export function LunchBreakDialog({ open, onOpenChange, review, onApplied }: LunchBreakDialogProps) {
  const candidates = useMemo(() => findLunchBreakCandidates(review), [review])
  const eligible = useMemo(() => candidates.filter((c) => c.plan.ok), [candidates])
  const ineligible = useMemo(() => candidates.filter((c) => !c.plan.ok), [candidates])

  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set())
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [outcome, setOutcome] = useState<Outcome | null>(null)

  // Only days still offered count; a day that left the list (after a save elsewhere) drops out.
  const chosen = eligible.filter((c) => selected.has(c.key))
  const allChosen = eligible.length > 0 && chosen.length === eligible.length

  function reset() {
    setSelected(new Set())
    setError(null)
    setOutcome(null)
  }

  function handleOpenChange(next: boolean) {
    if (pending) return
    if (!next) reset()
    onOpenChange(next)
  }

  function toggle(key: string) {
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  function toggleAll() {
    setSelected(allChosen ? new Set() : new Set(eligible.map((c) => c.key)))
  }

  async function apply() {
    if (chosen.length === 0) return
    setPending(true)
    setError(null)
    try {
      const res = await addLunchBreaksAction({
        weekId: review.weekId,
        mode: review.mode,
        days: chosen.map((c) => ({ employeeId: c.employeeId, date: c.date, baseSignature: c.signature })),
      })
      if (!res.ok) {
        setError(res.error)
        return
      }
      const byKey = new Map(candidates.map((c) => [c.key, c]))
      setOutcome({
        applied: res.data.applied.length,
        skipped: res.data.skipped.map((s) => {
          const key = `${s.employeeId}|${s.date}`
          const candidate = byKey.get(key)
          return {
            key,
            label: candidate ? `${candidate.employeeName} · ${formatDayShort(s.date)}` : formatDayShort(s.date),
            message: s.message,
          }
        }),
      })
      setSelected(new Set())
      onApplied(res.data)
    } catch {
      setError("Couldn't reach the server. Try again.")
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="flex max-w-2xl flex-col p-0" data-testid="lunch-break-dialog">
        <DialogHeader className="mb-0 border-b border-zinc-200/60 px-6 pb-4 pt-6">
          <DialogTitle>Add lunch break</DialogTitle>
          <DialogDescription>
            Splits a single pair over {UNUSUAL_SINGLE_PAIR_MAX_HOURS} hours around{' '}
            <span className="font-mono tabular-nums">
              {LUNCH_BREAK_START}–{LUNCH_BREAK_END}
            </span>
            . The device punches keep their times; two hand-entered punches are added and noted as a bulk lunch
            break. You can still change any day afterwards.
          </DialogDescription>
        </DialogHeader>

        {outcome ? (
          <div className="space-y-4 overflow-auto px-6 py-5" data-testid="lunch-break-outcome">
            <p className="flex items-center gap-2 text-sm text-zinc-800" data-testid="lunch-break-applied-count">
              <CheckCircle size={18} weight="fill" className="text-emerald-600" />
              Lunch break added to {plural(outcome.applied, 'day')}.
            </p>
            {outcome.skipped.length > 0 && (
              <SkippedList
                title={`Not changed (${outcome.skipped.length})`}
                items={outcome.skipped}
                testId="lunch-break-outcome-skipped"
              />
            )}
          </div>
        ) : candidates.length === 0 ? (
          <p className="px-6 py-10 text-center text-sm text-zinc-600" data-testid="lunch-break-empty">
            No day has a single pair over {UNUSUAL_SINGLE_PAIR_MAX_HOURS} hours.
          </p>
        ) : (
          <div className="min-h-0 flex-1 space-y-5 overflow-auto px-6 py-4">
            {eligible.length > 0 && (
              <section aria-label="Days to split">
                <label className="flex cursor-pointer items-center gap-2.5 border-b border-zinc-200/60 pb-2 text-sm font-medium text-zinc-800">
                  <input
                    type="checkbox"
                    checked={allChosen}
                    ref={(el) => {
                      if (el) el.indeterminate = chosen.length > 0 && !allChosen
                    }}
                    onChange={toggleAll}
                    disabled={pending}
                    className="size-4 accent-emerald-600"
                    data-testid="lunch-break-select-all"
                  />
                  Select all ({eligible.length})
                </label>
                <ul className="divide-y divide-zinc-100" data-testid="lunch-break-days">
                  {eligible.map((candidate) => {
                    const plan = candidate.plan as Extract<LunchBreakPlan, { ok: true }>
                    const checked = selected.has(candidate.key)
                    return (
                      <li key={candidate.key}>
                        <label
                          className={cn(
                            'grid cursor-pointer grid-cols-[auto_minmax(0,1fr)] items-start gap-x-2.5 gap-y-0.5 py-2.5 sm:grid-cols-[auto_minmax(0,12rem)_minmax(0,1fr)]',
                            checked && 'text-zinc-900',
                          )}
                          data-testid={`lunch-break-day-${candidate.employeeCode}-${candidate.date}`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggle(candidate.key)}
                            disabled={pending}
                            className="mt-0.5 size-4 accent-emerald-600"
                            aria-label={`${candidate.employeeName}, ${formatDayShort(candidate.date)}`}
                          />
                          <span className="min-w-0">
                            <span className="block truncate text-sm font-medium text-zinc-900">
                              {candidate.employeeName}
                            </span>
                            <span className="block text-xs text-zinc-500">
                              <span className="font-mono">{candidate.employeeCode}</span> ·{' '}
                              {formatDayShort(candidate.date)}
                            </span>
                          </span>
                          <span className="col-start-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-xs tabular-nums sm:col-start-3">
                            <span className="text-zinc-500 line-through decoration-zinc-300">{plan.before}</span>
                            <ArrowRight size={12} className="shrink-0 text-zinc-400" aria-label="becomes" />
                            <span className="text-zinc-900" data-testid="lunch-break-after">
                              {plan.after}
                            </span>
                            <span className="text-zinc-500">
                              ({formatHours(plan.hoursBefore)} → {formatHours(plan.hoursAfter)} h)
                            </span>
                          </span>
                        </label>
                      </li>
                    )
                  })}
                </ul>
              </section>
            )}

            {ineligible.length > 0 && (
              <SkippedList
                title={`Won't change (${ineligible.length})`}
                items={ineligible.map((c) => ({
                  key: c.key,
                  label: `${c.employeeName} · ${formatDayShort(c.date)} · ${c.plan.before}`,
                  message: c.plan.ok ? '' : c.plan.message,
                }))}
                testId="lunch-break-ineligible"
              />
            )}
          </div>
        )}

        {error && (
          <p
            role="alert"
            data-testid="lunch-break-error"
            className="mx-6 mb-2 rounded-xl border border-rose-200/60 bg-rose-50 px-3 py-2 text-sm text-rose-700"
          >
            {error}
          </p>
        )}

        <DialogFooter className="mt-0 border-t border-zinc-200/60 px-6 py-4">
          {outcome ? (
            <Button className="rounded-xl" onClick={() => handleOpenChange(false)} data-testid="lunch-break-done">
              Done
            </Button>
          ) : (
            <>
              <Button
                variant="outline"
                className="rounded-xl"
                disabled={pending}
                onClick={() => handleOpenChange(false)}
                data-testid="lunch-break-cancel"
              >
                Cancel
              </Button>
              <Button
                className="rounded-xl bg-emerald-600 text-white hover:bg-emerald-700"
                disabled={pending || chosen.length === 0}
                onClick={() => void apply()}
                data-testid="lunch-break-apply"
              >
                {pending ? (
                  <>
                    <SpinnerGap size={14} className="animate-spin motion-reduce:animate-none" />
                    Saving…
                  </>
                ) : (
                  <>
                    <ForkKnife size={14} />
                    {chosen.length === 0 ? 'Add lunch break' : `Add lunch break to ${plural(chosen.length, 'day')}`}
                  </>
                )}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function SkippedList({
  title,
  items,
  testId,
}: {
  title: string
  items: Array<{ key: string; label: string; message: string }>
  testId: string
}) {
  return (
    <section aria-label={title} data-testid={testId}>
      <h3 className="border-b border-zinc-200/60 pb-2 text-sm font-medium text-zinc-800">{title}</h3>
      <ul className="divide-y divide-zinc-100">
        {items.map((item) => (
          <li key={item.key} className="py-2">
            <span className="block text-sm text-zinc-700">{item.label}</span>
            <span className="block text-xs text-zinc-500">{item.message}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}

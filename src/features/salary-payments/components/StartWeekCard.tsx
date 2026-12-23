'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import type { ISODate } from '@/features/attendance-sync/types/attendance-sync.types'
import { setTrackingStartAction } from '../actions/salary-payments.actions'
import { weekLabel } from '../lib/format'
import { PRIMARY_BUTTON_CLASS } from './button-classes'
import { CONTROL_CLASS, Field, FormError } from './fields'
import { PaymentsPageHeader } from './PaymentsPageHeader'

/** First use of /payments: nothing is owed or recorded until the owner picks the first week to track. */
export function StartWeekCard({ weeks }: { weeks: ISODate[] }) {
  const router = useRouter()
  const [weekStart, setWeekStart] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (!weekStart) {
      setError('Choose the first week to track.')
      return
    }
    setPending(true)
    setError(null)
    try {
      const res = await setTrackingStartAction(weekStart)
      if (!res.ok) {
        setError(res.error)
        return
      }
      toast.success(`Tracking payments from ${weekLabel(weekStart)}`)
      router.refresh()
    } catch {
      setError("Couldn't reach the server. Try again.")
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="space-y-6">
      <PaymentsPageHeader />
      <form
        onSubmit={submit}
        noValidate
        data-testid="start-week-card"
        className="max-w-xl space-y-5 rounded-2xl border border-zinc-200/60 bg-white p-5 sm:p-6"
      >
        <div>
          <h2 className="text-base font-semibold text-zinc-900">Track payments from</h2>
          <p className="mt-1.5 text-sm text-zinc-600">
            Choose the first salary week to track. All earlier weeks will count as paid. Payments you have already made
            since then can be entered afterwards with their real dates.
          </p>
        </div>
        <Field id="start-week" label="First week" hint="You can move this earlier at any time.">
          <select
            id="start-week"
            value={weekStart}
            onChange={(e) => {
              setWeekStart(e.target.value)
              setError(null)
            }}
            disabled={pending}
            aria-describedby="start-week-help"
            className={CONTROL_CLASS}
          >
            <option value="">Choose a week</option>
            {weeks.map((week) => (
              <option key={week} value={week}>
                {weekLabel(week)}
              </option>
            ))}
          </select>
        </Field>
        <FormError message={error} />
        <Button type="submit" disabled={pending} className={PRIMARY_BUTTON_CLASS}>
          {pending ? 'Saving…' : 'Start tracking payments'}
        </Button>
      </form>
    </div>
  )
}

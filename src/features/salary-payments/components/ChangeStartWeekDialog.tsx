'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import type { ISODate } from '@/features/attendance-sync/types/attendance-sync.types'
import { setTrackingStartAction } from '../actions/salary-payments.actions'
import { weekLabel } from '../lib/format'
import { PRIMARY_BUTTON_CLASS } from './button-classes'
import { CONTROL_CLASS, Field, FormError, SECONDARY_BUTTON_CLASS } from './fields'

interface ChangeStartWeekDialogProps {
  trackedFrom: ISODate
  weeks: ISODate[]
  hasActivePayments: boolean
  onClose: () => void
}

/** Moves the first tracked week. Later weeks can't be chosen while a payment is active, and it says so. */
export function ChangeStartWeekDialog({ trackedFrom, weeks, hasActivePayments, onClose }: ChangeStartWeekDialogProps) {
  const router = useRouter()
  const [weekStart, setWeekStart] = useState(trackedFrom)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    setPending(true)
    setError(null)
    try {
      const res = await setTrackingStartAction(weekStart)
      if (!res.ok) {
        setError(res.error)
        return
      }
      if (res.data.changed) toast.success(`Tracking payments from ${weekLabel(weekStart)}`)
      router.refresh()
      onClose()
    } catch {
      setError("Couldn't reach the server. Try again.")
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="w-[calc(100%-2rem)] max-w-md">
        <form onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>Change the first tracked week</DialogTitle>
            <DialogDescription>
              Weeks before it count as paid. Moving it earlier makes those weeks owed again.
            </DialogDescription>
          </DialogHeader>
          <Field
            id="change-start-week"
            label="First week"
            hint={
              hasActivePayments
                ? "It can't move later while there are recorded payments. Void them first."
                : 'No payments are recorded, so it can move either way.'
            }
          >
            <select
              id="change-start-week"
              value={weekStart}
              onChange={(e) => {
                setWeekStart(e.target.value)
                setError(null)
              }}
              disabled={pending}
              aria-describedby="change-start-week-help"
              className={CONTROL_CLASS}
            >
              {weeks.map((week) => (
                <option key={week} value={week} disabled={hasActivePayments && week > trackedFrom}>
                  {weekLabel(week)}
                </option>
              ))}
            </select>
          </Field>
          <div className="mt-4">
            <FormError message={error} />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" className={SECONDARY_BUTTON_CLASS} disabled={pending} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" className={PRIMARY_BUTTON_CLASS} disabled={pending || weekStart === trackedFrom}>
              {pending ? 'Saving…' : 'Change week'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

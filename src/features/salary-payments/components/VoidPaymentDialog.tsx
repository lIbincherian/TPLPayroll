'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { formatDate, plural } from '@/features/attendance-sync/lib/format'
import { voidBatchAction, voidPaymentAction } from '../actions/salary-payments.actions'
import { formatPaise, METHOD_LABELS } from '../lib/format'
import { NOTE_MAX_LENGTH, type PaymentRecord } from '../types/salary-payments.types'
import { CONTROL_CLASS, DANGER_BUTTON_CLASS, Field, FormError, SECONDARY_BUTTON_CLASS } from './fields'

interface VoidPaymentDialogProps {
  payment: PaymentRecord
  onClose: () => void
}

/** Voids this payment, or everything still active in its batch. A reason is required. */
export function VoidPaymentDialog({ payment, onClose }: VoidPaymentDialogProps) {
  const router = useRouter()
  const { count, totalPaise } = payment.batchActive
  const [wholeBatch, setWholeBatch] = useState(false)
  const [reason, setReason] = useState('')
  const [reasonError, setReasonError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    setError(null)
    if (!reason.trim()) {
      setReasonError('Give a reason for voiding.')
      return
    }
    setPending(true)
    try {
      const res = wholeBatch
        ? await voidBatchAction(payment.batchId, reason)
        : await voidPaymentAction(payment.id, reason)
      if (!res.ok) {
        setError(res.error)
        return
      }
      toast.success(`Voided ${formatPaise(res.data.totalPaise)} for ${plural(res.data.count, 'person', 'people')}`)
      router.refresh()
      onClose()
    } catch {
      setError("Couldn't reach the server. Try again.")
    } finally {
      setPending(false)
    }
  }

  const confirmLabel = wholeBatch ? `Void ${plural(count, 'payment')}` : 'Void payment'
  const title = wholeBatch
    ? `Void ${plural(count, 'payment')}, ${formatPaise(totalPaise)} in total?`
    : `Void ${formatPaise(payment.amountPaise)}?`
  const choices = [
    { value: false, title: 'This payment only', detail: formatPaise(payment.amountPaise) },
    { value: true, title: 'The whole batch', detail: `${plural(count, 'person', 'people')}, ${formatPaise(totalPaise)}` },
  ]

  return (
    <AlertDialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <AlertDialogContent className="max-h-[90dvh] max-w-md overflow-y-auto" data-testid="void-dialog">
        <form onSubmit={submit} noValidate>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>
            Paid on {formatDate(payment.paymentDate)}
            {payment.method && ` (${METHOD_LABELS[payment.method]})`}. Voided payments stay in the list but stop counting.
            This can&apos;t be undone.
          </AlertDialogDescription>

          {count > 1 && (
            <fieldset className="mt-4 space-y-2" disabled={pending}>
              <legend className="mb-1.5 text-sm font-medium text-zinc-700">What to void</legend>
              {choices.map((choice) => (
                <label
                  key={choice.title}
                  className={cn(
                    'flex cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 text-sm transition-colors',
                    wholeBatch === choice.value ? 'border-zinc-900 text-zinc-900' : 'border-zinc-200 text-zinc-700',
                  )}
                >
                  <input
                    type="radio"
                    name="void-scope"
                    checked={wholeBatch === choice.value}
                    onChange={() => setWholeBatch(choice.value)}
                    className="size-4 accent-zinc-900"
                  />
                  <span className="flex-1 font-medium">{choice.title}</span>
                  <span className="font-mono text-xs tabular-nums text-zinc-600">{choice.detail}</span>
                </label>
              ))}
            </fieldset>
          )}

          <Field id="void-reason" label="Reason" error={reasonError} className="mt-4">
            <textarea
              id="void-reason"
              rows={3}
              maxLength={NOTE_MAX_LENGTH}
              value={reason}
              onChange={(e) => {
                setReason(e.target.value)
                setReasonError(null)
              }}
              disabled={pending}
              required
              aria-invalid={reasonError ? true : undefined}
              aria-describedby={reasonError ? 'void-reason-help' : undefined}
              className={cn(CONTROL_CLASS, 'h-auto py-2 sm:h-auto')}
            />
          </Field>
          <div className="mt-4">
            <FormError message={error} />
          </div>

          <AlertDialogFooter>
            <Button type="button" variant="outline" className={SECONDARY_BUTTON_CLASS} disabled={pending} onClick={onClose}>
              Keep it
            </Button>
            <Button
              type="submit"
              disabled={pending}
              className={DANGER_BUTTON_CLASS}
            >
              {pending ? 'Voiding…' : confirmLabel}
            </Button>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  )
}

'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { plural } from '@/features/attendance-sync/lib/format'
import { recordPaymentsAction } from '../actions/salary-payments.actions'
import { formatPaise } from '../lib/format'
import type { Overpayment, RecordPaymentsInput } from '../types/salary-payments.types'

export type PaymentEntry = Omit<RecordPaymentsInput, 'batchId' | 'confirmOverpayment'>

/**
 * Saves one entry. The batch id is made once per mounted form and kept across retries and the overpayment
 * confirmation, so a repeat can't save the money twice; the form unmounts after a save, so the next entry gets a
 * new id. A failure never clears the form.
 */
export function useRecordPayments(onSaved: () => void) {
  const [batchId] = useState(() => crypto.randomUUID())
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [overpayments, setOverpayments] = useState<Overpayment[] | null>(null)

  async function save(entry: PaymentEntry, confirmOverpayment = false) {
    setPending(true)
    setError(null)
    try {
      const res = await recordPaymentsAction({ ...entry, batchId, confirmOverpayment })
      if (!res.ok) {
        setOverpayments(null)
        setError(res.error)
        return
      }
      if (res.data.status === 'NEEDS_CONFIRMATION') {
        setOverpayments(res.data.overpayments)
        return
      }
      const amount = formatPaise(res.data.totalPaise)
      if (res.data.status === 'ALREADY_SAVED') {
        toast.info('Already saved', { description: `This entry of ${amount} was saved before. Nothing was added.` })
      } else {
        toast.success(`Recorded ${amount} for ${plural(res.data.count, 'person', 'people')}`)
      }
      setOverpayments(null)
      onSaved()
    } catch {
      setOverpayments(null)
      setError("Couldn't reach the server. Everything you typed is still here. Save again: it can't be recorded twice.")
    } finally {
      setPending(false)
    }
  }

  return { pending, error, setError, overpayments, clearOverpayments: () => setOverpayments(null), save }
}

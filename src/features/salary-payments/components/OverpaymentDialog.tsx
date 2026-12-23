'use client'

import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { plural } from '@/features/attendance-sync/lib/format'
import { formatPaise } from '../lib/format'
import type { Overpayment } from '../types/salary-payments.types'
import { PRIMARY_BUTTON_CLASS } from './button-classes'
import { SECONDARY_BUTTON_CLASS } from './fields'

interface OverpaymentDialogProps {
  overpayments: Overpayment[]
  /** The payments are tied to one salary week, so the balances shown are that week's. */
  weekTied: boolean
  pending: boolean
  onBack: () => void
  onConfirm: () => void
}

/** Nothing is saved yet: lists who would get more than their balance and lets the user decide. */
export function OverpaymentDialog({ overpayments, weekTied, pending, onBack, onConfirm }: OverpaymentDialogProps) {
  return (
    <AlertDialog open onOpenChange={(open) => !open && !pending && onBack()}>
      <AlertDialogContent className="flex max-h-[90dvh] max-w-lg flex-col" data-testid="overpayment-dialog">
        <AlertDialogTitle>
          {plural(overpayments.length, 'person gets', 'people get')} more than {weekTied ? 'the week’s balance' : 'they are owed'}
        </AlertDialogTitle>
        <AlertDialogDescription>
          Nothing is saved yet. If you save anyway, the extra settles the employee&apos;s other unpaid weeks first, and
          the rest becomes Paid ahead.
        </AlertDialogDescription>
        <ul className="mt-4 min-h-0 divide-y divide-zinc-100 overflow-y-auto border-y border-zinc-200/60" tabIndex={0} aria-label="Payments above the balance">
          {overpayments.map((item) => (
            <li key={item.employeeId} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2.5">
              <span className="min-w-0 text-sm font-medium text-zinc-900">
                {item.name} <span className="font-mono text-xs font-normal text-zinc-500">{item.employeeCode}</span>
              </span>
              <span className="font-mono text-sm tabular-nums text-amber-800">{formatPaise(item.excessPaise)} extra</span>
              <span className="w-full text-xs text-zinc-500">
                Paying <span className="font-mono tabular-nums">{formatPaise(item.amountPaise)}</span>, balance{' '}
                <span className="font-mono tabular-nums">{formatPaise(item.balancePaise)}</span>
              </span>
            </li>
          ))}
        </ul>
        <AlertDialogFooter>
          <Button variant="outline" className={SECONDARY_BUTTON_CLASS} disabled={pending} onClick={onBack}>
            Go back
          </Button>
          <Button className={PRIMARY_BUTTON_CLASS} disabled={pending} onClick={onConfirm}>
            {pending ? 'Saving…' : 'Save anyway'}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

import { formatPaise } from '../lib/format'
import type { PaymentsTotals as Totals } from '../types/salary-payments.types'

function Total({ label, note, paise, testId }: { label: string; note?: string; paise: number; testId: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-sm text-zinc-500">{label}</dt>
      <dd className="mt-0.5 break-words font-mono text-lg font-medium tabular-nums text-zinc-900" data-testid={testId}>
        {formatPaise(paise)}
      </dd>
      {note && <dd className="mt-0.5 text-xs text-zinc-500">{note}</dd>}
    </div>
  )
}

/** Owed, paid and outstanding, then money paid ahead on its own: it is never taken off the outstanding figure. */
export function PaymentsTotals({ totals }: { totals: Totals }) {
  return (
    <dl
      data-testid="payments-totals"
      className="grid grid-cols-2 gap-x-6 gap-y-5 border-y border-zinc-200/60 py-5 md:grid-cols-[1fr_1fr_1fr_auto]"
    >
      <Total label="Owed" paise={totals.owedPaise} testId="total-owed" />
      <Total
        label="Paid"
        note={totals.paidAheadPaise > 0 ? 'Includes money paid ahead' : undefined}
        paise={totals.paidPaise}
        testId="total-paid"
      />
      <Total label="Outstanding" paise={totals.outstandingPaise} testId="total-outstanding" />
      <div className="md:min-w-44 md:border-l md:border-zinc-200/60 md:pl-6">
        <Total
          label="Paid ahead"
          note="Settles the next approved weeks"
          paise={totals.paidAheadPaise}
          testId="total-paid-ahead"
        />
      </div>
    </dl>
  )
}

import type { ReactNode } from 'react'

/** The /payments title block. `actions` sits on the right of the title. */
export function PaymentsPageHeader({ description, actions }: { description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-900 md:text-3xl">Payments</h1>
        {description && <div className="mt-1 text-sm text-zinc-500">{description}</div>}
      </div>
      {actions}
    </div>
  )
}

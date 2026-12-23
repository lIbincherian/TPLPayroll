import { PaymentsPageHeader } from './PaymentsPageHeader'

function TotalsSkeleton() {
  return (
    <div className="grid grid-cols-2 gap-6 border-y border-zinc-200/60 py-5 md:grid-cols-4">
      {Array.from({ length: 4 }, (_, i) => (
        <div key={i} className="space-y-2">
          <div className="skeleton-shimmer h-4 w-20 rounded" />
          <div className="skeleton-shimmer h-6 w-28 max-w-full rounded" />
        </div>
      ))}
    </div>
  )
}

function RowsSkeleton({ count }: { count: number }) {
  return (
    <div className="divide-y divide-zinc-100">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="flex items-start justify-between gap-4 px-3 py-3 sm:px-4">
          <div className="space-y-2">
            <div className="skeleton-shimmer h-4 w-36 rounded" />
            <div className="skeleton-shimmer h-3 w-24 rounded" />
          </div>
          <div className="skeleton-shimmer h-4 w-20 rounded" />
        </div>
      ))}
    </div>
  )
}

/** /payments while balances load. */
export function PaymentsSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true" data-testid="payments-skeleton">
      <PaymentsPageHeader />
      <span className="sr-only" role="status">
        Loading payments
      </span>
      <TotalsSkeleton />
      <div className="skeleton-shimmer h-9 w-full rounded-xl" />
      <RowsSkeleton count={8} />
    </div>
  )
}

/** An employee's payments while they load; the name is already on the page. */
export function EmployeePaymentsSkeleton() {
  return (
    <div className="space-y-8" aria-busy="true" data-testid="employee-payments-skeleton">
      <span className="sr-only" role="status">
        Loading this employee&apos;s payments
      </span>
      <TotalsSkeleton />
      <RowsSkeleton count={4} />
      <RowsSkeleton count={4} />
    </div>
  )
}

import Link from 'next/link'

/** An employee's payments page before the first tracked week is chosen. */
export function PaymentsNotSetUp() {
  return (
    <div className="max-w-xl rounded-2xl border border-zinc-200/60 bg-white p-5 sm:p-6" data-testid="payments-not-set-up">
      <h2 className="text-base font-semibold text-zinc-900">Payment tracking isn&apos;t set up</h2>
      <p className="mt-1.5 text-sm text-zinc-600">
        Choose the first salary week to track. After that, balances and payments show here.
      </p>
      <Link
        href="/payments"
        className="mt-5 inline-flex h-10 items-center rounded-xl bg-emerald-600 px-4 text-sm font-medium text-white outline-none transition-colors hover:bg-emerald-700 focus-visible:ring-3 focus-visible:ring-emerald-500/40 sm:h-9"
      >
        Set up payments
      </Link>
    </div>
  )
}

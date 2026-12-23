import Link from 'next/link'

/** Shown instead of either payments page while salary payments are turned off in Settings. */
export function PaymentsTurnedOff() {
  return (
    <div className="max-w-xl rounded-2xl border border-zinc-200/60 bg-white p-5 sm:p-6" data-testid="payments-turned-off">
      <h1 className="text-base font-semibold text-zinc-900">Payments are turned off</h1>
      <p className="mt-1.5 text-sm text-zinc-600">
        Saved payments are kept. Turn payments on in Settings to see them and record new ones.
      </p>
      <Link
        href="/settings"
        className="mt-5 inline-flex h-10 items-center rounded-xl bg-emerald-600 px-4 text-sm font-medium text-white outline-none transition-colors hover:bg-emerald-700 focus-visible:ring-3 focus-visible:ring-emerald-500/40 sm:h-9"
      >
        Open Settings
      </Link>
    </div>
  )
}

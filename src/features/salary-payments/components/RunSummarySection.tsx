import { Suspense, type ReactNode } from 'react'
import Link from 'next/link'
import { Plus } from '@phosphor-icons/react/dist/ssr'
import { cn } from '@/lib/utils'
import { LoadErrorBanner } from '@/features/attendance-sync/components/LoadErrorBanner'
import type { ISODate } from '@/features/attendance-sync/types/attendance-sync.types'
import { isSalaryPaymentsEnabled } from '@/features/settings/services/settings.service'
import { getWeekSettlements } from '../services/balance.service'
import { PRIMARY_BUTTON_CLASS } from './button-classes'
import { RunSummaryTable, type RunSummary } from './RunSummaryTable'

interface RunSummarySectionProps extends RunSummary {
  weekStart: ISODate
}

function Heading({ action }: { action?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm font-medium text-zinc-900">Current Payroll Summary</p>
      {action}
    </div>
  )
}

function Note({ children }: { children: ReactNode }) {
  return (
    <p className="mb-4 text-sm text-zinc-600" data-testid="run-payments-note">
      {children}
    </p>
  )
}

function PaymentsFailed(summary: RunSummary) {
  return (
    <>
      <Heading />
      <div className="mb-4">
        <LoadErrorBanner message="Couldn't load the payments for this week. The payroll figures below aren't affected." />
      </div>
      <RunSummaryTable {...summary} />
    </>
  )
}

function PaymentsLoading(summary: RunSummary) {
  return (
    <>
      <Heading action={<div className="skeleton-shimmer h-10 w-60 rounded-xl sm:h-9" />} />
      <span className="sr-only" role="status">
        Loading payments for this week
      </span>
      <RunSummaryTable {...summary} settlements="LOADING" />
    </>
  )
}

/** Reads what was paid for the week, then shows the summary for the state it is in. */
export async function RunSummaryWithPayments({ weekStart, ...summary }: RunSummarySectionProps) {
  let week
  try {
    week = await getWeekSettlements(weekStart, summary.employees.map((employee) => employee.id))
  } catch (e) {
    console.error('[RunPayments]', e)
    return <PaymentsFailed {...summary} />
  }

  if (week.state === 'TRACKED') {
    return (
      <>
        <Heading
          action={
            <Link
              href={`/payments?record=1&week=${weekStart}`}
              className={cn(
                PRIMARY_BUTTON_CLASS,
                'inline-flex items-center gap-1.5 text-sm font-medium outline-none transition-colors focus-visible:ring-3 focus-visible:ring-emerald-500/40',
              )}
            >
              <Plus size={16} weight="bold" />
              Record payments for this week
            </Link>
          }
        />
        <RunSummaryTable {...summary} settlements={week.employees} />
      </>
    )
  }

  return (
    <>
      <Heading />
      {week.state === 'BEFORE_TRACKING' && (
        <Note>This week is before the first tracked week, so it counts as paid.</Note>
      )}
      {week.state === 'NOT_SET_UP' && (
        <Note>Payment tracking isn&apos;t set up, so there are no payments to show for this week.</Note>
      )}
      <RunSummaryTable {...summary} />
    </>
  )
}

/** "Current Payroll Summary" on the run page. The payment figures stream in, so payroll never waits for them. */
export async function RunSummarySection({ weekStart, ...summary }: RunSummarySectionProps) {
  // Read first, so nothing about payments shows while they are off, not even the placeholders.
  let enabled
  try {
    enabled = await isSalaryPaymentsEnabled()
  } catch (e) {
    console.error('[RunPayments]', e)
    return <PaymentsFailed {...summary} />
  }
  if (!enabled) {
    return (
      <>
        <Heading />
        <RunSummaryTable {...summary} />
      </>
    )
  }

  // A new key per request, so Try again shows the loading state and then the result. Without it a refresh could
  // leave the old error on screen although the figures had arrived.
  return (
    <Suspense key={crypto.randomUUID()} fallback={<PaymentsLoading {...summary} />}>
      <RunSummaryWithPayments weekStart={weekStart} {...summary} />
    </Suspense>
  )
}

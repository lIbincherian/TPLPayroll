import { Suspense } from 'react'
import { AppShell } from '@/components/layout/AppShell'
import { LoadErrorBanner } from '@/features/attendance-sync/components/LoadErrorBanner'
import { PaymentsPageHeader } from '@/features/salary-payments/components/PaymentsPageHeader'
import { PaymentsSkeleton } from '@/features/salary-payments/components/PaymentsSkeletons'
import { PaymentsTurnedOff } from '@/features/salary-payments/components/PaymentsTurnedOff'
import { PaymentsView } from '@/features/salary-payments/components/PaymentsView'
import { StartWeekCard } from '@/features/salary-payments/components/StartWeekCard'
import { getPaymentsOverview } from '@/features/salary-payments/services/balance.service'
import type { EntryLink } from '@/features/salary-payments/types/salary-payments.types'
import { isSalaryPaymentsEnabled } from '@/features/settings/services/settings.service'

export const dynamic = 'force-dynamic'

export const metadata = {
  title: 'Payments — TPL Payroll',
  description: 'Record salary payments and see what is still owed.',
}

interface Props {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>
}

/** `?record=1&week=YYYY-MM-DD` opens batch entry on that week; only a tracked, approved week can be used. */
async function readEntryLink(searchParams: Props['searchParams'], weeks: string[]): Promise<EntryLink | null> {
  const { record, week } = await searchParams
  if (record !== '1') return null
  if (week === undefined) return { weekStart: null, weekUnusable: false }
  const weekStart = weeks.find((tracked) => tracked === week) ?? null
  return { weekStart, weekUnusable: weekStart === null }
}

function PaymentsLoadError() {
  return (
    <div className="space-y-6">
      <PaymentsPageHeader />
      <LoadErrorBanner message="Couldn't load payments." />
    </div>
  )
}

async function Payments({ searchParams }: Props) {
  let overview
  try {
    overview = await getPaymentsOverview()
  } catch (e) {
    console.error('[PaymentsPage]', e)
    return <PaymentsLoadError />
  }
  if (overview.trackedFrom === null) return <StartWeekCard weeks={overview.startWeekOptions} />
  const entryLink = await readEntryLink(searchParams, overview.weeks)
  return <PaymentsView overview={overview} trackedFrom={overview.trackedFrom} entryLink={entryLink} />
}

export default async function PaymentsPage({ searchParams }: Props) {
  // Read before any payment data, so none is loaded while payments are off.
  let enabled
  try {
    enabled = await isSalaryPaymentsEnabled()
  } catch (e) {
    console.error('[PaymentsPage]', e)
    return (
      <AppShell>
        <PaymentsLoadError />
      </AppShell>
    )
  }
  if (!enabled) {
    return (
      <AppShell>
        <PaymentsTurnedOff />
      </AppShell>
    )
  }

  return (
    <AppShell>
      <Suspense fallback={<PaymentsSkeleton />}>
        <Payments searchParams={searchParams} />
      </Suspense>
    </AppShell>
  )
}

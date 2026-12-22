import { Suspense } from 'react'
import { AppShell } from '@/components/layout/AppShell'
import { LoadErrorBanner } from '@/features/attendance-sync/components/LoadErrorBanner'
import { PaymentsPageHeader } from '@/features/salary-payments/components/PaymentsPageHeader'
import { PaymentsSkeleton } from '@/features/salary-payments/components/PaymentsSkeletons'
import { PaymentsView } from '@/features/salary-payments/components/PaymentsView'
import { StartWeekCard } from '@/features/salary-payments/components/StartWeekCard'
import { getPaymentsOverview } from '@/features/salary-payments/services/balance.service'

export const dynamic = 'force-dynamic'

export const metadata = {
  title: 'Payments — TPL Payroll',
  description: 'Record salary payments and see what is still owed.',
}

async function Payments() {
  let overview
  try {
    overview = await getPaymentsOverview()
  } catch (e) {
    console.error('[PaymentsPage]', e)
    return (
      <div className="space-y-6">
        <PaymentsPageHeader />
        <LoadErrorBanner message="Couldn't load payments." />
      </div>
    )
  }
  if (overview.trackedFrom === null) return <StartWeekCard weeks={overview.startWeekOptions} />
  return <PaymentsView overview={overview} trackedFrom={overview.trackedFrom} />
}

export default function PaymentsPage() {
  return (
    <AppShell>
      <Suspense fallback={<PaymentsSkeleton />}>
        <Payments />
      </Suspense>
    </AppShell>
  )
}

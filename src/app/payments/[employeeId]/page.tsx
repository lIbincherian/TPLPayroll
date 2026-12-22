import { Suspense } from 'react'
import { notFound } from 'next/navigation'
import { AppShell } from '@/components/layout/AppShell'
import { LoadErrorBanner } from '@/features/attendance-sync/components/LoadErrorBanner'
import { EmployeePaymentsHeader } from '@/features/salary-payments/components/EmployeePaymentsHeader'
import { EmployeePaymentsView } from '@/features/salary-payments/components/EmployeePaymentsView'
import { PaymentsNotSetUp } from '@/features/salary-payments/components/PaymentsNotSetUp'
import { PaymentsTurnedOff } from '@/features/salary-payments/components/PaymentsTurnedOff'
import { EmployeePaymentsSkeleton } from '@/features/salary-payments/components/PaymentsSkeletons'
import { getEmployeePayments, getPaymentEmployee } from '@/features/salary-payments/services/balance.service'
import { isSalaryPaymentsEnabled } from '@/features/settings/services/settings.service'

export const dynamic = 'force-dynamic'

export const metadata = {
  title: 'Employee payments — TPL Payroll',
}

interface Props {
  params: Promise<{ employeeId: string }>
}

async function EmployeePaymentsContent({ employeeId }: { employeeId: string }) {
  let data
  try {
    data = await getEmployeePayments(employeeId)
  } catch (e) {
    console.error('[EmployeePaymentsPage]', e)
    return <LoadErrorBanner message="Couldn't load this employee's payments." />
  }
  if (data === null) return <PaymentsNotSetUp />
  return <EmployeePaymentsView employeeId={employeeId} data={data} />
}

export default async function EmployeePaymentsPage({ params }: Props) {
  const { employeeId } = await params

  let enabled
  let employee
  try {
    // Read before any employee data, so none is loaded while payments are off.
    enabled = await isSalaryPaymentsEnabled()
    employee = enabled ? await getPaymentEmployee(employeeId) : null
  } catch (e) {
    console.error('[EmployeePaymentsPage]', e)
    return (
      <AppShell>
        <LoadErrorBanner message="Couldn't load this employee's payments." />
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
  // Outside the Suspense boundary, so an unknown id is a real 404.
  if (!employee) notFound()

  return (
    <AppShell>
      <EmployeePaymentsHeader employee={employee} />
      <Suspense fallback={<EmployeePaymentsSkeleton />}>
        <EmployeePaymentsContent employeeId={employeeId} />
      </Suspense>
    </AppShell>
  )
}

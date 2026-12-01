import { notFound } from 'next/navigation'
import { AppShell } from '@/components/layout/AppShell'
import { EmployeeForm } from '@/features/employee-management/components/EmployeeForm'
import { getEmployeeById, getEmployeeWageHistory } from '@/features/employee-management/services/employee.service'
import { getDefaultWageChangeDate } from '@/features/employee-management/services/wage-effective-from.service'
import { buildEditReturnContext } from '@/features/employee-management/lib/return-context'
import { EmployeeServiceError } from '@/features/employee-management/types/employee.types'
import { getEmployeeSheetSyncState } from '@/features/settings/services/settings.service'

export const dynamic = 'force-dynamic'


interface EditEmployeePageProps {
  params: Promise<{ id: string }>
  // The attendance employee check sends returnTo so the form can send people back.
  searchParams: Promise<{ returnTo?: string }>
}

export async function generateMetadata({ params }: EditEmployeePageProps) {
  const { id } = await params
  try {
    const employee = await getEmployeeById(id)
    return {
      title: `Edit ${employee.employeeName} — TPL Payroll`,
    }
  } catch {
    return { title: 'Edit Employee — TPL Payroll' }
  }
}

export default async function EditEmployeePage({ params, searchParams }: EditEmployeePageProps) {
  const { id } = await params
  const { returnTo } = await searchParams

  let employee
  let wageHistory

  try {
    ;[employee, wageHistory] = await Promise.all([
      getEmployeeById(id),
      getEmployeeWageHistory(id),
    ])
  } catch (e) {
    if (e instanceof EmployeeServiceError && e.code === 'EMPLOYEE_NOT_FOUND') {
      notFound()
    }
    throw e
  }

  const currentWage = wageHistory[0]
  const defaultWageEffectiveFrom = await getDefaultWageChangeDate(currentWage?.effectiveFrom ?? null)
  const { enabled: sheetManaged } = await getEmployeeSheetSyncState()

  return (
    <AppShell>
      <EmployeeForm
        mode="edit"
        employee={employee}
        currentSalary={currentWage?.weeklySalary}
        currentHourlyRate={currentWage?.hourlyRate}
        defaultWageEffectiveFrom={defaultWageEffectiveFrom}
        returnContext={buildEditReturnContext({ returnTo })}
        sheetManaged={sheetManaged}
      />
    </AppShell>
  )
}

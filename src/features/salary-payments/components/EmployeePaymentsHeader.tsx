import Link from 'next/link'
import { ArrowLeft } from '@phosphor-icons/react/dist/ssr'
import { StatusBadge } from '@/features/employee-management/components/StatusBadge'
import type { PaymentEmployee } from '../types/salary-payments.types'

const LINK_CLASS =
  'rounded text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-emerald-500/50'

export function EmployeePaymentsHeader({ employee }: { employee: PaymentEmployee }) {
  return (
    <div className="mb-6">
      <Link
        href="/payments"
        className={`${LINK_CLASS} mb-4 inline-flex items-center gap-1.5 text-zinc-500 hover:text-zinc-900`}
      >
        <ArrowLeft size={16} />
        Back to payments
      </Link>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="min-w-0 break-words text-2xl font-semibold tracking-tight text-zinc-900 md:text-3xl">
          {employee.name}
        </h1>
        <StatusBadge status={employee.status} />
      </div>
      <p className="mt-1 flex flex-wrap items-center gap-x-3 text-sm text-zinc-500">
        <span className="font-mono text-xs">{employee.employeeCode}</span>
        <Link href={`/employees/${employee.id}`} className={`${LINK_CLASS} font-medium text-emerald-700 hover:underline`}>
          Employee profile
        </Link>
      </p>
    </div>
  )
}

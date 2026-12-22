import Link from 'next/link'
import { formatDate, plural } from '@/features/attendance-sync/lib/format'
import { StatusBadge } from '@/features/employee-management/components/StatusBadge'
import { formatPaise } from '../lib/format'
import type { PaymentListEmployee } from '../types/salary-payments.types'

const HEAD_CLASS = 'px-3 py-3 text-xs font-medium uppercase tracking-wider text-zinc-500 sm:px-4'

function Balance({ employee }: { employee: PaymentListEmployee }) {
  if (employee.paidAheadPaise > 0) {
    return (
      <>
        <span className="font-mono text-sm tabular-nums text-sky-700">{formatPaise(employee.paidAheadPaise)}</span>
        <span className="block text-xs text-sky-700">Paid ahead</span>
      </>
    )
  }
  return (
    <>
      <span className="font-mono text-sm tabular-nums text-zinc-900">{formatPaise(employee.outstandingPaise)}</span>
      {employee.outstandingPaise === 0 && <span className="block text-xs text-zinc-500">Nothing owed</span>}
    </>
  )
}

/** One row per employee. On a phone the last two columns fold under the name. */
export function PaymentsTable({ employees }: { employees: PaymentListEmployee[] }) {
  return (
    <table className="w-full divide-y divide-zinc-100 text-sm" data-testid="payments-table">
      <thead>
        <tr className="bg-zinc-50/50">
          <th scope="col" className={`${HEAD_CLASS} text-left`}>
            Employee
          </th>
          <th scope="col" className={`${HEAD_CLASS} text-right`}>
            Balance
          </th>
          <th scope="col" className={`${HEAD_CLASS} hidden text-right sm:table-cell`}>
            Unpaid weeks
          </th>
          <th scope="col" className={`${HEAD_CLASS} hidden text-right sm:table-cell`}>
            Last payment
          </th>
        </tr>
      </thead>
      <tbody className="divide-y divide-zinc-100">
        {employees.map((employee) => (
          <tr
            key={employee.id}
            data-testid={`payment-row-${employee.employeeCode}`}
            className="relative transition-colors duration-150 focus-within:bg-zinc-100/60 hover:bg-zinc-100/60"
          >
            <td className="px-3 py-3 sm:px-4">
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                {/* The link covers the row, so the whole row is the target. */}
                <Link
                  href={`/payments/${employee.id}`}
                  className="rounded text-sm font-medium text-zinc-900 outline-none after:absolute after:inset-0 focus-visible:ring-2 focus-visible:ring-emerald-500/50"
                >
                  {employee.name}
                </Link>
                {employee.status !== 'ACTIVE' && <StatusBadge status={employee.status} />}
              </span>
              <span className="block break-all font-mono text-xs text-zinc-500">{employee.employeeCode}</span>
              <span className="mt-1 block text-xs text-zinc-500 sm:hidden">
                {plural(employee.unpaidWeeks, 'unpaid week')}
                {' · '}
                {employee.lastPaymentDate ? `last paid ${formatDate(employee.lastPaymentDate)}` : 'no payments'}
              </span>
            </td>
            <td className="px-3 py-3 text-right align-top sm:px-4" data-testid="row-balance">
              <Balance employee={employee} />
            </td>
            <td className="hidden px-4 py-3 text-right align-top font-mono text-sm tabular-nums text-zinc-600 sm:table-cell">
              {employee.unpaidWeeks}
            </td>
            <td className="hidden whitespace-nowrap px-4 py-3 text-right align-top text-sm text-zinc-600 sm:table-cell">
              {employee.lastPaymentDate ? formatDate(employee.lastPaymentDate) : 'None'}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { formatNetPay } from '@/features/payroll-generation/lib/format-net-pay'
import { formatPaise } from '../lib/format'
import type { WeekSettlement } from '../types/salary-payments.types'
import { WeekPaymentStatusLabel } from './WeekPaymentStatusLabel'

export interface RunSummaryEmployee {
  /** The employee's database id. */
  id: string
  employeeCode: string
  name: string
  gPay: string | null
  bankAccount: string | null
  netPayable: number
}

export interface RunSummary {
  employees: RunSummaryEmployee[]
  totalNetPayable: number
}

interface RunSummaryTableProps extends RunSummary {
  /** Payment figures by employee id, or LOADING for their placeholders. Without it there are no payment columns. */
  settlements?: Record<string, WeekSettlement> | 'LOADING'
}

const HEAD_CLASS = 'pb-2 pr-4 text-left text-xs font-medium uppercase tracking-wider text-zinc-400'
/** Payment columns need a wide screen; below it these cells fold under the employee's name. */
const WIDE_CLASS = 'hidden xl:table-cell'
const FOLDED_CLASS =
  'mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 font-sans text-xs normal-case tracking-normal text-zinc-600 xl:hidden'

function Placeholder({ className }: { className: string }) {
  return <span className={cn('skeleton-shimmer block h-4 rounded', className)} />
}

/** Paid and balance under a name or under Totals, where their columns are folded. */
function FoldedAmounts({ paidPaise, balancePaise }: { paidPaise: number; balancePaise: number }) {
  return (
    <>
      <span className="whitespace-nowrap">
        Paid <span className="font-mono text-zinc-900">{formatPaise(paidPaise)}</span>
      </span>
      <span className="whitespace-nowrap">
        Balance <span className="font-mono font-semibold text-zinc-900">{formatPaise(balancePaise)}</span>
      </span>
    </>
  )
}

interface PaymentCellsProps {
  paid: ReactNode
  balance: ReactNode
  status?: ReactNode
  className?: string
}

function PaymentCells({ paid, balance, status, className }: PaymentCellsProps) {
  return (
    <>
      <td className={cn(WIDE_CLASS, 'py-2 pr-4 text-right', className)} data-testid="run-paid">{paid}</td>
      <td className={cn(WIDE_CLASS, 'py-2 pr-4 text-right', className)} data-testid="run-balance">{balance}</td>
      <td className={cn(WIDE_CLASS, 'py-2 font-sans')} data-testid="run-status">{status}</td>
    </>
  )
}

const AMOUNT_PLACEHOLDER = <Placeholder className="ml-auto w-14" />

/** The payroll of one run per employee, with what was paid for the week when it is known. */
export function RunSummaryTable({ employees, totalNetPayable, settlements }: RunSummaryTableProps) {
  const loading = settlements === 'LOADING'
  const byEmployee = loading ? undefined : settlements
  const wide = settlements && WIDE_CLASS

  const totals = { paidPaise: 0, balancePaise: 0 }
  if (byEmployee) {
    for (const { id } of employees) {
      totals.paidPaise += byEmployee[id].paidPaise
      totals.balancePaise += byEmployee[id].balancePaise
    }
  }

  return (
    <div className="overflow-x-auto" aria-busy={loading || undefined}>
      <table className="w-full text-xs font-mono tabular-nums" data-testid="run-summary">
        <thead>
          <tr className="border-b border-zinc-200">
            <th className={HEAD_CLASS}>ID</th>
            <th className={HEAD_CLASS}>Employee</th>
            <th className={cn(HEAD_CLASS, wide)}>GPay</th>
            <th className={cn(HEAD_CLASS, wide)}>Bank</th>
            <th className={cn(HEAD_CLASS, 'text-right', settlements && 'pr-0 xl:pr-4')}>Net Pay</th>
            {settlements && (
              <>
                <th className={cn(HEAD_CLASS, WIDE_CLASS, 'text-right')}>Paid</th>
                <th className={cn(HEAD_CLASS, WIDE_CLASS, 'text-right')}>Balance</th>
                <th className={cn(HEAD_CLASS, WIDE_CLASS)}>Status</th>
              </>
            )}
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-100">
          {employees.map((employee) => {
            const settlement = byEmployee?.[employee.id]
            return (
              <tr
                key={employee.id}
                className={cn('hover:bg-zinc-50/50', settlements && 'align-top xl:align-middle')}
                data-testid={`run-row-${employee.employeeCode}`}
              >
                <td className={cn('py-2 pr-4 text-zinc-700', settlements && 'xl:whitespace-nowrap')}>{employee.employeeCode}</td>
                <td className="py-2 pr-4 font-sans text-zinc-900">
                  {employee.name}
                  {settlements && (
                    <span className="mt-0.5 block break-words text-zinc-500 xl:hidden">
                      GPay <span className="break-all font-mono">{employee.gPay ?? '—'}</span>
                      <br />
                      Bank <span className="break-all font-mono">{employee.bankAccount ?? '—'}</span>
                    </span>
                  )}
                  {loading && (
                    <span className={FOLDED_CLASS}>
                      <Placeholder className="w-32" />
                    </span>
                  )}
                  {settlement && (
                    <span className={FOLDED_CLASS} data-testid="run-payment-folded">
                      <FoldedAmounts {...settlement} />
                      <WeekPaymentStatusLabel status={settlement.status} />
                    </span>
                  )}
                </td>
                <td className={cn('py-2 pr-4 text-zinc-500', wide)}>{employee.gPay ?? '—'}</td>
                <td className={cn('py-2 pr-4 text-zinc-500', wide)}>{employee.bankAccount ?? '—'}</td>
                <td className={cn('py-2 text-right font-semibold text-zinc-900', settlements && 'xl:pr-4')}>
                  ₹{formatNetPay(employee.netPayable)}
                </td>
                {loading && (
                  <PaymentCells
                    paid={AMOUNT_PLACEHOLDER}
                    balance={AMOUNT_PLACEHOLDER}
                    status={<Placeholder className="w-20" />}
                  />
                )}
                {settlement && (
                  <PaymentCells
                    paid={formatPaise(settlement.paidPaise)}
                    balance={formatPaise(settlement.balancePaise)}
                    status={<WeekPaymentStatusLabel status={settlement.status} />}
                    className="text-zinc-900"
                  />
                )}
              </tr>
            )
          })}
        </tbody>
        <tfoot>
          <tr
            className={cn('border-t border-zinc-200', settlements && 'align-top xl:align-middle')}
            data-testid="run-totals"
          >
            <td
              colSpan={settlements ? 2 : 4}
              className="py-2 pr-4 text-xs font-medium uppercase tracking-wider text-zinc-400"
            >
              Totals
              {byEmployee && (
                <span className={FOLDED_CLASS}>
                  <FoldedAmounts {...totals} />
                </span>
              )}
            </td>
            {settlements && <td colSpan={2} className={WIDE_CLASS} />}
            <td className={cn('py-2 text-right font-bold text-zinc-900', settlements && 'xl:pr-4')}>
              ₹{formatNetPay(totalNetPayable)}
            </td>
            {loading && <PaymentCells paid={AMOUNT_PLACEHOLDER} balance={AMOUNT_PLACEHOLDER} />}
            {byEmployee && (
              <PaymentCells
                paid={formatPaise(totals.paidPaise)}
                balance={formatPaise(totals.balancePaise)}
                className="font-bold text-zinc-900"
              />
            )}
          </tr>
        </tfoot>
      </table>
    </div>
  )
}

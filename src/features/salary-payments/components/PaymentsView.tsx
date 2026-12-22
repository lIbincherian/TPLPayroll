'use client'

import { useState } from 'react'
import { HandCoins, MagnifyingGlass, Plus } from '@phosphor-icons/react'
import { Button } from '@/components/ui/button'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import type { ISODate } from '@/features/attendance-sync/types/attendance-sync.types'
import { weekLabel } from '../lib/format'
import { filterEmployees, type PaymentListFilter } from '../lib/payment-list'
import type { PaymentsOverview } from '../types/salary-payments.types'
import { BatchEntry } from './BatchEntry'
import { ChangeStartWeekDialog } from './ChangeStartWeekDialog'
import { CONTROL_CLASS, PRIMARY_BUTTON_CLASS } from './fields'
import { PaymentsPageHeader } from './PaymentsPageHeader'
import { PaymentsTable } from './PaymentsTable'
import { PaymentsTotals } from './PaymentsTotals'

const FILTERS: Array<{ value: PaymentListFilter; label: string }> = [
  { value: 'OWING', label: 'Owing' },
  { value: 'PAID_AHEAD', label: 'Paid ahead' },
  { value: 'ALL', label: 'All' },
]

const EMPTY_TEXT: Record<PaymentListFilter, { title: string; hint: string }> = {
  OWING: { title: 'Nobody is owed anything', hint: 'Approve a payroll week and its unpaid salaries show up here.' },
  PAID_AHEAD: { title: 'Nobody is paid ahead', hint: 'Money paid above what is owed shows up here.' },
  ALL: { title: 'No employees yet', hint: 'Active employees show up here once they are added.' },
}

function EmptyList({ filter, search }: { filter: PaymentListFilter; search: string }) {
  const searching = search.trim() !== ''
  const { title, hint } = EMPTY_TEXT[filter]
  return (
    <div className="flex flex-col items-center px-4 py-16 text-center" data-testid="payments-empty">
      <HandCoins size={40} className="text-zinc-300" />
      <p className="mt-3 text-sm font-medium text-zinc-700">{searching ? `Nobody here matches “${search.trim()}”` : title}</p>
      <p className="mt-1 text-sm text-zinc-500">{searching ? 'Try another name or ID, or the All filter.' : hint}</p>
    </div>
  )
}

interface PaymentsViewProps {
  overview: PaymentsOverview
  trackedFrom: ISODate
}

/** /payments after set-up: totals, the employee list, and the batch entry that opens in its place. */
export function PaymentsView({ overview, trackedFrom }: PaymentsViewProps) {
  const [filter, setFilter] = useState<PaymentListFilter>('OWING')
  const [search, setSearch] = useState('')
  const [recording, setRecording] = useState(false)
  const [changingStart, setChangingStart] = useState(false)

  if (recording) {
    return <BatchEntry overview={overview} trackedFrom={trackedFrom} onClose={() => setRecording(false)} />
  }

  const shown = filterEmployees(overview.employees, filter, search)

  return (
    <div className="space-y-6" data-testid="payments-view">
      <PaymentsPageHeader
        description={
          <>
            Tracked from {weekLabel(trackedFrom)}. Earlier weeks count as paid.{' '}
            <button
              type="button"
              onClick={() => setChangingStart(true)}
              className="rounded font-medium text-emerald-700 underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-emerald-500/50"
            >
              Change start week
            </button>
          </>
        }
        actions={
          <Button className={PRIMARY_BUTTON_CLASS} onClick={() => setRecording(true)}>
            <Plus size={16} weight="bold" />
            Record payments
          </Button>
        }
      />

      <PaymentsTotals totals={overview.totals} />

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <MagnifyingGlass
            size={16}
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500"
          />
          <input
            type="search"
            aria-label="Search by name or employee ID"
            placeholder="Search name or ID"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className={`${CONTROL_CLASS} pl-9`}
          />
        </div>
        <ToggleGroup<PaymentListFilter> value={filter} onValueChange={setFilter} aria-label="Show employees">
          {FILTERS.map(({ value, label }) => (
            <ToggleGroupItem key={value} value={value} className="py-2 sm:py-1.5">
              {label}
              <span className="font-mono tabular-nums">{filterEmployees(overview.employees, value, '').length}</span>
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>

      {shown.length > 0 ? <PaymentsTable employees={shown} /> : <EmptyList filter={filter} search={search} />}

      {changingStart && (
        <ChangeStartWeekDialog
          trackedFrom={trackedFrom}
          weeks={overview.startWeekOptions}
          hasActivePayments={overview.hasActivePayments}
          onClose={() => setChangingStart(false)}
        />
      )}
    </div>
  )
}

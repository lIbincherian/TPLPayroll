'use client'

import { Rows, SquaresFour } from '@phosphor-icons/react'
import type { EmployeeView } from '../lib/employee-grid'

const OPTIONS: { value: EmployeeView; label: string; Icon: typeof Rows }[] = [
  { value: 'list', label: 'List', Icon: Rows },
  { value: 'tiles', label: 'Tiles', Icon: SquaresFour },
]

/** List or tile view for the Employees screen. */
export function EmployeeViewSwitch({ view, onChange }: { view: EmployeeView; onChange: (view: EmployeeView) => void }) {
  return (
    <div role="group" aria-label="View" className="inline-flex rounded-xl border border-zinc-200 p-0.5" data-testid="employee-view-switch">
      {OPTIONS.map(({ value, label, Icon }) => {
        const active = view === value
        return (
          <button
            key={value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(value)}
            className={`inline-flex items-center gap-1.5 rounded-[10px] px-3 py-1.5 text-sm font-medium transition-colors duration-150 ${
              active ? 'bg-zinc-900 text-white' : 'text-zinc-600 hover:bg-zinc-50'
            }`}
          >
            <Icon size={15} weight={active ? 'bold' : 'regular'} />
            {label}
          </button>
        )
      })}
    </div>
  )
}

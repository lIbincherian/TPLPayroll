'use client'

import type { CSSProperties } from 'react'
import { useRouter } from 'next/navigation'
import { ImageSquare, WhatsappLogo } from '@phosphor-icons/react'
import { StatusBadge } from './StatusBadge'
import { httpsLink, initials, whatsappLink } from '../lib/employee-grid'
import type { EmployeeGridRow } from '../types/employee.types'

interface EmployeeTileViewProps {
  rows: EmployeeGridRow[]
  selectedIds: ReadonlySet<string>
  onToggle: (id: string) => void
}

/** One card per employee, linking to the profile. */
export function EmployeeTileView({ rows, selectedIds, onToggle }: EmployeeTileViewProps) {
  const router = useRouter()

  return (
    <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" data-testid="employee-tiles">
      {rows.map((emp, index) => {
        const selected = selectedIds.has(emp.id)
        const photo = httpsLink(emp.photoUrl)
        const whatsapp = whatsappLink(emp.whatsappNumber)
        const open = () => router.push(`/employees/${emp.id}`)
        return (
          <li
            key={emp.id}
            role="link"
            tabIndex={0}
            aria-label={`${emp.employeeName}, ${emp.employeeId}`}
            onClick={open}
            onKeyDown={(e) => {
              if (e.key === 'Enter') open()
            }}
            style={{ '--index': Math.min(index, 5) } as CSSProperties}
            className={`card-reveal relative cursor-pointer rounded-2xl border p-4 transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 ${
              selected ? 'border-emerald-300 bg-emerald-50/40' : 'border-zinc-200 bg-white hover:border-zinc-300'
            }`}
            data-testid="employee-tile"
          >
            <input
              type="checkbox"
              checked={selected}
              onChange={() => onToggle(emp.id)}
              onClick={(e) => e.stopPropagation()}
              className="absolute right-3 top-3 h-4 w-4 cursor-pointer rounded border-zinc-300 text-emerald-600 focus:ring-emerald-500/20"
              aria-label={`Select ${emp.employeeName}`}
              data-employee-id={emp.employeeId}
            />
            <div className="flex items-start gap-3 pr-6">
              <div
                aria-hidden="true"
                className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-zinc-100 text-sm font-semibold text-zinc-600"
              >
                {initials(emp.employeeName)}
              </div>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-zinc-900">{emp.employeeName}</p>
                <p className="font-mono text-xs text-zinc-500">{emp.employeeId}</p>
                <p className="mt-1 truncate text-sm text-zinc-600">{emp.designation}</p>
                <p className="truncate text-sm text-zinc-500">{emp.site ?? 'No site'}</p>
              </div>
            </div>
            <div className="mt-3 flex items-center justify-between gap-2">
              <StatusBadge status={emp.status} />
              <div className="flex items-center gap-1">
                {photo && (
                  <a
                    href={photo}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => e.stopPropagation()}
                    className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900"
                    aria-label={`Photo of ${emp.employeeName}`}
                  >
                    <ImageSquare size={16} />
                  </a>
                )}
                {whatsapp ? (
                  <a
                    href={whatsapp}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => e.stopPropagation()}
                    className="inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-xs text-emerald-700 hover:bg-emerald-50"
                    aria-label={`WhatsApp ${emp.employeeName}`}
                  >
                    <WhatsappLogo size={16} />
                    {emp.whatsappNumber}
                  </a>
                ) : (
                  <span className="text-xs text-zinc-400">{emp.whatsappNumber || 'No WhatsApp'}</span>
                )}
              </div>
            </div>
          </li>
        )
      })}
    </ul>
  )
}

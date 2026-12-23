'use client'

import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { CaretDown, CaretUp } from '@phosphor-icons/react'
import { StatusBadge } from './StatusBadge'
import { cellText, type ColumnFilters, type GridColumn, type GridColumnKey, type SortOrder } from '../lib/employee-grid'
import type { EmployeeGridRow } from '../types/employee.types'

const CHECKBOX_WIDTH = 48

interface EmployeeGridViewProps {
  columns: GridColumn[]
  rows: EmployeeGridRow[]
  loading: boolean
  skeletonRows: number
  sortKey: GridColumnKey
  sortOrder: SortOrder
  onSort: (key: GridColumnKey) => void
  filters: ColumnFilters
  onFilter: (key: GridColumnKey, text: string) => void
  selectedIds: ReadonlySet<string>
  onToggle: (id: string) => void
  onToggleAll: () => void
  /** Shown in the body when there are no rows. */
  empty: ReactNode
}

/** Left offsets of the pinned columns: the checkbox, then Sr., Employee ID and Employee Name. */
function stickyOffsets(columns: GridColumn[]): Map<GridColumnKey, number> {
  const offsets = new Map<GridColumnKey, number>()
  let left = CHECKBOX_WIDTH
  for (const column of columns) {
    if (!column.sticky) continue
    offsets.set(column.key, left)
    left += column.width
  }
  return offsets
}

/** The spreadsheet-style list: pinned Sr., Employee ID and Employee Name, the rest scroll sideways. */
export function EmployeeGridView({
  columns,
  rows,
  loading,
  skeletonRows,
  sortKey,
  sortOrder,
  onSort,
  filters,
  onFilter,
  selectedIds,
  onToggle,
  onToggleAll,
  empty,
}: EmployeeGridViewProps) {
  const router = useRouter()
  const headerCheckboxRef = useRef<HTMLInputElement>(null)
  const offsets = stickyOffsets(columns)
  const lastSticky = columns.filter((c) => c.sticky).at(-1)?.key

  const selectedOnPage = rows.filter((r) => selectedIds.has(r.id)).length
  const allSelected = rows.length > 0 && selectedOnPage === rows.length

  useEffect(() => {
    if (headerCheckboxRef.current) headerCheckboxRef.current.indeterminate = selectedOnPage > 0 && !allSelected
  }, [selectedOnPage, allSelected])

  const pin = (column: GridColumn | 'checkbox', background: string): { className: string; style: CSSProperties } => {
    if (column === 'checkbox') {
      return { className: `sticky left-0 z-[2] ${background}`, style: { width: CHECKBOX_WIDTH, minWidth: CHECKBOX_WIDTH } }
    }
    const left = offsets.get(column.key)
    const size = { width: column.width, minWidth: column.width }
    if (left === undefined) return { className: '', style: size }
    const edge = column.key === lastSticky ? 'shadow-[inset_-1px_0_0_var(--color-zinc-200)]' : ''
    return { className: `sticky z-[2] ${background} ${edge}`, style: { ...size, left } }
  }

  return (
    <div className="overflow-x-auto rounded-xl border border-zinc-200" data-testid="employee-grid">
      <table className="min-w-max border-separate border-spacing-0 text-sm">
        <thead>
          <tr>
            {(() => {
              const p = pin('checkbox', 'bg-zinc-50')
              return (
                <th className={`border-b border-zinc-200 px-4 py-3 text-center ${p.className}`} style={p.style}>
                  <input
                    ref={headerCheckboxRef}
                    type="checkbox"
                    checked={allSelected}
                    onChange={onToggleAll}
                    disabled={rows.length === 0}
                    className="h-4 w-4 cursor-pointer rounded border-zinc-300 text-emerald-600 focus:ring-emerald-500/20 disabled:cursor-not-allowed disabled:opacity-40"
                    aria-label="Select all employees on this page"
                    id="bulk-select-all"
                  />
                </th>
              )
            })()}
            {columns.map((column) => {
              const p = pin(column, 'bg-zinc-50')
              const active = sortKey === column.key
              return (
                <th
                  key={column.key}
                  scope="col"
                  aria-sort={active ? (sortOrder === 'asc' ? 'ascending' : 'descending') : 'none'}
                  className={`border-b border-zinc-200 bg-zinc-50 px-3 py-2.5 text-left align-bottom ${p.className}`}
                  style={p.style}
                >
                  <button
                    type="button"
                    onClick={() => onSort(column.key)}
                    className={`inline-flex items-center gap-1 whitespace-nowrap text-xs font-medium transition-colors ${
                      active ? 'text-zinc-800' : 'text-zinc-500 hover:text-zinc-700'
                    }`}
                  >
                    {column.header}
                    {active &&
                      (sortOrder === 'asc' ? (
                        <CaretUp size={12} className="text-emerald-600" aria-hidden="true" />
                      ) : (
                        <CaretDown size={12} className="text-emerald-600" aria-hidden="true" />
                      ))}
                  </button>
                </th>
              )
            })}
          </tr>
          <tr>
            {(() => {
              const p = pin('checkbox', 'bg-white')
              return <th className={`border-b border-zinc-200 ${p.className}`} style={p.style} aria-hidden="true" />
            })()}
            {columns.map((column) => {
              const p = pin(column, 'bg-white')
              return (
                <th key={column.key} className={`border-b border-zinc-200 bg-white px-2 py-1.5 ${p.className}`} style={p.style}>
                  <input
                    type="search"
                    value={filters[column.key] ?? ''}
                    onChange={(e) => onFilter(column.key, e.target.value)}
                    placeholder="Filter"
                    aria-label={`Filter ${column.header}`}
                    className="w-full rounded-lg border border-zinc-200/70 bg-zinc-50 px-2 py-1 text-xs font-normal text-zinc-800 placeholder:text-zinc-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                  />
                </th>
              )
            })}
          </tr>
        </thead>
        <tbody>
          {loading ? (
            Array.from({ length: skeletonRows }).map((_, i) => (
              <tr key={i}>
                <td className="border-b border-zinc-100 px-4 py-3">
                  <div className="mx-auto h-4 w-4 rounded skeleton-shimmer" />
                </td>
                {columns.map((column) => (
                  <td key={column.key} className="border-b border-zinc-100 px-3 py-3">
                    <div className="h-3 rounded skeleton-shimmer" style={{ width: Math.min(column.width - 32, 140) }} />
                  </td>
                ))}
              </tr>
            ))
          ) : rows.length === 0 ? (
            <tr>
              <td colSpan={columns.length + 1} className="px-4 py-16 text-center">
                {empty}
              </td>
            </tr>
          ) : (
            rows.map((emp) => {
              const selected = selectedIds.has(emp.id)
              const background = selected ? 'bg-emerald-50' : 'bg-white group-hover:bg-zinc-50'
              const box = pin('checkbox', background)
              return (
                <tr
                  key={emp.id}
                  onClick={() => router.push(`/employees/${emp.id}`)}
                  className="group cursor-pointer"
                  data-testid="employee-row"
                >
                  <td className={`border-b border-zinc-100 px-4 py-2.5 text-center ${box.className}`} style={box.style}>
                    <input
                      type="checkbox"
                      checked={selected}
                      onChange={() => onToggle(emp.id)}
                      onClick={(e) => e.stopPropagation()}
                      className="h-4 w-4 cursor-pointer rounded border-zinc-300 text-emerald-600 focus:ring-emerald-500/20"
                      aria-label={`Select ${emp.employeeName}`}
                      data-employee-id={emp.employeeId}
                    />
                  </td>
                  {columns.map((column) => {
                    const p = pin(column, background)
                    const text = cellText(emp, column)
                    return (
                      <td
                        key={column.key}
                        className={`border-b border-zinc-100 px-3 py-2.5 ${p.className || background} ${
                          column.kind === 'money' ? 'text-right tabular-nums' : ''
                        }`}
                        style={p.style}
                      >
                        {column.kind === 'status' ? (
                          <StatusBadge status={emp.status} />
                        ) : text === '' ? (
                          <span className="text-zinc-300">—</span>
                        ) : (
                          <span
                            title={text}
                            className={`block truncate ${
                              column.key === 'employeeName'
                                ? 'font-medium text-zinc-900'
                                : column.kind === 'code'
                                  ? 'font-mono text-xs text-zinc-600'
                                  : 'text-zinc-700'
                            }`}
                          >
                            {text}
                          </span>
                        )}
                      </td>
                    )
                  })}
                </tr>
              )
            })
          )}
        </tbody>
      </table>
    </div>
  )
}

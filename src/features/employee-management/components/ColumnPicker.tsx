'use client'

import { useEffect, useRef, useState } from 'react'
import { Columns } from '@phosphor-icons/react'
import { DEFAULT_COLUMN_KEYS, PICKABLE_COLUMNS, STICKY_COLUMNS, type GridColumnKey } from '../lib/employee-grid'

interface ColumnPickerProps {
  picked: readonly GridColumnKey[]
  onChange: (picked: GridColumnKey[]) => void
}

/** Shows or hides the list view's columns. Sr., Employee ID and Employee Name are always shown. */
export function ColumnPicker({ picked, onChange }: ColumnPickerProps) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    function onPointerDown(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const pickedSet = new Set(picked)
  const toggle = (key: GridColumnKey) => {
    const next = new Set(pickedSet)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    // Keep the sheet's order.
    onChange(PICKABLE_COLUMNS.filter((c) => next.has(c.key)).map((c) => c.key))
  }

  return (
    <div className="relative" ref={rootRef}>
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="true"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-2 text-sm font-medium text-zinc-700 px-3.5 py-2 rounded-xl border border-zinc-200 hover:bg-zinc-50 transition-colors duration-200"
        data-testid="column-picker-button"
      >
        <Columns size={15} />
        Columns
        <span className="text-xs text-zinc-400">{STICKY_COLUMNS.length + picked.length}</span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Choose columns"
          className="absolute right-0 z-30 mt-2 w-72 rounded-xl border border-zinc-200 bg-white p-3 shadow-lg"
          data-testid="column-picker"
        >
          <div className="mb-2 flex items-center justify-between">
            <p className="text-xs font-medium uppercase tracking-wider text-zinc-500">Columns</p>
            <button
              type="button"
              onClick={() => onChange([...DEFAULT_COLUMN_KEYS])}
              className="text-xs font-medium text-emerald-700 hover:text-emerald-800"
            >
              Reset to default
            </button>
          </div>
          <ul className="max-h-80 space-y-0.5 overflow-y-auto">
            {STICKY_COLUMNS.map((c) => (
              <li key={c.key}>
                <label className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm text-zinc-400">
                  <input type="checkbox" checked disabled className="h-4 w-4 rounded border-zinc-300" />
                  {c.header}
                  <span className="ml-auto text-xs">Always shown</span>
                </label>
              </li>
            ))}
            {PICKABLE_COLUMNS.map((c) => (
              <li key={c.key}>
                <label className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm text-zinc-700 hover:bg-zinc-50">
                  <input
                    type="checkbox"
                    checked={pickedSet.has(c.key)}
                    onChange={() => toggle(c.key)}
                    className="h-4 w-4 rounded border-zinc-300 text-emerald-600 focus:ring-emerald-500/20"
                  />
                  {c.header}
                </label>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

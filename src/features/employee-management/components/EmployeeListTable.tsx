'use client'

import { useState, useCallback, useEffect, useMemo, useRef } from 'react'
import { useRouter } from 'next/navigation'
import {
  MagnifyingGlass,
  UsersThree,
  WarningCircle,
  Plus,
  CaretLeft,
  CaretRight,
  DownloadSimple,
  SpinnerGap,
  Lock,
  X,
} from '@phosphor-icons/react'
import { computePageRange } from '../utils/computePageRange'
import { BulkActionToolbar } from './BulkActionToolbar'
import { BulkStatusDialog } from './BulkStatusDialog'
import { BulkInactiveDialog } from './BulkInactiveDialog'
import { BulkRateDialog } from './BulkRateDialog'
import { ColumnPicker } from './ColumnPicker'
import { EmployeeGridView } from './EmployeeGridView'
import { EmployeeTileView } from './EmployeeTileView'
import { EmployeeViewSwitch } from './EmployeeViewSwitch'
import { SheetSyncButton } from '@/features/employee-sheet-sync/components/SheetSyncButton'
import { SheetSyncStatus } from '@/features/employee-sheet-sync/components/SheetSyncStatus'
import type { LastSheetSync } from '@/features/employee-sheet-sync/types/employee-sheet-sync.types'
import {
  getEmployeeGridAction,
  getDistinctDesignationsAction,
  getDistinctSitesAction,
} from '@/features/employee-management/actions/employee.actions'
import type { EmployeeGridRow, EmployeeStatus } from '@/features/employee-management/types/employee.types'
import {
  DEFAULT_COLUMN_KEYS,
  DEFAULT_PAGE_SIZE,
  GRID_COLUMNS,
  PAGE_SIZE_OPTIONS,
  filterRows,
  loadColumns,
  loadPageSize,
  loadView,
  saveColumns,
  savePageSize,
  saveView,
  sortRows,
  visibleColumns,
  type ColumnFilters,
  type EmployeeView,
  type GridColumnKey,
  type SortOrder,
} from '../lib/employee-grid'

type StatusFilter = 'ALL' | EmployeeStatus
type BulkDialog = 'resigned' | 'inactive' | 'rate' | null

const STATUS_OPTIONS: { value: StatusFilter; label: string }[] = [
  { value: 'ALL', label: 'All employees' },
  { value: 'ACTIVE', label: 'Active' },
  { value: 'INACTIVE', label: 'Inactive' },
  { value: 'RESIGNED', label: 'Resigned' },
]

/** What the tile view can sort by. */
const TILE_SORT_KEYS: GridColumnKey[] = ['employeeName', 'employeeId', 'serialNumber', 'designation', 'site', 'status', 'dateOfJoining']

const SELECT_CLASS =
  'w-full md:w-[180px] px-3 py-2 text-sm rounded-xl border border-zinc-200/60 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 text-zinc-900 transition-colors duration-200'

function browserStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

interface EmployeeListTableProps {
  /** The Employee Master sheet sync is turned on in Settings. */
  sheetSyncEnabled?: boolean
  /** The first manual Apply has succeeded, so the nightly sync runs. */
  sheetSyncFirstApplied?: boolean
  lastSheetSync?: LastSheetSync | null
}

/**
 * The Employees screen: a spreadsheet-style list that replaces the Employee Master sheet, or one tile per employee.
 * Search, status, designation and site go to the server; column sorting, column filters and paging run here.
 */
export function EmployeeListTable({
  sheetSyncEnabled = false,
  sheetSyncFirstApplied = false,
  lastSheetSync = null,
}: EmployeeListTableProps = {}) {
  const router = useRouter()

  // ── Saved choices (per browser) ───────────────────────────────────────────
  const [view, setView] = useState<EmployeeView>('list')
  const [pickedColumns, setPickedColumns] = useState<GridColumnKey[]>(DEFAULT_COLUMN_KEYS)
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE)

  useEffect(() => {
    // Read after mount so the server render and the first client render match.
    const storage = browserStorage()
    /* eslint-disable react-hooks/set-state-in-effect -- restore this browser's saved view, columns and page size */
    setView(loadView(storage))
    setPickedColumns(loadColumns(storage))
    setPageSize(loadPageSize(storage))
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [])

  // ── Server filters and data ───────────────────────────────────────────────
  const [rows, setRows] = useState<EmployeeGridRow[]>([])
  const [loadState, setLoadState] = useState<'loading' | 'loaded' | 'error'>('loading')
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState<StatusFilter>('ALL')
  const [designation, setDesignation] = useState('ALL')
  const [site, setSite] = useState('ALL')
  const [designations, setDesignations] = useState<string[]>([])
  const [sites, setSites] = useState<string[]>([])

  useEffect(() => {
    async function fetchFilters() {
      const [desigRes, siteRes] = await Promise.all([getDistinctDesignationsAction(), getDistinctSitesAction()])
      if (desigRes.ok) setDesignations(desigRes.data)
      if (siteRes.ok) setSites(siteRes.data)
    }
    fetchFilters()
  }, [])

  const requestRef = useRef(0)
  const fetchRows = useCallback(async (opts: { search: string; status: StatusFilter; designation: string; site: string }) => {
    const request = ++requestRef.current
    setLoadState('loading')
    const result = await getEmployeeGridAction({
      search: opts.search.trim() || undefined,
      status: opts.status === 'ALL' ? undefined : opts.status,
      designation: opts.designation === 'ALL' ? undefined : opts.designation,
      site: opts.site === 'ALL' ? undefined : opts.site,
    })
    if (request !== requestRef.current) return // a newer search answered first
    if (result.ok) {
      setRows(result.data)
      setLoadState('loaded')
    } else {
      setLoadState('error')
    }
  }, [])

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchRows({ search, status, designation, site })
    }, 300)
    return () => clearTimeout(timer)
  }, [search, status, designation, site, fetchRows])

  const reload = useCallback(() => fetchRows({ search, status, designation, site }), [fetchRows, search, status, designation, site])

  // ── Sorting, column filters and paging (in the browser) ───────────────────
  const [sortKey, setSortKey] = useState<GridColumnKey>('employeeName')
  const [sortOrder, setSortOrder] = useState<SortOrder>('asc')
  const [columnFilters, setColumnFilters] = useState<ColumnFilters>({})
  const [page, setPage] = useState(1)

  const columns = useMemo(() => visibleColumns(pickedColumns), [pickedColumns])
  const processed = useMemo(
    () => sortRows(filterRows(rows, columnFilters), sortKey, sortOrder),
    [rows, columnFilters, sortKey, sortOrder],
  )
  const totalCount = processed.length
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize))
  const currentPage = Math.min(page, totalPages)
  const pageRows = useMemo(
    () => processed.slice((currentPage - 1) * pageSize, currentPage * pageSize),
    [processed, currentPage, pageSize],
  )
  const filteredByColumn = Object.values(columnFilters).some((v) => (v ?? '').trim() !== '')

  const handleSort = (key: GridColumnKey) => {
    setPage(1)
    if (sortKey === key) {
      setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'))
    } else {
      setSortKey(key)
      setSortOrder('asc')
    }
  }

  const handleColumnFilter = (key: GridColumnKey, text: string) => {
    setPage(1)
    setColumnFilters((prev) => ({ ...prev, [key]: text }))
  }

  const changeView = (next: EmployeeView) => {
    setView(next)
    saveView(browserStorage(), next)
  }

  const changeColumns = (next: GridColumnKey[]) => {
    setPickedColumns(next)
    saveColumns(browserStorage(), next)
    // A hidden column's filter would still narrow the list without showing why.
    const keep = new Set<GridColumnKey>(visibleColumns(next).map((c) => c.key))
    setColumnFilters((prev) =>
      Object.fromEntries(Object.entries(prev).filter(([k]) => keep.has(k as GridColumnKey))) as ColumnFilters,
    )
  }

  const changePageSize = (next: number) => {
    setPageSize(next)
    setPage(1)
    savePageSize(browserStorage(), next)
  }

  // ── Bulk selection ────────────────────────────────────────────────────────
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [openDialog, setOpenDialog] = useState<BulkDialog>(null)

  // Clear the selection whenever the rows on screen change.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reset the row selection whenever the list query (search, filters, sort, page) changes
    setSelectedIds(new Set())
  }, [search, status, designation, site, sortKey, sortOrder, columnFilters, currentPage, pageSize])

  const toggleEmployee = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const toggleAll = useCallback(() => {
    setSelectedIds((prev) => (prev.size === pageRows.length ? new Set() : new Set(pageRows.map((e) => e.id))))
  }, [pageRows])

  const clearSelection = useCallback(() => setSelectedIds(new Set()), [])

  const handleBulkComplete = useCallback(() => {
    setOpenDialog(null)
    setSelectedIds(new Set())
    reload()
  }, [reload])

  const handleBulkClose = useCallback(() => setOpenDialog(null), [])

  const selectedEmployees = rows.filter((e) => selectedIds.has(e.id))

  // ── Export ────────────────────────────────────────────────────────────────
  const [isExporting, setIsExporting] = useState(false)
  const handleExport = useCallback(async () => {
    setIsExporting(true)
    try {
      const res = await fetch('/api/employees/export')
      if (!res.ok) throw new Error('Export failed')
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      const cd = res.headers.get('content-disposition') ?? ''
      const match = cd.match(/filename="(.+)"/)
      a.download = match?.[1] ?? 'employee-master.xlsx'
      a.click()
      URL.revokeObjectURL(url)
    } finally {
      setIsExporting(false)
    }
  }, [])

  const showing =
    pageRows.length > 0
      ? `Showing ${(currentPage - 1) * pageSize + 1}–${Math.min(currentPage * pageSize, totalCount)} of ${totalCount}`
      : ''

  const noMatches = rows.length > 0 && processed.length === 0
  const emptyState =
    loadState === 'error' ? (
      <div className="flex flex-col items-center gap-3">
        <WarningCircle size={40} className="text-zinc-300" />
        <p className="text-sm font-medium text-zinc-600">Failed to load employees</p>
        <button onClick={reload} className="text-sm font-medium text-emerald-600 transition-colors hover:text-emerald-700">
          Try again
        </button>
      </div>
    ) : noMatches ? (
      <div className="flex flex-col items-center gap-3">
        <MagnifyingGlass size={40} className="text-zinc-300" />
        <p className="text-sm font-medium text-zinc-600">No employees match these column filters</p>
        <button
          onClick={() => setColumnFilters({})}
          className="text-sm font-medium text-emerald-600 transition-colors hover:text-emerald-700"
        >
          Clear column filters
        </button>
      </div>
    ) : (
      <div className="flex flex-col items-center gap-3">
        <UsersThree size={48} className="text-zinc-200" />
        <p className="text-lg font-medium text-zinc-600">No team members yet</p>
        <p className="text-sm text-zinc-400">Add your first employee to get started</p>
        <button
          onClick={() => router.push('/employees/new')}
          className="mt-2 inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-medium text-white transition-colors duration-200 hover:bg-emerald-700"
        >
          <Plus size={15} weight="bold" />
          Add Employee
        </button>
      </div>
    )

  const loading = loadState === 'loading'

  return (
    <>
      <div className="space-y-6">
        {/* ── Page header ─────────────────────────────────────────────────── */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-900 md:text-3xl">Team Directory</h1>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <EmployeeViewSwitch view={view} onChange={changeView} />

            {view === 'list' && <ColumnPicker picked={pickedColumns} onChange={changeColumns} />}

            <button
              onClick={handleExport}
              disabled={isExporting}
              className="inline-flex items-center gap-2 rounded-xl border border-zinc-200 px-3.5 py-2 text-sm font-medium text-zinc-700 transition-colors duration-200 hover:bg-zinc-50 disabled:opacity-60"
            >
              {isExporting ? <SpinnerGap size={15} className="animate-spin" /> : <DownloadSimple size={15} />}
              Export
            </button>

            {sheetSyncEnabled && <SheetSyncButton />}

            <button
              onClick={() => router.push('/employees/new')}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-medium text-white transition-[background-color,transform] duration-150 ease-out hover:bg-emerald-700 active:scale-[0.98]"
            >
              <Plus size={16} weight="bold" />
              Add Employee
            </button>
          </div>
        </div>

        {sheetSyncEnabled && <SheetSyncStatus last={lastSheetSync} firstApplied={sheetSyncFirstApplied} />}

        {sheetSyncEnabled && (
          <p className="flex items-center gap-2 text-sm text-zinc-500" data-testid="sheet-owned-note">
            <Lock size={14} aria-hidden="true" />
            Sheet sync is on, so the details here come from the Employee Master sheet and stay read-only.
          </p>
        )}

        {/* ── Filter bar ──────────────────────────────────────────────────── */}
        <div className="flex flex-col items-stretch gap-3 md:flex-row md:items-center">
          <div className="relative flex-1">
            <MagnifyingGlass size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
            <input
              id="employee-search"
              type="text"
              placeholder="Search by name or ID…"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value)
                setPage(1)
              }}
              className="w-full rounded-xl border border-zinc-200/60 bg-zinc-50 py-2 pl-9 pr-4 text-sm text-zinc-900 transition-colors duration-200 placeholder:text-zinc-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            />
          </div>

          <select
            id="employee-designation-filter"
            value={designation}
            onChange={(e) => {
              setDesignation(e.target.value)
              setPage(1)
            }}
            className={SELECT_CLASS}
          >
            <option value="ALL">All Designations</option>
            {designations.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>

          <select
            id="employee-site-filter"
            value={site}
            onChange={(e) => {
              setSite(e.target.value)
              setPage(1)
            }}
            className={SELECT_CLASS}
          >
            <option value="ALL">All Sites</option>
            {sites.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>

          <select
            id="employee-status-filter"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value as StatusFilter)
              setPage(1)
            }}
            className={SELECT_CLASS}
          >
            {STATUS_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>

          {view === 'tiles' && (
            <select
              id="employee-tile-sort"
              aria-label="Sort tiles by"
              value={`${sortKey}:${sortOrder}`}
              onChange={(e) => {
                const [key, order] = e.target.value.split(':') as [GridColumnKey, SortOrder]
                setSortKey(key)
                setSortOrder(order)
                setPage(1)
              }}
              className={SELECT_CLASS}
            >
              {TILE_SORT_KEYS.flatMap((key) => {
                const header = GRID_COLUMNS.find((c) => c.key === key)?.header ?? key
                return [
                  <option key={`${key}:asc`} value={`${key}:asc`}>{`${header} (A to Z)`}</option>,
                  <option key={`${key}:desc`} value={`${key}:desc`}>{`${header} (Z to A)`}</option>,
                ]
              })}
            </select>
          )}
        </div>

        {filteredByColumn && (
          <div className="flex items-center gap-2 text-sm text-zinc-500">
            <span>Column filters are on.</span>
            <button
              type="button"
              onClick={() => {
                setColumnFilters({})
                setPage(1)
              }}
              className="inline-flex items-center gap-1 font-medium text-emerald-700 hover:text-emerald-800"
            >
              <X size={12} />
              Clear them
            </button>
          </div>
        )}

        {/* ── List or tiles ───────────────────────────────────────────────── */}
        {view === 'list' ? (
          <EmployeeGridView
            columns={columns}
            rows={loadState === 'loaded' ? pageRows : []}
            loading={loading}
            skeletonRows={Math.min(pageSize, 10)}
            sortKey={sortKey}
            sortOrder={sortOrder}
            onSort={handleSort}
            filters={columnFilters}
            onFilter={handleColumnFilter}
            selectedIds={selectedIds}
            onToggle={toggleEmployee}
            onToggleAll={toggleAll}
            empty={emptyState}
          />
        ) : loading ? (
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" aria-hidden="true">
            {Array.from({ length: 8 }).map((_, i) => (
              <li key={i} className="h-[132px] rounded-2xl border border-zinc-100 skeleton-shimmer" />
            ))}
          </ul>
        ) : pageRows.length === 0 ? (
          <div className="rounded-2xl border border-zinc-200 px-4 py-16 text-center">{emptyState}</div>
        ) : (
          <EmployeeTileView rows={pageRows} selectedIds={selectedIds} onToggle={toggleEmployee} />
        )}

        {/* ── Pagination ──────────────────────────────────────────────────── */}
        {loadState === 'loaded' && totalCount > 0 && (
          <div className={`flex flex-wrap items-center justify-between gap-3 pt-2 ${selectedIds.size > 0 ? 'pb-20' : ''}`}>
            <div className="flex items-center gap-3">
              <p className="text-sm text-zinc-500">{showing}</p>
              <label className="flex items-center gap-2 text-sm text-zinc-500">
                Rows per page
                <select
                  id="employee-page-size"
                  value={pageSize}
                  onChange={(e) => changePageSize(Number(e.target.value))}
                  className="rounded-lg border border-zinc-200/60 bg-white px-2 py-1 text-sm text-zinc-900 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                >
                  {PAGE_SIZE_OPTIONS.map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="flex items-center gap-1">
              <button
                disabled={currentPage <= 1}
                onClick={() => setPage(currentPage - 1)}
                className="rounded-lg p-1.5 text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-900 disabled:cursor-not-allowed disabled:opacity-30"
                aria-label="Previous page"
              >
                <CaretLeft size={16} />
              </button>

              {computePageRange(currentPage, totalPages).map((p, i) =>
                p === 'ellipsis' ? (
                  <span
                    key={`ellipsis-${i}`}
                    className="inline-flex h-8 w-8 cursor-default select-none items-center justify-center text-sm text-zinc-300"
                    aria-hidden="true"
                  >
                    ...
                  </span>
                ) : (
                  <button
                    key={p}
                    onClick={() => setPage(p)}
                    aria-current={p === currentPage ? 'page' : undefined}
                    className={`h-8 w-8 rounded-lg text-sm font-medium transition-colors ${
                      p === currentPage ? 'bg-emerald-50 text-emerald-700' : 'text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900'
                    }`}
                  >
                    {p}
                  </button>
                ),
              )}

              <button
                disabled={currentPage >= totalPages}
                onClick={() => setPage(currentPage + 1)}
                className="rounded-lg p-1.5 text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-900 disabled:cursor-not-allowed disabled:opacity-30"
                aria-label="Next page"
              >
                <CaretRight size={16} />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* ── Floating bulk-action toolbar ──────────────────────────────────── */}
      <BulkActionToolbar
        selectedCount={selectedIds.size}
        onMarkResigned={sheetSyncEnabled ? undefined : () => setOpenDialog('resigned')}
        onMarkInactive={() => setOpenDialog('inactive')}
        onChangeHourlyRate={() => setOpenDialog('rate')}
        onClear={clearSelection}
      />

      {openDialog === 'resigned' && (
        <BulkStatusDialog employees={selectedEmployees} onClose={handleBulkClose} onComplete={handleBulkComplete} />
      )}

      {openDialog === 'inactive' && (
        <BulkInactiveDialog employees={selectedEmployees} onClose={handleBulkClose} onComplete={handleBulkComplete} />
      )}

      {openDialog === 'rate' && (
        <BulkRateDialog
          employees={selectedEmployees}
          sheetManaged={sheetSyncEnabled}
          onClose={handleBulkClose}
          onComplete={handleBulkComplete}
        />
      )}
    </>
  )
}

import type { EmployeeGridRow, EmployeeStatus } from '../types/employee.types'

// The Employees screen's spreadsheet-style list view. It is meant to replace the Employee Master sheet for the admin
// staff, so columns use the sheet's own header names and order. ID numbers, documents and the home address stay on
// the profile page (F13).

export type EmployeeView = 'list' | 'tiles'

export type GridColumnKey =
  | 'serialNumber'
  | 'employeeId'
  | 'employeeName'
  | 'designation'
  | 'designationShort'
  | 'site'
  | 'status'
  | 'dailyWage'
  | 'dateOfJoining'
  | 'dateOfBirth'
  | 'dateOfResignation'
  | 'phone'
  | 'whatsappNumber'
  | 'gPay'
  | 'gPayName'
  | 'gPayRelation'
  | 'bankAccount'
  | 'bankName'
  | 'bankHolderName'
  | 'bankHolderRelation'
  | 'ifscCode'
  | 'roomNumber'
  | 'emergencyContactName'
  | 'emergencyContactNumber'
  | 'emergencyContactRelation'
  | 'remarks'
  | 'bloodGroup'
  | 'height'
  | 'homeState'
  | 'language'
  | 'relativesOnSite'
  | 'otherSkills'
  | 'distinctiveFeatures'

type ColumnKind = 'text' | 'code' | 'number' | 'money' | 'date' | 'status'

export interface GridColumn {
  key: GridColumnKey
  /** The Employee Master sheet's header. */
  header: string
  kind: ColumnKind
  /** Shown until the user picks columns. */
  byDefault: boolean
  /** Pinned on the left while the rest scrolls sideways. */
  sticky?: boolean
  /** Column width in pixels (sticky columns need a fixed one). */
  width: number
}

/**
 * In the sheet's own order (the sheet sync's column list), except that Sr., Employee ID and Employee Name lead,
 * because they stay pinned on the left.
 */
export const GRID_COLUMNS: GridColumn[] = [
  { key: 'serialNumber', header: 'Sr.', kind: 'number', byDefault: true, sticky: true, width: 64 },
  { key: 'employeeId', header: 'Employee ID', kind: 'code', byDefault: true, sticky: true, width: 128 },
  { key: 'employeeName', header: 'Employee Name', kind: 'text', byDefault: true, sticky: true, width: 200 },
  { key: 'dailyWage', header: 'Salary (Daily)', kind: 'money', byDefault: true, width: 120 },
  { key: 'status', header: 'Active', kind: 'status', byDefault: true, width: 120 },
  { key: 'designation', header: 'Designation', kind: 'text', byDefault: true, width: 160 },
  { key: 'designationShort', header: 'Designation Short', kind: 'text', byDefault: false, width: 120 },
  { key: 'dateOfJoining', header: 'Date of Joining', kind: 'date', byDefault: true, width: 130 },
  { key: 'phone', header: 'Phone', kind: 'code', byDefault: true, width: 140 },
  { key: 'dateOfBirth', header: 'D.O.B', kind: 'date', byDefault: false, width: 130 },
  { key: 'gPay', header: 'GPay', kind: 'code', byDefault: true, width: 140 },
  { key: 'bankAccount', header: 'Bank Account No.', kind: 'code', byDefault: true, width: 170 },
  { key: 'dateOfResignation', header: 'Date of Resignation', kind: 'date', byDefault: false, width: 150 },
  { key: 'site', header: 'Site', kind: 'text', byDefault: true, width: 140 },
  { key: 'whatsappNumber', header: 'WhatsApp', kind: 'code', byDefault: true, width: 140 },
  { key: 'gPayName', header: 'GPay Name', kind: 'text', byDefault: true, width: 160 },
  { key: 'gPayRelation', header: 'GPay Relation', kind: 'text', byDefault: false, width: 130 },
  { key: 'bankName', header: 'Bank Name', kind: 'text', byDefault: true, width: 150 },
  { key: 'bankHolderName', header: 'Bank Holder Name', kind: 'text', byDefault: false, width: 160 },
  { key: 'bankHolderRelation', header: 'Bank Holder Relation', kind: 'text', byDefault: false, width: 160 },
  { key: 'ifscCode', header: 'IFSC Code', kind: 'code', byDefault: true, width: 130 },
  { key: 'height', header: 'Height', kind: 'text', byDefault: false, width: 100 },
  { key: 'bloodGroup', header: 'Blood Group', kind: 'text', byDefault: false, width: 110 },
  { key: 'emergencyContactName', header: 'Emergency Contact Name', kind: 'text', byDefault: true, width: 190 },
  { key: 'emergencyContactNumber', header: 'Emergency Contact No.', kind: 'code', byDefault: true, width: 180 },
  { key: 'emergencyContactRelation', header: 'Emergency Contact Relation', kind: 'text', byDefault: false, width: 200 },
  { key: 'homeState', header: 'State', kind: 'text', byDefault: false, width: 130 },
  { key: 'language', header: 'Language', kind: 'text', byDefault: false, width: 130 },
  { key: 'relativesOnSite', header: 'Relatives on Site?', kind: 'text', byDefault: false, width: 150 },
  { key: 'roomNumber', header: 'Room No. & Bldg No.', kind: 'text', byDefault: true, width: 160 },
  { key: 'distinctiveFeatures', header: 'Distinctive Features', kind: 'text', byDefault: false, width: 180 },
  { key: 'otherSkills', header: 'Other Skills', kind: 'text', byDefault: false, width: 180 },
  { key: 'remarks', header: 'Remarks', kind: 'text', byDefault: true, width: 220 },
]

const COLUMN_BY_KEY = new Map(GRID_COLUMNS.map((c) => [c.key, c]))

export const STICKY_COLUMNS = GRID_COLUMNS.filter((c) => c.sticky)
/** Columns the picker can show or hide; the sticky ones are always shown. */
export const PICKABLE_COLUMNS = GRID_COLUMNS.filter((c) => !c.sticky)
export const DEFAULT_COLUMN_KEYS: GridColumnKey[] = GRID_COLUMNS.filter((c) => c.byDefault).map((c) => c.key)

export function getGridColumn(key: GridColumnKey): GridColumn {
  const column = COLUMN_BY_KEY.get(key)
  if (!column) throw new Error(`Unknown column ${key}`)
  return column
}

/** The columns to show, in the sheet's order: the sticky ones and the picked ones. */
export function visibleColumns(picked: readonly GridColumnKey[]): GridColumn[] {
  const keep = new Set<GridColumnKey>(picked)
  return GRID_COLUMNS.filter((c) => c.sticky || keep.has(c.key))
}

// ─── Cell values ──────────────────────────────────────────────────────────────

export const STATUS_LABEL: Record<EmployeeStatus, string> = {
  ACTIVE: 'Active',
  INACTIVE: 'Inactive',
  RESIGNED: 'Resigned',
}

const dateFormat = new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric' })

function toDate(value: unknown): Date | null {
  if (value === null || value === undefined || value === '') return null
  const date = value instanceof Date ? value : new Date(String(value))
  return Number.isNaN(date.getTime()) ? null : date
}

/** The raw value of a cell. */
function cellValue(row: EmployeeGridRow, key: GridColumnKey): unknown {
  return row[key as keyof EmployeeGridRow]
}

/** The text a cell shows, and what its filter matches; '' when empty. */
export function cellText(row: EmployeeGridRow, column: GridColumn): string {
  const value = cellValue(row, column.key)
  if (value === null || value === undefined) return ''
  switch (column.kind) {
    case 'status':
      return STATUS_LABEL[row.status]
    case 'money':
      return typeof value === 'number' ? `₹${value.toLocaleString('en-IN', { maximumFractionDigits: 2 })}` : ''
    case 'date': {
      const date = toDate(value)
      return date ? dateFormat.format(date) : ''
    }
    default:
      return String(value).trim()
  }
}

// ─── Sorting ──────────────────────────────────────────────────────────────────

export type SortOrder = 'asc' | 'desc'

const STATUS_RANK: Record<EmployeeStatus, number> = { ACTIVE: 0, INACTIVE: 1, RESIGNED: 2 }
const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })

function sortKey(row: EmployeeGridRow, column: GridColumn): string | number | null {
  const value = cellValue(row, column.key)
  if (column.kind === 'status') return STATUS_RANK[row.status]
  if (value === null || value === undefined || value === '') return null
  if (column.kind === 'money') return typeof value === 'number' ? value : null
  if (column.kind === 'date') return toDate(value)?.getTime() ?? null
  return String(value).trim()
}

/** Sorted copy. Empty cells go last in both directions; ties keep the name order. */
export function sortRows(rows: readonly EmployeeGridRow[], key: GridColumnKey, order: SortOrder): EmployeeGridRow[] {
  const column = getGridColumn(key)
  const direction = order === 'asc' ? 1 : -1
  return rows
    .map((row) => ({ row, k: sortKey(row, column) }))
    .sort((a, b) => {
      if (a.k === null || b.k === null) {
        if (a.k === b.k) return collator.compare(a.row.employeeName, b.row.employeeName)
        return a.k === null ? 1 : -1
      }
      const diff =
        typeof a.k === 'number' && typeof b.k === 'number' ? a.k - b.k : collator.compare(String(a.k), String(b.k))
      return diff !== 0 ? diff * direction : collator.compare(a.row.employeeName, b.row.employeeName)
    })
    .map(({ row }) => row)
}

// ─── Column filters ───────────────────────────────────────────────────────────

export type ColumnFilters = Partial<Record<GridColumnKey, string>>

/** Rows whose every filtered cell contains its filter text (case-insensitive). "-" matches empty cells. */
export function filterRows(rows: readonly EmployeeGridRow[], filters: ColumnFilters): EmployeeGridRow[] {
  const active = Object.entries(filters)
    .map(([key, text]) => [getGridColumn(key as GridColumnKey), (text ?? '').trim().toLowerCase()] as const)
    .filter(([, text]) => text !== '')
  if (active.length === 0) return [...rows]
  return rows.filter((row) =>
    active.every(([column, text]) => {
      const cell = cellText(row, column).toLowerCase()
      return text === '-' ? cell === '' : cell.includes(text)
    }),
  )
}

// ─── Saved choices (per browser) ──────────────────────────────────────────────

export const VIEW_STORAGE_KEY = 'tpl-payroll:employees:view'
export const COLUMNS_STORAGE_KEY = 'tpl-payroll:employees:columns'
export const PAGE_SIZE_STORAGE_KEY = 'tpl-payroll:employees:page-size'
export const PAGE_SIZE_OPTIONS = [10, 25, 50, 100] as const
export const DEFAULT_PAGE_SIZE = 10

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem'>

function read(storage: Storage | null | undefined, key: string): string | null {
  try {
    return storage?.getItem(key) ?? null
  } catch {
    return null
  }
}

function write(storage: Storage | null | undefined, key: string, value: string): void {
  try {
    storage?.setItem(key, value)
  } catch {
    // Private mode or a full quota: the choice just isn't remembered.
  }
}

/** The list view is the default. */
export function loadView(storage: Storage | null | undefined): EmployeeView {
  return read(storage, VIEW_STORAGE_KEY) === 'tiles' ? 'tiles' : 'list'
}

export function saveView(storage: Storage | null | undefined, view: EmployeeView): void {
  write(storage, VIEW_STORAGE_KEY, view)
}

/** The picked columns; the defaults when nothing usable is saved. Unknown and sticky keys are dropped. */
export function loadColumns(storage: Storage | null | undefined): GridColumnKey[] {
  const raw = read(storage, COLUMNS_STORAGE_KEY)
  if (!raw) return [...DEFAULT_COLUMN_KEYS]
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return [...DEFAULT_COLUMN_KEYS]
    const pickable = new Set<string>(PICKABLE_COLUMNS.map((c) => c.key))
    return PICKABLE_COLUMNS.filter((c) => parsed.includes(c.key) && pickable.has(c.key)).map((c) => c.key)
  } catch {
    return [...DEFAULT_COLUMN_KEYS]
  }
}

export function saveColumns(storage: Storage | null | undefined, keys: readonly GridColumnKey[]): void {
  write(storage, COLUMNS_STORAGE_KEY, JSON.stringify(keys.filter((k) => !getGridColumn(k).sticky)))
}

export function loadPageSize(storage: Storage | null | undefined): number {
  const value = Number(read(storage, PAGE_SIZE_STORAGE_KEY))
  return (PAGE_SIZE_OPTIONS as readonly number[]).includes(value) ? value : DEFAULT_PAGE_SIZE
}

export function savePageSize(storage: Storage | null | undefined, size: number): void {
  write(storage, PAGE_SIZE_STORAGE_KEY, String(size))
}

/** Digits for a wa.me link, with India's 91 added to a 10-digit number; null when it isn't a phone number. */
export function whatsappLink(number: string | null | undefined): string | null {
  const digits = (number ?? '').replace(/\D/g, '')
  if (digits.length === 10) return `https://wa.me/91${digits}`
  if (digits.length >= 11 && digits.length <= 15) return `https://wa.me/${digits}`
  return null
}

/** Only https links become links (the profile page does the same). */
export function httpsLink(url: string | null | undefined): string | null {
  const text = (url ?? '').trim()
  return /^https:\/\//i.test(text) ? text : null
}

/** Up to two initials for the tile avatar. */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  return (parts[0]?.[0] ?? '?').toUpperCase() + (parts.length > 1 ? parts[parts.length - 1][0].toUpperCase() : '')
}

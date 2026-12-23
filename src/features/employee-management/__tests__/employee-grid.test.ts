import { describe, expect, it } from 'vitest'
import {
  COLUMNS_STORAGE_KEY,
  DEFAULT_COLUMN_KEYS,
  GRID_COLUMNS,
  PICKABLE_COLUMNS,
  VIEW_STORAGE_KEY,
  cellText,
  filterRows,
  getGridColumn,
  initials,
  httpsLink,
  loadColumns,
  loadPageSize,
  loadView,
  saveColumns,
  savePageSize,
  saveView,
  sortRows,
  visibleColumns,
  whatsappLink,
} from '../lib/employee-grid'
import { COLUMNS as SHEET_COLUMNS } from '@/features/employee-sheet-sync/lib/columns'
import type { EmployeeGridRow } from '../types/employee.types'

function row(over: Partial<EmployeeGridRow>): EmployeeGridRow {
  return {
    id: over.employeeId ?? 'x',
    serialNumber: null,
    employeeId: 'E-1',
    employeeName: 'Name',
    designation: 'Mason',
    designationShort: null,
    site: null,
    isActive: true,
    status: 'ACTIVE',
    dailyWage: null,
    dateOfJoining: null,
    dateOfBirth: null,
    dateOfResignation: null,
    phone: null,
    whatsappNumber: null,
    gPay: null,
    gPayName: null,
    gPayRelation: null,
    bankAccount: null,
    bankName: null,
    bankHolderName: null,
    bankHolderRelation: null,
    ifscCode: null,
    roomNumber: null,
    emergencyContactName: null,
    emergencyContactNumber: null,
    emergencyContactRelation: null,
    remarks: null,
    bloodGroup: null,
    height: null,
    homeState: null,
    language: null,
    relativesOnSite: null,
    otherSkills: null,
    distinctiveFeatures: null,
    photoUrl: null,
    ...over,
  }
}

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial))
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    data,
  }
}

describe('list view columns', () => {
  it('uses the Employee Master sheet headers', () => {
    const sheetHeaders = new Set(SHEET_COLUMNS.map((c) => c.header))
    for (const column of GRID_COLUMNS) expect(sheetHeaders, column.header).toContain(column.header)
  })

  it('pins Sr., Employee ID and Employee Name first', () => {
    expect(GRID_COLUMNS.slice(0, 3).map((c) => [c.header, c.sticky])).toEqual([
      ['Sr.', true],
      ['Employee ID', true],
      ['Employee Name', true],
    ])
    expect(GRID_COLUMNS.slice(3).some((c) => c.sticky)).toBe(false)
  })

  it('follows the sheet order after the pinned columns', () => {
    const order = SHEET_COLUMNS.map((c) => c.header)
    const rest = GRID_COLUMNS.slice(3).map((c) => order.indexOf(c.header))
    expect(rest).toEqual([...rest].sort((a, b) => a - b))
  })

  it('keeps ID numbers, documents, photos and the home address off the list', () => {
    const headers = GRID_COLUMNS.map((c) => c.header)
    for (const h of ['Aadhaar Card', 'PAN Card', 'National ID', 'Police Verification ID', 'Health Card', 'Home Address (Aadhar)', 'Photo']) {
      expect(headers).not.toContain(h)
    }
  })

  it('shows the planned default columns', () => {
    expect(visibleColumns(DEFAULT_COLUMN_KEYS).map((c) => c.header)).toEqual([
      'Sr.',
      'Employee ID',
      'Employee Name',
      'Salary (Daily)',
      'Active',
      'Designation',
      'Date of Joining',
      'Phone',
      'GPay',
      'Bank Account No.',
      'Site',
      'WhatsApp',
      'GPay Name',
      'Bank Name',
      'IFSC Code',
      'Emergency Contact Name',
      'Emergency Contact No.',
      'Room No. & Bldg No.',
      'Remarks',
    ])
  })

  it('always shows the pinned columns, in sheet order whatever order they were picked in', () => {
    expect(visibleColumns(['remarks', 'bloodGroup']).map((c) => c.key)).toEqual([
      'serialNumber',
      'employeeId',
      'employeeName',
      'bloodGroup',
      'remarks',
    ])
  })
})

describe('cellText', () => {
  it('formats status, money and dates', () => {
    const r = row({ status: 'RESIGNED', dailyWage: 1250.5, dateOfJoining: new Date('2026-03-05T00:00:00Z') })
    expect(cellText(r, getGridColumn('status'))).toBe('Resigned')
    expect(cellText(r, getGridColumn('dailyWage'))).toBe('₹1,250.5')
    expect(cellText(r, getGridColumn('dateOfJoining'))).toBe('05 Mar 2026')
    expect(cellText(r, getGridColumn('remarks'))).toBe('')
  })
})

describe('sortRows', () => {
  const rows = [
    row({ id: 'a', employeeName: 'Bala', serialNumber: '10', dailyWage: 900 }),
    row({ id: 'b', employeeName: 'Anil', serialNumber: '2', dailyWage: null }),
    row({ id: 'c', employeeName: 'Chandru', serialNumber: '1', dailyWage: 1100 }),
  ]

  it('sorts numbers inside text numerically', () => {
    expect(sortRows(rows, 'serialNumber', 'asc').map((r) => r.id)).toEqual(['c', 'b', 'a'])
  })

  it('puts empty cells last in both directions', () => {
    expect(sortRows(rows, 'dailyWage', 'asc').map((r) => r.id)).toEqual(['a', 'c', 'b'])
    expect(sortRows(rows, 'dailyWage', 'desc').map((r) => r.id)).toEqual(['c', 'a', 'b'])
  })

  it('does not change the input', () => {
    sortRows(rows, 'employeeName', 'desc')
    expect(rows.map((r) => r.id)).toEqual(['a', 'b', 'c'])
  })
})

describe('filterRows', () => {
  const rows = [
    row({ id: 'a', site: 'Whitefield', bankName: 'SBI' }),
    row({ id: 'b', site: 'Hebbal', bankName: null }),
    row({ id: 'c', site: 'whitefield east', bankName: 'HDFC' }),
  ]

  it('matches any part of the cell, ignoring case', () => {
    expect(filterRows(rows, { site: 'WHITE' }).map((r) => r.id)).toEqual(['a', 'c'])
  })

  it('needs every filtered column to match', () => {
    expect(filterRows(rows, { site: 'white', bankName: 'hd' }).map((r) => r.id)).toEqual(['c'])
  })

  it('finds empty cells with a dash', () => {
    expect(filterRows(rows, { bankName: '-' }).map((r) => r.id)).toEqual(['b'])
  })

  it('ignores blank filters', () => {
    expect(filterRows(rows, { site: '  ' })).toHaveLength(3)
  })
})

describe('saved choices', () => {
  it('defaults to the list view and remembers tiles', () => {
    const storage = memoryStorage()
    expect(loadView(storage)).toBe('list')
    saveView(storage, 'tiles')
    expect(storage.data.get(VIEW_STORAGE_KEY)).toBe('tiles')
    expect(loadView(storage)).toBe('tiles')
    expect(loadView(memoryStorage({ [VIEW_STORAGE_KEY]: 'cards' }))).toBe('list')
  })

  it('falls back to the default columns when nothing usable is saved', () => {
    expect(loadColumns(memoryStorage())).toEqual(DEFAULT_COLUMN_KEYS)
    expect(loadColumns(memoryStorage({ [COLUMNS_STORAGE_KEY]: 'not json' }))).toEqual(DEFAULT_COLUMN_KEYS)
    expect(loadColumns(null)).toEqual(DEFAULT_COLUMN_KEYS)
  })

  it('keeps known picked columns in sheet order and drops the rest', () => {
    const storage = memoryStorage({ [COLUMNS_STORAGE_KEY]: JSON.stringify(['remarks', 'aadhaarId', 'employeeId', 'bloodGroup']) })
    expect(loadColumns(storage)).toEqual(['bloodGroup', 'remarks'])
  })

  it('saves only pickable columns', () => {
    const storage = memoryStorage()
    saveColumns(storage, ['employeeName', 'bloodGroup'])
    expect(JSON.parse(storage.data.get(COLUMNS_STORAGE_KEY)!)).toEqual(['bloodGroup'])
    expect(PICKABLE_COLUMNS.some((c) => c.sticky)).toBe(false)
  })

  it('remembers a known page size only', () => {
    const storage = memoryStorage()
    expect(loadPageSize(storage)).toBe(10)
    savePageSize(storage, 50)
    expect(loadPageSize(storage)).toBe(50)
    savePageSize(storage, 7)
    expect(loadPageSize(storage)).toBe(10)
  })

  it('survives storage that throws', () => {
    const broken = {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('blocked')
      },
    }
    expect(loadView(broken)).toBe('list')
    expect(() => saveView(broken, 'tiles')).not.toThrow()
  })
})

describe('tile helpers', () => {
  it('builds WhatsApp links, adding 91 to a 10-digit number', () => {
    expect(whatsappLink('98450 12345')).toBe('https://wa.me/919845012345')
    expect(whatsappLink('+91 98450 12345')).toBe('https://wa.me/919845012345')
    expect(whatsappLink('12345')).toBeNull()
    expect(whatsappLink(null)).toBeNull()
  })

  it('links only https photos', () => {
    expect(httpsLink(' https://drive.google.com/x ')).toBe('https://drive.google.com/x')
    expect(httpsLink('http://example.com/x')).toBeNull()
    expect(httpsLink('javascript:alert(1)')).toBeNull()
  })

  it('makes initials', () => {
    expect(initials('Ravi Kumar Singh')).toBe('RS')
    expect(initials('anil')).toBe('A')
    expect(initials('  ')).toBe('?')
  })
})

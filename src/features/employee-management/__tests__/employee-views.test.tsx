import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { EmployeeGridRow } from '../types/employee.types'

const push = vi.hoisted(() => vi.fn())
const getEmployeeGridAction = vi.hoisted(() => vi.fn())

vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh: vi.fn() }) }))
vi.mock('@/features/employee-sheet-sync/actions/employee-sheet-sync.actions', () => ({
  previewSheetSyncAction: vi.fn(),
  applySheetSyncAction: vi.fn(),
}))
vi.mock('@/features/employee-management/actions/employee.actions', () => ({
  getEmployeeGridAction,
  getDistinctDesignationsAction: vi.fn().mockResolvedValue({ ok: true, data: [] }),
  getDistinctSitesAction: vi.fn().mockResolvedValue({ ok: true, data: [] }),
  bulkUpdateStatusAction: vi.fn(),
  bulkUpdateHourlyRateAction: vi.fn(),
  getDefaultWageChangeDateAction: vi.fn(),
  getEmployeeWageHistoryAction: vi.fn(),
}))

import { EmployeeListTable } from '../components/EmployeeListTable'
import { COLUMNS_STORAGE_KEY, VIEW_STORAGE_KEY } from '../lib/employee-grid'

function employee(n: number, over: Partial<EmployeeGridRow> = {}): EmployeeGridRow {
  return {
    id: `id-${n}`,
    serialNumber: String(n),
    employeeId: `TPL-${String(n).padStart(3, '0')}`,
    employeeName: `Worker ${String.fromCharCode(64 + n)}`,
    designation: 'Mason',
    designationShort: 'MSN',
    site: 'Whitefield',
    isActive: true,
    status: 'ACTIVE',
    dailyWage: 900 + n,
    dateOfJoining: new Date('2026-01-01T00:00:00Z'),
    dateOfBirth: null,
    dateOfResignation: null,
    phone: null,
    whatsappNumber: '9845012345',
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
    bloodGroup: n === 2 ? 'B+' : null,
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

const ROWS = [employee(1), employee(2), employee(3, { site: 'Hebbal' })]

beforeEach(() => {
  vi.clearAllMocks()
  window.localStorage.clear()
  getEmployeeGridAction.mockResolvedValue({ ok: true, data: ROWS })
})

async function renderLoaded() {
  render(<EmployeeListTable />)
  await waitFor(() => expect(screen.getByText('Showing 1–3 of 3')).toBeInTheDocument())
}

function headers() {
  return within(screen.getByTestId('employee-grid'))
    .getAllByRole('columnheader')
    .map((th) => th.textContent?.trim())
    .filter(Boolean)
}

describe('view switch', () => {
  it('opens on the list view with the sheet headers', async () => {
    await renderLoaded()
    expect(screen.getByRole('button', { name: 'List' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Tiles' })).toHaveAttribute('aria-pressed', 'false')
    expect(headers().slice(0, 4)).toEqual(['Sr.', 'Employee ID', 'Employee Name', 'Salary (Daily)'])
    expect(screen.getAllByTestId('employee-row')).toHaveLength(3)
  })

  it('switches to tiles, remembers it, and links each tile to the profile', async () => {
    await renderLoaded()
    fireEvent.click(screen.getByRole('button', { name: 'Tiles' }))

    expect(window.localStorage.getItem(VIEW_STORAGE_KEY)).toBe('tiles')
    expect(screen.queryByTestId('employee-grid')).not.toBeInTheDocument()
    const tiles = screen.getAllByTestId('employee-tile')
    expect(tiles).toHaveLength(3)
    expect(within(tiles[0]).getByText('TPL-001')).toBeInTheDocument()
    expect(within(tiles[0]).getByRole('link', { name: 'WhatsApp Worker A' })).toHaveAttribute(
      'href',
      'https://wa.me/919845012345',
    )

    fireEvent.click(tiles[1])
    expect(push).toHaveBeenCalledWith('/employees/id-2')
  })

  it('opens on tiles when this browser chose them before', async () => {
    window.localStorage.setItem(VIEW_STORAGE_KEY, 'tiles')
    render(<EmployeeListTable />)
    await waitFor(() => expect(screen.getAllByTestId('employee-tile')).toHaveLength(3))
    expect(screen.getByRole('button', { name: 'Tiles' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByTestId('column-picker-button')).not.toBeInTheDocument()
  })
})

describe('column picker', () => {
  it('adds a column and remembers the choice', async () => {
    await renderLoaded()
    expect(headers()).not.toContain('Blood Group')

    fireEvent.click(screen.getByTestId('column-picker-button'))
    fireEvent.click(within(screen.getByTestId('column-picker')).getByLabelText('Blood Group'))

    expect(headers()).toContain('Blood Group')
    expect(screen.getByText('B+')).toBeInTheDocument()
    expect(JSON.parse(window.localStorage.getItem(COLUMNS_STORAGE_KEY)!)).toContain('bloodGroup')
  })

  it('hides a column and cannot hide the pinned ones', async () => {
    await renderLoaded()
    fireEvent.click(screen.getByTestId('column-picker-button'))
    const picker = within(screen.getByTestId('column-picker'))

    fireEvent.click(picker.getByLabelText('Remarks'))
    expect(headers()).not.toContain('Remarks')
    expect(picker.getByLabelText(/Employee Name/)).toBeDisabled()

    fireEvent.click(picker.getByRole('button', { name: 'Reset to default' }))
    expect(headers()).toContain('Remarks')
  })

  it('restores the saved columns', async () => {
    window.localStorage.setItem(COLUMNS_STORAGE_KEY, JSON.stringify(['site', 'bloodGroup']))
    await renderLoaded()
    expect(headers()).toEqual(['Sr.', 'Employee ID', 'Employee Name', 'Site', 'Blood Group'])
  })
})

describe('sorting and column filters', () => {
  it('sorts by a header and filters by a column', async () => {
    await renderLoaded()
    fireEvent.click(screen.getByRole('button', { name: 'Employee Name' }))
    const names = () => screen.getAllByTestId('employee-row').map((r) => within(r).getAllByRole('cell')[3].textContent)
    expect(names()).toEqual(['Worker C', 'Worker B', 'Worker A'])

    fireEvent.change(screen.getByLabelText('Filter Site'), { target: { value: 'heb' } })
    expect(names()).toEqual(['Worker C'])
    expect(screen.getByText('Showing 1–1 of 1')).toBeInTheDocument()
  })
})

describe('sheet sync', () => {
  it('says the sheet-owned details are read-only while sync is on', async () => {
    render(<EmployeeListTable sheetSyncEnabled />)
    await waitFor(() => expect(screen.getByText('Showing 1–3 of 3')).toBeInTheDocument())
    expect(screen.getByTestId('sheet-owned-note')).toHaveTextContent('read-only')
  })
})

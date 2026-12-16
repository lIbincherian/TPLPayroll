import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { LunchBreakDialog } from '@/features/attendance-sync/components/LunchBreakDialog'
import { addLunchBreaksAction } from '@/features/attendance-sync/actions/attendance-sync.actions'
import { buildDayView } from '@/features/attendance-sync/lib/hours'
import type { GridEmployee, PunchReview, StoredPunchRow } from '@/features/attendance-sync/types/attendance-sync.types'

vi.mock('@/features/attendance-sync/actions/attendance-sync.actions', () => ({ addLunchBreaksAction: vi.fn() }))

const DATES = ['2026-11-05', '2026-11-06', '2026-11-07', '2026-11-08', '2026-11-09', '2026-11-10', '2026-11-11']

function employee(id: string, code: string, name: string, byDate: Record<string, string[]>): GridEmployee {
  return {
    employeeId: id,
    employeeCode: code,
    employeeName: name,
    tag: null as unknown as GridEmployee['tag'],
    days: DATES.map((date) =>
      buildDayView(
        date,
        (byDate[date] ?? []).map(
          (time, i): StoredPunchRow => ({
            id: `${id}-${date}-${i}`,
            pairIndex: Math.floor(i / 2),
            position: i % 2 === 0 ? 'IN' : 'OUT',
            source: 'API',
            originalTime: time,
            currentTime: time,
            note: null,
          }),
        ),
      ),
    ),
    totalRegularHours: 0,
    totalOvertimeHours: 0,
    hasAnyPunch: true,
  }
}

const review: PunchReview = {
  weekId: '2026-11-05',
  week: { start: '2026-11-05', end: '2026-11-11' },
  status: 'REVIEW',
  mode: { kind: 'LIVE' },
  locked: false,
  employees: [
    employee('emp-1', 'E-1', 'Kiran Shetty', { '2026-11-05': ['08:00', '18:00'], '2026-11-06': ['08:00', '17:00'] }),
    employee('emp-2', 'E-2', 'Leela Menon', { '2026-11-06': ['07:30', '17:45'] }),
    employee('emp-3', 'E-3', 'Mohan Das', { '2026-11-05': ['14:30', '23:45'] }),
  ],
  dates: DATES,
  counts: { needsFixingDays: 0, noPunchEmployees: 0, unusualDays: 3, unresolvedCodes: 0, pendingDecisions: 0, editedDays: 0 },
  totals: { byDay: [], regular: 0, overtime: 0 },
  approval: { canApprove: true, blockers: [], weekHasEnded: true },
  payroll: { status: 'NOT_GENERATED', payrollRunId: null, activeCorrectionId: null },
  lastSavedAt: null,
  approvedAt: null,
} as PunchReview

beforeEach(() => vi.mocked(addLunchBreaksAction).mockReset())

describe('LunchBreakDialog (#74)', () => {
  it('lists the long-pair days with a before → after preview, and the ones it will not change with the reason', () => {
    render(<LunchBreakDialog open onOpenChange={() => {}} review={review} onApplied={() => {}} />)

    const kiran = screen.getByTestId('lunch-break-day-E-1-2026-11-05')
    expect(kiran).toHaveTextContent('08:00–18:00')
    expect(within(kiran).getByTestId('lunch-break-after')).toHaveTextContent('08:00–13:00, 14:00–18:00')
    expect(kiran).toHaveTextContent('10.00 → 9.00')
    expect(screen.getByTestId('lunch-break-day-E-2-2026-11-06')).toBeInTheDocument()
    // A normal 9-hour day is not offered
    expect(screen.queryByTestId('lunch-break-day-E-1-2026-11-06')).not.toBeInTheDocument()
    expect(screen.getByTestId('lunch-break-ineligible')).toHaveTextContent("Mohan Das")
    expect(screen.getByTestId('lunch-break-ineligible')).toHaveTextContent("doesn't cover 13:00–14:00")
    expect(screen.getByTestId('lunch-break-apply')).toBeDisabled()
  })

  it('Select all picks every day that splits, and Apply sends them at the version shown', async () => {
    const onApplied = vi.fn()
    vi.mocked(addLunchBreaksAction).mockResolvedValue({
      ok: true,
      data: {
        applied: [{ employeeId: 'emp-1', date: '2026-11-05', before: '08:00–18:00', after: '08:00–13:00, 14:00–18:00' }],
        skipped: [{ employeeId: 'emp-2', date: '2026-11-06', message: 'The day was changed somewhere else.' }],
        review,
        savedAt: '2026-11-13T05:00:00.000Z',
      },
    })
    render(<LunchBreakDialog open onOpenChange={() => {}} review={review} onApplied={onApplied} />)

    fireEvent.click(screen.getByTestId('lunch-break-select-all'))
    expect(screen.getByTestId('lunch-break-apply')).toHaveTextContent('Add lunch break to 2 days')
    fireEvent.click(screen.getByTestId('lunch-break-apply'))

    await waitFor(() => expect(screen.getByTestId('lunch-break-outcome')).toBeInTheDocument())
    expect(addLunchBreaksAction).toHaveBeenCalledWith({
      weekId: '2026-11-05',
      mode: { kind: 'LIVE' },
      days: [
        { employeeId: 'emp-1', date: '2026-11-05', baseSignature: review.employees[0].days[0].signature },
        { employeeId: 'emp-2', date: '2026-11-06', baseSignature: review.employees[1].days[1].signature },
      ],
    })
    expect(screen.getByTestId('lunch-break-applied-count')).toHaveTextContent('Lunch break added to 1 day.')
    expect(screen.getByTestId('lunch-break-outcome-skipped')).toHaveTextContent('Leela Menon')
    expect(screen.getByTestId('lunch-break-outcome-skipped')).toHaveTextContent('changed somewhere else')
    expect(onApplied).toHaveBeenCalledTimes(1)
  })

  it('picks a single day and shows a refusal from the server without closing', async () => {
    vi.mocked(addLunchBreaksAction).mockResolvedValue({ ok: false, error: 'This week is locked. Reopen it to edit punches.' })
    render(<LunchBreakDialog open onOpenChange={() => {}} review={review} onApplied={() => {}} />)

    fireEvent.click(within(screen.getByTestId('lunch-break-day-E-2-2026-11-06')).getByRole('checkbox'))
    expect(screen.getByTestId('lunch-break-apply')).toHaveTextContent('Add lunch break to 1 day')
    fireEvent.click(screen.getByTestId('lunch-break-apply'))

    await waitFor(() => expect(screen.getByTestId('lunch-break-error')).toHaveTextContent('This week is locked'))
    expect(vi.mocked(addLunchBreaksAction).mock.calls[0][0].days).toHaveLength(1)
  })
})

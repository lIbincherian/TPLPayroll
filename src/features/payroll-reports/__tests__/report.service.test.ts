// @vitest-environment node
import { paymentReference } from '@/features/attendance-sync/lib/week'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createRequire } from 'node:module'

// Native require so the test sees the same pdfmake instance report.service loads at runtime.
const nodeRequire = createRequire(import.meta.url)

// ─── Mock pdfmake ─────────────────────────────────────────────────────────────
vi.mock('pdfmake', () => {
  class MockPdfPrinter {
    createPdfKitDocument() {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { EventEmitter } = require('events')
      const emitter = new EventEmitter()
      emitter.end = () => {
        setTimeout(() => {
          emitter.emit('data', Buffer.from('%PDF-1.4'))
          emitter.emit('end')
        }, 0)
      }
      return emitter
    }
  }
  return { default: MockPdfPrinter }
})

// ─── Mock jszip ───────────────────────────────────────────────────────────────
vi.mock('jszip', () => {
  class MockJSZip {
    files: Record<string, Buffer> = {}
    file(name: string, content: Buffer) {
      this.files[name] = content
      return this
    }
    async generateAsync() {
      return Buffer.from('PK\x03\x04')
    }
  }
  return { default: MockJSZip }
})

// ─── Mock Prisma ──────────────────────────────────────────────────────────────
vi.mock('@/lib/prisma', () => ({
  default: {
    payrollRun: {
      findUnique: vi.fn(),
    },
    attendanceRecord: {
      findMany: vi.fn(),
    },
    attendanceUpload: {
      findFirst: vi.fn(),
    },
    attendancePunch: {
      findMany: vi.fn(),
    },
    payrollAdjustmentApplication: {
      findMany: vi.fn(),
    },
    invoiceSnapshot: {
      deleteMany: vi.fn(),
      createMany: vi.fn(),
      updateMany: vi.fn(),
    },
    $transaction: vi.fn(),
  },
}))

// Payments off: the files keep their 16 columns. summary-payments.test.ts covers the other states.
vi.mock('@/features/salary-payments/services/balance.service', () => ({
  getWeekSettlements: vi.fn(async () => ({ state: 'OFF' })),
}))

import * as XLSX from 'xlsx'
import prisma from '@/lib/prisma'
import {
  formatSlipDate,
  formatZipFileName,
  formatBankDetails,
  formatSlipPdfName,
  formatCurrencyPdf,
  formatNetPayPdf,
  netPayXlsxFormat,
  formatHours,
  buildSlipData,
  generatePayrollSummaryPdf,
  generatePayrollSummaryXlsx,
  generatePayrollSlipPdf,
  generatePayrollSlipsZip,
  markInvoiceSnapshotsCleaned,
  AMOUNT_FONT,
} from '@/features/payroll-reports/services/report.service'
import { ReportServiceError, type PayrollSlipData } from '@/features/payroll-reports/types/report.types'
import { buildSlipAdjustmentLines } from '@/features/payroll-reports/services/slip-adjustments'

// ─── Constants ────────────────────────────────────────────────────────────────

const WEEK_START = new Date('2025-03-06T00:00:00.000Z')
const WEEK_END = new Date('2025-03-12T00:00:00.000Z')

// ─── Factory helpers ──────────────────────────────────────────────────────────

function makeEmployee(overrides: Partial<{
  id: string
  employeeId: string
  employeeName: string
  designation: string
  site: string | null
  gPay: string | null
  phone: string | null
  bankAccount: string | null
}> = {}) {
  return {
    id: 'emp-uuid-1',
    employeeId: 'EMP-001',
    employeeName: 'Ravi Kumar',
    designation: 'Guard',
    site: 'Site A',
    gPay: '9876543210',
    phone: '9123456780',
    bankAccount: 'ACC123456',
    ...overrides,
  }
}

function makeRunEmployee(overrides: Partial<{
  id: string
  payrollRunId: string
  payrollRevisionId: string
  employeeId: string
  hourlyRateUsed: number
  regularHours: number
  overtimeHours: number
  regularPay: number
  overtimePay: number
  additions: number
  deductions: number
  netPayable: number
  employee: ReturnType<typeof makeEmployee>
}> = {}) {
  return {
    id: 'prem-uuid-1',
    payrollRunId: 'run-uuid-1',
    payrollRevisionId: 'rev-uuid-1',
    employeeId: 'emp-uuid-1',
    hourlyRateUsed: 62.5,
    regularHours: 46,
    overtimeHours: 6,
    regularPay: 2875,
    overtimePay: 375,
    additions: 200,
    deductions: 500,
    netPayable: 2950,
    employee: makeEmployee(),
    ...overrides,
  }
}

function makePayrollRun(overrides: Partial<{
  id: string
  status: string
  payrollWeekStartDate: Date
  payrollWeekEndDate: Date
  totalRegularPay: number
  totalOvertimePay: number
  totalAdditions: number
  totalDeductions: number
  totalNetPayable: number
  revisions: Array<{ id: string; isCurrent: boolean }>
  runEmployees: ReturnType<typeof makeRunEmployee>[]
}> = {}) {
  return {
    id: 'run-uuid-1',
    status: 'APPROVED',
    payrollWeekStartDate: WEEK_START,
    payrollWeekEndDate: WEEK_END,
    totalRegularPay: 2875,
    totalOvertimePay: 375,
    totalAdditions: 200,
    totalDeductions: 500,
    totalNetPayable: 2950,
    revisions: [{ id: 'rev-uuid-1', isCurrent: true }],
    runEmployees: [makeRunEmployee()],
    ...overrides,
  }
}

function makeAttendanceRecords(employeeId = 'emp-uuid-1') {
  const baseTimes = { beforeNoonIn: '09:00', beforeNoonOut: '13:00', afternoonIn: '14:00', afternoonOut: '18:00', overtimeIn: null, overtimeOut: null }
  return [
    { employeeId, attendanceDate: new Date('2025-03-06'), regularHours: 8, overtimeHours: 2, ...baseTimes, overtimeIn: '18:00', overtimeOut: '20:00' },
    { employeeId, attendanceDate: new Date('2025-03-07'), regularHours: 8, overtimeHours: 0, ...baseTimes },
    { employeeId, attendanceDate: new Date('2025-03-08'), regularHours: 8, overtimeHours: 0, ...baseTimes },
    { employeeId, attendanceDate: new Date('2025-03-09'), regularHours: 8, overtimeHours: 3, ...baseTimes, overtimeIn: '18:00', overtimeOut: '21:00' },
    { employeeId, attendanceDate: new Date('2025-03-10'), regularHours: 6, overtimeHours: 0, ...baseTimes, afternoonOut: '16:00' },
    { employeeId, attendanceDate: new Date('2025-03-11'), regularHours: 8, overtimeHours: 1, ...baseTimes, overtimeIn: '18:00', overtimeOut: '19:00' },
  ]
}

function makeSlipData(overrides: Partial<PayrollSlipData> = {}): PayrollSlipData {
  return {
    employeeCode: 'EMP-001',
    employeeName: 'Ravi Kumar',
    designation: 'Guard',
    site: 'Site A',
    gPay: '9876543210',
    bankAccount: 'ACC123456',
    weekStart: WEEK_START.toISOString(),
    weekEnd: WEEK_END.toISOString(),
    payrollRunId: 'run-uuid-1',
    payrollRevisionId: 'rev-uuid-1',
    employeeDbId: 'emp-uuid-1',
    dailyAttendance: [
      { day: 'Thursday', date: '6 Mar', regularHours: 8, overtimeHours: 2, beforeNoonIn: '09:00', beforeNoonOut: '13:00', afternoonIn: '14:00', afternoonOut: '18:00', overtimeIn: '18:00', overtimeOut: '20:00' },
      { day: 'Friday', date: '7 Mar', regularHours: 8, overtimeHours: 0, beforeNoonIn: '09:00', beforeNoonOut: '13:00', afternoonIn: '14:00', afternoonOut: '18:00', overtimeIn: null, overtimeOut: null },
    ],
    regularHours: 46,
    overtimeHours: 6,
    hourlyRateUsed: 62.5,
    regularPay: 2875,
    overtimePay: 375,
    grossPay: 3250,
    additions: 200,
    deductions: 500,
    netPayable: 2950,
    generatedAt: new Date('2025-03-14T10:00:00.000Z').toISOString(),
    ...overrides,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
})

// ── Pure helpers ──────────────────────────────────────────────────────────────

describe('formatSlipDate', () => {
  it('pads single-digit day and uses short month', () => {
    expect(formatSlipDate(new Date('2025-03-06T00:00:00.000Z'))).toBe('06Mar')
  })

  it('handles double-digit day', () => {
    expect(formatSlipDate(new Date('2025-03-12T00:00:00.000Z'))).toBe('12Mar')
  })
})

describe('formatZipFileName', () => {
  it('combines both dates with correct pattern', () => {
    expect(
      formatZipFileName(
        new Date('2025-03-06T00:00:00.000Z'),
        new Date('2025-03-12T00:00:00.000Z'),
      ),
    ).toBe('payroll_slips_06Mar_12Mar.zip')
  })
})

describe('formatBankDetails', () => {
  const all = {
    bankAccount: ' 0009201700065570 ',
    bankName: 'HDFC Bank',
    bankHolderName: 'First Last',
    bankHolderRelation: 'Self',
    ifscCode: 'HDFC0001234',
  }
  const none = { bankAccount: null, bankName: ' ', bankHolderName: '', bankHolderRelation: null, ifscCode: null }

  it.each([
    [all, 'HDFC Bank, 0009201700065570, HDFC0001234, First Last, Self'],
    [{ ...all, bankHolderName: null, bankHolderRelation: '  ' }, 'HDFC Bank, 0009201700065570, HDFC0001234'],
    [{ ...none, bankAccount: '123' }, '123'],
    [{ ...none, ifscCode: 'X' }, 'X'],
    [none, '-'],
  ])('%j -> %s', (employee, expected) => {
    expect(formatBankDetails(employee)).toBe(expected)
  })
})

describe('formatSlipPdfName', () => {
  const week = new Date('2026-11-26T00:00:00Z')

  it.each([
    ['TPLGOAXXX101', 'First Last', '101_TPLGOAXXX101_First_Last_W48Y26.pdf'],
    ['TPLGOAMSN032', 'First Last', '032_TPLGOAMSN032_First_Last_W48Y26.pdf'],
    ['TPLGOAXXX', 'First Last', 'TPLGOAXXX_First_Last_W48Y26.pdf'],
    ['EMP-001', '  First \t  Last ', '001_EMP-001_First_Last_W48Y26.pdf'],
    ['EMP-001', 'First\nLast', '001_EMP-001_First_Last_W48Y26.pdf'],
    ['EMP-001', 'A / B: "C"?*<>|\\', '001_EMP-001_A_B_C_W48Y26.pdf'],
    ['EMP-001', "J. O'Neil-Roy", "001_EMP-001_J._O'Neil-Roy_W48Y26.pdf"],
    ['EMP-001', 'Zoë Müller', '001_EMP-001_Zoë_Müller_W48Y26.pdf'],
    ['../EMP001', 'A', '001_..EMP001_A_W48Y26.pdf'],
  ])('%s, %j -> %s', (code, name, expected) => {
    expect(formatSlipPdfName(code, name, week)).toBe(expected)
  })

  it.each([
    ['2026-12-31', 'W53Y26'],
    ['2027-01-07', 'W01Y27'],
    ['2027-02-04', 'W05Y27'],
    ['2026-01-01', 'W01Y26'],
  ])('the week of %s is %s, the same as the Payment Reference', (iso, tag) => {
    expect(formatSlipPdfName('E1', 'A', new Date(`${iso}T00:00:00Z`))).toBe(`1_E1_A_${tag}.pdf`)
    const [year, weekNo] = paymentReference(iso, 'E1').split('-')
    expect(`W${weekNo}Y${year.slice(2)}`).toBe(tag)
  })
})

describe('formatCurrencyPdf', () => {
  it('formats with ₹ prefix and 2 decimal places', () => {
    expect(formatCurrencyPdf(2950.5)).toBe('₹2,950.50')
  })

  it('formats zero correctly', () => {
    expect(formatCurrencyPdf(0)).toBe('₹0.00')
  })
})

describe('formatNetPayPdf', () => {
  it('shows whole-rupee net pay without decimals', () => {
    expect(formatNetPayPdf(2950)).toBe('₹2,950')
  })

  it('keeps the paise of an older stored amount', () => {
    expect(formatNetPayPdf(1331.25)).toBe('₹1,331.25')
  })
})

describe('netPayXlsxFormat', () => {
  it('uses no decimals for a whole amount and two for an amount with paise', () => {
    expect(netPayXlsxFormat(2950)).toBe('"₹"#,##0')
    expect(netPayXlsxFormat(1331.25)).toBe('"₹"#,##0.00')
  })
})

describe('formatHours', () => {
  it('returns two decimal places', () => {
    expect(formatHours(46)).toBe('46.00')
    expect(formatHours(6.5)).toBe('6.50')
  })
})

describe('buildSlipData', () => {
  it('builds correct slip data with daily attendance', () => {
    const runEmployee = makeRunEmployee()
    const attendanceRecords = makeAttendanceRecords('emp-uuid-1')
    const generatedAt = new Date('2025-03-14T10:00:00.000Z')

    const slip = buildSlipData({
      runEmployee,
      weekStart: WEEK_START,
      weekEnd: WEEK_END,
      payrollRunId: 'run-uuid-1',
      payrollRevisionId: 'rev-uuid-1',
      attendanceRecords,
      generatedAt,
    })

    expect(slip.employeeCode).toBe('EMP-001')
    expect(slip.employeeName).toBe('Ravi Kumar')
    expect(slip.dailyAttendance).toHaveLength(6)
    expect(slip.dailyAttendance[0].day).toBe('Thursday')
    expect(slip.dailyAttendance[0].date).toBe('6 Mar')
    expect(slip.dailyAttendance[0].beforeNoonIn).toBe('09:00')
    expect(slip.dailyAttendance[0].overtimeOut).toBe('20:00')
    expect(slip.employeeDbId).toBe('emp-uuid-1')
    expect(slip.weekStart).toBe(WEEK_START.toISOString())
  })

  it('calculates grossPay as regularPay + overtimePay', () => {
    const runEmployee = makeRunEmployee({ regularPay: 2875, overtimePay: 375 })
    const slip = buildSlipData({
      runEmployee,
      weekStart: WEEK_START,
      weekEnd: WEEK_END,
      payrollRunId: 'run-uuid-1',
      payrollRevisionId: 'rev-uuid-1',
      attendanceRecords: [],
      generatedAt: new Date(),
    })

    expect(slip.grossPay).toBe(2875 + 375)
  })

  it('only includes attendance records for the specific employee', () => {
    const runEmployee = makeRunEmployee({ employee: makeEmployee({ id: 'emp-uuid-1' }) })
    const attendanceRecords = [
      ...makeAttendanceRecords('emp-uuid-1'),
      { employeeId: 'emp-uuid-2', attendanceDate: new Date('2025-03-06'), regularHours: 8, overtimeHours: 0, beforeNoonIn: null, beforeNoonOut: null, afternoonIn: null, afternoonOut: null, overtimeIn: null, overtimeOut: null },
    ]

    const slip = buildSlipData({
      runEmployee,
      weekStart: WEEK_START,
      weekEnd: WEEK_END,
      payrollRunId: 'run-uuid-1',
      payrollRevisionId: 'rev-uuid-1',
      attendanceRecords,
      generatedAt: new Date(),
    })

    expect(slip.dailyAttendance).toHaveLength(6) // only emp-uuid-1's records
  })
})

// ── US-12.32 / US-12.33: buildSlipData picks the layout by the week's source ─────

describe('buildSlipData: attendance source and punches', () => {
  const baseParams = () => ({
    runEmployee: makeRunEmployee(),
    weekStart: WEEK_START,
    weekEnd: WEEK_END,
    payrollRunId: 'run-uuid-1',
    payrollRevisionId: 'rev-uuid-1',
    attendanceRecords: makeAttendanceRecords('emp-uuid-1'),
    generatedAt: new Date('2025-03-14T10:00:00.000Z'),
  })

  it('writes a Punches cell per day for an eTimeOffice week from the stored pairs', () => {
    const slip = buildSlipData({
      ...baseParams(),
      attendanceSource: 'ETIMEOFFICE',
      punchPairsByEmployeeDate: new Map([
        ['emp-uuid-1|2025-03-06', [{ in: '07:40', out: '13:04' }, { in: '13:56', out: '17:47' }]],
        ['emp-uuid-1|2025-03-07', [{ in: '08:00', out: '16:00' }]],
      ]),
    })

    expect(slip.attendanceSource).toBe('ETIMEOFFICE')
    expect(slip.dailyAttendance[0].punches).toBe('07:40–13:04, 13:56–17:47')
    expect(slip.dailyAttendance[1].punches).toBe('08:00–16:00')
  })

  it('shows "-" for a day with no punches', () => {
    const slip = buildSlipData({
      ...baseParams(),
      attendanceSource: 'ETIMEOFFICE',
      punchPairsByEmployeeDate: new Map([['emp-uuid-1|2025-03-06', [{ in: '08:00', out: '16:00' }]]]),
    })

    expect(slip.dailyAttendance[0].punches).toBe('08:00–16:00')
    expect(slip.dailyAttendance.slice(1).every((row) => row.punches === '-')).toBe(true)
  })

  it('shows "-" on every day when an eTimeOffice week has no punch map at all', () => {
    const slip = buildSlipData({ ...baseParams(), attendanceSource: 'ETIMEOFFICE' })

    expect(slip.dailyAttendance.every((row) => row.punches === '-')).toBe(true)
  })

  it('keeps Reg Hrs and OT Hrs from the attendance records (the approved grid hours)', () => {
    const slip = buildSlipData({
      ...baseParams(),
      attendanceSource: 'ETIMEOFFICE',
      punchPairsByEmployeeDate: new Map(),
    })

    expect(slip.dailyAttendance.map((r) => r.regularHours)).toEqual([8, 8, 8, 8, 6, 8])
    expect(slip.dailyAttendance.map((r) => r.overtimeHours)).toEqual([2, 0, 0, 3, 0, 1])
  })

  it('does not use another employee\'s punches (the map key carries the employee id)', () => {
    const slip = buildSlipData({
      ...baseParams(),
      attendanceSource: 'ETIMEOFFICE',
      punchPairsByEmployeeDate: new Map([['emp-uuid-2|2025-03-06', [{ in: '08:00', out: '16:00' }]]]),
    })

    expect(slip.dailyAttendance[0].punches).toBe('-')
  })

  it('formats a punch edited from 17:47 to 18:00 exactly like any other punch (no edit marker)', () => {
    const slip = buildSlipData({
      ...baseParams(),
      attendanceSource: 'ETIMEOFFICE',
      punchPairsByEmployeeDate: new Map([['emp-uuid-1|2025-03-06', [{ in: '07:40', out: '18:00' }]]]),
    })

    expect(slip.dailyAttendance[0].punches).toBe('07:40–18:00')
  })

  it('keeps the slot columns and adds no punches field for an Excel-era week', () => {
    const slip = buildSlipData({
      ...baseParams(),
      attendanceSource: 'EXCEL',
      // Even when a map is passed, an Excel week never reads it.
      punchPairsByEmployeeDate: new Map([['emp-uuid-1|2025-03-06', [{ in: '08:00', out: '16:00' }]]]),
    })

    expect(slip.attendanceSource).toBe('EXCEL')
    expect(slip.dailyAttendance[0]).not.toHaveProperty('punches')
    expect(slip.dailyAttendance[0].beforeNoonIn).toBe('09:00')
  })

  it('sets no attendanceSource and no punches when the caller gives none (pre-F12 snapshots)', () => {
    const slip = buildSlipData(baseParams())

    expect(slip).not.toHaveProperty('attendanceSource')
    expect(slip.dailyAttendance[0]).not.toHaveProperty('punches')
  })
})

// ── US-07.1a: generatePayrollSummaryPdf ─────────────────────────────────────

describe('generatePayrollSummaryPdf', () => {
  it('creates valid PDF buffer', async () => {
    vi.mocked(prisma.payrollRun.findUnique).mockResolvedValue(makePayrollRun() as never)

    const result = await generatePayrollSummaryPdf('run-uuid-1')

    expect(result.buffer).toBeInstanceOf(Buffer)
    expect(result.buffer.length).toBeGreaterThan(0)
    expect(result.fileName).toMatch(/^payroll_summary_/)
    expect(result.fileName).toMatch(/\.pdf$/)
  })

  it('lays out the same 16 columns as the summary Excel', async () => {
    vi.mocked(prisma.payrollRun.findUnique).mockResolvedValue(makePayrollRun() as never)
    const pdfmake = nodeRequire('pdfmake')
    const original = pdfmake.createPdf
    let captured: { content: Array<{ table?: PdfTable }> } | null = null
    const spy = vi.spyOn(pdfmake, 'createPdf').mockImplementation(function (this: unknown, docDef: unknown, ...rest: unknown[]) {
      captured = structuredClone(docDef) as typeof captured
      return original.call(this, docDef, ...rest)
    })
    try {
      await generatePayrollSummaryPdf('run-uuid-1')
    } finally {
      spy.mockRestore()
    }
    const docDef = captured as unknown as { content: Array<{ table?: PdfTable }> }
    const body = docDef.content.find((c) => c.table)!.table!.body
    expect(body[0].map((c) => plainText(c))).toEqual([
      'Sl No.', 'Emp ID', 'Emp Name', 'GPay No.', 'WhatsApp No.', 'Bank Acct.', 'Paid Name (if diff.)',
      'Salary from', 'Salary to', 'Reg. Hrs Pay', 'Overtime Hrs Pay', 'Additions', 'Deductions', 'Net Pay',
      'Payment Date', 'Payment Reference',
    ])
    const row = body[1].map((c) => plainText(c))
    expect(row[0]).toBe('1')
    expect(row[4]).toBe('')
    expect(row[5]).toBe('ACC123456')
    expect(row[7]).toBe('06 Mar 2025')
    expect(row[15]).toBe('2025-10-EMP-001')
  })

  it('throws PAYROLL_RUN_NOT_FOUND when run does not exist', async () => {
    vi.mocked(prisma.payrollRun.findUnique).mockResolvedValue(null)

    await expect(generatePayrollSummaryPdf('nonexistent-id')).rejects.toThrow(ReportServiceError)
    await expect(generatePayrollSummaryPdf('nonexistent-id')).rejects.toMatchObject({
      code: 'PAYROLL_RUN_NOT_FOUND',
    })
  })

  it('throws PAYROLL_NOT_APPROVED when status is not APPROVED', async () => {
    vi.mocked(prisma.payrollRun.findUnique).mockResolvedValue(
      makePayrollRun({ status: 'DRAFT' }) as never,
    )

    await expect(generatePayrollSummaryPdf('run-uuid-1')).rejects.toThrow(ReportServiceError)
    await expect(generatePayrollSummaryPdf('run-uuid-1')).rejects.toMatchObject({
      code: 'PAYROLL_NOT_APPROVED',
    })
  })

  it('queries runEmployees filtered by current revision to prevent duplicates on revised runs', async () => {
    vi.mocked(prisma.payrollRun.findUnique).mockResolvedValue(
      makePayrollRun({ status: 'REVISED' }) as never,
    )

    await generatePayrollSummaryPdf('run-uuid-1')

    expect(prisma.payrollRun.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        include: expect.objectContaining({
          runEmployees: expect.objectContaining({
            where: { payrollRevision: { isCurrent: true } },
          }),
        }),
      }),
    )
  })
})

// ── US-07.1b: generatePayrollSummaryXlsx ────────────────────────────────────

describe('generatePayrollSummaryXlsx', () => {
  it('creates valid XLSX buffer', async () => {
    vi.mocked(prisma.payrollRun.findUnique).mockResolvedValue(makePayrollRun() as never)

    const result = await generatePayrollSummaryXlsx('run-uuid-1')

    expect(result.buffer).toBeInstanceOf(Buffer)
    expect(result.buffer.length).toBeGreaterThan(0)
    expect(result.fileName).toMatch(/^payroll_summary_/)
    expect(result.fileName).toMatch(/\.xlsx$/)
  })

  it('writes the 16 payment columns, one row per employee and totals for the pay columns', async () => {
    vi.mocked(prisma.payrollRun.findUnique).mockResolvedValue(makePayrollRun() as never)

    const { buffer } = await generatePayrollSummaryXlsx('run-uuid-1')
    // sheetStubs keeps formula-only cells, which carry no cached value
    const ws = XLSX.read(buffer, { type: 'buffer', sheetStubs: true }).Sheets.Summary
    const cell = (ref: string) => ws[ref]?.v

    const headers = 'ABCDEFGHIJKLMNOP'.split('').map((col) => cell(`${col}5`))
    expect(headers).toEqual([
      'Sl No.',
      'Emp ID',
      'Emp Name',
      'GPay No.',
      'WhatsApp No.',
      'Bank Acct.',
      'Paid Name (if diff.)',
      'Salary from',
      'Salary to',
      'Reg. Hrs Pay',
      'Overtime Hrs Pay',
      'Additions',
      'Deductions',
      'Net Pay',
      'Payment Date',
      'Payment Reference',
    ])
    expect(cell('Q5')).toBeUndefined()

    expect(cell('A6')).toBe(1)
    expect(cell('B6')).toBe('EMP-001')
    expect(cell('D6')).toBe('9876543210')
    // No WhatsApp number: empty, never the phone number
    expect(ws.E6).toBeUndefined()
    expect(cell('F6')).toBe('ACC123456')
    expect(ws.G6).toBeUndefined()
    expect(cell('H6')).toBe('06 Mar 2025')
    expect(cell('I6')).toBe('12 Mar 2025')
    expect(cell('J6')).toBe(2875)
    expect(cell('K6')).toBe(375)
    expect(cell('L6')).toBe(200)
    expect(cell('M6')).toBe(500)
    expect(cell('N6')).toBe(2950)
    expect(ws.O6).toBeUndefined()
    expect(cell('P6')).toBe('2025-10-EMP-001')

    expect(cell('A7')).toBe('TOTALS')
    for (const col of 'JKLMN') {
      expect(ws[`${col}7`].f).toBe(`SUM(${col}6:${col}6)`)
    }
  })

  it('writes the WhatsApp number and the merged bank details as exact text', async () => {
    const employee = {
      ...makeRunEmployee().employee,
      whatsappNumber: '9567031213',
      bankAccount: '000920170006557012',
      bankName: 'HDFC Bank',
      ifscCode: 'HDFC0001234',
    }
    const bare = { ...employee, whatsappNumber: ' wa.me/91763096942', bankName: null, ifscCode: null }
    vi.mocked(prisma.payrollRun.findUnique).mockResolvedValue(
      makePayrollRun({
        runEmployees: [{ ...makeRunEmployee(), employee }, { ...makeRunEmployee(), employee: bare }],
      }) as never,
    )

    const { buffer } = await generatePayrollSummaryXlsx('run-uuid-1')
    const ws = XLSX.read(buffer, { type: 'buffer', cellNF: true }).Sheets.Summary
    expect(ws.E6).toMatchObject({ t: 's', v: '9567031213', z: '@' })
    expect(ws.F6).toMatchObject({ t: 's', v: 'HDFC Bank, 000920170006557012, HDFC0001234', z: '@' })
    expect(ws.E7).toMatchObject({ t: 's', v: '91763096942', z: '@' })
    expect(ws.F7).toMatchObject({ t: 's', v: '000920170006557012', z: '@' })
    const select = vi.mocked(prisma.payrollRun.findUnique).mock.calls.at(-1)![0] as unknown as {
      include: { runEmployees: { include: { employee: { select: object } } } }
    }
    expect(select.include.runEmployees.include.employee.select).toMatchObject({
      whatsappNumber: true, bankName: true, bankHolderName: true, bankHolderRelation: true, ifscCode: true,
    })
  })

  it('freezes the title, header rows and the columns through Emp Name', async () => {
    vi.mocked(prisma.payrollRun.findUnique).mockResolvedValue(makePayrollRun() as never)

    const { buffer } = await generatePayrollSummaryXlsx('run-uuid-1')
    const sheetXml = XLSX.CFB.find(XLSX.CFB.read(buffer, { type: 'buffer' }), '/xl/worksheets/sheet1.xml')!
    expect(Buffer.from(sheetXml.content as Uint8Array).toString('utf8')).toContain(
      '<pane xSplit="3" ySplit="5" topLeftCell="D6" activePane="bottomRight" state="frozen"/>',
    )
  })

  it('formats whole net pay without decimals and keeps the other columns at two', async () => {
    vi.mocked(prisma.payrollRun.findUnique).mockResolvedValue(makePayrollRun() as never)

    const { buffer } = await generatePayrollSummaryXlsx('run-uuid-1')
    // sheetStubs keeps the totals row's SUM cells, which are written without a cached value.
    const wb = XLSX.read(buffer, { cellNF: true, cellFormula: true, sheetStubs: true })
    const ws = wb.Sheets[wb.SheetNames[0]]

    expect(ws.N6.v).toBe(2950)
    expect(ws.N6.z).toBe('"₹"#,##0')
    expect(ws.N7.z).toBe('"₹"#,##0')
    expect(ws.J6.z).toBe('"₹"#,##0.00')
  })

  it('keeps two decimals on a stored net amount with paise', async () => {
    vi.mocked(prisma.payrollRun.findUnique).mockResolvedValue(
      makePayrollRun({ runEmployees: [makeRunEmployee({ netPayable: 1331.25 })] }) as never,
    )

    const { buffer } = await generatePayrollSummaryXlsx('run-uuid-1')
    // sheetStubs keeps the totals row's SUM cells, which are written without a cached value.
    const wb = XLSX.read(buffer, { cellNF: true, cellFormula: true, sheetStubs: true })
    const ws = wb.Sheets[wb.SheetNames[0]]

    expect(ws.N6.z).toBe('"₹"#,##0.00')
    expect(ws.N7.z).toBe('"₹"#,##0.00')
  })

  it('throws PAYROLL_RUN_NOT_FOUND when run does not exist', async () => {
    vi.mocked(prisma.payrollRun.findUnique).mockResolvedValue(null)

    await expect(generatePayrollSummaryXlsx('nonexistent-id')).rejects.toThrow(ReportServiceError)
    await expect(generatePayrollSummaryXlsx('nonexistent-id')).rejects.toMatchObject({
      code: 'PAYROLL_RUN_NOT_FOUND',
    })
  })

  it('throws PAYROLL_NOT_APPROVED when status is not APPROVED', async () => {
    vi.mocked(prisma.payrollRun.findUnique).mockResolvedValue(
      makePayrollRun({ status: 'DRAFT' }) as never,
    )

    await expect(generatePayrollSummaryXlsx('run-uuid-1')).rejects.toThrow(ReportServiceError)
    await expect(generatePayrollSummaryXlsx('run-uuid-1')).rejects.toMatchObject({
      code: 'PAYROLL_NOT_APPROVED',
    })
  })

  it('queries runEmployees filtered by current revision to prevent duplicates on revised runs', async () => {
    vi.mocked(prisma.payrollRun.findUnique).mockResolvedValue(
      makePayrollRun({ status: 'REVISED' }) as never,
    )

    await generatePayrollSummaryXlsx('run-uuid-1')

    expect(prisma.payrollRun.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        include: expect.objectContaining({
          runEmployees: expect.objectContaining({
            where: { payrollRevision: { isCurrent: true } },
          }),
        }),
      }),
    )
  })
})


// ── US-07.2: generatePayrollSlipPdf ─────────────────────────────────────────

describe('generatePayrollSlipPdf', () => {
  it('creates valid PDF buffer for one employee', async () => {
    const slip = makeSlipData()
    const result = await generatePayrollSlipPdf(slip)

    expect(result).toBeInstanceOf(Buffer)
    expect(result.length).toBeGreaterThan(0)
  })

  it('includes daily attendance rows from slip data', async () => {
    const slip = makeSlipData({
      dailyAttendance: [
        { day: 'Thursday', date: '6 Mar', regularHours: 8, overtimeHours: 2, beforeNoonIn: '09:00', beforeNoonOut: '13:00', afternoonIn: '14:00', afternoonOut: '18:00', overtimeIn: '18:00', overtimeOut: '20:00' },
        { day: 'Friday', date: '7 Mar', regularHours: 8, overtimeHours: 0, beforeNoonIn: '09:00', beforeNoonOut: '13:00', afternoonIn: '14:00', afternoonOut: '18:00', overtimeIn: null, overtimeOut: null },
        { day: 'Saturday', date: '8 Mar', regularHours: 8, overtimeHours: 0, beforeNoonIn: '09:00', beforeNoonOut: '13:00', afternoonIn: '14:00', afternoonOut: '18:00', overtimeIn: null, overtimeOut: null },
      ],
    })

    // Should not throw with 3 attendance rows
    const result = await generatePayrollSlipPdf(slip)
    expect(result).toBeInstanceOf(Buffer)
  })
})

// ── US-12.32 / US-12.33: slip layout by week source (inspects the pdfmake document) ──

type PdfCell = { text?: unknown; colSpan?: number; font?: string; alignment?: string; bold?: boolean }
type PdfTable = { headerRows: number; widths: string[]; body: PdfCell[][] }

/** Flatten a pdfmake `text` value (string, nodes, nested nodes) into the plain text it renders. */
function plainText(value: unknown): string {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.map(plainText).join('')
  if (value && typeof value === 'object' && 'text' in value) return plainText((value as { text: unknown }).text)
  return ''
}

/** Builds the slip PDF for real while capturing the document definition handed to pdfmake. */
async function buildSlipAndCaptureAttendanceTable(slip: PayrollSlipData) {
  const pdfmake = nodeRequire('pdfmake')
  const original = pdfmake.createPdf
  // pdfmake rewrites the definition while it lays the page out (widths become objects), so
  // take a copy at the moment it is handed over and still let the real PDF be built.
  let captured: { content: Array<{ table?: PdfTable }> } | null = null
  const spy = vi.spyOn(pdfmake, 'createPdf').mockImplementation(function (this: unknown, docDef: unknown, ...rest: unknown[]) {
    captured = structuredClone(docDef) as typeof captured
    return original.call(this, docDef, ...rest)
  })
  try {
    const buffer = await generatePayrollSlipPdf(slip)
    expect(spy).toHaveBeenCalledTimes(1)
    const docDef = captured as unknown as { content: Array<{ table?: PdfTable }> }
    const node = docDef.content.find((c) => c.table?.body?.[0]?.[0]?.text === 'Day')
    if (!node?.table) throw new Error('Attendance table not found in the slip document')
    return { buffer, table: node.table }
  } finally {
    spy.mockRestore()
  }
}

const NO_SLOTS = { beforeNoonIn: null, beforeNoonOut: null, afternoonIn: null, afternoonOut: null, overtimeIn: null, overtimeOut: null }

function makeApiSlipData(overrides: Partial<PayrollSlipData> = {}): PayrollSlipData {
  return makeSlipData({
    attendanceSource: 'ETIMEOFFICE',
    dailyAttendance: [
      { day: 'Thursday', date: '6 Mar', punches: '07:40–13:04, 13:56–17:47', regularHours: 8, overtimeHours: 1.25, ...NO_SLOTS },
      { day: 'Friday', date: '7 Mar', punches: '08:00–16:00', regularHours: 8, overtimeHours: 0, ...NO_SLOTS },
      { day: 'Saturday', date: '8 Mar', punches: '-', regularHours: 0, overtimeHours: 0, ...NO_SLOTS },
    ],
    regularHours: 16,
    overtimeHours: 1.25,
    ...overrides,
  })
}

describe('generatePayrollSlipPdf: API-week (eTimeOffice) layout', () => {
  it('has Day | Date | Punches | Reg Hrs | OT Hrs and no BN / AN / OT In-Out columns', async () => {
    const { table } = await buildSlipAndCaptureAttendanceTable(makeApiSlipData())

    const headers = table.body[0].map((cell) => plainText(cell.text))
    expect(headers).toEqual(['Day', 'Date', 'Punches', 'Reg Hrs', 'OT Hrs'])
    for (const old of ['BN In', 'BN Out', 'AN In', 'AN Out', 'OT In', 'OT Out']) {
      expect(headers).not.toContain(old)
    }
    expect(table.widths).toEqual(['auto', 'auto', '*', 'auto', 'auto'])
    expect(table.headerRows).toBe(1)
  })

  it('shows each day\'s Punches value, such as "07:40–13:04, 13:56–17:47"', async () => {
    const { table } = await buildSlipAndCaptureAttendanceTable(makeApiSlipData())

    const rows = table.body.slice(1, -1)
    expect(rows).toHaveLength(3)
    expect(plainText(rows[0][2].text)).toBe('07:40–13:04, 13:56–17:47')
    expect(plainText(rows[1][2].text)).toBe('08:00–16:00')
  })

  it('shows "-" for a day with no punches, and also when the punches value is missing', async () => {
    const slip = makeApiSlipData({
      dailyAttendance: [
        { day: 'Thursday', date: '6 Mar', punches: '-', regularHours: 0, overtimeHours: 0, ...NO_SLOTS },
        { day: 'Friday', date: '7 Mar', punches: null, regularHours: 0, overtimeHours: 0, ...NO_SLOTS },
        { day: 'Saturday', date: '8 Mar', regularHours: 0, overtimeHours: 0, ...NO_SLOTS },
      ],
    })

    const { table } = await buildSlipAndCaptureAttendanceTable(slip)

    expect(table.body.slice(1, -1).map((row) => plainText(row[2].text))).toEqual(['-', '-', '-'])
  })

  it('keeps each pair in one no-wrap piece so a long day wraps only after a comma', async () => {
    const slip = makeApiSlipData({
      dailyAttendance: [
        {
          day: 'Thursday',
          date: '6 Mar',
          punches: '07:00–08:00, 09:00–10:00, 11:00–12:00, 13:00–14:00, 15:00–16:00',
          regularHours: 5,
          overtimeHours: 0,
          ...NO_SLOTS,
        },
      ],
    })

    const { table } = await buildSlipAndCaptureAttendanceTable(slip)
    const cell = table.body[1][2]

    const nodes = cell.text as Array<{ text: string; noWrap?: boolean }>
    const pairNodes = nodes.filter((n) => n.noWrap)
    expect(pairNodes.map((n) => n.text)).toEqual([
      '07:00–08:00', '09:00–10:00', '11:00–12:00', '13:00–14:00', '15:00–16:00',
    ])
    // The only wrap points are the ", " separators between pairs.
    expect(nodes.filter((n) => !n.noWrap).every((n) => n.text === ', ')).toBe(true)
    expect(cell.font).toBe('Courier')
    expect(cell.alignment).toBe('left')
  })

  it('prints Reg Hrs and OT Hrs to two decimals, matching the approved grid hours', async () => {
    const { table } = await buildSlipAndCaptureAttendanceTable(makeApiSlipData())

    const rows = table.body.slice(1, -1)
    expect(rows.map((r) => plainText(r[3].text))).toEqual(['8.00', '8.00', '0.00'])
    expect(rows.map((r) => plainText(r[4].text))).toEqual(['1.25', '0.00', '0.00'])
  })

  it('ends with a TOTAL row spanning the first three columns, with the slip totals', async () => {
    const { table } = await buildSlipAndCaptureAttendanceTable(makeApiSlipData())

    const total = table.body[table.body.length - 1]
    expect(total).toHaveLength(5)
    expect(plainText(total[0].text)).toBe('TOTAL')
    expect(total[0].colSpan).toBe(3)
    expect(plainText(total[3].text)).toBe('16.00')
    expect(plainText(total[4].text)).toBe('1.25')
  })

  it('every body row has the same number of cells as the header', async () => {
    const { table } = await buildSlipAndCaptureAttendanceTable(makeApiSlipData())

    expect(table.body.every((row) => row.length === 5)).toBe(true)
  })

  it('builds a real PDF buffer for the Punches layout (en dash and Courier render without error)', async () => {
    const { buffer } = await buildSlipAndCaptureAttendanceTable(makeApiSlipData())

    expect(buffer).toBeInstanceOf(Buffer)
    expect(buffer.subarray(0, 5).toString('latin1')).toBe('%PDF-')
  })
})

// ── PDF amount font: pdfmake's standard fonts have no ₹ glyph ──

/** Builds a PDF for real and returns the document definition pdfmake was handed. */
async function captureDocDef(build: () => Promise<unknown>): Promise<unknown> {
  const pdfmake = nodeRequire('pdfmake')
  const original = pdfmake.createPdf
  let captured: unknown = null
  const spy = vi.spyOn(pdfmake, 'createPdf').mockImplementation(function (this: unknown, docDef: unknown, ...rest: unknown[]) {
    captured = structuredClone(docDef)
    return original.call(this, docDef, ...rest)
  })
  try {
    await build()
  } finally {
    spy.mockRestore()
  }
  return captured
}

/** Every node in a document definition whose own text contains ₹: amount cells and the hourly rate in a slip label. */
function amountCells(node: unknown, inline = false): Array<PdfCell & { inline: boolean }> {
  if (Array.isArray(node)) return node.flatMap((child) => amountCells(child, inline))
  if (!node || typeof node !== 'object') return []
  const cell = node as PdfCell
  const own = typeof cell.text === 'string' && cell.text.includes('₹') ? [{ ...cell, inline }] : []
  // A node inside another node's text array is a run of a sentence, not a cell to align.
  const children = Object.entries(node).flatMap(([key, value]) => amountCells(value, inline || (key === 'text' && Array.isArray(value))))
  return [...own, ...children]
}

describe('PDF amount font', () => {
  it('draws every ₹ amount in the summary PDF with the rupee font', async () => {
    vi.mocked(prisma.payrollRun.findUnique).mockResolvedValue(makePayrollRun() as never)

    const cells = amountCells(await captureDocDef(() => generatePayrollSummaryPdf('run-uuid-1')))

    expect(cells.length).toBeGreaterThan(0)
    expect(cells.filter((c) => c.font !== AMOUNT_FONT)).toEqual([])
    expect(cells.filter((c) => c.alignment !== 'right' && !c.inline)).toEqual([])
  })

  it('draws every ₹ amount in a payslip with the rupee font', async () => {
    const cells = amountCells(await captureDocDef(() => generatePayrollSlipPdf(makeApiSlipData())))

    expect(cells.length).toBeGreaterThan(0)
    expect(cells.filter((c) => c.font !== AMOUNT_FONT)).toEqual([])
    expect(cells.filter((c) => c.alignment !== 'right' && !c.inline)).toEqual([])
  })

  it('registers a font file that has a glyph for ₹ (U+20B9)', async () => {
    await generatePayrollSlipPdf(makeApiSlipData())
    const registered = nodeRequire('pdfmake').fonts[AMOUNT_FONT] as { normal: string; bold: string }
    const fontkit = nodeRequire('fontkit') as {
      openSync: (path: string) => { hasGlyphForCodePoint: (codePoint: number) => boolean }
    }

    for (const file of [registered.normal, registered.bold]) {
      expect(fontkit.openSync(file).hasGlyphForCodePoint(0x20b9)).toBe(true)
    }
  })
})

describe('generatePayrollSlipPdf: Excel-era layout is unchanged', () => {
  const EXCEL_HEADERS = ['Day', 'Date', 'BN In', 'BN Out', 'AN In', 'AN Out', 'OT In', 'OT Out', 'Reg Hrs', 'OT Hrs']

  it('keeps the six In/Out columns and no Punches column for an Excel slip', async () => {
    const { table } = await buildSlipAndCaptureAttendanceTable(makeSlipData({ attendanceSource: 'EXCEL' }))

    const headers = table.body[0].map((cell) => plainText(cell.text))
    expect(headers).toEqual(EXCEL_HEADERS)
    expect(headers).not.toContain('Punches')
    expect(table.widths).toHaveLength(10)
  })

  it('keeps the six-column layout for a snapshot with no attendanceSource (pre-F12)', async () => {
    const slip = makeSlipData()
    expect(slip.attendanceSource).toBeUndefined()

    const { table } = await buildSlipAndCaptureAttendanceTable(slip)

    expect(table.body[0].map((cell) => plainText(cell.text))).toEqual(EXCEL_HEADERS)
  })

  it('still prints the slot times and hours, with TOTAL spanning eight columns', async () => {
    const { table } = await buildSlipAndCaptureAttendanceTable(makeSlipData({ attendanceSource: 'EXCEL' }))

    const first = table.body[1]
    expect(first.map((c) => plainText(c.text))).toEqual([
      'Thursday', '6 Mar', '09:00', '13:00', '14:00', '18:00', '18:00', '20:00', '8.00', '2.00',
    ])
    const total = table.body[table.body.length - 1]
    expect(total[0].colSpan).toBe(8)
    expect(total).toHaveLength(10)
  })

  it('ignores a punches value on an Excel slip', async () => {
    const slip = makeSlipData({
      attendanceSource: 'EXCEL',
      dailyAttendance: [
        { day: 'Thursday', date: '6 Mar', punches: '07:40–13:04', regularHours: 8, overtimeHours: 0, ...NO_SLOTS, beforeNoonIn: '09:00' },
      ],
    })

    const { table } = await buildSlipAndCaptureAttendanceTable(slip)

    expect(table.body[0].map((c) => plainText(c.text))).not.toContain('Punches')
    expect(table.body[1].map((c) => plainText(c.text))).not.toContain('07:40–13:04')
  })
})

// ── US-07.3: generatePayrollSlipsZip ──────────────────────────────────────

describe('generatePayrollSlipsZip', () => {
  beforeEach(() => {
    vi.mocked(prisma.payrollRun.findUnique).mockResolvedValue(makePayrollRun() as never)
    vi.mocked(prisma.attendanceRecord.findMany).mockResolvedValue(
      makeAttendanceRecords('emp-uuid-1') as never,
    )
    // An Excel-era week: the zip keeps the six-column slot layout and loads no punches.
    vi.mocked(prisma.attendanceUpload.findFirst).mockResolvedValue({ id: 'upload-uuid-1', source: 'EXCEL' } as never)
    vi.mocked(prisma.attendancePunch.findMany).mockResolvedValue([])
    vi.mocked(prisma.payrollAdjustmentApplication.findMany).mockResolvedValue([])
    vi.mocked(prisma.$transaction).mockResolvedValue([{ count: 0 }, { count: 1 }])
  })

  it('returns ZIP with correct fileName', async () => {
    const result = await generatePayrollSlipsZip('run-uuid-1')

    expect(result.fileName).toBe('payroll_slips_06Mar_12Mar.zip')
  })

  it('returns a buffer and filters by active upload', async () => {
    const result = await generatePayrollSlipsZip('run-uuid-1')

    expect(result.buffer).toBeInstanceOf(Buffer)
    expect(prisma.attendanceRecord.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          attendanceUpload: { isActiveForPayrollWeek: true },
        }),
      }),
    )
  })

  it('throws PAYROLL_RUN_NOT_FOUND when run does not exist', async () => {
    vi.mocked(prisma.payrollRun.findUnique).mockResolvedValue(null)

    await expect(generatePayrollSlipsZip('nonexistent-id')).rejects.toMatchObject({
      code: 'PAYROLL_RUN_NOT_FOUND',
    })
  })

  it('throws PAYROLL_NOT_APPROVED when run is not approved', async () => {
    vi.mocked(prisma.payrollRun.findUnique).mockResolvedValue(
      makePayrollRun({ status: 'DRAFT' }) as never,
    )

    await expect(generatePayrollSlipsZip('run-uuid-1')).rejects.toMatchObject({
      code: 'PAYROLL_NOT_APPROVED',
    })
  })

  it('queries runEmployees filtered by current revision to prevent duplicates on revised runs', async () => {
    vi.mocked(prisma.payrollRun.findUnique).mockResolvedValue(
      makePayrollRun({ status: 'REVISED' }) as never,
    )

    await generatePayrollSlipsZip('run-uuid-1')

    expect(prisma.payrollRun.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        include: expect.objectContaining({
          runEmployees: expect.objectContaining({
            where: { payrollRevision: { isCurrent: true } },
          }),
        }),
      }),
    )
  })

  // ── US-12.32 / US-12.33: the week's source picks the layout and where punches come from ──

  /** The slip snapshots the zip run saved, as the JSON that was stored. */
  function savedSlips(): PayrollSlipData[] {
    const call = vi.mocked(prisma.invoiceSnapshot.createMany).mock.calls[0][0] as unknown as {
      data: Array<{ invoiceSnapshotJson: PayrollSlipData }>
    }
    return call.data.map((d) => d.invoiceSnapshotJson)
  }

  function punchRow(over: {
    date: string
    pairIndex: number
    position: 'IN' | 'OUT'
    original: string | null
    current: string | null
    source?: 'API' | 'MANUAL'
    employeeId?: string
  }) {
    return {
      id: `p-${over.date}-${over.pairIndex}-${over.position}`,
      employeeId: over.employeeId ?? 'emp-uuid-1',
      punchDate: new Date(`${over.date}T00:00:00.000Z`),
      pairIndex: over.pairIndex,
      position: over.position,
      source: over.source ?? 'API',
      originalTime: over.original,
      currentTime: over.current,
      note: null,
    }
  }

  describe('for an eTimeOffice week', () => {
    beforeEach(() => {
      vi.mocked(prisma.attendanceUpload.findFirst).mockResolvedValue({ id: 'upload-api', source: 'ETIMEOFFICE' } as never)
      vi.mocked(prisma.attendancePunch.findMany).mockResolvedValue([
        // 6 Mar: two complete pairs, rows deliberately out of order.
        punchRow({ date: '2025-03-06', pairIndex: 1, position: 'OUT', original: '17:47', current: '17:47' }),
        punchRow({ date: '2025-03-06', pairIndex: 0, position: 'IN', original: '07:40', current: '07:40' }),
        punchRow({ date: '2025-03-06', pairIndex: 1, position: 'IN', original: '13:56', current: '13:56' }),
        punchRow({ date: '2025-03-06', pairIndex: 0, position: 'OUT', original: '13:04', current: '13:04' }),
        // 7 Mar: an edited out punch (17:47 -> 18:00) looks like any other.
        punchRow({ date: '2025-03-07', pairIndex: 0, position: 'IN', original: '07:40', current: '07:40' }),
        punchRow({ date: '2025-03-07', pairIndex: 0, position: 'OUT', original: '17:47', current: '18:00' }),
        // 8 Mar: a hand-added pair.
        punchRow({ date: '2025-03-08', pairIndex: 0, position: 'IN', original: null, current: '08:00', source: 'MANUAL' }),
        punchRow({ date: '2025-03-08', pairIndex: 0, position: 'OUT', original: null, current: '16:00', source: 'MANUAL' }),
        // 9 Mar: an incomplete pair adds no punches to the slip.
        punchRow({ date: '2025-03-09', pairIndex: 0, position: 'IN', original: '18:26', current: '18:26' }),
      ] as never)
    })

    it('loads the week\'s source row and the live punches of the run\'s employees only', async () => {
      await generatePayrollSlipsZip('run-uuid-1')

      expect(prisma.attendanceUpload.findFirst).toHaveBeenCalledWith({
        where: {
          payrollWeekStartDate: WEEK_START,
          payrollWeekEndDate: WEEK_END,
          isActiveForPayrollWeek: true,
        },
        select: { id: true, source: true },
      })
      expect(prisma.attendancePunch.findMany).toHaveBeenCalledTimes(1)
      const where = vi.mocked(prisma.attendancePunch.findMany).mock.calls[0][0]?.where
      expect(where).toEqual({
        attendanceUploadId: 'upload-api',
        correctionId: null, // the live set, never a correction draft
        employeeId: { in: ['emp-uuid-1'] },
        currentTime: { not: null }, // deleted punches are left out
      })
    })

    it('writes the Punches values and the eTimeOffice source into the saved slip', async () => {
      await generatePayrollSlipsZip('run-uuid-1')

      const [slip] = savedSlips()
      expect(slip.attendanceSource).toBe('ETIMEOFFICE')
      expect(slip.dailyAttendance.map((r) => r.punches)).toEqual([
        '07:40–13:04, 13:56–17:47', // 6 Mar, paired and ordered
        '07:40–18:00', // 7 Mar, edited: no marker
        '08:00–16:00', // 8 Mar, hand-added: same look
        '-', // 9 Mar, incomplete pair only
        '-', // 10 Mar, no punches
        '-', // 11 Mar, no punches
      ])
    })

    it('keeps Reg Hrs and OT Hrs from the attendance records', async () => {
      await generatePayrollSlipsZip('run-uuid-1')

      const [slip] = savedSlips()
      expect(slip.dailyAttendance.map((r) => r.regularHours)).toEqual([8, 8, 8, 8, 6, 8])
      expect(slip.dailyAttendance.map((r) => r.overtimeHours)).toEqual([2, 0, 0, 3, 0, 1])
    })

    it('saves one slip per run employee, so a zero-hour employee (no run row) gets none', async () => {
      await generatePayrollSlipsZip('run-uuid-1')

      expect(savedSlips()).toHaveLength(1)
      expect(savedSlips()[0].employeeDbId).toBe('emp-uuid-1')
    })

    it('does not mix in another employee\'s punches', async () => {
      vi.mocked(prisma.attendancePunch.findMany).mockResolvedValue([
        punchRow({ date: '2025-03-06', pairIndex: 0, position: 'IN', original: '09:00', current: '09:00', employeeId: 'emp-other' }),
        punchRow({ date: '2025-03-06', pairIndex: 0, position: 'OUT', original: '10:00', current: '10:00', employeeId: 'emp-other' }),
      ] as never)

      await generatePayrollSlipsZip('run-uuid-1')

      expect(savedSlips()[0].dailyAttendance.every((r) => r.punches === '-')).toBe(true)
    })

    it('still returns the zip when the week has no punches at all', async () => {
      vi.mocked(prisma.attendancePunch.findMany).mockResolvedValue([])

      const result = await generatePayrollSlipsZip('run-uuid-1')

      expect(result.fileName).toBe('payroll_slips_06Mar_12Mar.zip')
      expect(savedSlips()[0].dailyAttendance.every((r) => r.punches === '-')).toBe(true)
    })

    it('fails the zip when the punches cannot be loaded, and saves no snapshots', async () => {
      vi.mocked(prisma.attendancePunch.findMany).mockRejectedValue(new Error('db down'))

      await expect(generatePayrollSlipsZip('run-uuid-1')).rejects.toThrow('db down')
      expect(prisma.invoiceSnapshot.createMany).not.toHaveBeenCalled()
    })
  })

  describe('for an Excel-era week', () => {
    it('loads no punches and keeps the six-column slip', async () => {
      // The outer beforeEach already returns an EXCEL upload.
      await generatePayrollSlipsZip('run-uuid-1')

      expect(prisma.attendancePunch.findMany).not.toHaveBeenCalled()
      const [slip] = savedSlips()
      expect(slip.attendanceSource).toBe('EXCEL')
      expect(slip.dailyAttendance[0]).not.toHaveProperty('punches')
      expect(slip.dailyAttendance[0].beforeNoonIn).toBe('09:00')
    })
  })

  describe('for a week with no attendance row', () => {
    it('falls back to the six-column slip and loads no punches', async () => {
      vi.mocked(prisma.attendanceUpload.findFirst).mockResolvedValue(null)

      await generatePayrollSlipsZip('run-uuid-1')

      expect(prisma.attendancePunch.findMany).not.toHaveBeenCalled()
      expect(savedSlips()[0].attendanceSource).toBe('EXCEL')
    })
  })
})

// ── US-07.4: markInvoiceSnapshotsCleaned ──────────────────────────────────

describe('markInvoiceSnapshotsCleaned', () => {
  it('calls updateMany with temporaryFileDeletedAt set', async () => {
    vi.mocked(prisma.invoiceSnapshot.updateMany).mockResolvedValue({ count: 3 })

    await markInvoiceSnapshotsCleaned('run-uuid-1')

    expect(vi.mocked(prisma.invoiceSnapshot.updateMany)).toHaveBeenCalledWith({
      where: { payrollRunId: 'run-uuid-1' },
      data: expect.objectContaining({
        temporaryFileDeletedAt: expect.any(Date),
      }),
    })
  })
})

// ── #73: the payslip itemises each approved adjustment applied that week ──

function adjustmentApp(over: {
  type: 'ADDITION' | 'DEDUCTION'
  reason: string
  amount: number
  createdAt?: string
  employeeId?: string
}) {
  return {
    employeeId: over.employeeId ?? 'emp-uuid-1',
    appliedAmount: over.amount,
    payrollAdjustment: {
      adjustmentType: over.type,
      reason: over.reason,
      createdAt: new Date(over.createdAt ?? '2025-03-01T00:00:00.000Z'),
    },
  }
}

/** The payslip's Description | Amount table, as label / amount text pairs. */
async function earningsRows(slip: PayrollSlipData) {
  const docDef = (await captureDocDef(() => generatePayrollSlipPdf(slip))) as { content: Array<{ table?: PdfTable }> }
  const node = docDef.content.find((c) => c.table?.body?.[0]?.[0]?.text === 'Description')
  if (!node?.table) throw new Error('Earnings table not found in the slip document')
  return node.table.body.slice(1).map((row) => ({
    label: plainText(row[0].text),
    amount: plainText(row[1].text),
    cells: row,
  }))
}

describe('buildSlipAdjustmentLines', () => {
  it('lists each application with its type, reason and amount, additions first, oldest first', () => {
    const { lines, mismatched } = buildSlipAdjustmentLines(
      [
        adjustmentApp({ type: 'DEDUCTION', reason: 'Uniform', amount: 250, createdAt: '2025-03-02T00:00:00Z' }),
        adjustmentApp({ type: 'DEDUCTION', reason: 'Advance recovery', amount: 1000, createdAt: '2025-02-01T00:00:00Z' }),
        adjustmentApp({ type: 'ADDITION', reason: 'Festival bonus', amount: 500 }),
      ],
      { additions: 500, deductions: 1250 },
    )

    expect(mismatched).toEqual([])
    expect(lines).toEqual([
      { type: 'ADDITION', reason: 'Festival bonus', amount: 500 },
      { type: 'DEDUCTION', reason: 'Advance recovery', amount: 1000 },
      { type: 'DEDUCTION', reason: 'Uniform', amount: 250 },
    ])
  })

  it('the listed amounts sum to the Additions and Deductions totals (to the paisa)', () => {
    const totals = { additions: 0.3, deductions: 333.33 }
    const { lines } = buildSlipAdjustmentLines(
      [
        adjustmentApp({ type: 'ADDITION', reason: 'A', amount: 0.1 }),
        adjustmentApp({ type: 'ADDITION', reason: 'B', amount: 0.2 }),
        adjustmentApp({ type: 'DEDUCTION', reason: 'C', amount: 111.11 }),
        adjustmentApp({ type: 'DEDUCTION', reason: 'D', amount: 222.22 }),
      ],
      totals,
    )
    const sum = (type: string) =>
      Math.round(lines.filter((l) => l.type === type).reduce((s, l) => s + l.amount * 100, 0))
    expect(sum('ADDITION')).toBe(Math.round(totals.additions * 100))
    expect(sum('DEDUCTION')).toBe(Math.round(totals.deductions * 100))
  })

  it('leaves out a type whose lines do not add up to its stored total, and reports it', () => {
    const { lines, mismatched } = buildSlipAdjustmentLines(
      [
        adjustmentApp({ type: 'ADDITION', reason: 'Bonus', amount: 500 }),
        adjustmentApp({ type: 'DEDUCTION', reason: 'Uniform', amount: 250 }),
      ],
      { additions: 500, deductions: 300 },
    )
    expect(mismatched).toEqual(['DEDUCTION'])
    expect(lines).toEqual([{ type: 'ADDITION', reason: 'Bonus', amount: 500 }])
  })

  it('returns no lines when there are no applications', () => {
    expect(buildSlipAdjustmentLines([], { additions: 0, deductions: 0 })).toEqual({ lines: [], mismatched: [] })
  })

  it('accepts Decimal-like amounts and names a blank reason by its type', () => {
    const { lines } = buildSlipAdjustmentLines(
      [{ ...adjustmentApp({ type: 'ADDITION', reason: '  ', amount: 0 }), appliedAmount: { toNumber: () => 75 } } as never],
      { additions: 75, deductions: 0 },
    )
    expect(lines).toEqual([{ type: 'ADDITION', reason: 'Addition', amount: 75 }])
  })
})

describe('buildSlipData: adjustment lines', () => {
  const base = {
    runEmployee: makeRunEmployee({ additions: 500, deductions: 1250 }),
    weekStart: WEEK_START,
    weekEnd: WEEK_END,
    payrollRunId: 'run-uuid-1',
    payrollRevisionId: 'rev-uuid-1',
    attendanceRecords: [],
    generatedAt: new Date('2025-03-14T10:00:00.000Z'),
  }

  it('carries the itemised lines when they match the totals', () => {
    const slip = buildSlipData({
      ...base,
      adjustmentApplications: [
        adjustmentApp({ type: 'ADDITION', reason: 'Festival bonus', amount: 500 }),
        adjustmentApp({ type: 'DEDUCTION', reason: 'Advance recovery', amount: 1000 }),
        adjustmentApp({ type: 'DEDUCTION', reason: 'Uniform', amount: 250, createdAt: '2025-03-05T00:00:00Z' }),
      ],
    })
    expect(slip.adjustmentLines).toHaveLength(3)
  })

  it('has no adjustmentLines key when the employee had no adjustments', () => {
    const slip = buildSlipData({ ...base, runEmployee: makeRunEmployee({ additions: 0, deductions: 0 }) })
    expect(slip).not.toHaveProperty('adjustmentLines')
  })

  it('warns and keeps only the totals when the breakdown disagrees', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const slip = buildSlipData({
      ...base,
      adjustmentApplications: [adjustmentApp({ type: 'DEDUCTION', reason: 'Uniform', amount: 250 })],
    })
    expect(slip).not.toHaveProperty('adjustmentLines')
    expect(warn).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })
})

describe('generatePayrollSlipPdf: itemised adjustments', () => {
  it('lists each adjustment indented under its total, deductions in brackets', async () => {
    const rows = await earningsRows(
      makeSlipData({
        additions: 500,
        deductions: 1250,
        adjustmentLines: [
          { type: 'ADDITION', reason: 'Festival bonus', amount: 500 },
          { type: 'DEDUCTION', reason: 'Advance recovery (week 3 of 5)', amount: 1000 },
          { type: 'DEDUCTION', reason: 'Uniform', amount: 250 },
        ],
      }),
    )
    const labels = rows.map((r) => r.label)
    const additionsAt = labels.indexOf('Additions')
    const deductionsAt = labels.indexOf('Deductions')

    expect(rows[additionsAt + 1]).toMatchObject({ label: 'Festival bonus', amount: '₹500.00' })
    expect(rows[deductionsAt + 1]).toMatchObject({ label: 'Advance recovery (week 3 of 5)', amount: '(₹1,000.00)' })
    expect(rows[deductionsAt + 2]).toMatchObject({ label: 'Uniform', amount: '(₹250.00)' })
    expect(labels[deductionsAt + 3]).toBe('NET PAYABLE')
    for (const row of [rows[additionsAt + 1], rows[deductionsAt + 1], rows[deductionsAt + 2]]) {
      expect(row.cells[1].font).toBe(AMOUNT_FONT)
      expect(row.cells[1].alignment).toBe('right')
    }
  })

  it('a slip without adjustment lines has the same table as before', async () => {
    const before = await earningsRows(makeSlipData())
    const withEmpty = await earningsRows(makeSlipData({ adjustmentLines: [] }))

    expect(before.map((r) => r.label)).toEqual([
      expect.stringContaining('Regular Pay'),
      expect.stringContaining('OT Pay'),
      'Gross Wage',
      'Additions',
      'Deductions',
      'NET PAYABLE',
    ])
    expect(withEmpty.map((r) => [r.label, r.amount])).toEqual(before.map((r) => [r.label, r.amount]))
  })

  it('a long reason sits in the wrapping column and a ₹ in it uses the amount font', async () => {
    const reason = `Advance against wages taken on 3 March for a family function, recovered in five weekly instalments of ₹1,000 each until fully repaid`
    const slip = makeSlipData({
      additions: 0,
      deductions: 1000,
      adjustmentLines: [{ type: 'DEDUCTION', reason, amount: 1000 }],
    })
    const docDef = await captureDocDef(() => generatePayrollSlipPdf(slip))
    const node = (docDef as { content: Array<{ table?: PdfTable }> }).content.find(
      (c) => c.table?.body?.[0]?.[0]?.text === 'Description',
    )!
    expect(node.table!.widths[0]).toBe('*')
    expect(plainText(node.table!.body.find((row) => plainText(row[0].text) === reason)![0].text)).toBe(reason)

    const cells = amountCells(docDef)
    expect(cells.filter((c) => c.font !== AMOUNT_FONT)).toEqual([])
    expect(cells.filter((c) => c.alignment !== 'right' && !c.inline)).toEqual([])
  })
})

describe('generatePayrollSlipsZip: adjustment lines', () => {
  beforeEach(() => {
    vi.mocked(prisma.payrollRun.findUnique).mockResolvedValue(
      makePayrollRun({ runEmployees: [makeRunEmployee({ additions: 500, deductions: 1250 })] }) as never,
    )
    vi.mocked(prisma.attendanceRecord.findMany).mockResolvedValue(makeAttendanceRecords('emp-uuid-1') as never)
    vi.mocked(prisma.attendanceUpload.findFirst).mockResolvedValue({ id: 'upload-uuid-1', source: 'EXCEL' } as never)
    vi.mocked(prisma.attendancePunch.findMany).mockResolvedValue([])
    vi.mocked(prisma.$transaction).mockResolvedValue([{ count: 0 }, { count: 1 }])
  })

  it('loads only approved, non-reversed applications of the printed revision and week', async () => {
    vi.mocked(prisma.payrollAdjustmentApplication.findMany).mockResolvedValue([])
    await generatePayrollSlipsZip('run-uuid-1')

    expect(prisma.payrollAdjustmentApplication.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          payrollRunId: 'run-uuid-1',
          payrollRevisionId: 'rev-uuid-1',
          payrollWeekStartDate: WEEK_START,
          employeeId: { in: ['emp-uuid-1'] },
          approvalStatus: 'APPROVED',
          isReversed: false,
        },
      }),
    )
  })

  it('saves each employee\'s lines in the slip snapshot', async () => {
    vi.mocked(prisma.payrollAdjustmentApplication.findMany).mockResolvedValue([
      adjustmentApp({ type: 'ADDITION', reason: 'Festival bonus', amount: 500 }),
      adjustmentApp({ type: 'DEDUCTION', reason: 'Advance recovery', amount: 1000 }),
      adjustmentApp({ type: 'DEDUCTION', reason: 'Uniform', amount: 250, createdAt: '2025-03-04T00:00:00Z' }),
      adjustmentApp({ type: 'DEDUCTION', reason: 'Someone else', amount: 99, employeeId: 'emp-other' }),
    ] as never)
    await generatePayrollSlipsZip('run-uuid-1')

    const call = vi.mocked(prisma.invoiceSnapshot.createMany).mock.calls[0][0] as unknown as {
      data: Array<{ invoiceSnapshotJson: PayrollSlipData }>
    }
    expect(call.data[0].invoiceSnapshotJson.adjustmentLines).toEqual([
      { type: 'ADDITION', reason: 'Festival bonus', amount: 500 },
      { type: 'DEDUCTION', reason: 'Advance recovery', amount: 1000 },
      { type: 'DEDUCTION', reason: 'Uniform', amount: 250 },
    ])
  })
})

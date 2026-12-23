// @vitest-environment node
import { createRequire } from 'node:module'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// The summary Excel and PDF in each payment state. report.service.test.ts covers the payments-off layout in full.

const nodeRequire = createRequire(import.meta.url)

const { findRun, getWeekSettlements } = vi.hoisted(() => ({ findRun: vi.fn(), getWeekSettlements: vi.fn() }))
vi.mock('@/lib/prisma', () => ({ default: { payrollRun: { findUnique: findRun } } }))
vi.mock('@/features/salary-payments/services/balance.service', () => ({ getWeekSettlements }))

import * as XLSX from 'xlsx'
import { GET } from '@/app/api/payroll/reports/[payrollRunId]/summary/route'
import type { WeekSettlements } from '@/features/salary-payments/types/salary-payments.types'
import { AMOUNT_FONT, generatePayrollSummaryPdf, generatePayrollSummaryXlsx } from '../services/report.service'

const HEADERS_18 = [
  'Sl No.', 'Emp ID', 'Emp Name', 'GPay No.', 'WhatsApp No.', 'Bank Acct.', 'Paid Name (if diff.)', 'Salary from',
  'Salary to', 'Reg. Hrs Pay', 'Overtime Hrs Pay', 'Additions', 'Deductions', 'Net Pay', 'Paid', 'Balance',
  'Payment Date', 'Payment Reference',
]
const HEADERS_16 = HEADERS_18.filter((header) => header !== 'Paid' && header !== 'Balance')

const runEmployee = (id: string, code: string, netPayable: number) => ({
  employeeId: id, regularPay: netPayable, overtimePay: 0, additions: 0, deductions: 0, netPayable,
  employee: { id, employeeId: code, employeeName: `Name ${id}`, gPay: null, whatsappNumber: '9567031213', bankAccount: '0009' },
})
const RUN = {
  id: 'run-1',
  status: 'APPROVED',
  payrollWeekStartDate: new Date('2025-03-06T00:00:00Z'),
  payrollWeekEndDate: new Date('2025-03-12T00:00:00Z'),
  totalRegularPay: 2650, totalOvertimePay: 0, totalAdditions: 0, totalDeductions: 0, totalNetPayable: 2650,
  runEmployees: [runEmployee('anita', 'EMP-001', 2950), runEmployee('bala', 'EMP-002', -300)],
}

const OFF: WeekSettlements = { state: 'OFF' }
const NOT_SET_UP: WeekSettlements = { state: 'NOT_SET_UP' }
const NOTHING = { paidPaise: 0, balancePaise: 0, status: 'NOTHING_DUE' as const, paymentDates: [], paidToNames: [] }
const BEFORE: WeekSettlements = {
  state: 'BEFORE_TRACKING',
  employees: { anita: { ...NOTHING, paidPaise: 295000, status: 'PAID' }, bala: NOTHING },
}
const TRACKED: WeekSettlements = {
  state: 'TRACKED',
  employees: {
    anita: {
      paidPaise: 120050,
      balancePaise: 174950,
      status: 'PART_PAID',
      paymentDates: ['2025-03-13', '2025-03-20'],
      paidToNames: ['Ravi ₹', 'Meena'],
    },
    bala: NOTHING,
  },
}

async function sheet(week: WeekSettlements) {
  getWeekSettlements.mockResolvedValue(week)
  const { buffer } = await generatePayrollSummaryXlsx('run-1')
  // sheetStubs keeps the totals row's SUM cells, which are written without a cached value.
  const ws = XLSX.read(buffer, { cellNF: true, cellFormula: true, sheetStubs: true }).Sheets.Summary
  const headers = Array.from({ length: 19 }, (_, c) => ws[XLSX.utils.encode_cell({ r: 4, c })]?.v).filter(Boolean)
  return { ws, headers }
}

type Cell = { text?: unknown; colSpan?: number; font?: string; alignment?: string }
type Table = { widths: unknown[]; body: Cell[][] }

async function pdfTable(week: WeekSettlements): Promise<Table> {
  getWeekSettlements.mockResolvedValue(week)
  const pdfmake = nodeRequire('pdfmake')
  const original = pdfmake.createPdf
  let captured: Table | undefined
  // Cloned first, because pdfmake writes its measurements into the definition.
  const spy = vi.spyOn(pdfmake, 'createPdf').mockImplementation(function (this: unknown, docDef: unknown, ...rest: unknown[]) {
    captured = structuredClone((docDef as { content: Array<{ table?: Table }> }).content.find((node) => node.table)?.table)
    return original.call(this, docDef, ...rest)
  })
  try {
    await generatePayrollSummaryPdf('run-1')
  } finally {
    spy.mockRestore()
  }
  return captured!
}
const plain = (text: unknown): string =>
  Array.isArray(text) ? text.map(plain).join('') : typeof text === 'object' && text ? plain((text as Cell).text) : String(text ?? '')
const column = (table: Table, header: string) => table.body[0].findIndex((cell) => plain(cell.text) === header)

beforeEach(() => {
  vi.clearAllMocks()
  findRun.mockResolvedValue(RUN)
})

describe('summary Excel', () => {
  it('asks for the run\'s week and employees', async () => {
    await sheet(TRACKED)
    expect(getWeekSettlements).toHaveBeenCalledWith('2025-03-06', ['anita', 'bala'])
  })

  it.each([['not set up', NOT_SET_UP], ['before tracking', BEFORE], ['tracked', TRACKED]])(
    '%s: 18 columns in order, with merges, widths and text formats that cover them',
    async (_name, week) => {
      const { ws, headers } = await sheet(week)
      expect(headers).toEqual(HEADERS_18)
      expect(ws['!merges']!.map(XLSX.utils.encode_range)).toEqual(['A1:R1', 'A2:R2', 'A3:R3'])
      expect(ws.Q5.v).toBe('Payment Date')
      expect(ws.R5.v).toBe('Payment Reference')
      expect(ws.R6.v).toBe('2025-10-EMP-001')
      expect(ws.E6.z).toBe('@')
      expect(ws.F6.z).toBe('@')
      expect(ws.N8).toMatchObject({ f: 'SUM(N6:N7)', z: '"₹"#,##0' })
    },
  )

  it('tracked: names, dates, amounts and totals, formatted like net pay', async () => {
    const { ws } = await sheet(TRACKED)
    expect(ws.G6.v).toBe('Ravi ₹, Meena')
    expect(ws.Q6.v).toBe('13 Mar 2025, 20 Mar 2025')
    expect(ws.O6).toMatchObject({ t: 'n', v: 1200.5, z: '"₹"#,##0.00' })
    expect(ws.P6).toMatchObject({ t: 'n', v: 1749.5, z: '"₹"#,##0.00' })
    expect(ws.O7).toMatchObject({ t: 'n', v: 0, z: '"₹"#,##0' })
    expect([ws.G7, ws.Q7]).toEqual([undefined, undefined])
    expect(ws.O8).toMatchObject({ f: 'SUM(O6:O7)', z: '"₹"#,##0.00' })
    expect(ws.P8).toMatchObject({ f: 'SUM(P6:P7)', z: '"₹"#,##0.00' })
  })

  it('before tracking: paid is net pay, at least 0, with no names or dates', async () => {
    const { ws } = await sheet(BEFORE)
    expect([ws.O6.v, ws.O7.v, ws.P6.v, ws.P7.v]).toEqual([2950, 0, 0, 0])
    expect([ws.G6, ws.Q6]).toEqual([undefined, undefined])
    expect(ws.O8).toMatchObject({ f: 'SUM(O6:O7)', z: '"₹"#,##0' })
    expect(ws.P8.f).toBe('SUM(P6:P7)')
  })

  it('not set up: the four cells and both totals are empty', async () => {
    const { ws } = await sheet(NOT_SET_UP)
    for (const ref of ['G6', 'O6', 'P6', 'Q6', 'G7', 'O7', 'P7', 'Q7', 'O8', 'P8']) expect(ws[ref], ref).toBeUndefined()
  })

  it('follows the switch on every download', async () => {
    const before = await sheet(TRACKED)
    const off = await sheet(OFF)
    expect(off.headers).toEqual(HEADERS_16)
    expect(off.ws['!merges']!.map(XLSX.utils.encode_range)).toEqual(['A1:P1', 'A2:P2', 'A3:P3'])
    expect([off.ws.G6, off.ws.O6, off.ws.O8]).toEqual([undefined, undefined, undefined])
    expect((await sheet(TRACKED)).ws).toEqual(before.ws)
  })
})

describe('summary PDF', () => {
  it.each([['off', OFF, HEADERS_16], ['not set up', NOT_SET_UP, HEADERS_18], ['before tracking', BEFORE, HEADERS_18], ['tracked', TRACKED, HEADERS_18]])(
    '%s: every row and the widths match the headers',
    async (_name, week, headers) => {
      const table = await pdfTable(week)
      expect(table.body[0].map((cell) => plain(cell.text))).toEqual(headers)
      expect(table.widths).toHaveLength(headers.length)
      for (const row of table.body) expect(row).toHaveLength(headers.length)
      expect(table.body.at(-1)![0]).toMatchObject({ text: 'TOTALS', colSpan: 9 })
      expect(table.body.at(-1)!.at(-2)).toMatchObject({ text: '', colSpan: 2 })
    },
  )

  it('off: keeps the widths it had before payments', async () => {
    expect((await pdfTable(OFF)).widths).toEqual(['auto', 'auto', '*', 'auto', 'auto', 120, ...Array(10).fill('auto')])
  })

  const FOUR = ['Paid Name (if diff.)', 'Paid', 'Balance', 'Payment Date']
  it.each([
    ['tracked', TRACKED, ['Ravi ₹, Meena', '₹1,200.50', '₹1,749.50', '13 Mar 2025, 20 Mar 2025'], ['₹1,200.50', '₹1,749.50']],
    ['before tracking', BEFORE, ['', '₹2,950', '₹0', ''], ['₹2,950', '₹0']],
    ['not set up', NOT_SET_UP, ['', '', '', ''], ['', '']],
  ])('%s: the payment cells and totals', async (_name, week, cells, totals) => {
    const table = await pdfTable(week)
    expect(FOUR.map((header) => plain(table.body[1][column(table, header)].text))).toEqual(cells)
    expect(['Paid', 'Balance'].map((header) => plain(table.body.at(-1)![column(table, header)].text))).toEqual(totals)
  })

  it('draws paid and balance right-aligned in the amount font, and wraps names and dates in fixed widths', async () => {
    const table = await pdfTable(TRACKED)
    for (const header of ['Paid', 'Balance']) {
      expect(table.body[1][column(table, header)]).toMatchObject({ font: AMOUNT_FONT, alignment: 'right' })
    }
    for (const header of ['Paid Name (if diff.)', 'Payment Date']) {
      expect(table.widths[column(table, header)]).toEqual(expect.any(Number))
    }
    expect(table.body[1][column(table, 'Paid Name (if diff.)')].text).toContainEqual({ text: '₹', font: AMOUNT_FONT })
  })
})

describe('summary PDF page fit', () => {
  it('keeps all 18 columns inside an A3 landscape page with lakh amounts, long names and several dates', async () => {
    const wide = runEmployee('anita', 'TPLKLD101', 1250000.5)
    findRun.mockResolvedValue({
      ...RUN,
      totalRegularPay: 1250000.5, totalOvertimePay: 212345.5, totalAdditions: 104802, totalDeductions: 104802, totalNetPayable: 1250000.5,
      runEmployees: [{
        ...wide, overtimePay: 112345.5,
        employee: { ...wide.employee, employeeName: 'Muhammed Abdul Rahman', gPay: '9876543210', whatsappNumber: '919567031213', bankAccount: '000920170006557012', bankName: 'South Indian Bank Limited' },
      }],
    })
    getWeekSettlements.mockResolvedValue({
      state: 'TRACKED',
      employees: {
        anita: {
          paidPaise: 12500050, balancePaise: 112500000, status: 'PART_PAID',
          paymentDates: ['2025-03-13', '2025-03-20', '2025-03-27'],
          paidToNames: ['Muhammed Abdul Rahman Kizhakkethil', 'Kizhakkethil Fathima Beevi'],
        },
      },
    })
    const pdfmake = nodeRequire('pdfmake')
    const spy = vi.spyOn(pdfmake, 'createPdf')
    await generatePayrollSummaryPdf('run-1')
    // pdfmake writes the width it gave each column into the definition.
    const doc = spy.mock.calls[0][0] as { content: Array<{ table?: { widths: Array<{ _calcWidth: number }> } }> }
    spy.mockRestore()
    const widths = doc.content.find((node) => node.table)!.table!.widths.map((column) => column._calcWidth)
    const cellPadding = (widths.length - 1) * 8
    const printableWidth = 1190.55 - 80
    expect(widths).toHaveLength(18)
    expect(widths.reduce((sum, width) => sum + width, cellPadding)).toBeLessThanOrEqual(printableWidth + 0.1)
  })
})

describe('when the payments cannot be read', () => {
  it('makes no file: both generators reject and the route answers 500', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    getWeekSettlements.mockRejectedValue(new Error('database unavailable'))
    await expect(generatePayrollSummaryPdf('run-1')).rejects.toThrow('database unavailable')
    await expect(generatePayrollSummaryXlsx('run-1')).rejects.toThrow('database unavailable')
    for (const format of ['pdf', 'xlsx']) {
      const response = await GET(new Request(`http://localhost/summary?format=${format}`), {
        params: Promise.resolve({ payrollRunId: 'run-1' }),
      })
      expect(response.status).toBe(500)
      expect(response.headers.get('Content-Disposition')).toBeNull()
    }
    log.mockRestore()
  })
})

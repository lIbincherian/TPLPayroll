import path from 'path'
import prisma from '@/lib/prisma'
import * as XLSX from 'xlsx'

import type { TDocumentDefinitions, Content, CustomTableLayout } from 'pdfmake/interfaces'
import JSZip from 'jszip'
import {
  ReportServiceError,
  type PayrollSlipData,
  type DailyAttendanceRow,
  type SlipAttendanceSource,
} from '@/features/payroll-reports/types/report.types'
import { formatPunchesCell, pairsFromStoredPunches } from '@/features/attendance-sync/lib/hours'
import { isoWeekOf, paymentReference, toISODate, toUtcDate } from '@/features/attendance-sync/lib/week'
import { formatNetPay, isWholeRupees } from '@/features/payroll-generation/lib/format-net-pay'
import { formatBankDetails, formatWhatsappDigits } from '@/features/payroll-generation/lib/summary-fields'
import { getWeekSettlements } from '@/features/salary-payments/services/balance.service'
import type { WeekSettlements } from '@/features/salary-payments/types/salary-payments.types'
import { buildSlipAdjustmentLines, type SlipAdjustmentApplication } from './slip-adjustments'

export { formatBankDetails }

let fontsConfigured = false

/** The font for every ₹ amount cell: pdfmake's standard fonts have no ₹ glyph. */
export const AMOUNT_FONT = 'DejaVuSansMono'

/** Shipped to the server output through outputFileTracingIncludes in next.config.ts. */
const AMOUNT_FONT_DIR = path.join(process.cwd(), 'src/features/payroll-reports/assets/fonts')

function configureFonts() {
  if (fontsConfigured) return
  
  const fonts = {
    Helvetica: {
      normal: 'Helvetica',
      bold: 'Helvetica-Bold',
      italics: 'Helvetica-Oblique',
      bolditalics: 'Helvetica-BoldOblique',
    },
    Courier: {
      normal: 'Courier',
      bold: 'Courier-Bold',
      italics: 'Courier-Oblique',
      bolditalics: 'Courier-BoldOblique',
    },
    [AMOUNT_FONT]: {
      normal: path.join(AMOUNT_FONT_DIR, 'DejaVuSansMono.ttf'),
      bold: path.join(AMOUNT_FONT_DIR, 'DejaVuSansMono-Bold.ttf'),
    },
  }
  
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- pdfmake is a server-external CommonJS package (next.config serverExternalPackages); keep the runtime require
  const pdfmake = require('pdfmake')
  pdfmake.setFonts(fonts)
  fontsConfigured = true
}

async function toPdfBuffer(docDef: TDocumentDefinitions): Promise<Buffer> {
  configureFonts()
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- pdfmake is a server-external CommonJS package (next.config serverExternalPackages); keep the runtime require
  const pdfmake = require('pdfmake')
  const doc = pdfmake.createPdf(docDef)
  return doc.getBuffer()
}


// ── Pure helpers (exported for unit tests) ───────────────────────────────────

export function formatSlipDate(date: Date): string {
  const day = String(date.getDate()).padStart(2, '0')
  const month = date.toLocaleString('en-US', { month: 'short' })
  return `${day}${month}`
}

export function formatZipFileName(weekStart: Date, weekEnd: Date): string {
  return `payroll_slips_${formatSlipDate(weekStart)}_${formatSlipDate(weekEnd)}.zip`
}

/** Characters Windows, macOS or Linux refuse in a file name, and control characters. */
const UNSAFE_FILE_NAME_CHARS = /[<>:"/\\|?*\u0000-\u001f\u007f]/g

/**
 * `<trailing digits>_<emp id>_<full name>_W<week>Y<year>.pdf`, the ISO week and week-year of the payroll
 * week's start, as in the Payment Reference. An ID without trailing digits gets no prefix.
 */
export function formatSlipPdfName(employeeCode: string, employeeName: string, weekStart: Date): string {
  const code = employeeCode.replace(UNSAFE_FILE_NAME_CHARS, '').trim()
  const digits = /\d+$/.exec(code)?.[0]
  // Whitespace first: a tab or line break separates words, it is not a character to drop.
  const name = employeeName.replace(/\s+/g, ' ').replace(UNSAFE_FILE_NAME_CHARS, '').trim().replace(/\s+/g, '_')
  const { year, week } = isoWeekOf(toISODate(weekStart))
  const weekTag = `W${String(week).padStart(2, '0')}Y${String(year).slice(-2)}`
  return `${[digits, code, name, weekTag].filter(Boolean).join('_')}.pdf`
}

export function formatCurrencyPdf(amount: number): string {
  const formatted = new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount)
  return `₹${formatted}`
}

/** Net pay in a PDF: whole rupees without decimals, an older stored amount with paise keeps them. */
export function formatNetPayPdf(amount: number): string {
  return `₹${formatNetPay(amount)}`
}

/** The Excel number format for a net-pay cell: no decimals when the amount is whole. */
export function netPayXlsxFormat(amount: number): string {
  return isWholeRupees(amount) ? '"₹"#,##0' : '"₹"#,##0.00'
}

export function formatHours(hours: number): string {
  return hours.toFixed(2)
}

/** Free text for a PDF cell: unchanged without a ₹, otherwise split so each ₹ is drawn with the amount font. */
export function withRupeeFont(text: string): string | Array<string | { text: string; font: string }> {
  if (!text.includes('₹')) return text
  return text
    .split(/(₹)/)
    .filter((part) => part !== '')
    .map((part) => (part === '₹' ? { text: part, font: AMOUNT_FONT } : part))
}

export function buildSlipData(params: {
  runEmployee: {
    id: string
    payrollRunId: string
    payrollRevisionId: string
    employeeId: string
    hourlyRateUsed: number | { toNumber(): number }
    regularHours: number | { toNumber(): number }
    overtimeHours: number | { toNumber(): number }
    regularPay: number | { toNumber(): number }
    overtimePay: number | { toNumber(): number }
    additions: number | { toNumber(): number }
    deductions: number | { toNumber(): number }
    netPayable: number | { toNumber(): number }
    employee: {
      id: string
      employeeId: string
      employeeName: string
      designation: string
      site: string | null
      gPay: string | null
      bankAccount: string | null
    }
  }
  weekStart: Date
  weekEnd: Date
  payrollRunId: string
  payrollRevisionId: string
  attendanceRecords: Array<{
    employeeId: string
    attendanceDate: Date
    regularHours: number | { toNumber(): number }
    overtimeHours: number | { toNumber(): number }
    beforeNoonIn: string | null
    beforeNoonOut: string | null
    afternoonIn: string | null
    afternoonOut: string | null
    overtimeIn: string | null
    overtimeOut: string | null
  }>
  generatedAt: Date
  /** 'ETIMEOFFICE' weeks get the Punches layout; Excel-era weeks (or undefined) keep the six slot columns. */
  attendanceSource?: SlipAttendanceSource
  /** Complete punch pairs keyed by `${employee.id}|${YYYY-MM-DD}`. Only read for ETIMEOFFICE weeks. */
  punchPairsByEmployeeDate?: Map<string, Array<{ in: string; out: string }>>
  /** This employee's approved, non-reversed adjustment applications for the revision being printed. */
  adjustmentApplications?: SlipAdjustmentApplication[]
}): PayrollSlipData {
  const {
    runEmployee,
    weekStart,
    weekEnd,
    payrollRunId,
    payrollRevisionId,
    attendanceRecords,
    generatedAt,
    attendanceSource,
    punchPairsByEmployeeDate,
    adjustmentApplications,
  } = params
  const { employee } = runEmployee

  const toNum = (val: number | { toNumber(): number }): number =>
    typeof val === 'number' ? val : Number(val)

  const employeeRecords = attendanceRecords
    .filter((r) => r.employeeId === employee.id)
    .sort((a, b) => a.attendanceDate.getTime() - b.attendanceDate.getTime())

  const dailyAttendance: DailyAttendanceRow[] = employeeRecords.map((r) => {
    const d = r.attendanceDate
    const day = d.toLocaleString('en-US', { weekday: 'long' })
    const date = `${d.getDate()} ${d.toLocaleString('en-US', { month: 'short' })}`
    const pairs = punchPairsByEmployeeDate?.get(`${employee.id}|${toISODate(d)}`) ?? []
    return {
      day,
      date,
      ...(attendanceSource === 'ETIMEOFFICE'
        ? { punches: pairs.length > 0 ? formatPunchesCell(pairs) : '-' }
        : {}),
      beforeNoonIn: r.beforeNoonIn,
      beforeNoonOut: r.beforeNoonOut,
      afternoonIn: r.afternoonIn,
      afternoonOut: r.afternoonOut,
      overtimeIn: r.overtimeIn,
      overtimeOut: r.overtimeOut,
      regularHours: toNum(r.regularHours),
      overtimeHours: toNum(r.overtimeHours),
    }
  })

  const hourlyRateUsed = toNum(runEmployee.hourlyRateUsed)
  const regularHours = toNum(runEmployee.regularHours)
  const overtimeHours = toNum(runEmployee.overtimeHours)
  const regularPay = toNum(runEmployee.regularPay)
  const overtimePay = toNum(runEmployee.overtimePay)
  const additions = toNum(runEmployee.additions)
  const deductions = toNum(runEmployee.deductions)
  const netPayable = toNum(runEmployee.netPayable)
  const grossPay = regularPay + overtimePay

  const { lines: adjustmentLines, mismatched } = buildSlipAdjustmentLines(adjustmentApplications ?? [], {
    additions,
    deductions,
  })
  if (mismatched.length > 0) {
    // The stored totals are what was paid; a breakdown that disagrees is left off rather than printed.
    console.warn(
      `[payslip] ${mismatched.join(' and ')} breakdown does not add up to the stored total for employee ${employee.id} in run ${payrollRunId}; showing the total only`,
    )
  }

  return {
    employeeCode: employee.employeeId,
    employeeName: employee.employeeName,
    designation: employee.designation,
    site: employee.site,
    gPay: employee.gPay,
    bankAccount: employee.bankAccount,
    weekStart: weekStart.toISOString(),
    weekEnd: weekEnd.toISOString(),
    payrollRunId,
    payrollRevisionId,
    employeeDbId: employee.id,
    ...(attendanceSource ? { attendanceSource } : {}),
    dailyAttendance,
    regularHours,
    overtimeHours,
    hourlyRateUsed,
    regularPay,
    overtimePay,
    grossPay,
    additions,
    deductions,
    ...(adjustmentLines.length > 0 ? { adjustmentLines } : {}),
    netPayable,
    generatedAt: generatedAt.toISOString(),
  }
}

// ── Summary columns, shared by the PDF and the Excel ─────────────────────────

type SummaryColumnKey =
  | 'slNo' | 'empId' | 'empName' | 'gPay' | 'whatsApp' | 'bank' | 'paidName' | 'salaryFrom' | 'salaryTo'
  | 'regularPay' | 'overtimePay' | 'additions' | 'deductions' | 'netPay' | 'paid' | 'balance'
  | 'paymentDate' | 'paymentReference'

interface SummaryColumn {
  key: SummaryColumnKey
  header: string
  pdfWidth: number | 'auto' | '*'
  /** Smallest Excel width, in characters. */
  minChars?: number
  /** An amount with a total: always two decimals, or as Net Pay (none when the amount is whole). */
  amount?: 'TWO_DECIMALS' | 'NET_PAY'
}

/** The columns in order; every position in both files comes from here. Paid and Balance are left out while payments are off. */
function summaryColumns(withPayments: boolean): SummaryColumn[] {
  return [
    { key: 'slNo', header: 'Sl No.', pdfWidth: 'auto' },
    { key: 'empId', header: 'Emp ID', pdfWidth: 'auto', minChars: 12 },
    { key: 'empName', header: 'Emp Name', pdfWidth: '*', minChars: 22 },
    { key: 'gPay', header: 'GPay No.', pdfWidth: 'auto', minChars: 12 },
    { key: 'whatsApp', header: 'WhatsApp No.', pdfWidth: 'auto', minChars: 12 },
    // A fixed width makes long text wrap instead of pushing the other columns off the page.
    { key: 'bank', header: 'Bank Acct.', pdfWidth: withPayments ? 100 : 120, minChars: 16 },
    { key: 'paidName', header: 'Paid Name (if diff.)', pdfWidth: withPayments ? 70 : 'auto', minChars: 20 },
    { key: 'salaryFrom', header: 'Salary from', pdfWidth: 'auto' },
    { key: 'salaryTo', header: 'Salary to', pdfWidth: 'auto' },
    { key: 'regularPay', header: 'Reg. Hrs Pay', pdfWidth: 'auto', amount: 'TWO_DECIMALS' },
    { key: 'overtimePay', header: 'Overtime Hrs Pay', pdfWidth: 'auto', amount: 'TWO_DECIMALS' },
    { key: 'additions', header: 'Additions', pdfWidth: 'auto', amount: 'TWO_DECIMALS' },
    { key: 'deductions', header: 'Deductions', pdfWidth: 'auto', amount: 'TWO_DECIMALS' },
    { key: 'netPay', header: 'Net Pay', pdfWidth: 'auto', amount: 'NET_PAY' },
    ...(withPayments
      ? ([
          { key: 'paid', header: 'Paid', pdfWidth: 'auto', amount: 'NET_PAY' },
          { key: 'balance', header: 'Balance', pdfWidth: 'auto', amount: 'NET_PAY' },
        ] satisfies SummaryColumn[])
      : []),
    { key: 'paymentDate', header: 'Payment Date', pdfWidth: withPayments ? 50 : 'auto', minChars: 14 },
    { key: 'paymentReference', header: 'Payment Reference', pdfWidth: 'auto' },
  ]
}

/** pdfmake's lightHorizontalLines with half its cell padding, so 18 columns fit the page. */
const COMPACT_LAYOUT: CustomTableLayout = {
  hLineWidth: (i, node) => {
    if (i === 0 || i === node.table.body.length) return 0
    return i === node.table.headerRows ? 2 : 1
  },
  vLineWidth: () => 0,
  hLineColor: (i) => (i === 1 ? 'black' : '#aaa'),
  paddingLeft: (i) => (i === 0 ? 0 : 4),
  paddingRight: (i, node) => (i === node.table.widths!.length - 1 ? 0 : 4),
}

/** "06 Mar 2025" */
function formatSummaryDate(date: Date): string {
  return date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' })
}

/** One employee's payment cells; null = a blank cell. Amounts are in rupees. */
function summaryPaymentCells(settlements: WeekSettlements, employeeId: string) {
  if (settlements.state === 'OFF' || settlements.state === 'NOT_SET_UP') {
    return { paidName: null, paymentDate: null, paid: null, balance: null }
  }
  const settlement = settlements.employees[employeeId]
  return {
    paidName: settlement.paidToNames.join(', ') || null,
    paymentDate: settlement.paymentDates.map((date) => formatSummaryDate(toUtcDate(date))).join(', ') || null,
    paid: settlement.paidPaise / 100,
    balance: settlement.balancePaise / 100,
  }
}

/** Totals of Paid and Balance in rupees; null when those cells are blank. */
function summaryPaymentTotals(settlements: WeekSettlements): { paid: number | null; balance: number | null } {
  if (settlements.state === 'OFF' || settlements.state === 'NOT_SET_UP') return { paid: null, balance: null }
  const all = Object.values(settlements.employees)
  return {
    paid: all.reduce((sum, { paidPaise }) => sum + paidPaise, 0) / 100,
    balance: all.reduce((sum, { balancePaise }) => sum + balancePaise, 0) / 100,
  }
}

export async function generatePayrollSummaryPdf(payrollRunId: string): Promise<{ buffer: Buffer; fileName: string }> {
  const run = await prisma.payrollRun.findUnique({
    where: { id: payrollRunId },
    include: {
      revisions: { where: { isCurrent: true }, take: 1 },
      runEmployees: {
        where: { payrollRevision: { isCurrent: true } },
        include: {
          employee: {
            select: {
              id: true,
              employeeId: true,
              employeeName: true,
              designation: true,
              site: true,
              gPay: true,
              whatsappNumber: true,
              bankAccount: true,
              bankName: true,
              bankHolderName: true,
              bankHolderRelation: true,
              ifscCode: true,
            },
          },
        },
        orderBy: { employee: { employeeId: 'asc' } },
      },
    },
  })

  if (!run) {
    throw new ReportServiceError('PAYROLL_RUN_NOT_FOUND', `Payroll run ${payrollRunId} not found`)
  }
  if (run.status !== 'APPROVED' && run.status !== 'REVISED') {
    throw new ReportServiceError('PAYROLL_NOT_APPROVED', `Payroll run ${payrollRunId} is not approved`)
  }

  const weekStartStr = run.payrollWeekStartDate.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  })
  const weekEndStr = run.payrollWeekEndDate.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  })
  const generatedAtStr = new Date().toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  })

  const salaryFromStr = formatSummaryDate(run.payrollWeekStartDate)
  const salaryToStr = formatSummaryDate(run.payrollWeekEndDate)
  const weekStartISO = toISODate(run.payrollWeekStartDate)
  const settlements = await getWeekSettlements(weekStartISO, run.runEmployees.map((re) => re.employeeId))
  const columns = summaryColumns(settlements.state !== 'OFF')
  const paymentTotals = summaryPaymentTotals(settlements)

  const headerRow = columns.map(({ key, header, amount }) => ({
    text: header,
    style: 'tableHeader',
    ...(amount || key === 'slNo' ? { alignment: 'right' } : {}),
  }))

  const amountCell = (text: string) => ({ text, font: AMOUNT_FONT, alignment: 'right' })
  const netPayCell = (amount: number | null) => (amount === null ? { text: '' } : amountCell(formatNetPayPdf(amount)))

  const dataRows = run.runEmployees.map((re, i) => {
    const payment = summaryPaymentCells(settlements, re.employeeId)
    const cells: Record<SummaryColumnKey, object> = {
      slNo: { text: String(i + 1), font: 'Courier', alignment: 'right' },
      empId: { text: re.employee.employeeId, font: 'Courier' },
      empName: { text: re.employee.employeeName, font: 'Helvetica' },
      gPay: { text: re.employee.gPay ?? '-', font: 'Courier' },
      whatsApp: { text: formatWhatsappDigits(re.employee.whatsappNumber), font: 'Courier' },
      bank: { text: formatBankDetails(re.employee), font: 'Courier' },
      paidName: { text: withRupeeFont(payment.paidName ?? '') },
      salaryFrom: { text: salaryFromStr, font: 'Helvetica' },
      salaryTo: { text: salaryToStr, font: 'Helvetica' },
      regularPay: amountCell(formatCurrencyPdf(Number(re.regularPay))),
      overtimePay: amountCell(formatCurrencyPdf(Number(re.overtimePay))),
      additions: amountCell(formatCurrencyPdf(Number(re.additions))),
      deductions: amountCell(formatCurrencyPdf(Number(re.deductions))),
      netPay: amountCell(formatNetPayPdf(Number(re.netPayable))),
      paid: netPayCell(payment.paid),
      balance: netPayCell(payment.balance),
      paymentDate: { text: payment.paymentDate ?? '' },
      paymentReference: { text: paymentReference(weekStartISO, re.employee.employeeId), font: 'Courier' },
    }
    return columns.map(({ key }) => cells[key])
  })

  const totals: Partial<Record<SummaryColumnKey, object>> = {
    regularPay: amountCell(formatCurrencyPdf(Number(run.totalRegularPay))),
    overtimePay: amountCell(formatCurrencyPdf(Number(run.totalOvertimePay))),
    additions: amountCell(formatCurrencyPdf(Number(run.totalAdditions))),
    deductions: amountCell(formatCurrencyPdf(Number(run.totalDeductions))),
    netPay: amountCell(formatNetPayPdf(Number(run.totalNetPayable))),
    paid: netPayCell(paymentTotals.paid),
    balance: netPayCell(paymentTotals.balance),
  }
  // The label spans every column before the amounts, and a blank cell every column after them.
  const firstAmount = columns.findIndex(({ amount }) => amount)
  const afterAmounts = columns.findLastIndex(({ amount }) => amount) + 1
  const totalsRow = columns.map(({ key }, i) => {
    if (i === 0) return { text: 'TOTALS', colSpan: firstAmount, style: 'totalsLabel', font: 'Helvetica' }
    if (i === afterAmounts) return { text: '', colSpan: columns.length - afterAmounts }
    return totals[key] ? { ...totals[key], bold: true } : {}
  })

  const docDef: TDocumentDefinitions = {
    pageOrientation: 'landscape',
    pageSize: 'A3',
    defaultStyle: { font: 'Helvetica', fontSize: 8 },
    styles: {
      title: { fontSize: 14, bold: true, alignment: 'center', font: 'Helvetica' },
      subtitle: { fontSize: 9, alignment: 'center', font: 'Helvetica', color: '#555555' },
      tableHeader: { bold: true, font: 'Helvetica', fillColor: '#dddddd' },
      totalsLabel: { bold: true, font: 'Helvetica' },
    },
    content: [
      { text: 'PAYROLL SUMMARY', style: 'title', marginBottom: 4 },
      { text: `Week: ${weekStartStr} – ${weekEndStr}`, style: 'subtitle' },
      { text: `Generated: ${generatedAtStr}`, style: 'subtitle', marginBottom: 8 },
      {
        table: {
          headerRows: 1,
          widths: columns.map(({ pdfWidth }) => pdfWidth),
          body: [headerRow, ...dataRows, totalsRow],
        },
        layout: settlements.state === 'OFF' ? 'lightHorizontalLines' : COMPACT_LAYOUT,
      } as Content,
    ],
  }

  const buffer = await toPdfBuffer(docDef)
  const fileName = `payroll_summary_${formatSlipDate(run.payrollWeekStartDate)}-${formatSlipDate(run.payrollWeekEndDate)}.pdf`

  return { buffer, fileName }
}

export async function generatePayrollSummaryXlsx(payrollRunId: string): Promise<{ buffer: Buffer; fileName: string }> {
  const run = await prisma.payrollRun.findUnique({
    where: { id: payrollRunId },
    include: {
      revisions: { where: { isCurrent: true }, take: 1 },
      runEmployees: {
        where: { payrollRevision: { isCurrent: true } },
        include: {
          employee: {
            select: {
              id: true,
              employeeId: true,
              employeeName: true,
              designation: true,
              site: true,
              gPay: true,
              whatsappNumber: true,
              bankAccount: true,
              bankName: true,
              bankHolderName: true,
              bankHolderRelation: true,
              ifscCode: true,
            },
          },
        },
        orderBy: { employee: { employeeId: 'asc' } },
      },
    },
  })

  if (!run) {
    throw new ReportServiceError('PAYROLL_RUN_NOT_FOUND', `Payroll run ${payrollRunId} not found`)
  }
  if (run.status !== 'APPROVED' && run.status !== 'REVISED') {
    throw new ReportServiceError('PAYROLL_NOT_APPROVED', `Payroll run ${payrollRunId} is not approved`)
  }

  const weekStartStr = run.payrollWeekStartDate.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  })
  const weekEndStr = run.payrollWeekEndDate.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  })
  const generatedAtStr = new Date().toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  })

  const salaryFromStr = formatSummaryDate(run.payrollWeekStartDate)
  const salaryToStr = formatSummaryDate(run.payrollWeekEndDate)
  const weekStartISO = toISODate(run.payrollWeekStartDate)
  const settlements = await getWeekSettlements(weekStartISO, run.runEmployees.map((re) => re.employeeId))
  const columns = summaryColumns(settlements.state !== 'OFF')
  const paymentTotals = summaryPaymentTotals(settlements)

  const aoa: (string | number | null)[][] = [
    ['PAYROLL SUMMARY'],
    [`Week: ${weekStartStr} – ${weekEndStr}`],
    [`Generated: ${generatedAtStr}`],
    [], // Blank row
    columns.map(({ header }) => header),
  ]

  // null leaves an empty cell (no value)
  run.runEmployees.forEach((re, i) => {
    const cells: Record<SummaryColumnKey, string | number | null> = {
      slNo: i + 1,
      empId: re.employee.employeeId,
      empName: re.employee.employeeName,
      gPay: re.employee.gPay || '-',
      whatsApp: formatWhatsappDigits(re.employee.whatsappNumber) || null,
      bank: formatBankDetails(re.employee),
      salaryFrom: salaryFromStr,
      salaryTo: salaryToStr,
      regularPay: Number(re.regularPay),
      overtimePay: Number(re.overtimePay),
      additions: Number(re.additions),
      deductions: Number(re.deductions),
      netPay: Number(re.netPayable),
      ...summaryPaymentCells(settlements, re.employeeId),
      paymentReference: paymentReference(weekStartISO, re.employee.employeeId),
    }
    aoa.push(columns.map(({ key }) => cells[key]))
  })

  // Totals row: the label and blanks up to the amounts, whose SUM cells are written below
  const firstAmount = columns.findIndex(({ amount }) => amount)
  aoa.push(['TOTALS', ...Array(firstAmount - 1).fill('')])

  const ws = XLSX.utils.aoa_to_sheet(aoa)

  const startRow = 6 // Excel row 6 (1-based index)
  const endRow = 5 + run.runEmployees.length // Last employee row (Excel row index)
  const totalRowIdx = 5 + run.runEmployees.length + 1 // Totals Excel row

  // Net pay is whole rupees, so its cells drop the decimals unless an older stored amount has paise.
  const netPayTotals: Partial<Record<SummaryColumnKey, number | null>> = {
    netPay: run.runEmployees.reduce((sum, re) => sum + Number(re.netPayable), 0),
    ...paymentTotals,
  }
  columns.forEach(({ key, amount }, c) => {
    if (!amount) return
    const col = XLSX.utils.encode_col(c)
    const format = (value: number) => (amount === 'NET_PAY' ? netPayXlsxFormat(value) : '"₹"#,##0.00')
    for (let r = startRow; r <= endRow; r++) {
      const cell = ws[`${col}${r}`]
      if (cell) {
        cell.t = 'n'
        cell.z = format(Number(cell.v))
      }
    }
    const total = amount === 'NET_PAY' ? netPayTotals[key] : 0
    // Blank payment cells have no total either
    if (total === null || total === undefined) return
    ws[`${col}${totalRowIdx}`] = { t: 'n', f: `SUM(${col}${startRow}:${col}${endRow})`, z: format(total) }
  })

  // Text format, so Excel never turns a phone or account number into a number when the cell is edited.
  for (let r = startRow; r <= endRow; r++) {
    columns.forEach(({ key }, c) => {
      const cell = ws[XLSX.utils.encode_cell({ r: r - 1, c })]
      if (cell && (key === 'whatsApp' || key === 'bank')) cell.z = '@'
    })
  }

  // Merge the title, week range and generated date across every column
  ws['!merges'] = [0, 1, 2].map((r) => ({ s: { r, c: 0 }, e: { r, c: columns.length - 1 } }))

  // Auto-fit column widths, from the header row down: the merged title lines would widen column A.
  const wcols = columns.map(({ amount, minChars = 10 }, c) => {
    const lengths = aoa.slice(4).map((row) => {
      const val = row[c]
      if (val === undefined || val === null) return 0
      // 5 more for "₹" and decimals/commas formatting
      return String(val).length + (amount && typeof val === 'number' ? 5 : 0)
    })
    return { wch: Math.max(10, minChars, ...lengths) }
  })
  ws['!cols'] = wcols

  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, 'Summary')

  const buffer = freezeSummaryPanes(Buffer.from(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as ArrayBuffer))
  const fileName = `payroll_summary_${formatSlipDate(run.payrollWeekStartDate)}-${formatSlipDate(run.payrollWeekEndDate)}.xlsx`

  return { buffer, fileName }
}

/**
 * Freezes rows 1-5 (title lines and headers) and columns A-C (through Emp Name) on the summary
 * sheet. SheetJS community edition can't write frozen panes, so this edits the sheet XML in the zip.
 */
function freezeSummaryPanes(xlsx: Buffer): Buffer {
  const zip = XLSX.CFB.read(xlsx, { type: 'buffer' })
  const sheet = XLSX.CFB.find(zip, '/xl/worksheets/sheet1.xml')
  if (!sheet) throw new Error('Summary sheet missing from workbook')
  const xml = Buffer.from(sheet.content as Uint8Array).toString('utf8')
  const frozen = xml.replace(
    '<sheetView workbookViewId="0"/>',
    '<sheetView workbookViewId="0"><pane xSplit="3" ySplit="5" topLeftCell="D6" activePane="bottomRight" state="frozen"/></sheetView>',
  )
  if (frozen === xml) throw new Error('Summary sheet view not found')
  sheet.content = Buffer.from(frozen, 'utf8')
  sheet.size = sheet.content.length
  return Buffer.from(XLSX.CFB.write(zip, { type: 'buffer', fileType: 'zip' }) as Buffer)
}

/**
 * The Punches cell: one Courier node per pair. pdfmake breaks lines after an en dash as
 * well as after a space, so each pair is its own no-wrap node and a long day wraps only
 * after a comma, never inside a pair.
 */
function punchesCell(punches: string | null | undefined): Record<string, unknown> {
  const base = { font: 'Courier', alignment: 'left' }
  if (!punches || punches === '-') return { ...base, text: '-' }

  const pairs = punches.split(', ')
  return {
    ...base,
    text: pairs.flatMap((pair, index) => [
      { text: pair, noWrap: true },
      ...(index < pairs.length - 1 ? [{ text: ', ' }] : []),
    ]),
  }
}

export async function generatePayrollSlipPdf(slip: PayrollSlipData): Promise<Buffer> {
  const weekStartDate = new Date(slip.weekStart)
  const weekEndDate = new Date(slip.weekEnd)
  const generatedAtDate = new Date(slip.generatedAt)

  const fmt = (d: Date) =>
    d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })

  // API weeks show one Punches column; Excel-era weeks (and snapshots from before F12,
  // which have no attendanceSource) keep the six In/Out columns unchanged.
  const usePunchesLayout = slip.attendanceSource === 'ETIMEOFFICE'

  const slotTableBody = [
    [
      { text: 'Day', style: 'tableHeader' },
      { text: 'Date', style: 'tableHeader' },
      { text: 'BN In', style: 'tableHeader' },
      { text: 'BN Out', style: 'tableHeader' },
      { text: 'AN In', style: 'tableHeader' },
      { text: 'AN Out', style: 'tableHeader' },
      { text: 'OT In', style: 'tableHeader' },
      { text: 'OT Out', style: 'tableHeader' },
      { text: 'Reg Hrs', style: 'tableHeader' },
      { text: 'OT Hrs', style: 'tableHeader' },
    ],
    ...slip.dailyAttendance.map((row) => [
      { text: row.day, font: 'Helvetica' },
      { text: row.date, font: 'Helvetica' },
      { text: row.beforeNoonIn ?? '-', font: 'Courier', alignment: 'center' },
      { text: row.beforeNoonOut ?? '-', font: 'Courier', alignment: 'center' },
      { text: row.afternoonIn ?? '-', font: 'Courier', alignment: 'center' },
      { text: row.afternoonOut ?? '-', font: 'Courier', alignment: 'center' },
      { text: row.overtimeIn ?? '-', font: 'Courier', alignment: 'center' },
      { text: row.overtimeOut ?? '-', font: 'Courier', alignment: 'center' },
      { text: formatHours(row.regularHours), font: 'Courier', alignment: 'right' },
      { text: formatHours(row.overtimeHours), font: 'Courier', alignment: 'right' },
    ]),
    [
      { text: 'TOTAL', colSpan: 8, bold: true, font: 'Helvetica', alignment: 'right' },
      {}, {}, {}, {}, {}, {}, {},
      { text: formatHours(slip.regularHours), font: 'Courier', alignment: 'right', bold: true },
      { text: formatHours(slip.overtimeHours), font: 'Courier', alignment: 'right', bold: true },
    ],
  ]

  const punchesTableBody = [
    [
      { text: 'Day', style: 'tableHeader' },
      { text: 'Date', style: 'tableHeader' },
      { text: 'Punches', style: 'tableHeader' },
      { text: 'Reg Hrs', style: 'tableHeader' },
      { text: 'OT Hrs', style: 'tableHeader' },
    ],
    ...slip.dailyAttendance.map((row) => [
      { text: row.day, font: 'Helvetica' },
      { text: row.date, font: 'Helvetica' },
      punchesCell(row.punches),
      { text: formatHours(row.regularHours), font: 'Courier', alignment: 'right' },
      { text: formatHours(row.overtimeHours), font: 'Courier', alignment: 'right' },
    ]),
    [
      { text: 'TOTAL', colSpan: 3, bold: true, font: 'Helvetica', alignment: 'right' },
      {}, {},
      { text: formatHours(slip.regularHours), font: 'Courier', alignment: 'right', bold: true },
      { text: formatHours(slip.overtimeHours), font: 'Courier', alignment: 'right', bold: true },
    ],
  ]

  // Each approved adjustment of the week, indented under its total. The reason wraps inside the '*' column;
  // a ₹ typed into a reason is drawn with the amount font, which has the glyph.
  const adjustmentRows = (type: 'ADDITION' | 'DEDUCTION') =>
    (slip.adjustmentLines ?? [])
      .filter((line) => line.type === type)
      .map((line) => [
        {
          text: withRupeeFont(line.reason),
          font: 'Helvetica',
          fontSize: 8,
          color: '#555555',
          margin: [12, 0, 0, 0],
        },
        {
          text: type === 'ADDITION' ? formatCurrencyPdf(line.amount) : `(${formatCurrencyPdf(line.amount)})`,
          font: AMOUNT_FONT,
          alignment: 'right',
          fontSize: 8,
          color: '#555555',
        },
      ])

  const earningsTableBody = [
    [
      { text: 'Description', style: 'tableHeader' },
      { text: 'Amount', style: 'tableHeader' },
    ],
    [
      {
        text: [
          `Regular Pay (${formatHours(slip.regularHours)} hrs x `,
          { text: `₹${formatHours(slip.hourlyRateUsed)}`, font: AMOUNT_FONT },
          ')',
        ],
        font: 'Helvetica',
      },
      { text: formatCurrencyPdf(slip.regularPay), font: AMOUNT_FONT, alignment: 'right' },
    ],
    [
      {
        text: [
          `OT Pay (${formatHours(slip.overtimeHours)} hrs x `,
          { text: `₹${formatHours(slip.hourlyRateUsed)}`, font: AMOUNT_FONT },
          ')',
        ],
        font: 'Helvetica',
      },
      { text: formatCurrencyPdf(slip.overtimePay), font: AMOUNT_FONT, alignment: 'right' },
    ],
    [
      { text: 'Gross Wage', font: 'Helvetica', bold: true },
      { text: formatCurrencyPdf(slip.grossPay), font: AMOUNT_FONT, alignment: 'right', bold: true },
    ],
    [
      { text: 'Additions', font: 'Helvetica' },
      { text: formatCurrencyPdf(slip.additions), font: AMOUNT_FONT, alignment: 'right' },
    ],
    ...adjustmentRows('ADDITION'),
    [
      { text: 'Deductions', font: 'Helvetica' },
      { text: `(${formatCurrencyPdf(slip.deductions)})`, font: AMOUNT_FONT, alignment: 'right' },
    ],
    ...adjustmentRows('DEDUCTION'),
    [
      { text: 'NET PAYABLE', font: 'Helvetica', bold: true, fontSize: 10 },
      { text: formatNetPayPdf(slip.netPayable), font: AMOUNT_FONT, alignment: 'right', bold: true, fontSize: 10 },
    ],
  ]

  const docDef: TDocumentDefinitions = {
    defaultStyle: { font: 'Helvetica', fontSize: 9 },
    styles: {
      title: { fontSize: 14, bold: true, alignment: 'center', font: 'Helvetica' },
      sectionHeader: { fontSize: 10, bold: true, font: 'Helvetica', marginTop: 10, marginBottom: 4 },
      label: { font: 'Helvetica', color: '#555555' },
      tableHeader: { bold: true, font: 'Helvetica', fillColor: '#dddddd' },
    },
    content: [
      { text: 'WEEKLY PAYROLL SLIP', style: 'title', marginBottom: 10 },
      {
        columns: [
          { width: '*', text: [{ text: 'Employee ID: ', style: 'label' }, { text: slip.employeeCode, font: 'Courier' }] },
          { width: '*', text: [{ text: 'Name: ', style: 'label' }, { text: slip.employeeName, font: 'Helvetica', bold: true }] },
        ],
        marginBottom: 4,
      },
      {
        columns: [
          { width: '*', text: [{ text: 'Designation: ', style: 'label' }, { text: slip.designation }] },
          { width: '*', text: [{ text: 'Site: ', style: 'label' }, { text: slip.site ?? '-' }] },
        ],
        marginBottom: 4,
      },
      {
        columns: [
          { width: '*', text: [{ text: 'GPay: ', style: 'label' }, { text: slip.gPay ?? '-', font: 'Courier' }] },
          { width: '*', text: [{ text: 'Bank Account: ', style: 'label' }, { text: slip.bankAccount ?? '-', font: 'Courier' }] },
        ],
        marginBottom: 4,
      },
      {
        text: [
          { text: 'Payroll Week: ', style: 'label' },
          { text: `${fmt(weekStartDate)} – ${fmt(weekEndDate)}`, font: 'Courier' },
        ],
        marginBottom: 10,
      },
      { text: 'ATTENDANCE', style: 'sectionHeader' },
      {
        table: usePunchesLayout
          ? {
              headerRows: 1,
              widths: ['auto', 'auto', '*', 'auto', 'auto'],
              body: punchesTableBody,
            }
          : {
              headerRows: 1,
              widths: ['*', 'auto', 'auto', 'auto', 'auto', 'auto', 'auto', 'auto', 'auto', 'auto'],
              body: slotTableBody,
            },
        layout: 'lightHorizontalLines',
        marginBottom: 10,
      } as Content,
      { text: 'EARNINGS', style: 'sectionHeader' },
      {
        table: {
          headerRows: 1,
          widths: ['*', 'auto'],
          body: earningsTableBody,
        },
        layout: 'lightHorizontalLines',
        marginBottom: 16,
      } as Content,
      {
        text: [
          { text: 'Generated: ', style: 'label' },
          { text: generatedAtDate.toLocaleString('en-IN'), font: 'Courier', fontSize: 8 },
        ],
        fontSize: 8,
        color: '#777777',
      },
    ],
  }

  return toPdfBuffer(docDef)
}

/**
 * Complete punch pairs from the live punches, keyed by `${employeeId}|${YYYY-MM-DD}` and
 * ordered by time. Deleted punches (no current time) and incomplete pairs are left out.
 */
async function loadPunchPairs(
  uploadId: string,
  employeeIds: string[],
): Promise<Map<string, Array<{ in: string; out: string }>>> {
  const rows = await prisma.attendancePunch.findMany({
    where: {
      attendanceUploadId: uploadId,
      correctionId: null,
      employeeId: { in: employeeIds },
      currentTime: { not: null },
    },
    select: {
      id: true,
      employeeId: true,
      punchDate: true,
      pairIndex: true,
      position: true,
      source: true,
      originalTime: true,
      currentTime: true,
      note: true,
    },
  })

  const byDay = new Map<string, typeof rows>()
  for (const row of rows) {
    const key = `${row.employeeId}|${toISODate(row.punchDate)}`
    byDay.set(key, [...(byDay.get(key) ?? []), row])
  }

  const result = new Map<string, Array<{ in: string; out: string }>>()
  for (const [key, dayRows] of byDay) {
    const pairs = pairsFromStoredPunches(dayRows)
      .flatMap((pair) => (pair.in?.time && pair.out?.time ? [{ in: pair.in.time, out: pair.out.time }] : []))
      .sort((a, b) => (a.in < b.in ? -1 : a.in > b.in ? 1 : 0))
    if (pairs.length > 0) result.set(key, pairs)
  }
  return result
}

export async function generatePayrollSlipsZip(
  payrollRunId: string,
): Promise<{ buffer: Buffer; fileName: string }> {
  const run = await prisma.payrollRun.findUnique({
    where: { id: payrollRunId },
    include: {
      revisions: { where: { isCurrent: true }, take: 1 },
      runEmployees: {
        where: { payrollRevision: { isCurrent: true } },
        include: {
          employee: {
            select: {
              id: true,
              employeeId: true,
              employeeName: true,
              designation: true,
              site: true,
              gPay: true,
              bankAccount: true,
            },
          },
        },
        orderBy: { employee: { employeeId: 'asc' } },
      },
    },
  })

  if (!run) {
    throw new ReportServiceError('PAYROLL_RUN_NOT_FOUND', `Payroll run ${payrollRunId} not found`)
  }
  if (run.status !== 'APPROVED' && run.status !== 'REVISED') {
    throw new ReportServiceError('PAYROLL_NOT_APPROVED', `Payroll run ${payrollRunId} is not approved`)
  }
  if (run.runEmployees.length === 0) {
    throw new ReportServiceError('NO_EMPLOYEES', `Payroll run ${payrollRunId} has no employees`)
  }

  const currentRevision = run.revisions[0]
  const payrollRevisionId = currentRevision?.id ?? ''

  const employeeIds = run.runEmployees.map((e) => e.employee.id)
  const attendanceRecords = await prisma.attendanceRecord.findMany({
    where: {
      employeeId: { in: employeeIds },
      attendanceDate: { gte: run.payrollWeekStartDate, lte: run.payrollWeekEndDate },
      attendanceUpload: { isActiveForPayrollWeek: true },
    },
    orderBy: [{ employeeId: 'asc' }, { attendanceDate: 'asc' }],
  })

  const generatedAt = new Date()
  const weekStart = run.payrollWeekStartDate
  const weekEnd = run.payrollWeekEndDate

  // The week's source picks the slip layout. A week with no row keeps the six-column layout.
  const upload = await prisma.attendanceUpload.findFirst({
    where: {
      payrollWeekStartDate: weekStart,
      payrollWeekEndDate: weekEnd,
      isActiveForPayrollWeek: true,
    },
    select: { id: true, source: true },
  })
  const attendanceSource: SlipAttendanceSource = upload?.source === 'ETIMEOFFICE' ? 'ETIMEOFFICE' : 'EXCEL'
  const punchPairsByEmployeeDate =
    upload && attendanceSource === 'ETIMEOFFICE'
      ? await loadPunchPairs(upload.id, employeeIds)
      : undefined

  // The adjustments the printed revision applied: approved, not reversed, linked to this run and revision.
  // Approval links every applied row to the run's current revision, so these are the rows behind the totals.
  const adjustmentApplications = payrollRevisionId
    ? await prisma.payrollAdjustmentApplication.findMany({
        where: {
          payrollRunId: run.id,
          payrollRevisionId,
          payrollWeekStartDate: run.payrollWeekStartDate,
          employeeId: { in: employeeIds },
          approvalStatus: 'APPROVED',
          isReversed: false,
        },
        select: {
          employeeId: true,
          appliedAmount: true,
          payrollAdjustment: { select: { adjustmentType: true, reason: true, createdAt: true } },
        },
      })
    : []
  const adjustmentsByEmployee = new Map<string, SlipAdjustmentApplication[]>()
  for (const application of adjustmentApplications) {
    adjustmentsByEmployee.set(application.employeeId, [
      ...(adjustmentsByEmployee.get(application.employeeId) ?? []),
      application,
    ])
  }

  const slips: PayrollSlipData[] = run.runEmployees.map((runEmployee) =>
    buildSlipData({
      runEmployee: {
        id: runEmployee.id,
        payrollRunId: runEmployee.payrollRunId,
        payrollRevisionId: runEmployee.payrollRevisionId,
        employeeId: runEmployee.employeeId,
        hourlyRateUsed: Number(runEmployee.hourlyRateUsed),
        regularHours: Number(runEmployee.regularHours),
        overtimeHours: Number(runEmployee.overtimeHours),
        regularPay: Number(runEmployee.regularPay),
        overtimePay: Number(runEmployee.overtimePay),
        additions: Number(runEmployee.additions),
        deductions: Number(runEmployee.deductions),
        netPayable: Number(runEmployee.netPayable),
        employee: runEmployee.employee,
      },
      weekStart,
      weekEnd,
      payrollRunId,
      payrollRevisionId,
      attendanceRecords: attendanceRecords.map((r) => ({
        employeeId: r.employeeId,
        attendanceDate: r.attendanceDate,
        regularHours: Number(r.regularHours),
        overtimeHours: Number(r.overtimeHours),
        beforeNoonIn: r.beforeNoonIn,
        beforeNoonOut: r.beforeNoonOut,
        afternoonIn: r.afternoonIn,
        afternoonOut: r.afternoonOut,
        overtimeIn: r.overtimeIn,
        overtimeOut: r.overtimeOut,
      })),
      generatedAt,
      attendanceSource,
      punchPairsByEmployeeDate,
      adjustmentApplications: adjustmentsByEmployee.get(runEmployee.employee.id) ?? [],
    }),
  )

  // Generate PDFs and build ZIP
  const zip = new JSZip()
  for (const slip of slips) {
    const pdfBuffer = await generatePayrollSlipPdf(slip)
    const fileName = formatSlipPdfName(slip.employeeCode, slip.employeeName, weekStart)
    zip.file(fileName, pdfBuffer)
  }

  // Save snapshots to DB
  await saveInvoiceSnapshots(slips)

  const zipBuffer = await zip.generateAsync({ type: 'nodebuffer' }) as Buffer
  const fileName = formatZipFileName(weekStart, weekEnd)

  return { buffer: zipBuffer, fileName }
}

// ── Database operations ──────────────────────────────────────────────────────

export async function saveInvoiceSnapshots(slips: PayrollSlipData[]): Promise<void> {
  if (slips.length === 0) return

  const payrollRunId = slips[0].payrollRunId
  const payrollRevisionId = slips[0].payrollRevisionId

  await prisma.$transaction([
    prisma.invoiceSnapshot.deleteMany({
      where: { payrollRunId, payrollRevisionId },
    }),
    prisma.invoiceSnapshot.createMany({
      data: slips.map((slip) => ({
        payrollRunId: slip.payrollRunId,
        payrollRevisionId: slip.payrollRevisionId,
        employeeId: slip.employeeDbId,
        invoiceFormat: 'PDF',
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        invoiceSnapshotJson: slip as any,
        generatedAt: new Date(slip.generatedAt),
      })),
    }),
  ], { timeout: 30000 })
}

export async function markInvoiceSnapshotsCleaned(payrollRunId: string): Promise<void> {
  await prisma.invoiceSnapshot.updateMany({
    where: { payrollRunId },
    data: { temporaryFileDeletedAt: new Date() },
  })
}

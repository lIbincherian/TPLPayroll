import prisma from '@/lib/prisma'
import { defaultWageChangeDate } from '../lib/wage-effective-from'

/** Start of the latest payroll week with an approved or revised run. */
export async function getLatestApprovedWeekStart(): Promise<Date | null> {
  const run = await prisma.payrollRun.findFirst({
    where: { status: { in: ['APPROVED', 'REVISED'] } },
    orderBy: { payrollWeekStartDate: 'desc' },
    select: { payrollWeekStartDate: true },
  })
  return run?.payrollWeekStartDate ?? null
}

/** The date a wage change form prefills ('YYYY-MM-DD'); '' when the user has to pick one. */
export async function getDefaultWageChangeDate(currentFrom: Date | null): Promise<string> {
  const date = defaultWageChangeDate({ currentFrom, latestApprovedWeekStart: await getLatestApprovedWeekStart() })
  return date ? date.toISOString().slice(0, 10) : ''
}

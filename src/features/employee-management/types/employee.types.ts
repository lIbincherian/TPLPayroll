import { z } from 'zod'
import { isWageEffectiveTooFarAhead, WAGE_EFFECTIVE_TOO_FAR_AHEAD } from '../lib/wage-effective-from'

// ─── Status ───────────────────────────────────────────────────────────────────

export type EmployeeStatus = 'ACTIVE' | 'INACTIVE' | 'RESIGNED'

// ─── Zod schemas (shared client + server validation) ──────────────────────────

const EmployeeFieldsSchema = z.object({
  employeeId: z.string().min(1, 'Employee ID is required'),
  employeeName: z.string().min(1, 'Employee Name is required'),
  designation: z.string().min(1, 'Designation is required'),
  designationShort: z.string().optional(),
  nationalId: z.string().optional(),
  aadhaarId: z.string().optional(),
  policeVerificationId: z.string().optional(),
  phone: z.string().optional(),
  dateOfBirth: z.date().optional().nullable(),
  dateOfJoining: z.date().optional().nullable(),
  site: z.string().optional(),
  healthCardId: z.string().optional(),
  gPay: z.string().optional(),
  bankAccount: z.string().optional(),
  dateOfResignation: z.date().optional().nullable(),
  isActive: z.boolean().default(true),
  salary: z.number({ error: 'Daily wage is required' }).min(0),
})

const WageEffectiveFromSchema = z
  .date()
  .optional()
  .nullable()
  .refine((d) => !d || !isWageEffectiveTooFarAhead(d), WAGE_EFFECTIVE_TOO_FAR_AHEAD)

export const CreateEmployeeSchema = EmployeeFieldsSchema.extend({
  wageEffectiveFrom: WageEffectiveFromSchema,
})

export type CreateEmployeeInput = z.infer<typeof CreateEmployeeSchema>

// Optional fields accept null on update so a cleared field is written as null.
export const UpdateEmployeeSchema = EmployeeFieldsSchema.partial()
  .omit({ employeeId: true })
  .extend({
    designationShort: z.string().optional().nullable(),
    nationalId: z.string().optional().nullable(),
    aadhaarId: z.string().optional().nullable(),
    policeVerificationId: z.string().optional().nullable(),
    phone: z.string().optional().nullable(),
    site: z.string().optional().nullable(),
    healthCardId: z.string().optional().nullable(),
    gPay: z.string().optional().nullable(),
    bankAccount: z.string().optional().nullable(),
    // Used only when the salary changes.
    wageEffectiveFrom: WageEffectiveFromSchema,
  })

export type UpdateEmployeeInput = z.infer<typeof UpdateEmployeeSchema>

// ─── Bulk action schemas ──────────────────────────────────────────────────────

export const BulkStatusUpdateSchema = z.object({
  ids: z.array(z.string().min(1)).min(1, 'At least one employee must be selected'),
  status: z.enum(['RESIGNED', 'INACTIVE']),
  dateOfResignation: z.date().optional(),
}).refine(
  (data) => data.status !== 'RESIGNED' || data.dateOfResignation != null,
  { message: 'Date of Resignation is required', path: ['dateOfResignation'] },
)

export type BulkStatusUpdateInput = z.infer<typeof BulkStatusUpdateSchema>

export const BulkHourlyRateUpdateSchema = z.object({
  ids: z.array(z.string().min(1)).min(1, 'At least one employee must be selected'),
  newDailyWage: z.number().gt(0, 'Daily wage must be greater than 0'),
  effectiveFrom: WageEffectiveFromSchema,
})

export type BulkHourlyRateUpdateInput = z.infer<typeof BulkHourlyRateUpdateSchema>

export interface BulkOperationResult {
  succeeded: number
  skipped: number
  failed: number
  errors: { employeeId: string; error: string }[]
}

// ─── List / pagination ────────────────────────────────────────────────────────

export type SortableField = 'employeeId' | 'employeeName' | 'designation' | 'site' | 'status'

export interface EmployeeListOptions {
  page?: number
  limit?: number
  search?: string
  status?: EmployeeStatus | 'ALL'
  sortBy?: SortableField
  sortOrder?: 'asc' | 'desc'
  designation?: string
  site?: string
}

export interface EmployeeListItem {
  id: string
  employeeId: string
  employeeName: string
  designation: string
  designationShort: string | null
  site: string | null
  isActive: boolean
  dateOfResignation: Date | null
  status: EmployeeStatus
}

/** Filters the Employees screen sends; sorting, column filters and paging happen in the browser. */
export interface EmployeeGridOptions {
  search?: string
  status?: EmployeeStatus | 'ALL'
  designation?: string
  site?: string
}

/**
 * One row of the spreadsheet-style list view and the tile view. Only fields shown in lists: ID numbers, documents
 * and the home address stay on the profile page (F13).
 */
export interface EmployeeGridRow extends EmployeeListItem {
  serialNumber: string | null
  /** The daily wage in effect today; null when the employee has none yet. */
  dailyWage: number | null
  dateOfJoining: Date | null
  dateOfBirth: Date | null
  phone: string | null
  whatsappNumber: string | null
  gPay: string | null
  gPayName: string | null
  gPayRelation: string | null
  bankAccount: string | null
  bankName: string | null
  bankHolderName: string | null
  bankHolderRelation: string | null
  ifscCode: string | null
  roomNumber: string | null
  emergencyContactName: string | null
  emergencyContactNumber: string | null
  emergencyContactRelation: string | null
  remarks: string | null
  bloodGroup: string | null
  height: string | null
  homeState: string | null
  language: string | null
  relativesOnSite: string | null
  otherSkills: string | null
  distinctiveFeatures: string | null
  /** A Google Drive link to the photo; the tile view links to it. */
  photoUrl: string | null
}

export interface PaginatedEmployeeList {
  employees: EmployeeListItem[]
  totalCount: number
  page: number
  limit: number
}

// ─── Full employee record (profile) ───────────────────────────────────────────

export interface EmployeeRecord {
  id: string
  employeeId: string
  employeeName: string
  designation: string
  designationShort: string | null
  nationalId: string | null
  aadhaarId: string | null
  policeVerificationId: string | null
  phone: string | null
  dateOfBirth: Date | null
  dateOfJoining: Date | null
  healthCardId: string | null
  gPay: string | null
  bankAccount: string | null
  dateOfResignation: Date | null
  site: string | null
  isActive: boolean
  // F13: profile fields the Employee Master sheet owns. Sensitive ones show only on the detail page.
  photoUrl: string | null
  aadhaarPhotoUrl: string | null
  panNumber: string | null
  panPhotoUrl: string | null
  whatsappNumber: string | null
  gPayName: string | null
  gPayRelation: string | null
  bankName: string | null
  bankHolderName: string | null
  bankHolderRelation: string | null
  ifscCode: string | null
  passbookPhotoUrl: string | null
  height: string | null
  bloodGroup: string | null
  emergencyContactName: string | null
  emergencyContactNumber: string | null
  emergencyContactRelation: string | null
  homeAddress: string | null
  homeState: string | null
  language: string | null
  relativesOnSite: string | null
  roomNumber: string | null
  distinctiveFeatures: string | null
  otherSkills: string | null
  remarks: string | null
  createdAt: Date
  updatedAt: Date
}

// ─── Wage history ─────────────────────────────────────────────────────────────

export interface WageHistoryEntry {
  id: string
  employeeId: string
  weeklySalary: number
  hourlyRate: number
  effectiveFrom: Date
  effectiveTo: Date | null
  changeSource: string
}

// ─── Service errors ───────────────────────────────────────────────────────────

export class EmployeeServiceError extends Error {
  constructor(
    public readonly code: 'DUPLICATE_EMPLOYEE_ID' | 'EMPLOYEE_NOT_FOUND' | 'VALIDATION_ERROR' | 'SHEET_MANAGED',
    message: string,
  ) {
    super(message)
    this.name = 'EmployeeServiceError'
  }
}

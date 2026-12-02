/**
 * Values shared by the payroll summary screen and its PDF / Excel downloads,
 * so the screen shows exactly what the files contain.
 */

/** Bank Name, Account No, IFSC, Holder Name, Holder Relation; blanks skipped, '-' when all are blank. */
export function formatBankDetails(employee: {
  bankAccount?: string | null
  bankName?: string | null
  bankHolderName?: string | null
  bankHolderRelation?: string | null
  ifscCode?: string | null
}): string {
  const values = [
    employee.bankName,
    employee.bankAccount,
    employee.ifscCode,
    employee.bankHolderName,
    employee.bankHolderRelation,
  ]
  return values.map((value) => value?.trim()).filter(Boolean).join(', ') || '-'
}

/** The WhatsApp number as digits only (a stored wa.me link shows just its digits); '' when there are none. */
export function formatWhatsappDigits(value: string | null | undefined): string {
  return (value ?? '').replace(/\D/g, '')
}

import type { PaymentListEmployee, PaymentsTotals } from '../types/salary-payments.types'

export type PaymentListFilter = 'OWING' | 'PAID_AHEAD' | 'ALL'

/** Name or employee ID contains the text, ignoring case. */
export function matchesSearch(employee: PaymentListEmployee, search: string): boolean {
  const text = search.trim().toLowerCase()
  return employee.name.toLowerCase().includes(text) || employee.employeeCode.toLowerCase().includes(text)
}

/** Status never hides anyone: people who left stay listed while they are owed money or paid ahead. */
export function filterEmployees(
  employees: PaymentListEmployee[],
  filter: PaymentListFilter,
  search: string,
): PaymentListEmployee[] {
  return employees.filter((employee) => {
    if (filter === 'OWING' && employee.outstandingPaise === 0) return false
    if (filter === 'PAID_AHEAD' && employee.paidAheadPaise === 0) return false
    return matchesSearch(employee, search)
  })
}

export function sumTotals(employees: PaymentsTotals[]): PaymentsTotals {
  const totals = { owedPaise: 0, paidPaise: 0, outstandingPaise: 0, paidAheadPaise: 0 }
  for (const employee of employees) {
    totals.owedPaise += employee.owedPaise
    totals.paidPaise += employee.paidPaise
    totals.outstandingPaise += employee.outstandingPaise
    totals.paidAheadPaise += employee.paidAheadPaise
  }
  return totals
}

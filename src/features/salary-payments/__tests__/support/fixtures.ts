import type { PaymentListEmployee } from '../../types/salary-payments.types'

export const W1 = '2026-12-03'
export const W2 = '2026-12-10'
export const W3 = '2026-12-17'

/** A row of the payments page; amounts are in paise. */
export function listEmployee(over: Partial<PaymentListEmployee> & { id: string }): PaymentListEmployee {
  return {
    employeeCode: `TPL-${over.id}`,
    name: `Name ${over.id}`,
    status: 'ACTIVE',
    owedPaise: 0,
    paidPaise: 0,
    outstandingPaise: 0,
    paidAheadPaise: 0,
    weeks: [],
    unpaidWeeks: 0,
    lastPaymentDate: null,
    ...over,
  }
}

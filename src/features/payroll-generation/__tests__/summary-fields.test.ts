import { describe, expect, it } from 'vitest'
import { formatBankDetails, formatWhatsappDigits } from '@/features/payroll-generation/lib/summary-fields'

describe('formatWhatsappDigits', () => {
  it.each([
    ['9567031213', '9567031213'],
    [' wa.me/91763096942', '91763096942'],
    ['https://wa.me/9567031213', '9567031213'],
    ['', ''],
    [null, ''],
    [undefined, ''],
  ])('%j -> %j', (value, expected) => {
    expect(formatWhatsappDigits(value)).toBe(expected)
  })
})

describe('formatBankDetails', () => {
  it('orders Bank Name, Account No, IFSC, Holder Name, Holder Relation', () => {
    expect(
      formatBankDetails({
        bankAccount: '123',
        bankName: 'SBI',
        bankHolderName: 'Asha',
        bankHolderRelation: 'Wife',
        ifscCode: 'SBIN0001',
      }),
    ).toBe('SBI, 123, SBIN0001, Asha, Wife')
  })
})

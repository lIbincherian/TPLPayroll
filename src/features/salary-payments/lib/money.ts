// Money in this feature is integer paise. Decimal strings are read digit by digit, never through a float.

/** The largest amount Decimal(10, 2) holds: 99,999,999.99. */
export const MAX_AMOUNT_PAISE = 9_999_999_999

const DECIMAL_PATTERN = /^(-?)(\d+)(?:\.(\d{1,2}))?$/

/** "4512.5" → 451250, "-300.00" → -30000. null when the text isn't a decimal with at most two places. */
export function decimalToPaise(value: string): number | null {
  const match = DECIMAL_PATTERN.exec(value.trim())
  if (!match) return null
  const [, sign, rupees, fraction = ''] = match
  const paise = Number(`${rupees}${fraction.padEnd(2, '0')}`)
  if (!Number.isSafeInteger(paise)) return null
  return sign && paise !== 0 ? -paise : paise
}

/** 451250 → "4512.50", the form a Decimal column takes. */
export function paiseToDecimal(paise: number): string {
  const digits = String(Math.abs(paise)).padStart(3, '0')
  return `${paise < 0 ? '-' : ''}${digits.slice(0, -2)}.${digits.slice(-2)}`
}

/** What goes into an amount box: whole rupees without decimals ("4500"), otherwise two ("4512.50"). */
export function paiseToInput(paise: number): string {
  return paiseToDecimal(paise).replace(/\.00$/, '')
}

export type AmountResult = { ok: true; paise: number } | { ok: false; error: string }

/** Reads a payment amount: above 0, at most two decimals, and small enough to store. */
export function parsePaymentAmount(value: string): AmountResult {
  if (value.trim() === '') return { ok: false, error: 'Enter an amount.' }
  const paise = decimalToPaise(value)
  if (paise === null) return { ok: false, error: 'Use digits with at most 2 decimals, like 1500 or 1500.50.' }
  if (paise <= 0) return { ok: false, error: 'The amount must be above 0.' }
  if (paise > MAX_AMOUNT_PAISE) return { ok: false, error: 'The amount is too large.' }
  return { ok: true, paise }
}

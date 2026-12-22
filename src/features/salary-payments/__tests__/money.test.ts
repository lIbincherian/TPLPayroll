import { describe, expect, it } from 'vitest'
import { formatPaise } from '../lib/format'
import { decimalToPaise, MAX_AMOUNT_PAISE, paiseToDecimal, paiseToInput, parsePaymentAmount } from '../lib/money'

describe('decimalToPaise', () => {
  it.each([
    ['0', 0],
    ['4500', 450000],
    ['4512.5', 451250],
    ['4512.05', 451205],
    [' 0.29 ', 29],
    ['1.15', 115],
    ['-300.00', -30000],
    ['99999999.99', MAX_AMOUNT_PAISE],
  ])('reads %s as %i paise', (text, paise) => expect(decimalToPaise(text)).toBe(paise))

  it.each(['', '.5', '5.', '1.234', '1e3', '1,500', '₹5', 'NaN', '--1', '99999999999999999'])('refuses "%s"', (text) =>
    expect(decimalToPaise(text)).toBeNull(),
  )
})

describe('paise back to text', () => {
  it.each([
    [0, '0.00'],
    [5, '0.05'],
    [451250, '4512.50'],
    [-30000, '-300.00'],
  ])('writes %i as %s', (paise, text) => expect(paiseToDecimal(paise)).toBe(text))

  it('leaves whole rupees without decimals in an amount box', () => {
    expect(paiseToInput(450000)).toBe('4500')
    expect(paiseToInput(451250)).toBe('4512.50')
  })

  it('displays en-IN grouping, paise only when present, and a leading minus', () => {
    expect(formatPaise(12345600)).toBe('₹1,23,456')
    expect(formatPaise(451250)).toBe('₹4,512.50')
    expect(formatPaise(-30000)).toBe('−₹300')
  })
})

describe('parsePaymentAmount', () => {
  it('accepts the smallest and largest amounts', () => {
    expect(parsePaymentAmount('0.01')).toEqual({ ok: true, paise: 1 })
    expect(parsePaymentAmount('99999999.99')).toEqual({ ok: true, paise: MAX_AMOUNT_PAISE })
  })

  it.each([
    ['', /Enter an amount/],
    ['0', /above 0/],
    ['-5', /above 0/],
    ['10.555', /2 decimals/],
    ['abc', /2 decimals/],
    ['100000000', /too large/],
  ])('refuses "%s"', (text, message) => {
    const parsed = parsePaymentAmount(text)
    expect(parsed.ok).toBe(false)
    if (!parsed.ok) expect(parsed.error).toMatch(message)
  })
})

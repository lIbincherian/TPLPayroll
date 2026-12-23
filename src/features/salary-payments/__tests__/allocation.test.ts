import { describe, expect, it } from 'vitest'
import { allocatePayments, type PaymentInput, type PayWeekInput } from '../lib/allocation'

const W1 = '2026-12-03'
const W2 = '2026-12-10'
const W3 = '2026-12-17'

const rupees = (value: number) => Math.round(value * 100)
const week = (weekStart: string, netPay: number): PayWeekInput => ({ weekStart, netPayPaise: rupees(netPay) })

let nextId = 0
function pay(amount: number, over: Partial<PaymentInput> = {}): PaymentInput {
  nextId += 1
  return {
    id: `p${String(nextId).padStart(4, '0')}`,
    paymentDate: '2026-12-18',
    batchCreatedAt: `2026-12-18T10:00:00.${String(nextId % 1000).padStart(3, '0')}Z`,
    weekStart: null,
    amountPaise: rupees(amount),
    voided: false,
    ...over,
  }
}

/** [status, balance in rupees] per week, plus the money paid ahead. */
function result(weeks: PayWeekInput[], payments: PaymentInput[]) {
  const allocation = allocatePayments(weeks, payments)
  return {
    weeks: allocation.weeks.map((w) => [w.status, w.balancePaise / 100]),
    paidAhead: allocation.paidAheadPaise / 100,
  }
}

describe('worked examples from issue #81', () => {
  it('example 1: three overall payments settle W1, then part of W2', () => {
    expect(result([week(W1, 4500), week(W2, 5000)], [pay(2000), pay(2000), pay(2000)])).toEqual({
      weeks: [['PAID', 0], ['PART_PAID', 3500]],
      paidAhead: 0,
    })
  })

  it('example 2: a W2-tied payment settles W2 first and its excess goes to W1', () => {
    expect(result([week(W1, 4500), week(W2, 5000)], [pay(2000), pay(6000, { weekStart: W2 })])).toEqual({
      weeks: [['PART_PAID', 1500], ['PAID', 0]],
      paidAhead: 0,
    })
  })

  it('example 3, before W2 is approved: the extra is paid ahead', () => {
    expect(result([week(W1, 3000)], [pay(4000)])).toEqual({ weeks: [['PAID', 0]], paidAhead: 1000 })
  })

  it('example 3, after W2 is approved: the money paid ahead settles part of W2', () => {
    expect(result([week(W1, 3000), week(W2, 2500)], [pay(4000)])).toEqual({
      weeks: [['PAID', 0], ['PART_PAID', 1500]],
      paidAhead: 0,
    })
  })

  it('example 4a: W1 corrected down moves the excess to W2', () => {
    expect(result([week(W1, 4000), week(W2, 5000)], [pay(4500, { weekStart: W1 })])).toEqual({
      weeks: [['PAID', 0], ['PART_PAID', 4500]],
      paidAhead: 0,
    })
  })

  it('example 4b: W1 corrected up leaves a balance on W1', () => {
    expect(result([week(W1, 4800), week(W2, 5000)], [pay(4500, { weekStart: W1 })])).toEqual({
      weeks: [['PART_PAID', 300], ['UNPAID', 5000]],
      paidAhead: 0,
    })
  })

  it('example 5: the employee left W1 by a correction, so its payment joins the pool', () => {
    expect(result([week(W2, 1500)], [pay(2000, { weekStart: W1 })])).toEqual({ weeks: [['PAID', 0]], paidAhead: 500 })
  })

  it('example 6: negative net pay owes nothing and takes nothing from other weeks', () => {
    expect(result([week(W1, -300), week(W2, 2000)], [pay(2000)])).toEqual({
      weeks: [['NOTHING_DUE', 0], ['PAID', 0]],
      paidAhead: 0,
    })
  })
})

describe('allocatePayments', () => {
  it('reports which payments covered a week and how much each did', () => {
    const first = pay(1000, { paymentDate: '2026-12-18' })
    const earlier = pay(700, { paymentDate: '2026-12-11' })
    const { weeks } = allocatePayments([week(W1, 1500)], [first, earlier])
    expect(weeks[0].coverage).toEqual([
      { paymentId: earlier.id, amountPaise: 70000 },
      { paymentId: first.id, amountPaise: 80000 },
    ])
  })

  it('orders payments of the same day by batch time, then id', () => {
    const late = pay(100, { id: 'a', batchCreatedAt: '2026-12-18T11:00:00.000Z' })
    const tieB = pay(100, { id: 'c', batchCreatedAt: '2026-12-18T09:00:00.000Z' })
    const tieA = pay(100, { id: 'b', batchCreatedAt: '2026-12-18T09:00:00.000Z' })
    const { weeks } = allocatePayments([week(W1, 300)], [late, tieB, tieA])
    expect(weeks[0].coverage.map((c) => c.paymentId)).toEqual(['b', 'c', 'a'])
  })

  it('leaves voided payments out of everything', () => {
    const allocation = allocatePayments([week(W1, 500)], [pay(500, { voided: true })])
    expect(allocation).toMatchObject({ paidPaise: 0, outstandingPaise: 50000, paidAheadPaise: 0 })
    expect(allocation.weeks[0]).toMatchObject({ status: 'UNPAID', coverage: [] })
  })

  it('keeps paise exact', () => {
    expect(result([week(W1, 4512.5)], [pay(4512.49)])).toEqual({ weeks: [['PART_PAID', 0.01]], paidAhead: 0 })
  })
})

// ─── Always-true rules ────────────────────────────────────────────────────────

/** mulberry32: a small seeded generator, so a failing case can be repeated from its number. */
function generator(seed: number) {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function generateCase(seed: number) {
  const random = generator(seed)
  const int = (min: number, max: number) => min + Math.floor(random() * (max - min + 1))
  const starts = [W1, W2, W3, '2026-12-24', '2026-12-31']
  const weeks = starts
    .filter(() => random() < 0.7)
    .map((weekStart) => ({ weekStart, netPayPaise: int(-50_000, 600_000) }))
  const payments = Array.from({ length: int(0, 8) }, (_, i): PaymentInput => ({
    id: `p${i}`,
    paymentDate: `2026-12-${int(10, 13)}`,
    batchCreatedAt: `2026-12-18T10:00:0${int(0, 2)}.000Z`,
    weekStart: random() < 0.5 ? null : starts[int(0, 4)],
    amountPaise: int(1, 700_000),
    voided: random() < 0.2,
  }))
  const shuffle = <T,>(rows: T[]) => {
    const copy = [...rows]
    for (let i = copy.length - 1; i > 0; i--) {
      const j = int(0, i)
      ;[copy[i], copy[j]] = [copy[j], copy[i]]
    }
    return copy
  }
  return { weeks, payments, shuffled: { weeks: shuffle(weeks), payments: shuffle(payments) } }
}

describe('always true, over 2000 generated cases', () => {
  const cases = Array.from({ length: 2000 }, (_, seed) => ({ seed, ...generateCase(seed) }))

  it('owed − paid = outstanding − paid ahead', () => {
    for (const { seed, weeks, payments } of cases) {
      const a = allocatePayments(weeks, payments)
      expect(a.owedPaise - a.paidPaise, `case ${seed}`).toBe(a.outstandingPaise - a.paidAheadPaise)
    }
  })

  it('nobody has both an outstanding balance and money paid ahead', () => {
    for (const { seed, weeks, payments } of cases) {
      const a = allocatePayments(weeks, payments)
      expect(Math.min(a.outstandingPaise, a.paidAheadPaise), `case ${seed}`).toBe(0)
    }
  })

  it('the order the inputs arrive in makes no difference', () => {
    for (const { seed, weeks, payments, shuffled } of cases) {
      expect(allocatePayments(shuffled.weeks, shuffled.payments), `case ${seed}`).toEqual(
        allocatePayments(weeks, payments),
      )
    }
  })

  it('no week is overpaid, and coverage adds up to what each week shows as paid', () => {
    for (const { seed, weeks, payments } of cases) {
      for (const w of allocatePayments(weeks, payments).weeks) {
        expect(w.balancePaise, `case ${seed}`).toBeGreaterThanOrEqual(0)
        expect(w.owedPaise - w.paidPaise, `case ${seed}`).toBe(w.balancePaise)
        expect(w.coverage.reduce((sum, c) => sum + c.amountPaise, 0), `case ${seed}`).toBe(w.paidPaise)
      }
    }
  })
})

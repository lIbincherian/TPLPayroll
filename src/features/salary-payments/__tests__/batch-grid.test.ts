import { describe, expect, it } from 'vitest'
import { balanceToPay } from '../lib/allocation'
import { gridTotals, refill, suggestedAmount, tick, untick, type GridEntries } from '../lib/batch-grid'
import { listEmployee, W1, W2 } from './support/fixtures'

const anita = listEmployee({
  id: 'anita',
  outstandingPaise: 350000,
  weeks: [
    { weekStart: W1, balancePaise: 100000 },
    { weekStart: W2, balancePaise: 250000 },
  ],
})
const bala = listEmployee({ id: 'bala', outstandingPaise: 80050, weeks: [{ weekStart: W1, balancePaise: 80050 }] })
const everyone = [anita, bala]

const typed = (entries: GridEntries, id: string, amount: string): GridEntries => ({
  ...entries,
  [id]: { ...entries[id], amount, edited: true },
})

describe('suggestedAmount', () => {
  it('fills min(default, balance)', () => {
    expect(suggestedAmount('2000', 350000)).toBe('2000')
    expect(suggestedAmount('2000', 80050)).toBe('800.50')
  })
  it('fills the full balance when there is no default', () => expect(suggestedAmount('', 350000)).toBe('3500'))
  it('leaves a person with no balance blank', () => {
    expect(suggestedAmount('2000', 0)).toBe('')
    expect(suggestedAmount('', 0)).toBe('')
  })
  it('fills nothing from a default that is not an amount', () => {
    expect(suggestedAmount('20x', 350000)).toBe('')
    expect(suggestedAmount('0', 350000)).toBe('')
  })
})

describe('balanceToPay', () => {
  it('is the outstanding total overall, the week balance for a week, and null outside the week', () => {
    expect(balanceToPay(anita, null)).toBe(350000)
    expect(balanceToPay(anita, W2)).toBe(250000)
    expect(balanceToPay(bala, W2)).toBeNull()
  })
})

describe('ticking and refilling', () => {
  const both = tick(tick({}, 'anita', '2000', 350000), 'bala', '2000', 80050)

  it('ticking fills min(default, balance)', () => {
    expect(both.anita).toMatchObject({ amount: '2000', edited: false })
    expect(both.bala.amount).toBe('800.50')
  })

  it('changing the default refills only amounts the user has not edited', () => {
    const { entries, removed } = refill(typed(both, 'anita', '1234'), everyone, '500', null)
    expect(entries.anita.amount).toBe('1234')
    expect(entries.bala.amount).toBe('500')
    expect(removed).toEqual([])
  })

  it('an amount the user cleared stays cleared', () => {
    expect(refill(typed(both, 'anita', ''), everyone, '500', null).entries.anita.amount).toBe('')
  })

  it('changing the week uses that week balance and unticks people who are not in it', () => {
    const { entries, removed } = refill(both, everyone, '3000', W2)
    expect(entries).toEqual({ anita: { ...both.anita, amount: '2500' } })
    expect(removed).toEqual([bala])
  })

  it('unticking removes only that person', () => expect(Object.keys(untick(both, 'anita'))).toEqual(['bala']))

  it('counts everyone ticked and adds up the valid amounts', () => {
    expect(gridTotals(both)).toEqual({ count: 2, totalPaise: 280050 })
    expect(gridTotals(typed(both, 'anita', 'x'))).toEqual({ count: 2, totalPaise: 80050 })
  })
})

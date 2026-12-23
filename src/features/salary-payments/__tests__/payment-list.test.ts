import { describe, expect, it } from 'vitest'
import { filterEmployees, sumTotals } from '../lib/payment-list'
import { startWeekOptions } from '../lib/start-week'
import { listEmployee } from './support/fixtures'

const owed = listEmployee({ id: '1', name: 'Anita Rao', outstandingPaise: 100, owedPaise: 100 })
const resigned = listEmployee({ id: '2', name: 'Bala Singh', status: 'RESIGNED', outstandingPaise: 200, owedPaise: 200 })
const inactive = listEmployee({ id: '3', name: 'Chitra Devi', status: 'INACTIVE', paidPaise: 50, paidAheadPaise: 50 })
const settled = listEmployee({ id: '4', name: 'Dev Kapoor' })
const all = [owed, resigned, inactive, settled]

describe('filterEmployees', () => {
  it('Owing keeps people who left while they have a balance', () =>
    expect(filterEmployees(all, 'OWING', '')).toEqual([owed, resigned]))
  it('Paid ahead keeps people who left while they have money paid ahead', () =>
    expect(filterEmployees(all, 'PAID_AHEAD', '')).toEqual([inactive]))
  it('All shows everyone', () => expect(filterEmployees(all, 'ALL', '')).toEqual(all))
  it('searches name and employee ID, ignoring case', () => {
    expect(filterEmployees(all, 'ALL', ' bala ')).toEqual([resigned])
    expect(filterEmployees(all, 'ALL', 'tpl-4')).toEqual([settled])
  })
})

describe('sumTotals', () => {
  it('keeps paid ahead apart from outstanding', () =>
    expect(sumTotals(all)).toEqual({ owedPaise: 300, paidPaise: 50, outstandingPaise: 300, paidAheadPaise: 50 }))
})

describe('startWeekOptions', () => {
  it('lists every Thursday from the earliest approved week to the current one, newest first', () =>
    expect(startWeekOptions('2026-12-03', '2026-12-17', null)).toEqual(['2026-12-17', '2026-12-10', '2026-12-03']))
  it('offers only the current week when nothing is approved', () =>
    expect(startWeekOptions(null, '2026-12-17', null)).toEqual(['2026-12-17']))
  it('always includes the start week in use', () =>
    expect(startWeekOptions('2026-12-17', '2026-12-17', '2026-12-10')).toEqual(['2026-12-17', '2026-12-10']))
})

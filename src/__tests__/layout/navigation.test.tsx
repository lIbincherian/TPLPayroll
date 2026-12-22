import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { connection, readSettings } = vi.hoisted(() => ({ connection: vi.fn(), readSettings: vi.fn() }))
vi.mock('next/navigation', () => ({ usePathname: () => '/payments' }))
vi.mock('next/server', () => ({ connection }))
vi.mock('@/lib/prisma', () => ({ default: { settings: { findUnique: readSettings } } }))

import { AppShell } from '@/components/layout/AppShell'
import { MobileNav } from '@/components/layout/MobileNav'
import { Sidebar } from '@/components/layout/Sidebar'

const labels = () => screen.getAllByRole('link').map((link) => link.textContent)
const WITHOUT_PAYMENTS = ['Dashboard', 'Employees', 'Attendance', 'Payroll', 'Adjustments', 'History', 'Settings', 'Audit Log']

describe.each([
  ['Sidebar', Sidebar],
  ['MobileNav', MobileNav],
])('%s', (_name, Nav) => {
  it('lists Payments straight after Adjustments', () => {
    render(<Nav showPayments />)
    const links = screen.getAllByRole('link')
    const payments = labels().indexOf('Payments')
    expect(labels()[payments - 1]).toBe('Adjustments')
    expect(links[payments]).toHaveAttribute('href', '/payments')
  })

  it('leaves out only Payments while payments are off', () => {
    render(<Nav showPayments={false} />)
    expect(labels()).toEqual(WITHOUT_PAYMENTS)
  })
})

describe('AppShell', () => {
  beforeEach(() => vi.resetAllMocks())

  const renderShell = async () => render(await AppShell({ children: <p>Page content</p> }))
  const paymentsLinks = () => screen.queryAllByRole('link', { name: 'Payments' })

  it.each([
    ['no settings row', null, 2],
    ['the switch on', { salaryPaymentsEnabled: true }, 2],
    ['the switch off', { salaryPaymentsEnabled: false }, 0],
  ])('with %s, passes the switch to both menus', async (_name, row, count) => {
    readSettings.mockResolvedValue(row)
    await renderShell()
    expect(paymentsLinks()).toHaveLength(count)
  })

  it('waits for the request before it reads the switch', async () => {
    readSettings.mockResolvedValue(null)
    await renderShell()
    expect(connection.mock.invocationCallOrder[0]).toBeLessThan(readSettings.mock.invocationCallOrder[0])
  })

  it('does not swallow what connection() throws to stop a prerender', async () => {
    connection.mockRejectedValue(new Error('prerender'))
    await expect(AppShell({ children: null })).rejects.toThrow('prerender')
    expect(readSettings).not.toHaveBeenCalled()
  })

  it('still renders the page and the Payments links when the switch cannot be read', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    readSettings.mockRejectedValue(new Error('database unavailable'))
    await renderShell()
    expect(screen.getByText('Page content')).toBeInTheDocument()
    expect(paymentsLinks()).toHaveLength(2)
    expect(log).toHaveBeenCalledWith('[SalaryPaymentsSwitch]', expect.any(Error))
    log.mockRestore()
  })
})

import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { MobileNav } from '@/components/layout/MobileNav'
import { Sidebar } from '@/components/layout/Sidebar'

vi.mock('next/navigation', () => ({ usePathname: () => '/payments' }))

describe.each([
  ['Sidebar', Sidebar],
  ['MobileNav', MobileNav],
])('%s', (_name, Nav) => {
  it('lists Payments straight after Adjustments', () => {
    render(<Nav />)
    const links = screen.getAllByRole('link')
    const labels = links.map((link) => link.textContent)
    const payments = labels.indexOf('Payments')
    expect(labels[payments - 1]).toBe('Adjustments')
    expect(links[payments]).toHaveAttribute('href', '/payments')
  })
})

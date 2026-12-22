import { MagnifyingGlass } from '@phosphor-icons/react'
import { cn } from '@/lib/utils'
import { CONTROL_CLASS } from './fields'

interface SearchBoxProps {
  label: string
  value: string
  onChange: (value: string) => void
  className?: string
}

export function SearchBox({ label, value, onChange, className }: SearchBoxProps) {
  return (
    <div className={cn('relative', className)}>
      <MagnifyingGlass size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500" />
      <input
        type="search"
        aria-label={label}
        placeholder="Search name or ID"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`${CONTROL_CLASS} pl-9`}
      />
    </div>
  )
}

'use client'

import { CheckCircle, Circle, CircleHalf, MinusCircle, type Icon } from '@phosphor-icons/react'
import type { WeekPaymentStatus } from '../lib/allocation'

const STATUS: Record<WeekPaymentStatus, { label: string; icon: Icon; className: string }> = {
  PAID: { label: 'Paid', icon: CheckCircle, className: 'text-emerald-700' },
  PART_PAID: { label: 'Part paid', icon: CircleHalf, className: 'text-amber-700' },
  UNPAID: { label: 'Unpaid', icon: Circle, className: 'text-rose-700' },
  NOTHING_DUE: { label: 'Nothing due', icon: MinusCircle, className: 'text-zinc-500' },
}

export function WeekPaymentStatusLabel({ status }: { status: WeekPaymentStatus }) {
  const { label, icon: StatusIcon, className } = STATUS[status]
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap text-sm font-medium ${className}`}>
      <StatusIcon size={15} weight={status === 'UNPAID' ? 'bold' : 'fill'} />
      {label}
    </span>
  )
}

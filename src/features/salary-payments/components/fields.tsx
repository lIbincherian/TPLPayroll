import type { ReactNode } from 'react'
import { WarningCircle } from '@phosphor-icons/react'
import { cn } from '@/lib/utils'

// Form controls shared by the payment screens. 16px text on phones, so iOS doesn't zoom into a field.

export const CONTROL_CLASS =
  'h-10 w-full rounded-xl border border-zinc-200 bg-white px-3 text-base text-zinc-900 outline-none transition-colors placeholder:text-zinc-500 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 disabled:bg-zinc-50 disabled:text-zinc-500 aria-invalid:border-rose-500 aria-invalid:focus:ring-rose-500/20 sm:h-9 sm:text-sm'

export const AMOUNT_CLASS = 'text-right font-mono tabular-nums'

export const PRIMARY_BUTTON_CLASS = 'h-10 rounded-xl bg-emerald-600 px-4 text-white hover:bg-emerald-700 sm:h-9'
export const SECONDARY_BUTTON_CLASS = 'h-10 rounded-xl px-4 sm:h-9'
/** For a save button with `focusableWhenDisabled`: it keeps the keyboard's place while saving, so it is only aria-disabled. */
export const SAVE_BUTTON_CLASS = `${PRIMARY_BUTTON_CLASS} aria-disabled:pointer-events-none aria-disabled:opacity-50`
export const DANGER_BUTTON_CLASS = 'h-10 rounded-xl bg-rose-600 px-4 text-white hover:bg-rose-700 sm:h-9'

/** Keeps a focused field clear of the phone's sticky top bar. Put it on the element around the fields. */
export const CLEAR_OF_TOP_BAR_CLASS = '[&_input]:scroll-mt-24 [&_select]:scroll-mt-24'

/** Moves to a field that stopped a save; the browser scrolls it into view. */
export function focusField(id: string): void {
  document.getElementById(id)?.focus()
}

interface FieldProps {
  id: string
  label: string
  hint?: ReactNode
  error?: string | null
  className?: string
  labelClassName?: string
  children: ReactNode
}

/** A label above its control, then the hint or error. Point the control's aria-describedby at `<id>-help`. */
export function Field({ id, label, hint, error, className, labelClassName, children }: FieldProps) {
  return (
    <div className={cn('min-w-0', className)}>
      <label htmlFor={id} className={cn('mb-1.5 block text-sm font-medium text-zinc-700', labelClassName)}>
        {label}
      </label>
      {children}
      {(error || hint) && (
        <p id={`${id}-help`} className={cn('mt-1.5 text-xs', error ? 'text-rose-600' : 'text-zinc-500')}>
          {error || hint}
        </p>
      )}
    </div>
  )
}

/** Why a save didn't happen. */
export function FormError({ message }: { message: string | null }) {
  if (!message) return null
  return (
    <p
      role="alert"
      data-testid="payment-form-error"
      className="flex items-start gap-2 rounded-xl border border-rose-200/60 bg-rose-50 px-3 py-2 text-sm text-rose-700"
    >
      <WarningCircle size={16} className="mt-0.5 shrink-0" />
      {message}
    </p>
  )
}

'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowLeft, Info, MagnifyingGlass } from '@phosphor-icons/react'
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { plural } from '@/features/attendance-sync/lib/format'
import type { ISODate } from '@/features/attendance-sync/types/attendance-sync.types'
import { StatusBadge } from '@/features/employee-management/components/StatusBadge'
import { useRecordPayments, type PaymentEntry } from '../hooks/useRecordPayments'
import { balanceToPay } from '../lib/allocation'
import { gridTotals, refill, tick, untick, type GridEntries, type GridEntry } from '../lib/batch-grid'
import { formatPaise, weekLabel } from '../lib/format'
import { parsePaymentAmount } from '../lib/money'
import { matchesSearch } from '../lib/payment-list'
import { SHORT_TEXT_MAX_LENGTH, type PaymentListEmployee, type PaymentsOverview } from '../types/salary-payments.types'
import { AMOUNT_CLASS, CONTROL_CLASS, Field, FormError, PRIMARY_BUTTON_CLASS, SECONDARY_BUTTON_CLASS } from './fields'
import { OverpaymentDialog } from './OverpaymentDialog'
import { checkPaymentHead, NoteField, PaymentHeadFields, type PaymentHead, type PaymentHeadErrors } from './PaymentHeadFields'

const ROW_GRID =
  'grid grid-cols-[auto_minmax(0,1fr)_auto] gap-x-3 xl:grid-cols-[1rem_minmax(0,1.5fr)_8rem_9rem_minmax(0,1fr)_minmax(0,1fr)] xl:gap-x-4'

// ─── One person ───────────────────────────────────────────────────────────────

interface BatchRowProps {
  employee: PaymentListEmployee
  balancePaise: number
  entry: GridEntry | undefined
  showErrors: boolean
  disabled: boolean
  onToggle: () => void
  onChange: (change: Partial<GridEntry>) => void
}

function BatchRow({ employee, balancePaise, entry, showErrors, disabled, onToggle, onChange }: BatchRowProps) {
  const parsed = entry ? parsePaymentAmount(entry.amount) : null
  const error = showErrors && parsed && !parsed.ok ? parsed.error : null
  const id = `pay-${employee.id}`
  const labelClassName = 'text-xs text-zinc-600 xl:sr-only'

  return (
    <li className={cn(ROW_GRID, 'items-start py-3', entry && 'bg-emerald-50/40')} data-testid={`batch-row-${employee.employeeCode}`}>
      <label className="col-span-2 grid cursor-pointer grid-cols-[auto_minmax(0,1fr)] gap-x-3 pl-1 xl:gap-x-4">
        <input
          type="checkbox"
          checked={entry !== undefined}
          onChange={onToggle}
          disabled={disabled}
          aria-label={`Pay ${employee.name}`}
          className="mt-0.5 size-4 accent-emerald-600"
        />
        <span className="min-w-0">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium text-zinc-900">
            {employee.name}
            {employee.status !== 'ACTIVE' && <StatusBadge status={employee.status} />}
          </span>
          <span className="block break-all font-mono text-xs text-zinc-500">{employee.employeeCode}</span>
        </span>
      </label>
      <span className="pr-1 text-right" data-testid="batch-balance">
        <span className="font-mono text-sm tabular-nums text-zinc-900">
          <span className="sr-only">Balance </span>
          {formatPaise(balancePaise)}
        </span>
        {employee.paidAheadPaise > 0 && (
          <span className="block text-xs text-sky-700">{formatPaise(employee.paidAheadPaise)} ahead</span>
        )}
      </span>
      {entry && (
        <div className="col-span-3 mt-3 grid grid-cols-2 gap-3 pl-8 sm:grid-cols-3 xl:contents">
          <Field id={`${id}-amount`} label="Amount (₹)" error={error} className="col-span-2 sm:col-span-1" labelClassName={labelClassName}>
            <input
              id={`${id}-amount`}
              type="text"
              inputMode="decimal"
              autoComplete="off"
              value={entry.amount}
              onChange={(e) => onChange({ amount: e.target.value, edited: true })}
              disabled={disabled}
              aria-label={`Amount for ${employee.name}`}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? `${id}-amount-help` : undefined}
              className={cn(CONTROL_CLASS, AMOUNT_CLASS)}
            />
          </Field>
          <Field id={`${id}-reference`} label="Reference" labelClassName={labelClassName}>
            <input
              id={`${id}-reference`}
              type="text"
              autoComplete="off"
              maxLength={SHORT_TEXT_MAX_LENGTH}
              value={entry.transactionReference}
              onChange={(e) => onChange({ transactionReference: e.target.value })}
              disabled={disabled}
              aria-label={`Reference for ${employee.name}, optional`}
              placeholder="Optional"
              className={CONTROL_CLASS}
            />
          </Field>
          <Field id={`${id}-paid-to`} label="Paid to" labelClassName={labelClassName}>
            <input
              id={`${id}-paid-to`}
              type="text"
              autoComplete="off"
              maxLength={SHORT_TEXT_MAX_LENGTH}
              value={entry.paidTo}
              onChange={(e) => onChange({ paidTo: e.target.value })}
              disabled={disabled}
              aria-label={`Paid to, if not ${employee.name}`}
              placeholder="If someone else"
              className={CONTROL_CLASS}
            />
          </Field>
        </div>
      )}
    </li>
  )
}

// ─── The grid ─────────────────────────────────────────────────────────────────

interface BatchEntryProps {
  overview: PaymentsOverview
  trackedFrom: ISODate
  onClose: () => void
}

/** Records one payout to many people: shared details on top, then a tick and an amount per person. */
export function BatchEntry({ overview, trackedFrom, onClose }: BatchEntryProps) {
  const router = useRouter()
  const { employees, today, weeks } = overview
  const [head, setHead] = useState<PaymentHead>({ paymentDate: today, method: '', weekStart: '', note: '' })
  const [defaultAmount, setDefaultAmount] = useState('')
  const [entries, setEntries] = useState<GridEntries>({})
  const [search, setSearch] = useState('')
  const [unticked, setUnticked] = useState<string | null>(null)
  const [headErrors, setHeadErrors] = useState<PaymentHeadErrors>({})
  const [showErrors, setShowErrors] = useState(false)
  const [discarding, setDiscarding] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)

  const { pending, error, setError, overpayments, clearOverpayments, save } = useRecordPayments(close)

  useEffect(() => heading.current?.focus(), [])

  function close() {
    // Also after a lost connection: the entry may have been saved, so the list must be current.
    router.refresh()
    onClose()
  }

  const weekStart = head.weekStart || null
  const listed = employees.flatMap((employee) => {
    const balancePaise = balanceToPay(employee, weekStart)
    return balancePaise === null ? [] : [{ employee, balancePaise }]
  })
  const shown = listed.filter(({ employee }) => matchesSearch(employee, search))
  const selectable = shown.filter(({ balancePaise }) => balancePaise > 0)
  const allTicked = selectable.length > 0 && selectable.every(({ employee }) => entries[employee.id])
  const { count, totalPaise } = gridTotals(entries)
  const hiddenCount = count - shown.filter(({ employee }) => entries[employee.id]).length
  const parsedDefault = parsePaymentAmount(defaultAmount)
  const defaultError = defaultAmount.trim() === '' || parsedDefault.ok ? null : parsedDefault.error

  function changeHead(change: Partial<PaymentHead>) {
    setHead({ ...head, ...change })
    setHeadErrors({})
    if (change.weekStart === undefined) return
    const result = refill(entries, employees, defaultAmount, change.weekStart || null)
    setEntries(result.entries)
    setUnticked(
      result.removed.length > 0 && change.weekStart
        ? `Unticked, not in the payroll for ${weekLabel(change.weekStart)}: ${result.removed.map((e) => e.name).join(', ')}.`
        : null,
    )
  }

  function changeDefault(value: string) {
    setDefaultAmount(value)
    setEntries(refill(entries, employees, value, weekStart).entries)
  }

  function toggleAll() {
    setEntries(
      selectable.reduce<GridEntries>((next, { employee, balancePaise }) => {
        if (allTicked) return untick(next, employee.id)
        return next[employee.id] ? next : tick(next, employee.id, defaultAmount, balancePaise)
      }, entries),
    )
  }

  function submit(confirmOverpayment = false) {
    const errors = checkPaymentHead(head, trackedFrom, today)
    setHeadErrors(errors)
    if (Object.keys(errors).length > 0 || !head.method) {
      setError('Check the payment details at the top.')
      return
    }
    const ticked = listed.filter(({ employee }) => entries[employee.id])
    const invalid = ticked.filter(({ employee }) => !parsePaymentAmount(entries[employee.id].amount).ok)
    if (invalid.length > 0) {
      setShowErrors(true)
      setSearch('')
      setError(`Check the amount for ${invalid.map(({ employee }) => employee.name).join(', ')}.`)
      return
    }
    const entry: PaymentEntry = {
      paymentDate: head.paymentDate,
      method: head.method,
      weekStart,
      note: head.note,
      payments: ticked.map(({ employee }) => {
        const { amount, transactionReference, paidTo } = entries[employee.id]
        return { employeeId: employee.id, amount, transactionReference, paidTo }
      }),
    }
    void save(entry, confirmOverpayment)
  }

  function requestClose() {
    if (count > 0) setDiscarding(true)
    else close()
  }

  return (
    <div className="space-y-6" data-testid="batch-entry">
      <div>
        <button
          type="button"
          onClick={requestClose}
          disabled={pending}
          className="mb-4 inline-flex items-center gap-1.5 rounded text-sm text-zinc-500 outline-none transition-colors hover:text-zinc-900 focus-visible:ring-2 focus-visible:ring-emerald-500/50"
        >
          <ArrowLeft size={16} />
          Back to payments
        </button>
        <h1 ref={heading} tabIndex={-1} className="text-2xl font-semibold tracking-tight text-zinc-900 outline-none md:text-3xl">
          Record payments
        </h1>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <PaymentHeadFields
          head={head}
          errors={headErrors}
          trackedFrom={trackedFrom}
          today={today}
          weeks={weeks}
          disabled={pending}
          onChange={changeHead}
        />
        <Field
          id="default-amount"
          label="Default amount (₹)"
          error={defaultError}
          hint="Ticking fills this, up to the balance. Blank fills the full balance."
        >
          <input
            id="default-amount"
            type="text"
            inputMode="decimal"
            autoComplete="off"
            value={defaultAmount}
            onChange={(e) => changeDefault(e.target.value)}
            disabled={pending}
            aria-invalid={defaultError ? true : undefined}
            aria-describedby="default-amount-help"
            className={cn(CONTROL_CLASS, AMOUNT_CLASS)}
          />
        </Field>
        <NoteField value={head.note} disabled={pending} onChange={(note) => changeHead({ note })} />
      </div>

      <div role="status">
        {unticked && (
          <p className="flex items-start gap-2 rounded-xl border border-amber-200/60 bg-amber-50 px-3 py-2 text-sm text-amber-800">
            <Info size={16} className="mt-0.5 shrink-0" />
            {unticked}
          </p>
        )}
      </div>

      <section aria-label="People to pay">
        <div className="relative mb-3 sm:max-w-sm">
          <MagnifyingGlass size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500" />
          <input
            type="search"
            aria-label="Search people by name or employee ID"
            placeholder="Search name or ID"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className={`${CONTROL_CLASS} pl-9`}
          />
        </div>

        <div className={cn(ROW_GRID, 'items-center border-b border-zinc-200/60 py-2.5')}>
          <label className="col-span-2 flex cursor-pointer items-center gap-3 pl-1 text-sm font-medium text-zinc-700 xl:gap-4">
            <input
              type="checkbox"
              checked={allTicked}
              ref={(el) => {
                if (el) el.indeterminate = !allTicked && selectable.some(({ employee }) => entries[employee.id])
              }}
              onChange={toggleAll}
              disabled={pending || selectable.length === 0}
              className="size-4 accent-emerald-600"
            />
            Select all with a balance ({selectable.length})
          </label>
          <span className="pr-1 text-right text-xs font-medium text-zinc-500">{weekStart ? 'Week balance' : 'Balance'}</span>
          <span className="hidden text-right text-xs font-medium text-zinc-500 xl:block" aria-hidden>
            Amount (₹)
          </span>
          <span className="hidden text-xs font-medium text-zinc-500 xl:block" aria-hidden>
            Reference
          </span>
          <span className="hidden text-xs font-medium text-zinc-500 xl:block" aria-hidden>
            Paid to
          </span>
        </div>

        {shown.length > 0 ? (
          <ul className="divide-y divide-zinc-100">
            {shown.map(({ employee, balancePaise }) => (
              <BatchRow
                key={employee.id}
                employee={employee}
                balancePaise={balancePaise}
                entry={entries[employee.id]}
                showErrors={showErrors}
                disabled={pending}
                onToggle={() =>
                  setEntries(
                    entries[employee.id]
                      ? untick(entries, employee.id)
                      : tick(entries, employee.id, defaultAmount, balancePaise),
                  )
                }
                onChange={(change) =>
                  setEntries({ ...entries, [employee.id]: { ...entries[employee.id], ...change } })
                }
              />
            ))}
          </ul>
        ) : (
          <p className="py-12 text-center text-sm text-zinc-500">
            {search.trim() ? `Nobody matches “${search.trim()}”.` : 'There is nobody to pay.'}
          </p>
        )}
      </section>

      <div className="sticky bottom-0 z-10 -mx-4 space-y-3 border-t border-zinc-200 bg-zinc-50 px-4 py-3 md:-mx-6 md:px-6 lg:-mx-10 lg:px-10">
        <FormError message={error} />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-zinc-600" data-testid="batch-totals" aria-live="polite">
            {plural(count, 'person', 'people')} ·{' '}
            <span className="font-mono font-medium tabular-nums text-zinc-900">{formatPaise(totalPaise)}</span>
            {hiddenCount > 0 && <span className="block text-xs text-zinc-500">{hiddenCount} hidden by the search</span>}
          </p>
          <div className="flex gap-2">
            <Button variant="outline" className={SECONDARY_BUTTON_CLASS} disabled={pending} onClick={requestClose}>
              Cancel
            </Button>
            <Button className={PRIMARY_BUTTON_CLASS} disabled={pending || count === 0} onClick={() => submit()}>
              {pending ? 'Saving…' : 'Save payments'}
            </Button>
          </div>
        </div>
      </div>

      {overpayments && (
        <OverpaymentDialog
          overpayments={overpayments}
          weekTied={weekStart !== null}
          pending={pending}
          onBack={clearOverpayments}
          onConfirm={() => submit(true)}
        />
      )}

      <AlertDialog open={discarding} onOpenChange={setDiscarding}>
        <AlertDialogContent>
          <AlertDialogTitle>Discard this entry?</AlertDialogTitle>
          <AlertDialogDescription>
            The amounts for {plural(count, 'person', 'people')} haven&apos;t been saved.
          </AlertDialogDescription>
          <AlertDialogFooter>
            <Button variant="outline" className={SECONDARY_BUTTON_CLASS} onClick={() => setDiscarding(false)}>
              Keep editing
            </Button>
            <Button className="h-10 rounded-xl bg-rose-600 px-4 text-white hover:bg-rose-700 sm:h-9" onClick={close}>
              Discard
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

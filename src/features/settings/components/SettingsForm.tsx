'use client'

import { useState } from 'react'
import { Lock, SpinnerGap } from '@phosphor-icons/react'
import { setSalaryPaymentsEnabledAction } from '@/features/salary-payments/actions/salary-payments.actions'
import { updateSettingsAction } from '@/features/settings/actions/settings.actions'
import type { AppSettings, DayOfWeek } from '@/features/settings/types/settings.types'

// ─── Day label helper ─────────────────────────────────────────────────────────

const DAY_LABELS: Record<DayOfWeek, string> = {
  MONDAY: 'Monday',
  TUESDAY: 'Tuesday',
  WEDNESDAY: 'Wednesday',
  THURSDAY: 'Thursday',
  FRIDAY: 'Friday',
  SATURDAY: 'Saturday',
  SUNDAY: 'Sunday',
}

// ─── Props ────────────────────────────────────────────────────────────────────

interface SettingsFormProps {
  initialSettings: AppSettings
}

// ─── SettingSwitch ────────────────────────────────────────────────────────────

interface SettingSwitchProps {
  checked: boolean
  saving: boolean
  error: string | null
  /** The id of the section heading, which names the switch. */
  labelledBy: string
  testId: string
  errorTestId: string
  onToggle: () => void
}

function SettingSwitch({ checked, saving, error, labelledBy, testId, errorTestId, onToggle }: SettingSwitchProps) {
  return (
    <>
      <div className="flex items-center gap-3">
        <button
          type="button"
          role="switch"
          aria-checked={checked}
          aria-labelledby={labelledBy}
          disabled={saving}
          onClick={onToggle}
          data-testid={testId}
          className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/30 disabled:cursor-wait disabled:opacity-70 ${
            checked ? 'bg-emerald-600' : 'bg-zinc-200'
          }`}
        >
          <span
            className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm ring-0 transition-transform duration-200 ease-out motion-reduce:transition-none ${
              checked ? 'translate-x-5' : 'translate-x-0'
            }`}
          />
        </button>
        <span className="text-sm text-zinc-700">
          {checked ? 'On' : 'Off'}
        </span>
        {saving && <SpinnerGap size={14} className="animate-spin text-zinc-400 motion-reduce:animate-none" aria-hidden="true" />}
      </div>

      {error && (
        <p role="alert" className="mt-3 text-sm text-rose-600" data-testid={errorTestId}>
          {error}
        </p>
      )}
    </>
  )
}

// ─── SettingsForm ─────────────────────────────────────────────────────────────
// The payroll week start is locked to Thursday (F12). The two switches on this page, the temporary
// Employee Master sheet sync (F13) and salary payments (F14), each save as soon as they are toggled.

function formatApplied(iso: string): string {
  return new Date(iso).toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  })
}

export function SettingsForm({ initialSettings }: SettingsFormProps) {
  const [syncEnabled, setSyncEnabled] = useState(initialSettings.employeeSheetSyncEnabled)
  const [saving, setSaving] = useState(false)
  const [syncError, setSyncError] = useState<string | null>(null)
  const [paymentsEnabled, setPaymentsEnabled] = useState(initialSettings.salaryPaymentsEnabled)
  const [paymentsSaving, setPaymentsSaving] = useState(false)
  const [paymentsError, setPaymentsError] = useState<string | null>(null)
  const firstApplied = initialSettings.employeeSheetSyncFirstAppliedAt

  async function toggleSync() {
    const next = !syncEnabled
    setSaving(true)
    setSyncError(null)
    try {
      const result = await updateSettingsAction({ employeeSheetSyncEnabled: next })
      if (result.ok) setSyncEnabled(result.data.employeeSheetSyncEnabled)
      else setSyncError(result.error)
    } catch {
      setSyncError("Couldn't reach the server. The setting was not changed.")
    } finally {
      setSaving(false)
    }
  }

  async function togglePayments() {
    setPaymentsSaving(true)
    setPaymentsError(null)
    try {
      const result = await setSalaryPaymentsEnabledAction(!paymentsEnabled)
      if (result.ok) setPaymentsEnabled(result.data.enabled)
      else setPaymentsError(result.error)
    } catch {
      setPaymentsError("Couldn't reach the server. The setting was not changed.")
    } finally {
      setPaymentsSaving(false)
    }
  }

  return (
    <div className="space-y-0">
      {/* ── Section 1: Payroll Configuration (read-only, locked) ─────────── */}
      <div className="border-t border-zinc-200/60 pt-8 pb-8">
        <h2 className="text-sm font-medium text-zinc-900 mb-6">Payroll Configuration</h2>

        <dl className="max-w-md">
          <div>
            <dt className="text-xs uppercase tracking-wider text-zinc-400 mb-1">
              Payroll Week Start Day
            </dt>
            <dd
              data-testid="payroll-week-start-day"
              className="text-sm text-zinc-600 flex items-center gap-2"
            >
              {DAY_LABELS[initialSettings.payrollWeekStartDay]}
              <span className="inline-flex items-center gap-1 bg-zinc-100 text-zinc-400 rounded-full text-xs px-2 py-0.5">
                <Lock size={12} aria-hidden="true" />
                Locked
              </span>
            </dd>
          </div>
        </dl>

        <p className="text-sm text-zinc-400 mt-2 max-w-[65ch] leading-relaxed">
          The payroll week runs Thursday to Wednesday, matching the eTimeOffice sync.
        </p>
      </div>

      {/* ── Section: Employee Master sheet sync (F13) ─────────────────────── */}
      <div className="border-t border-zinc-200/60 pt-8 pb-8" data-testid="sheet-sync-setting">
        <h2 id="sheet-sync-heading" className="text-sm font-medium text-zinc-900 mb-6">Employee Master sheet sync</h2>

        <SettingSwitch
          checked={syncEnabled}
          saving={saving}
          error={syncError}
          labelledBy="sheet-sync-heading"
          testId="sheet-sync-switch"
          errorTestId="sheet-sync-setting-error"
          onToggle={() => void toggleSync()}
        />

        <p className="text-sm text-zinc-500 mt-3 max-w-[65ch] leading-relaxed">
          Reads the Employee Master List tab of the company sheet into the app, one way, every night and when
          you press Sync from sheet. While it is on, the fields the sheet owns are read-only in the app. Turn it
          off when the team moves to the app: the button and the nightly run go away and those fields become
          editable again.
        </p>
        <p className="text-sm text-zinc-500 mt-2" data-testid="sheet-sync-first-applied">
          {firstApplied
            ? `First applied ${formatApplied(firstApplied)}. The nightly sync is running while this is on.`
            : 'Not applied yet. The nightly sync starts after the first Apply from the Employees page.'}
        </p>
      </div>

      {/* ── Salary payments switch (F14) ──────────────────────────────────── */}
      <div className="border-t border-zinc-200/60 pt-8 pb-8">
        <h2 id="salary-payments-heading" className="text-sm font-medium text-zinc-900 mb-6">Salary payments</h2>

        <SettingSwitch
          checked={paymentsEnabled}
          saving={paymentsSaving}
          error={paymentsError}
          labelledBy="salary-payments-heading"
          testId="salary-payments-switch"
          errorTestId="salary-payments-setting-error"
          onToggle={() => void togglePayments()}
        />

        <p className="text-sm text-zinc-500 mt-3 max-w-[65ch] leading-relaxed">
          Turning this off hides Payments and stops new entries. Nothing is deleted. Payroll carries on, so weeks
          approved while it is off show as owed when you turn it on again, until you record their payments.
        </p>
      </div>

      {/* ── Section 2: Display Defaults (read-only) ───────────────────────── */}
      <div className="border-t border-zinc-200/60 pt-8 pb-8">
        <h2 className="text-sm font-medium text-zinc-900 mb-6">Display Defaults</h2>

        <dl className="grid grid-cols-1 md:grid-cols-2 gap-y-4 gap-x-8">
          <div>
            <dt className="text-xs uppercase tracking-wider text-zinc-400 mb-1">Currency</dt>
            <dd className="font-mono text-sm text-zinc-600">₹ INR</dd>
          </div>

          <div>
            <dt className="text-xs uppercase tracking-wider text-zinc-400 mb-1">
              Document Expiry Threshold
            </dt>
            <dd className="font-mono text-sm text-zinc-600 flex items-center gap-2">
              7 days
              <span className="bg-zinc-100 text-zinc-400 rounded-full text-xs px-2 py-0.5">
                Phase 2
              </span>
            </dd>
          </div>
        </dl>
      </div>
    </div>
  )
}

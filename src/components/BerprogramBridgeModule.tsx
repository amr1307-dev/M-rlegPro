import React, { useMemo, useState } from 'react';
import { Check, Copy, Download, FileCode2, FileText } from 'lucide-react';
import { toast } from 'sonner';
import type {
  CompanyRecord,
  Language,
  PayrollEntryWithCalc,
  PayrollRunConfig,
} from '../types/accounting.ts';
import { formatHufNumber } from '../lib/payrollEngine.ts';
import {
  exportBerprogramCsv,
  exportSinglePayslipPdf,
} from '../lib/exportCenter.ts';
import { getTranslations } from '../lib/i18n.ts';
import { Button, Surface } from './ui/primitives.tsx';

interface BerprogramBridgeModuleProps {
  lang: Language;
  company: CompanyRecord;
  run: PayrollRunConfig;
  rows: PayrollEntryWithCalc[];
  selectedEmployeeId: string | null;
  onSelectEmployee: (employeeId: string) => void;
  onOpenExportCenter: () => void;
}

interface CopyFieldRowProps {
  fieldKey: string;
  label: string;
  sublabel?: string;
  value: number;
  highlight?: 'default' | 'emerald' | 'primary' | 'bold';
  copiedKey: string | null;
  onCopy: (key: string, label: string, value: number) => void;
  copyLabel: string;
}

function CopyFieldRow({
  fieldKey,
  label,
  sublabel,
  value,
  highlight = 'default',
  copiedKey,
  onCopy,
  copyLabel,
}: CopyFieldRowProps) {
  const isCopied = copiedKey === fieldKey;

  const amountColor =
    highlight === 'emerald'
      ? 'text-[#059669] font-semibold'
      : highlight === 'primary'
        ? 'text-[#0F766E] font-semibold'
        : highlight === 'bold'
          ? 'text-[#0F172A] text-base font-bold'
          : 'text-[#0F172A] font-medium';

  return (
    <div className="flex items-center justify-between gap-4 py-2.5">
      <div className="min-w-0">
        <div
          className={`text-sm ${
            highlight === 'bold' ? 'font-semibold text-[#0F172A]' : 'text-[#0F172A]'
          }`}
        >
          {label}
        </div>
        {sublabel && (
          <div className="mt-0.5 truncate font-financial text-[11px] text-[#475569]">
            {sublabel}
          </div>
        )}
      </div>
      <div className="flex items-center gap-3 shrink-0">
        <span className={`font-financial text-sm ${amountColor}`}>
          {formatHufNumber(value)}{' '}
          <span className="text-[11px] font-normal text-slate-400">Ft</span>
        </span>
        <button
          type="button"
          onClick={() => onCopy(fieldKey, label, value)}
          className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors cursor-pointer ${
            isCopied
              ? 'border-[#059669]/40 bg-emerald-50 text-[#059669]'
              : 'border-[#E5E7EB] bg-white text-[#475569] hover:border-[#0F766E] hover:text-[#0F766E]'
          }`}
          title={`${copyLabel}: ${value}`}
        >
          {isCopied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
          <span className="hidden sm:inline">{isCopied ? 'OK' : copyLabel}</span>
        </button>
      </div>
    </div>
  );
}

export function BerprogramBridgeModule({
  lang,
  company,
  run,
  rows,
  selectedEmployeeId,
  onSelectEmployee,
  onOpenExportCenter,
}: BerprogramBridgeModuleProps) {
  const t = getTranslations(lang);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const activeRow = useMemo(() => {
    if (rows.length === 0) return null;
    if (selectedEmployeeId) {
      const found = rows.find((r) => r.input.employeeId === selectedEmployeeId);
      if (found) return found;
    }
    return rows.find((r) => r.input.name === 'Holló József Attila') ?? rows[0];
  }, [rows, selectedEmployeeId]);

  const handleCopy = async (key: string, label: string, numericValue: number) => {
    const rawString = String(numericValue);
    try {
      await navigator.clipboard.writeText(rawString);
      setCopiedKey(key);
      toast.success(`${t.copiedToast}: ${label} (${rawString})`);
      setTimeout(() => {
        setCopiedKey((current) => (current === key ? null : current));
      }, 1600);
    } catch {
      toast.error(lang === 'hu' ? 'Másolás sikertelen' : 'Clipboard copy failed');
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#0F172A]">
            {t.bridgeTitle}
          </h1>
          <p className="mt-1 text-sm text-[#475569]">{t.bridgeSubtitle}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {activeRow && (
            <Button
              variant="secondary"
              onClick={() => {
                exportSinglePayslipPdf(company, run, activeRow);
                toast.success(
                  lang === 'hu'
                    ? `Bérjegyzék PDF letöltve: ${activeRow.input.name}`
                    : `Payslip PDF downloaded: ${activeRow.input.name}`,
                );
              }}
            >
              <FileText className="h-4 w-4 text-[#0F766E]" />
              {lang === 'hu' ? 'Bérjegyzék PDF' : 'Payslip PDF'}
            </Button>
          )}
          <Button
            variant="secondary"
            onClick={() => {
              exportBerprogramCsv(company, run, rows);
              toast.success(
                lang === 'hu' ? 'Bérprogram CSV exportálva.' : 'Bérprogram CSV exported.',
              );
            }}
          >
            <FileCode2 className="h-4 w-4 text-[#0F766E]" />
            CSV
          </Button>
          <Button onClick={onOpenExportCenter}>
            <Download className="h-4 w-4" />
            {lang === 'hu' ? 'Minden formátum' : 'Export All Formats'}
          </Button>
        </div>
      </div>

      {/* Two-Column Bridge Workspace */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Employee Directory */}
        <Surface className="overflow-hidden lg:col-span-4">
          <div className="border-b border-[#E5E7EB] bg-[#FAFAF9] px-4 py-3">
            <div className="text-xs font-semibold text-[#0F172A]">{t.selectEmployee}</div>
            <div className="mt-0.5 text-[11px] text-[#475569]">
              {company.name} · {lang === 'hu' ? run.periodLabelHu : run.periodLabelEn}
            </div>
          </div>
          <div className="divide-y divide-[#E5E7EB]">
            {rows.map(({ input, calc }) => {
              const isSelected = activeRow?.input.employeeId === input.employeeId;
              return (
                <button
                  key={input.id}
                  type="button"
                  onClick={() => onSelectEmployee(input.employeeId)}
                  className={`flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-teal-50/60 text-[#0F172A]'
                      : 'bg-white text-[#475569] hover:bg-stone-50'
                  }`}
                >
                  <div className="min-w-0">
                    <div
                      className={`truncate text-sm ${
                        isSelected ? 'font-semibold text-[#0F766E]' : 'font-medium text-[#0F172A]'
                      }`}
                    >
                      {input.name}
                    </div>
                    <div className="mt-0.5 font-financial text-[11px] text-[#475569]">
                      {input.taxId}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-financial text-sm font-semibold text-[#0F172A]">
                      {formatHufNumber(calc.netPayableHuf)}
                    </div>
                    <div className="font-financial text-[10px] text-[#059669]">
                      +{formatHufNumber(calc.totalTaxFreeAllowancesHuf)}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </Surface>

        {/* Right: Exact Bérprogram 2026 Screen Hierarchy */}
        <div className="lg:col-span-8">
          {activeRow ? (
            <Surface className="divide-y divide-[#E5E7EB]">
              {/* Employee Identification Header */}
              <div className="p-6">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h2 className="text-lg font-semibold text-[#0F172A]">
                      {activeRow.input.name}
                    </h2>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#475569]">
                      <span>
                        {lang === 'hu' ? 'Adóazonosító:' : 'Tax ID:'}{' '}
                        <strong className="font-financial text-[#0F172A]">
                          {activeRow.input.taxId}
                        </strong>
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{activeRow.input.employmentType}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {lang === 'hu' ? 'Kifizetés:' : 'Payout:'}{' '}
                        <strong className="font-financial text-[#0F172A]">
                          {run.payoutDate.replace(/-/g, '.')}
                        </strong>
                      </span>
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-[11px] text-[#475569]">
                      {lang === 'hu' ? 'Munkaidő adatok' : 'Attendance'}
                    </div>
                    <div className="mt-0.5 font-financial text-xs text-[#0F172A]">
                      {activeRow.input.workedDays} {lang === 'hu' ? 'nap' : 'd'} /{' '}
                      {activeRow.input.workedHours.toFixed(1)} h ·{' '}
                      {lang === 'hu' ? 'Szab.' : 'Leave'} {activeRow.input.paidLeaveDays} ·{' '}
                      {lang === 'hu' ? 'FN' : 'Unpaid'} {activeRow.input.unpaidAbsenceDays}
                    </div>
                  </div>
                </div>
              </div>

              {/* Section 1: Munkabér */}
              <div className="px-6 py-4">
                <div className="mb-2 text-xs font-semibold text-[#475569]">
                  1. Munkabér (adóköteles alap)
                </div>
                <div className="divide-y divide-[#E5E7EB]/60">
                  <CopyFieldRow
                    fieldKey="workedWage"
                    label={t.workedWage}
                    value={activeRow.calc.workedTimeWageHuf}
                    copiedKey={copiedKey}
                    onCopy={handleCopy}
                    copyLabel={t.copyValue}
                  />
                  <CopyFieldRow
                    fieldKey="wageSupplement"
                    label={t.wageSupplement}
                    value={activeRow.calc.wageSupplementHuf}
                    copiedKey={copiedKey}
                    onCopy={handleCopy}
                    copyLabel={t.copyValue}
                  />
                  <CopyFieldRow
                    fieldKey="paidLeaveWage"
                    label={t.paidLeaveWage}
                    value={activeRow.calc.paidLeaveWageHuf}
                    copiedKey={copiedKey}
                    onCopy={handleCopy}
                    copyLabel={t.copyValue}
                  />
                  <CopyFieldRow
                    fieldKey="grossWage"
                    label={t.grossWageTotal}
                    sublabel={activeRow.calc.auditStrings.grossWage}
                    value={activeRow.calc.grossTaxableWageHuf}
                    highlight="bold"
                    copiedKey={copiedKey}
                    onCopy={handleCopy}
                    copyLabel={t.copyValue}
                  />
                </div>
              </div>

              {/* Section 2: Egyéb juttatások (Adómentes) */}
              <div className="px-6 py-4">
                <div className="mb-2 text-xs font-semibold text-[#059669]">
                  2. Egyéb juttatások (adómentes fuvarozói tételek)
                </div>
                <div className="divide-y divide-[#E5E7EB]/60">
                  <CopyFieldRow
                    fieldKey="foreignDiem"
                    label="Külföldi napidíj"
                    sublabel={activeRow.calc.auditStrings.foreignPerDiem}
                    value={activeRow.calc.foreignPerDiemHuf}
                    copiedKey={copiedKey}
                    onCopy={handleCopy}
                    copyLabel={t.copyValue}
                  />
                  <CopyFieldRow
                    fieldKey="domesticDiem"
                    label="Belföldi napidíj"
                    sublabel={activeRow.calc.auditStrings.domesticPerDiem}
                    value={activeRow.calc.domesticPerDiemHuf}
                    copiedKey={copiedKey}
                    onCopy={handleCopy}
                    copyLabel={t.copyValue}
                  />
                  <CopyFieldRow
                    fieldKey="fuelSavings"
                    label="Üzemanyag megtakarítás"
                    sublabel={activeRow.calc.auditStrings.fuelSavings}
                    value={activeRow.calc.fuelSavingsHuf}
                    copiedKey={copiedKey}
                    onCopy={handleCopy}
                    copyLabel={t.copyValue}
                  />
                  <CopyFieldRow
                    fieldKey="allowancesTotal"
                    label={t.taxFreeAllowances}
                    sublabel={activeRow.calc.auditStrings.taxFreeTotal}
                    value={activeRow.calc.totalTaxFreeAllowancesHuf}
                    highlight="emerald"
                    copiedKey={copiedKey}
                    onCopy={handleCopy}
                    copyLabel={t.copyValue}
                  />
                </div>
              </div>

              {/* Section 3: Levonások */}
              <div className="px-6 py-4">
                <div className="mb-2 text-xs font-semibold text-[#475569]">
                  3. Levonások (SZJA &amp; Társadalombizt. járulék)
                </div>
                <div className="divide-y divide-[#E5E7EB]/60">
                  <CopyFieldRow
                    fieldKey="szja"
                    label={t.szjaLabel}
                    sublabel={activeRow.calc.auditStrings.szja}
                    value={activeRow.calc.szjaHuf}
                    copiedKey={copiedKey}
                    onCopy={handleCopy}
                    copyLabel={t.copyValue}
                  />
                  <CopyFieldRow
                    fieldKey="tb"
                    label={t.tbLabel}
                    sublabel={activeRow.calc.auditStrings.tbContribution}
                    value={activeRow.calc.tbContributionHuf}
                    copiedKey={copiedKey}
                    onCopy={handleCopy}
                    copyLabel={t.copyValue}
                  />
                  {activeRow.calc.salaryAdvanceHuf > 0 && (
                    <CopyFieldRow
                      fieldKey="advance"
                      label={t.advanceLabel}
                      value={activeRow.calc.salaryAdvanceHuf}
                      copiedKey={copiedKey}
                      onCopy={handleCopy}
                      copyLabel={t.copyValue}
                    />
                  )}
                </div>
              </div>

              {/* Section 4: Kifizetendő & Szocho adó */}
              <div className="bg-[#FAFAF9] px-6 py-5 rounded-b-xl">
                <div className="mb-2 text-xs font-semibold text-[#0F172A]">
                  4. Végösszeg &amp; Munkáltatói járulék
                </div>
                <div className="divide-y divide-[#E5E7EB]">
                  <CopyFieldRow
                    fieldKey="netPayable"
                    label={t.netPayableLabel}
                    sublabel={activeRow.calc.auditStrings.netPayable}
                    value={activeRow.calc.netPayableHuf}
                    highlight="bold"
                    copiedKey={copiedKey}
                    onCopy={handleCopy}
                    copyLabel={t.copyValue}
                  />
                  <CopyFieldRow
                    fieldKey="szocho"
                    label={t.szochoLabel}
                    sublabel={activeRow.calc.auditStrings.szocho}
                    value={activeRow.calc.employerSzochoHuf}
                    highlight="primary"
                    copiedKey={copiedKey}
                    onCopy={handleCopy}
                    copyLabel={t.copyValue}
                  />
                </div>
              </div>
            </Surface>
          ) : (
            <Surface className="p-12 text-center text-sm text-[#475569]">
              {lang === 'hu'
                ? 'Nincs kiválasztott munkavállaló.'
                : 'No employee selected for this company.'}
            </Surface>
          )}
        </div>
      </div>
    </div>
  );
}

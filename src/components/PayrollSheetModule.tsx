import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  CopyPlus,
  FileText,
  Lock,
  Plus,
  RefreshCw,
  Unlock,
} from 'lucide-react';
import { toast } from 'sonner';
import type {
  CompanyRecord,
  EmployeePayrollInput,
  Language,
  PayrollEntryWithCalc,
  PayrollRunConfig,
  SzjaExemptionType,
} from '../types/accounting.ts';
import { formatHufNumber, getNextPeriod, getPeriodLabels } from '../lib/payrollEngine.ts';
import { getTranslations } from '../lib/i18n.ts';
import { Button, Input, ModalDialog, Select, Surface } from './ui/primitives.tsx';

interface PayrollSheetModuleProps {
  lang: Language;
  company: CompanyRecord;
  run: PayrollRunConfig;
  availablePeriods: string[];
  rows: PayrollEntryWithCalc[];
  onSelectPeriod: (period: string) => void;
  onClonePreviousMonth: () => void;
  onOpenClientReport: () => void;
  onUpdateRun: (patch: Partial<PayrollRunConfig>) => void;
  onUpdateEntry: (entryId: string, patch: Partial<EmployeePayrollInput>) => void;
  onAddEmployee: (employee: EmployeePayrollInput) => void;
  onOpenInBridge: (employeeId: string) => void;
}

export function PayrollSheetModule({
  lang,
  company,
  run,
  availablePeriods,
  rows,
  onSelectPeriod,
  onClonePreviousMonth,
  onOpenClientReport,
  onUpdateRun,
  onUpdateEntry,
  onAddEmployee,
  onOpenInBridge,
}: PayrollSheetModuleProps) {
  const t = getTranslations(lang);
  const [expandedRowId, setExpandedRowId] = useState<string | null>('entry-tk-4');
  const [fetchingMnb, setFetchingMnb] = useState(false);
  const [addModalOpen, setAddModalOpen] = useState(false);

  // Add employee form local state
  const [newEmpName, setNewEmpName] = useState('');
  const [newEmpTaxId, setNewEmpTaxId] = useState('8411002934');
  const [newEmpRole, setNewEmpRole] = useState('Nemzetközi gépkocsivezető');
  const [newEmpIsDriver, setNewEmpIsDriver] = useState(true);
  const [newEmpBaseWage, setNewEmpBaseWage] = useState(420000);

  const nextPeriodMeta = useMemo(
    () => getPeriodLabels(getNextPeriod(run.period)),
    [run.period],
  );

  const totals = useMemo(() => {
    return rows.reduce(
      (acc, { input, calc }) => ({
        foreignDays: acc.foreignDays + (input.isDriver ? input.foreignDays : 0),
        domesticDays: acc.domesticDays + (input.isDriver ? input.domesticDays : 0),
        fuelHuf: acc.fuelHuf + calc.fuelSavingsHuf,
        allowancesHuf: acc.allowancesHuf + calc.totalTaxFreeAllowancesHuf,
        grossWageHuf: acc.grossWageHuf + calc.grossTaxableWageHuf,
        szjaHuf: acc.szjaHuf + calc.szjaHuf,
        tbHuf: acc.tbHuf + calc.tbContributionHuf,
        netPayableHuf: acc.netPayableHuf + calc.netPayableHuf,
        szochoHuf: acc.szochoHuf + calc.employerSzochoHuf,
      }),
      {
        foreignDays: 0,
        domesticDays: 0,
        fuelHuf: 0,
        allowancesHuf: 0,
        grossWageHuf: 0,
        szjaHuf: 0,
        tbHuf: 0,
        netPayableHuf: 0,
        szochoHuf: 0,
      },
    );
  }, [rows]);

  const handleFetchMnb = async () => {
    setFetchingMnb(true);
    try {
      const res = await fetch('/api/mnb-rate');
      const data = await res.json();
      if (data && typeof data.rate === 'number') {
        onUpdateRun({
          eurHufRate: data.rate,
          rateSource: data.source ?? 'MNB Official',
          rateDate: data.date ?? new Date().toISOString().slice(0, 10),
          rateLocked: false,
        });
        toast.success(
          lang === 'hu'
            ? `MNB EUR/HUF árfolyam frissítve: ${data.rate} Ft (${data.date})`
            : `MNB EUR/HUF rate updated: ${data.rate} HUF (${data.date})`,
        );
      }
    } catch {
      toast.error(
        lang === 'hu'
          ? 'MNB kapcsolat nem elérhető — manuális árfolyam megadás aktív.'
          : 'MNB API unreachable — manual exchange rate entry remains active.',
      );
    } finally {
      setFetchingMnb(false);
    }
  };

  // Spreadsheet Enter key navigation across inputs with data-grid-cell attribute
  const handleCellKeyDown = (
    e: React.KeyboardEvent<HTMLInputElement>,
    rowIndex: number,
    colIndex: number,
  ) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const nextRow = rowIndex + 1;
      const target = document.querySelector<HTMLInputElement>(
        `input[data-grid-row="${nextRow}"][data-grid-col="${colIndex}"]`,
      );
      if (target) {
        target.focus();
        target.select();
      }
    } else if (e.key === 'ArrowDown') {
      const target = document.querySelector<HTMLInputElement>(
        `input[data-grid-row="${rowIndex + 1}"][data-grid-col="${colIndex}"]`,
      );
      if (target) {
        e.preventDefault();
        target.focus();
        target.select();
      }
    } else if (e.key === 'ArrowUp' && rowIndex > 0) {
      const target = document.querySelector<HTMLInputElement>(
        `input[data-grid-row="${rowIndex - 1}"][data-grid-col="${colIndex}"]`,
      );
      if (target) {
        e.preventDefault();
        target.focus();
        target.select();
      }
    }
  };

  const handleCreateEmployee = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newEmpName.trim()) return;
    const idSuffix = Math.random().toString(36).slice(2, 7);
    onAddEmployee({
      id: `entry-${company.id}-${run.period}-${idSuffix}`,
      employeeId: `emp-${company.id}-${idSuffix}`,
      name: newEmpName.trim(),
      taxId: newEmpTaxId.trim() || '8400000000',
      role: newEmpRole.trim() || (newEmpIsDriver ? 'Gépkocsivezető' : 'Irodai munkatárs'),
      employmentType: '1 főfoglalkozású',
      isDriver: newEmpIsDriver,
      foreignDays: 0,
      domesticDays: 0,
      leaveDaysText: '',
      unpaidAbsenceDays: 0,
      paidLeaveDays: 0,
      workedDays: run.workingDays,
      workedHours: run.workingDays * 8,
      workedTimeWageHuf: Math.max(0, Number(newEmpBaseWage) || 0),
      wageSupplementHuf: 0,
      paidLeaveWageHuf: 0,
      fuelSavingsHuf: 0,
      salaryAdvanceHuf: 0,
      szjaExemption: 'none',
      familyTaxAllowanceHuf: 0,
      notes: '',
    });
    toast.success(
      lang === 'hu'
        ? `${newEmpName.trim()} hozzáadva a bérszámfejtési ívhez.`
        : `${newEmpName.trim()} added to payroll sheet.`,
    );
    setNewEmpName('');
    setAddModalOpen(false);
  };

  return (
    <div className="space-y-6">
      {/* Header with Month Switcher, One-Click Month Cloning & AI Client Report */}
      <div className="flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#0F172A]">
            {t.payrollTitle}
          </h1>
          <p className="mt-1 text-sm text-[#475569]">
            {company.name} ·{' '}
            <span className="font-financial">{company.taxId}</span> ·{' '}
            {lang === 'hu' ? run.periodLabelHu : run.periodLabelEn}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Active Period Switcher */}
          <Select
            aria-label={lang === 'hu' ? 'Aktív hónap' : 'Active month'}
            value={run.period}
            onChange={(e) => onSelectPeriod(e.target.value)}
            className="w-44 font-medium"
          >
            {availablePeriods.map((p) => {
              const meta = getPeriodLabels(p);
              return (
                <option key={p} value={p}>
                  {lang === 'hu' ? meta.labelHu : meta.labelEn}
                </option>
              );
            })}
          </Select>

          {/* One-Click Month Cloning Button */}
          <Button
            type="button"
            variant="secondary"
            onClick={onClonePreviousMonth}
            title={
              lang === 'hu'
                ? `Dolgozói törzs és alapbér másolása a következő hónapba (${nextPeriodMeta.labelHu}), változó napok nullázásával`
                : `Duplicate roster, fixed base wages, and exemptions into ${nextPeriodMeta.labelEn} while resetting variable monthly days`
            }
          >
            <CopyPlus className="h-4 w-4 text-[#0F766E]" />
            {lang === 'hu'
              ? `Előző hónap másolása → ${nextPeriodMeta.labelHu}`
              : `Clone Previous Month → ${nextPeriodMeta.labelEn}`}
          </Button>

          <Button type="button" variant="secondary" onClick={onOpenClientReport}>
            <FileText className="h-4 w-4 text-[#0F766E]" />
            {lang === 'hu' ? 'AI Ügyfél Riport' : 'AI Client Summary Report'}
          </Button>

          <Button onClick={() => setAddModalOpen(true)}>
            <Plus className="h-4 w-4" />
            {t.addEmployee}
          </Button>
        </div>
      </div>

      {/* MNB Rate & Monthly Parameters Control Strip */}
      <Surface className="p-4">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-5">
          {/* EUR/HUF Exchange Rate + Lock + MNB Fetch */}
          <div className="xl:col-span-2">
            <div className="flex items-center justify-between text-xs font-medium text-[#475569]">
              <span>
                {t.mnbRateLabel} ({run.rateSource})
              </span>
              <span className="font-financial text-slate-400">{run.rateDate}</span>
            </div>
            <div className="mt-1.5 flex items-center gap-2">
              <div className="relative flex-1">
                <Input
                  type="number"
                  step="0.01"
                  disabled={run.rateLocked}
                  value={run.eurHufRate}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    if (!Number.isNaN(v) && v > 0) {
                      onUpdateRun({
                        eurHufRate: v,
                        rateSource: lang === 'hu' ? 'Egyedi rögzített' : 'Custom manual rate',
                      });
                    }
                  }}
                  className="pr-12 font-financial font-semibold"
                />
                <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 font-financial text-xs text-slate-400">
                  HUF
                </span>
              </div>
              <Button
                type="button"
                variant="secondary"
                size="icon"
                onClick={() => onUpdateRun({ rateLocked: !run.rateLocked })}
                title={run.rateLocked ? 'Unlock rate' : 'Lock rate'}
              >
                {run.rateLocked ? (
                  <Lock className="h-4 w-4 text-[#0F766E]" />
                ) : (
                  <Unlock className="h-4 w-4 text-slate-500" />
                )}
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={handleFetchMnb}
                disabled={fetchingMnb}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${fetchingMnb ? 'animate-spin' : ''}`} />
                {t.fetchMnb}
              </Button>
            </div>
          </div>

          {/* Working Days */}
          <div>
            <label className="block text-xs font-medium text-[#475569]">{t.workingDays}</label>
            <div className="relative mt-1.5">
              <Input
                type="number"
                min={1}
                max={31}
                value={run.workingDays}
                onChange={(e) =>
                  onUpdateRun({ workingDays: Math.max(1, parseInt(e.target.value, 10) || 21) })
                }
                className="pr-20 font-financial"
              />
              <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-400">
                {lang === 'hu' ? 'munkanap' : 'days'}
              </span>
            </div>
          </div>

          {/* Foreign EUR / Domestic HUF Rates */}
          <div>
            <label className="block text-xs font-medium text-[#475569]">
              {t.dailyEurRate} / {t.domesticRate}
            </label>
            <div className="mt-1.5 grid grid-cols-2 gap-2">
              <div className="relative">
                <Input
                  type="number"
                  value={run.dailyEurRate}
                  onChange={(e) =>
                    onUpdateRun({ dailyEurRate: Math.max(0, parseFloat(e.target.value) || 0) })
                  }
                  className="pr-9 font-financial text-xs"
                />
                <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 font-financial text-[11px] text-slate-400">
                  EUR
                </span>
              </div>
              <div className="relative">
                <Input
                  type="number"
                  value={run.domesticHufRate}
                  onChange={(e) =>
                    onUpdateRun({ domesticHufRate: Math.max(0, parseInt(e.target.value, 10) || 0) })
                  }
                  className="pr-8 font-financial text-xs"
                />
                <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 font-financial text-[11px] text-slate-400">
                  Ft
                </span>
              </div>
            </div>
          </div>

          {/* 5 HUF Cash Rounding Toggle */}
          <div className="flex flex-col justify-between">
            <span className="text-xs font-medium text-[#475569]">{t.cashRounding}</span>
            <label className="mt-1.5 flex h-9 cursor-pointer items-center justify-between rounded-lg border border-[#E5E7EB] bg-[#FAFAF9] px-3 text-xs font-medium text-[#0F172A]">
              <span>{lang === 'hu' ? '2008/III. tv. (5 Ft)' : '5 HUF statutory'}</span>
              <input
                type="checkbox"
                checked={run.cashRounding5Huf}
                onChange={(e) => onUpdateRun({ cashRounding5Huf: e.target.checked })}
                className="h-4 w-4 accent-[#0F766E]"
              />
            </label>
          </div>
        </div>
      </Surface>

      {/* Executive Monthly Totals Strip */}
      <div className="grid grid-cols-2 divide-y divide-[#E5E7EB] rounded-xl border border-[#E5E7EB] bg-white lg:grid-cols-5 lg:divide-x lg:divide-y-0">
        <div className="p-4">
          <div className="text-xs text-[#475569]">{t.colNet}</div>
          <div className="mt-1 font-financial text-xl font-semibold text-[#0F172A]">
            {formatHufNumber(totals.netPayableHuf)} <span className="text-xs font-normal text-slate-400">Ft</span>
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs text-[#475569]">{t.colAllowances}</div>
          <div className="mt-1 font-financial text-xl font-semibold text-[#059669]">
            {formatHufNumber(totals.allowancesHuf)} <span className="text-xs font-normal text-slate-400">Ft</span>
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs text-[#475569]">{t.colGross}</div>
          <div className="mt-1 font-financial text-xl font-semibold text-[#0F172A]">
            {formatHufNumber(totals.grossWageHuf)} <span className="text-xs font-normal text-slate-400">Ft</span>
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs text-[#475569]">{t.colDeductions}</div>
          <div className="mt-1 font-financial text-xl font-semibold text-[#0F172A]">
            {formatHufNumber(totals.szjaHuf + totals.tbHuf)}{' '}
            <span className="text-xs font-normal text-slate-400">Ft</span>
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs text-[#475569]">{t.colSzocho}</div>
          <div className="mt-1 font-financial text-xl font-semibold text-[#0F766E]">
            {formatHufNumber(totals.szochoHuf)} <span className="text-xs font-normal text-slate-400">Ft</span>
          </div>
        </div>
      </div>

      {/* High-Density Keyboard-Navigable Spreadsheet Grid */}
      <Surface className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-[#E5E7EB] bg-[#FAFAF9] text-xs font-medium text-[#475569]">
                <th className="w-8 py-3 pl-3 pr-1" aria-label="Expand audit" />
                <th className="min-w-[190px] px-3 py-3">{t.colEmployee}</th>
                <th className="w-28 px-2 py-3">{t.colLeave}</th>
                <th className="w-24 px-2 py-3 text-right">{t.colForeign}</th>
                <th className="w-24 px-2 py-3 text-right">{t.colDomestic}</th>
                <th className="w-32 px-2 py-3 text-right">{t.colFuel}</th>
                <th className="w-32 px-3 py-3 text-right">{t.colAllowances}</th>
                <th className="w-32 px-3 py-3 text-right">{t.colGross}</th>
                <th className="w-32 px-3 py-3 text-right">{t.colDeductions}</th>
                <th className="w-36 px-3 py-3 text-right">{t.colNet}</th>
                <th className="w-28 px-3 py-3 text-right">{t.colSzocho}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB]">
              {rows.map(({ input, calc }, rowIdx) => {
                const isExpanded = expandedRowId === input.id;
                return (
                  <React.Fragment key={input.id}>
                    <tr
                      className={`transition-colors hover:bg-stone-50/90 ${
                        isExpanded ? 'bg-teal-50/25' : 'bg-white'
                      }`}
                    >
                      <td className="py-2.5 pl-3 pr-1">
                        <button
                          type="button"
                          onClick={() => setExpandedRowId(isExpanded ? null : input.id)}
                          className="rounded p-1 text-slate-400 hover:bg-stone-100 hover:text-[#0F172A] cursor-pointer"
                          aria-label={`Toggle audit drawer for ${input.name}`}
                        >
                          {isExpanded ? (
                            <ChevronDown className="h-4 w-4 text-[#0F766E]" />
                          ) : (
                            <ChevronRight className="h-4 w-4" />
                          )}
                        </button>
                      </td>

                      <td className="px-3 py-2.5">
                        <div className="font-medium text-[#0F172A]">{input.name}</div>
                        <div className="text-[11px] text-[#475569]">
                          <span className="font-financial">{input.taxId}</span> · {input.role}
                        </div>
                      </td>

                      {/* Leave Days Text */}
                      <td className="px-2 py-2">
                        <input
                          type="text"
                          data-grid-row={rowIdx}
                          data-grid-col={0}
                          onKeyDown={(e) => handleCellKeyDown(e, rowIdx, 0)}
                          value={input.leaveDaysText}
                          onChange={(e) =>
                            onUpdateEntry(input.id, { leaveDaysText: e.target.value })
                          }
                          placeholder="—"
                          className="h-8 w-full rounded border border-[#E5E7EB] bg-white px-2 font-financial text-xs text-[#0F172A] focus:border-[#0F766E] focus:outline-none focus:ring-2 focus:ring-[#0F766E]/20"
                        />
                        {(input.paidLeaveDays > 0 || input.unpaidAbsenceDays > 0) && (
                          <div className="mt-0.5 font-financial text-[10px] text-[#475569]">
                            {input.paidLeaveDays > 0 && (
                              <span>
                                {input.paidLeaveDays} {lang === 'hu' ? 'fiz.' : 'paid'}
                              </span>
                            )}
                            {input.paidLeaveDays > 0 && input.unpaidAbsenceDays > 0 && ' · '}
                            {input.unpaidAbsenceDays > 0 && (
                              <span className="text-[#D97706]">
                                {input.unpaidAbsenceDays} {lang === 'hu' ? 'FN' : 'unpaid'}
                              </span>
                            )}
                          </div>
                        )}
                      </td>

                      {/* Foreign Days */}
                      <td className="px-2 py-2 text-right">
                        {input.isDriver ? (
                          <input
                            type="number"
                            min={0}
                            max={31}
                            data-grid-row={rowIdx}
                            data-grid-col={1}
                            onKeyDown={(e) => handleCellKeyDown(e, rowIdx, 1)}
                            value={input.foreignDays}
                            onChange={(e) =>
                              onUpdateEntry(input.id, {
                                foreignDays: Math.max(0, parseInt(e.target.value, 10) || 0),
                              })
                            }
                            className="h-8 w-full rounded border border-[#E5E7EB] bg-white px-2 text-right font-financial text-xs font-medium text-[#0F172A] focus:border-[#0F766E] focus:outline-none focus:ring-2 focus:ring-[#0F766E]/20"
                          />
                        ) : (
                          <span className="font-financial text-xs text-slate-300">—</span>
                        )}
                      </td>

                      {/* Domestic Days */}
                      <td className="px-2 py-2 text-right">
                        {input.isDriver ? (
                          <input
                            type="number"
                            min={0}
                            max={31}
                            data-grid-row={rowIdx}
                            data-grid-col={2}
                            onKeyDown={(e) => handleCellKeyDown(e, rowIdx, 2)}
                            value={input.domesticDays}
                            onChange={(e) =>
                              onUpdateEntry(input.id, {
                                domesticDays: Math.max(0, parseInt(e.target.value, 10) || 0),
                              })
                            }
                            className="h-8 w-full rounded border border-[#E5E7EB] bg-white px-2 text-right font-financial text-xs font-medium text-[#0F172A] focus:border-[#0F766E] focus:outline-none focus:ring-2 focus:ring-[#0F766E]/20"
                          />
                        ) : (
                          <span className="font-financial text-xs text-slate-300">—</span>
                        )}
                      </td>

                      {/* Fuel Savings */}
                      <td className="px-2 py-2 text-right">
                        {input.isDriver ? (
                          <div>
                            <input
                              type="number"
                              min={0}
                              step={1000}
                              data-grid-row={rowIdx}
                              data-grid-col={3}
                              onKeyDown={(e) => handleCellKeyDown(e, rowIdx, 3)}
                              value={input.fuelSavingsHuf}
                              onChange={(e) =>
                                onUpdateEntry(input.id, {
                                  fuelSavingsHuf: Math.max(0, parseInt(e.target.value, 10) || 0),
                                })
                              }
                              className={`h-8 w-full rounded border px-2 text-right font-financial text-xs font-medium focus:outline-none focus:ring-2 ${
                                calc.fuelSavingsOverCap
                                  ? 'border-[#D97706] bg-amber-50/70 text-[#B45309] focus:border-[#D97706] focus:ring-amber-200'
                                  : 'border-[#E5E7EB] bg-white text-[#0F172A] focus:border-[#0F766E] focus:ring-[#0F766E]/20'
                              }`}
                            />
                            {calc.fuelSavingsOverCap && (
                              <div className="mt-0.5 flex items-center justify-end gap-1 text-[10px] font-medium text-[#D97706]">
                                <AlertTriangle className="h-3 w-3 shrink-0" />
                                +{formatHufNumber(calc.fuelSavingsExcessHuf)}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="font-financial text-xs text-slate-300">—</span>
                        )}
                      </td>

                      {/* Total Tax-Free Allowances */}
                      <td className="px-3 py-2.5 text-right font-financial text-xs font-semibold text-[#059669]">
                        {formatHufNumber(calc.totalTaxFreeAllowancesHuf)}
                      </td>

                      {/* Gross Taxable Wage */}
                      <td className="px-3 py-2.5 text-right font-financial text-xs text-[#0F172A]">
                        {formatHufNumber(calc.grossTaxableWageHuf)}
                      </td>

                      {/* Deductions (SZJA + TB) */}
                      <td className="px-3 py-2.5 text-right">
                        <div className="font-financial text-xs text-[#0F172A]">
                          {formatHufNumber(calc.totalDeductionsHuf)}
                        </div>
                        <div className="font-financial text-[10px] text-slate-400">
                          {formatHufNumber(calc.szjaHuf)} / {formatHufNumber(calc.tbContributionHuf)}
                        </div>
                      </td>

                      {/* Net Payable */}
                      <td className="px-3 py-2.5 text-right">
                        <div className="font-financial text-sm font-semibold text-[#0F172A]">
                          {formatHufNumber(calc.netPayableHuf)}{' '}
                          <span className="text-[11px] font-normal text-slate-400">Ft</span>
                        </div>
                      </td>

                      {/* Employer Szocho */}
                      <td className="px-3 py-2.5 text-right font-financial text-xs text-[#475569]">
                        {formatHufNumber(calc.employerSzochoHuf)}
                      </td>
                    </tr>

                    {/* Expandable Mathematical Audit Drawer */}
                    {isExpanded && (
                      <tr className="bg-[#FAFAF9]">
                        <td colSpan={11} className="px-6 py-5">
                          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                            {/* Left: Editable Wage Components & Tax Exemptions */}
                            <div className="space-y-4 lg:col-span-5">
                              <div className="flex items-center justify-between border-b border-[#E5E7EB] pb-2">
                                <h3 className="text-xs font-semibold text-[#0F172A]">
                                  {lang === 'hu'
                                    ? 'Bérösszetevők és adókedvezmények'
                                    : 'Wage components & 2026 tax exemptions'}
                                </h3>
                                <button
                                  type="button"
                                  onClick={() => onOpenInBridge(input.employeeId)}
                                  className="inline-flex items-center gap-1 text-xs font-medium text-[#0F766E] hover:underline cursor-pointer"
                                >
                                  Bérprogram 2026
                                  <ArrowUpRight className="h-3.5 w-3.5" />
                                </button>
                              </div>

                              <div className="grid grid-cols-2 gap-3">
                                <div>
                                  <label className="mb-1 block text-[11px] font-medium text-[#475569]">
                                    {t.workedWage} (HUF)
                                  </label>
                                  <Input
                                    type="number"
                                    value={input.workedTimeWageHuf}
                                    onChange={(e) =>
                                      onUpdateEntry(input.id, {
                                        workedTimeWageHuf: Math.max(
                                          0,
                                          parseInt(e.target.value, 10) || 0,
                                        ),
                                      })
                                    }
                                    className="h-8 font-financial text-xs"
                                  />
                                </div>
                                <div>
                                  <label className="mb-1 block text-[11px] font-medium text-[#475569]">
                                    {t.wageSupplement} (HUF)
                                  </label>
                                  <Input
                                    type="number"
                                    value={input.wageSupplementHuf}
                                    onChange={(e) =>
                                      onUpdateEntry(input.id, {
                                        wageSupplementHuf: Math.max(
                                          0,
                                          parseInt(e.target.value, 10) || 0,
                                        ),
                                      })
                                    }
                                    className="h-8 font-financial text-xs"
                                  />
                                </div>
                                <div>
                                  <label className="mb-1 block text-[11px] font-medium text-[#475569]">
                                    {t.paidLeaveWage} (HUF)
                                  </label>
                                  <Input
                                    type="number"
                                    value={input.paidLeaveWageHuf}
                                    onChange={(e) =>
                                      onUpdateEntry(input.id, {
                                        paidLeaveWageHuf: Math.max(
                                          0,
                                          parseInt(e.target.value, 10) || 0,
                                        ),
                                      })
                                    }
                                    className="h-8 font-financial text-xs"
                                  />
                                </div>
                                <div>
                                  <label className="mb-1 block text-[11px] font-medium text-[#475569]">
                                    {t.advanceLabel} (HUF)
                                  </label>
                                  <Input
                                    type="number"
                                    value={input.salaryAdvanceHuf}
                                    onChange={(e) =>
                                      onUpdateEntry(input.id, {
                                        salaryAdvanceHuf: Math.max(
                                          0,
                                          parseInt(e.target.value, 10) || 0,
                                        ),
                                      })
                                    }
                                    className="h-8 font-financial text-xs"
                                  />
                                </div>
                                <div>
                                  <label className="mb-1 block text-[11px] font-medium text-[#475569]">
                                    {lang === 'hu' ? 'SZJA kedvezmény' : 'SZJA exemption'}
                                  </label>
                                  <Select
                                    value={input.szjaExemption}
                                    onChange={(e) =>
                                      onUpdateEntry(input.id, {
                                        szjaExemption: e.target.value as SzjaExemptionType,
                                      })
                                    }
                                    className="h-8 text-xs"
                                  >
                                    <option value="none">
                                      {lang === 'hu' ? 'Normál (15% SZJA)' : 'Standard (15% SZJA)'}
                                    </option>
                                    <option value="under25">
                                      {lang === 'hu'
                                        ? '25 év alattiak kedvezménye'
                                        : 'Under-25 SZJA exemption'}
                                    </option>
                                    <option value="mother4">
                                      {lang === 'hu'
                                        ? '4+ gyerm. anyák kedvezménye'
                                        : 'Mothers 4+ exemption'}
                                    </option>
                                  </Select>
                                </div>
                                <div>
                                  <label className="mb-1 block text-[11px] font-medium text-[#475569]">
                                    {lang === 'hu'
                                      ? 'Családi kedvezmény alap (HUF)'
                                      : 'Family allowance base (HUF)'}
                                  </label>
                                  <Input
                                    type="number"
                                    value={input.familyTaxAllowanceHuf}
                                    onChange={(e) =>
                                      onUpdateEntry(input.id, {
                                        familyTaxAllowanceHuf: Math.max(
                                          0,
                                          parseInt(e.target.value, 10) || 0,
                                        ),
                                      })
                                    }
                                    className="h-8 font-financial text-xs"
                                  />
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center gap-3 text-xs text-[#475569]">
                                <span>
                                  {lang === 'hu' ? 'Ledolgozott:' : 'Worked:'}{' '}
                                  <strong className="font-financial text-[#0F172A]">
                                    {input.workedDays} {lang === 'hu' ? 'nap' : 'd'} /{' '}
                                    {input.workedHours.toFixed(1)} h
                                  </strong>
                                </span>
                                <span aria-hidden="true">·</span>
                                <span>
                                  {lang === 'hu' ? 'Fizetett szabadság:' : 'Paid leave:'}{' '}
                                  <strong className="font-financial text-[#0F172A]">
                                    {input.paidLeaveDays} {lang === 'hu' ? 'nap' : 'd'}
                                  </strong>
                                </span>
                                {input.unpaidAbsenceDays > 0 && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="text-[#D97706]">
                                      {lang === 'hu' ? 'Fizetés nélküli:' : 'Unpaid absence:'}{' '}
                                      <strong className="font-financial">
                                        {input.unpaidAbsenceDays} {lang === 'hu' ? 'nap' : 'd'}
                                      </strong>
                                    </span>
                                  </>
                                )}
                              </div>
                            </div>

                            {/* Right: 100% Transparent Step-by-Step Audit Breakdown */}
                            <div className="lg:col-span-7">
                              <div className="flex items-center justify-between border-b border-[#E5E7EB] pb-2">
                                <h3 className="text-xs font-semibold text-[#0F172A]">
                                  {lang === 'hu'
                                    ? 'Lépésről lépésre audit képlet (decimal.js)'
                                    : 'Step-by-step audit formulas (decimal.js)'}
                                </h3>
                                <span className="font-financial text-[11px] text-[#059669]">
                                  {lang === 'hu' ? '100% ellenőrizhető' : '100% verifiable'}
                                </span>
                              </div>

                              <div className="mt-2 divide-y divide-[#E5E7EB]/80 text-xs">
                                {calc.auditSteps.map((step) => (
                                  <div
                                    key={step.code}
                                    className="flex flex-col justify-between gap-1 py-2 sm:flex-row sm:items-center"
                                  >
                                    <div>
                                      <div className="font-medium text-[#0F172A]">
                                        {lang === 'hu' ? step.labelHu : step.labelEn}
                                      </div>
                                      <div className="font-financial text-[11px] text-[#475569]">
                                        {step.formula}
                                      </div>
                                    </div>
                                    <div
                                      className={`font-financial text-right font-semibold whitespace-nowrap ${
                                        step.category === 'allowance'
                                          ? 'text-[#059669]'
                                          : step.category === 'net'
                                            ? 'text-[#0F172A]'
                                            : step.category === 'employer'
                                              ? 'text-[#0F766E]'
                                              : 'text-[#475569]'
                                      }`}
                                    >
                                      {formatHufNumber(step.amountHuf)} HUF
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>

            {/* Totals Footer Row */}
            <tfoot>
              <tr className="border-t-2 border-[#E5E7EB] bg-[#FAFAF9] font-semibold text-[#0F172A]">
                <td colSpan={3} className="px-4 py-3 text-xs uppercase tracking-wider text-[#475569]">
                  {t.totalRow} ({rows.length} {lang === 'hu' ? 'fő' : 'employees'})
                </td>
                <td className="px-2 py-3 text-right font-financial text-xs">
                  {totals.foreignDays}
                </td>
                <td className="px-2 py-3 text-right font-financial text-xs">
                  {totals.domesticDays}
                </td>
                <td className="px-2 py-3 text-right font-financial text-xs">
                  {formatHufNumber(totals.fuelHuf)}
                </td>
                <td className="px-3 py-3 text-right font-financial text-xs text-[#059669]">
                  {formatHufNumber(totals.allowancesHuf)}
                </td>
                <td className="px-3 py-3 text-right font-financial text-xs">
                  {formatHufNumber(totals.grossWageHuf)}
                </td>
                <td className="px-3 py-3 text-right font-financial text-xs">
                  {formatHufNumber(totals.szjaHuf + totals.tbHuf)}
                </td>
                <td className="px-3 py-3 text-right font-financial text-sm text-[#0F172A]">
                  {formatHufNumber(totals.netPayableHuf)} Ft
                </td>
                <td className="px-3 py-3 text-right font-financial text-xs text-[#0F766E]">
                  {formatHufNumber(totals.szochoHuf)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </Surface>

      {/* Add Employee Modal */}
      <ModalDialog
        open={addModalOpen}
        onClose={() => setAddModalOpen(false)}
        title={t.addEmployee}
        description={company.name}
      >
        <form onSubmit={handleCreateEmployee} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-[#0F172A]">
              {lang === 'hu' ? 'Munkavállaló teljes neve' : 'Full Name'}
            </label>
            <Input
              required
              value={newEmpName}
              onChange={(e) => setNewEmpName(e.target.value)}
              placeholder="pl. Horváth Gábor"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-[#0F172A]">
                {lang === 'hu' ? 'Adóazonosító jel' : 'Personal Tax ID'}
              </label>
              <Input
                value={newEmpTaxId}
                onChange={(e) => setNewEmpTaxId(e.target.value)}
                className="font-financial"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#0F172A]">
                {lang === 'hu' ? 'Alap munkabér (HUF)' : 'Base Taxable Wage (HUF)'}
              </label>
              <Input
                type="number"
                value={newEmpBaseWage}
                onChange={(e) => setNewEmpBaseWage(parseInt(e.target.value, 10) || 0)}
                className="font-financial"
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[#0F172A]">
              {lang === 'hu' ? 'Munkakör' : 'Role'}
            </label>
            <Input value={newEmpRole} onChange={(e) => setNewEmpRole(e.target.value)} />
          </div>
          <label className="flex cursor-pointer items-center gap-2 text-xs text-[#0F172A]">
            <input
              type="checkbox"
              checked={newEmpIsDriver}
              onChange={(e) => setNewEmpIsDriver(e.target.checked)}
              className="h-4 w-4 accent-[#0F766E]"
            />
            {lang === 'hu'
              ? 'Gépkocsivezető (külföldi/belföldi napidíj és üzemanyag-megtakarítás engedélyezve)'
              : 'Driver role (enables foreign/domestic per diems and fuel savings)'}
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setAddModalOpen(false)}>
              {lang === 'hu' ? 'Mégse' : 'Cancel'}
            </Button>
            <Button type="submit">{lang === 'hu' ? 'Hozzáadás' : 'Add Employee'}</Button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}

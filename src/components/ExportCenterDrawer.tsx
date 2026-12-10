import React, { useEffect, useState } from 'react';
import {
  Download,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Files,
  TableProperties,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import type {
  CompanyRecord,
  Language,
  PayrollEntryWithCalc,
  PayrollRunConfig,
  ProcessedInvoiceRecord,
} from '../types/accounting.ts';
import {
  exportAccountantWorkbook,
  exportBatchPayslipsPdf,
  exportBerprogramCsv,
  exportBerprogramXml,
  exportSinglePayslipPdf,
} from '../lib/exportCenter.ts';
import { formatHufNumber } from '../lib/payrollEngine.ts';
import { Button, Select } from './ui/primitives.tsx';

interface ExportCenterDrawerProps {
  open: boolean;
  onClose: () => void;
  lang: Language;
  company: CompanyRecord;
  run: PayrollRunConfig;
  rows: PayrollEntryWithCalc[];
  companyInvoices: ProcessedInvoiceRecord[];
}

export function ExportCenterDrawer({
  open,
  onClose,
  lang,
  company,
  run,
  rows,
  companyInvoices,
}: ExportCenterDrawerProps) {
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string>(
    rows.find((r) => r.input.name === 'Holló József Attila')?.input.employeeId ??
      rows[0]?.input.employeeId ??
      '',
  );

  useEffect(() => {
    if (!rows.some((r) => r.input.employeeId === selectedEmployeeId)) {
      setSelectedEmployeeId(rows[0]?.input.employeeId ?? '');
    }
  }, [rows, selectedEmployeeId]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const selectedRow = rows.find((r) => r.input.employeeId === selectedEmployeeId) ?? rows[0];

  const handleSinglePdf = () => {
    if (!selectedRow) return;
    exportSinglePayslipPdf(company, run, selectedRow);
    toast.success(
      lang === 'hu'
        ? `Bérjegyzék PDF elkészült: ${selectedRow.input.name}`
        : `Payslip PDF downloaded: ${selectedRow.input.name}`,
    );
  };

  const handleBatchPdf = () => {
    if (rows.length === 0) return;
    exportBatchPayslipsPdf(company, run, rows);
    toast.success(
      lang === 'hu'
        ? `Kötegelt Bérjegyzék PDF elkészült (${rows.length} munkavállaló).`
        : `Batch Payslips PDF downloaded (${rows.length} pages).`,
    );
  };

  const handleCsv = () => {
    exportBerprogramCsv(company, run, rows);
    toast.success(
      lang === 'hu'
        ? 'Bérprogram 2026 CSV átvezető fájl letöltve (UTF-8 BOM).'
        : 'Bérprogram 2026 CSV bridge file downloaded.',
    );
  };

  const handleXml = () => {
    exportBerprogramXml(company, run, rows);
    toast.success(
      lang === 'hu'
        ? 'Bérprogram 2026 XML átvezető fájl letöltve.'
        : 'Bérprogram 2026 XML bridge file downloaded.',
    );
  };

  const handleWorkbook = () => {
    exportAccountantWorkbook(company, run, rows, companyInvoices);
    toast.success(
      lang === 'hu'
        ? '4 munkalapos könyvelői Excel munkafüzet exportálva (.xlsx).'
        : '4-sheet Accountant Workbook exported (.xlsx).',
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/35 backdrop-blur-[1px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="flex h-full w-full max-w-lg flex-col border-l border-[#E5E7EB] bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Drawer Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[#E5E7EB] px-6 py-5">
          <div>
            <h2 className="text-lg font-semibold text-[#0F172A]">
              {lang === 'hu' ? 'Univerzális Export Központ' : 'Universal Export Center'}
            </h2>
            <p className="mt-1 text-xs text-[#475569]">
              {company.name} ·{' '}
              <span className="font-financial">
                {lang === 'hu' ? run.periodLabelHu : run.periodLabelEn}
              </span>{' '}
              · {rows.length} {lang === 'hu' ? 'fő' : 'employees'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-stone-100 hover:text-slate-700 cursor-pointer"
            aria-label="Close export drawer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Drawer Body */}
        <div className="flex-1 divide-y divide-[#E5E7EB] overflow-y-auto px-6 py-2">
          {/* Section A: Official Hungarian Payslips (Bérjegyzék PDF) */}
          <section className="py-5 space-y-4">
            <div className="flex items-start gap-3">
              <FileText className="mt-0.5 h-5 w-5 shrink-0 text-[#0F766E]" />
              <div>
                <h3 className="text-sm font-semibold text-[#0F172A]">
                  {lang === 'hu'
                    ? 'Hivatalos Magyar Bérjegyzék (PDF)'
                    : 'Official Hungarian Payslips (Bérjegyzék PDF)'}
                </h3>
                <p className="mt-1 text-xs text-[#475569]">
                  {lang === 'hu'
                    ? 'Nyomtatható A4 bérjegyzék munkabér, adómentes napidíjak, SZJA, TB, Szocho és nettó kifizetés részletezéssel.'
                    : 'Printable A4 Hungarian payslips detailing gross wage, tax-free per diems, SZJA, TB, Szocho, and net payable salary.'}
                </p>
              </div>
            </div>

            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-[#475569]">
                  {lang === 'hu' ? 'Egyéni bérjegyzék kiválasztása' : 'Select employee for individual PDF'}
                </label>
                <div className="flex items-center gap-2">
                  <Select
                    value={selectedEmployeeId}
                    onChange={(e) => setSelectedEmployeeId(e.target.value)}
                    className="flex-1 text-xs"
                  >
                    {rows.map(({ input, calc }) => (
                      <option key={input.employeeId} value={input.employeeId}>
                        {input.name} — {formatHufNumber(calc.netPayableHuf)} Ft
                      </option>
                    ))}
                  </Select>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={handleSinglePdf}
                    disabled={!selectedRow}
                  >
                    <Download className="h-3.5 w-3.5" />
                    PDF
                  </Button>
                </div>
              </div>

              <Button
                type="button"
                variant="primary"
                className="w-full"
                onClick={handleBatchPdf}
                disabled={rows.length === 0}
              >
                <Files className="h-4 w-4" />
                {lang === 'hu'
                  ? `Összes dolgozó kötegelt PDF (${rows.length} oldal)`
                  : `Download Batch PDF — All Employees (${rows.length} pages)`}
              </Button>
            </div>
          </section>

          {/* Section B: Bérprogram 2026 Bridge File (CSV & XML) */}
          <section className="py-5 space-y-4">
            <div className="flex items-start gap-3">
              <FileCode2 className="mt-0.5 h-5 w-5 shrink-0 text-[#0F766E]" />
              <div>
                <h3 className="text-sm font-semibold text-[#0F172A]">
                  {lang === 'hu'
                    ? 'Bérprogram 2026 Átvezető Fájl (CSV & XML)'
                    : 'Bérprogram 2026 Bridge File (CSV & XML)'}
                </h3>
                <p className="mt-1 text-xs text-[#475569]">
                  {lang === 'hu'
                    ? 'Pontos Bérprogram 2026 mezősorrend UTF-8 BOM kódolással a hibamentes importáláshoz és archiváláshoz.'
                    : 'Structured export matching the exact Bérprogram 2026 field order with UTF-8 BOM Hungarian character support.'}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <Button
                type="button"
                variant="secondary"
                onClick={handleCsv}
                disabled={rows.length === 0}
              >
                <TableProperties className="h-4 w-4 text-[#0F766E]" />
                Bérprogram CSV
              </Button>
              <Button
                type="button"
                variant="secondary"
                onClick={handleXml}
                disabled={rows.length === 0}
              >
                <FileCode2 className="h-4 w-4 text-[#0F766E]" />
                Bérprogram XML
              </Button>
            </div>
          </section>

          {/* Section C: Multi-Sheet Accountant Workbook (.xlsx) */}
          <section className="py-5 space-y-4">
            <div className="flex items-start gap-3">
              <FileSpreadsheet className="mt-0.5 h-5 w-5 shrink-0 text-[#059669]" />
              <div>
                <h3 className="text-sm font-semibold text-[#0F172A]">
                  {lang === 'hu'
                    ? '4 munkalapos Könyvelői Munkafüzet (.xlsx)'
                    : 'Multi-Sheet Accountant Workbook (.xlsx)'}
                </h3>
                <p className="mt-1 text-xs text-[#475569]">
                  {lang === 'hu'
                    ? 'Formázott Excel export 4 külön füllel: Összesítő + NAV utalások, Fuvarozói Bérszámfejtés, Audit Képletek és ÁFA Számla Analitika.'
                    : 'Formatted Excel workbook with 4 tabs: Executive Summary & NAV Transfers, Driver Payroll Breakdown, Audit Formulas, and ÁFA Invoice Ledger.'}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs text-[#475569] bg-[#FAFAF9] rounded-lg border border-[#E5E7EB] p-3">
              <div>01. Összesítő &amp; NAV</div>
              <div>02. Fuvarozói Bérszámfejtés</div>
              <div>03. Audit Képletek (decimal.js)</div>
              <div>04. ÁFA Analitika ({companyInvoices.length} db)</div>
            </div>

            <Button
              type="button"
              variant="emerald"
              className="w-full"
              onClick={handleWorkbook}
              disabled={rows.length === 0}
            >
              <FileSpreadsheet className="h-4 w-4" />
              {lang === 'hu'
                ? 'Teljes Könyvelői Munkafüzet (.xlsx)'
                : 'Download 4-Sheet Workbook (.xlsx)'}
            </Button>
          </section>
        </div>
      </div>
    </div>
  );
}

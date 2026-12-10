import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  FileDown,
  Loader2,
  Mail,
  RefreshCw,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import type {
  CompanyRecord,
  GeneratedClientReport,
  Language,
  PayrollEntryWithCalc,
  PayrollRunConfig,
  ProcessedInvoiceRecord,
} from '../types/accounting.ts';
import {
  computeClientFinancialMetrics,
  formatHufNumber,
} from '../lib/payrollEngine.ts';
import { exportClientSummaryReportPdf } from '../lib/exportCenter.ts';
import { Button, Input } from './ui/primitives.tsx';

interface ClientReportModalProps {
  open: boolean;
  onClose: () => void;
  lang: Language;
  company: CompanyRecord;
  run: PayrollRunConfig;
  rows: PayrollEntryWithCalc[];
  companyInvoices: ProcessedInvoiceRecord[];
}

export function ClientReportModal({
  open,
  onClose,
  lang,
  company,
  run,
  rows,
  companyInvoices,
}: ClientReportModalProps) {
  const [reportLang, setReportLang] = useState<Language>(lang);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<GeneratedClientReport | null>(null);
  const [copied, setCopied] = useState(false);

  const metrics = useMemo(
    () => computeClientFinancialMetrics(rows, companyInvoices, run.eurHufRate),
    [rows, companyInvoices, run.eurHufRate],
  );

  const generateReport = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch('/api/reports/client-summary', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          company,
          run,
          metrics,
        }),
      });
      const json = await response.json();
      if (!response.ok) {
        throw new Error(json?.error || `HTTP ${response.status}`);
      }
      setReport(json.report as GeneratedClientReport);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to generate AI client report';
      setError(msg);
    } finally {
      setLoading(false);
    }
  }, [company, run, metrics]);

  useEffect(() => {
    if (open) {
      setReportLang(lang);
      setReport(null);
      void generateReport();
    }
  }, [open, company.id, run.period, lang, generateReport]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const activeSubject = report ? (reportLang === 'hu' ? report.huSubject : report.enSubject) : '';
  const activeBody = report ? (reportLang === 'hu' ? report.huBody : report.enBody) : '';
  const activeChecklist = report
    ? reportLang === 'hu'
      ? report.actionChecklistHu
      : report.actionChecklistEn
    : [];

  const handleCopyEmail = async () => {
    if (!report) return;
    const fullText = `${reportLang === 'hu' ? 'Tárgy' : 'Subject'}: ${activeSubject}\n\n${activeBody}`;
    try {
      await navigator.clipboard.writeText(fullText);
      setCopied(true);
      toast.success(
        lang === 'hu'
          ? 'Ügyfél e-mail (tárgy + szöveg) a vágólapra másolva.'
          : 'Client email (subject + body) copied to clipboard.',
      );
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error(lang === 'hu' ? 'Vágólap másolás sikertelen.' : 'Failed to copy email.');
    }
  };

  const handleDownloadPdf = () => {
    if (!report) return;
    exportClientSummaryReportPdf(company, run, metrics, report, reportLang);
    toast.success(
      lang === 'hu'
        ? 'Márkázott ügyfél összefoglaló PDF letöltve.'
        : 'Branded client summary PDF downloaded.',
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[1px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-[#E5E7EB] bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[#E5E7EB] px-6 py-5">
          <div>
            <h2 className="text-lg font-semibold text-[#0F172A]">
              {lang === 'hu' ? 'AI Ügyfél Pénzügyi Összefoglaló & E-mail' : 'AI Client Summary Report & Email'}
            </h2>
            <p className="mt-1 text-xs text-[#475569]">
              {company.name} · {company.contactName} ·{' '}
              <span className="font-financial">
                {lang === 'hu' ? run.periodLabelHu : run.periodLabelEn}
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-stone-100 hover:text-slate-700 cursor-pointer"
            aria-label="Close report modal"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Verified Deterministic Financial Strip */}
        <div className="grid grid-cols-2 divide-y divide-[#E5E7EB] border-b border-[#E5E7EB] bg-[#FAFAF9] sm:grid-cols-4 sm:divide-x sm:divide-y-0">
          <div className="px-5 py-3.5">
            <div className="text-[11px] font-medium text-[#475569]">
              {lang === 'hu' ? 'Teljes bérköltség' : 'Total Payroll Cost'}
            </div>
            <div className="mt-1 font-financial text-base font-semibold text-[#0F172A]">
              {formatHufNumber(metrics.totalEmployerCostHuf)} Ft
            </div>
          </div>
          <div className="px-5 py-3.5">
            <div className="text-[11px] font-medium text-[#475569]">
              {lang === 'hu' ? 'NAV utalások összesen' : 'Total NAV Transfers'}
            </div>
            <div className="mt-1 font-financial text-base font-semibold text-[#0F766E]">
              {formatHufNumber(metrics.totalNavTransferHuf)} Ft
            </div>
            <div className="font-financial text-[10px] text-[#475569]">
              SZJA {formatHufNumber(metrics.totalSzjaHuf)} · TB {formatHufNumber(metrics.totalTbHuf)} · Szocho {formatHufNumber(metrics.totalSzochoHuf)}
            </div>
          </div>
          <div className="px-5 py-3.5">
            <div className="text-[11px] font-medium text-[#475569]">
              {lang === 'hu' ? 'Kifizetendő nettó bér' : 'Net Payable Salaries'}
            </div>
            <div className="mt-1 font-financial text-base font-semibold text-[#0F172A]">
              {formatHufNumber(metrics.totalNetPayableHuf)} Ft
            </div>
          </div>
          <div className="px-5 py-3.5">
            <div className="text-[11px] font-medium text-[#475569]">
              {lang === 'hu' ? 'Levonható ÁFA pozíció' : 'Deductible ÁFA Position'}
            </div>
            <div className="mt-1 font-financial text-base font-semibold text-[#059669]">
              {formatHufNumber(metrics.invoiceDeductibleVatHuf)} Ft
            </div>
            <div className="text-[10px] text-[#475569]">
              {metrics.invoiceCount} {lang === 'hu' ? 'számla' : 'invoices'}
            </div>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {/* Language switcher + Regenerate */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-stone-100 p-1">
              <button
                type="button"
                onClick={() => setReportLang('hu')}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  reportLang === 'hu'
                    ? 'bg-white text-[#0F172A] shadow-xs'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                Magyar üzleti levél (HU)
              </button>
              <button
                type="button"
                onClick={() => setReportLang('en')}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  reportLang === 'en'
                    ? 'bg-white text-[#0F172A] shadow-xs'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                English Summary (EN)
              </button>
            </div>

            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void generateReport()}
              disabled={loading}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              {lang === 'hu' ? 'Újragenerálás' : 'Regenerate'}
            </Button>
          </div>

          {loading && (
            <div className="flex flex-col items-center justify-center rounded-xl border border-[#E5E7EB] bg-[#FAFAF9] py-16 text-center">
              <Loader2 className="h-6 w-6 animate-spin text-[#0F766E]" />
              <div className="mt-3 text-sm font-medium text-[#0F172A]">
                {lang === 'hu'
                  ? 'Hivatalos magyar és angol ügyfél-összefoglaló összeállítása...'
                  : 'Drafting formal Hungarian & English client financial report...'}
              </div>
              <div className="mt-1 text-xs text-[#475569]">
                {lang === 'hu'
                  ? 'Ellenőrzött NAV utalási tételekkel és ÁFA egyenleggel.'
                  : 'Grounded in exact verified decimal.js NAV transfer and ÁFA totals.'}
              </div>
            </div>
          )}

          {error && !loading && (
            <div className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-800">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
              <div className="space-y-1">
                <div className="font-semibold">
                  {lang === 'hu'
                    ? 'AI riport generálása sikertelen'
                    : 'AI report generation failed'}
                </div>
                <div>{error}</div>
              </div>
            </div>
          )}

          {report && !loading && (
            <div className="space-y-4">
              {/* Editable Subject */}
              <div>
                <label className="mb-1 block text-xs font-medium text-[#475569]">
                  {reportLang === 'hu' ? 'E-mail tárgy' : 'Email Subject'}
                </label>
                <Input
                  value={activeSubject}
                  onChange={(e) => {
                    const val = e.target.value;
                    setReport((prev) =>
                      prev
                        ? {
                            ...prev,
                            ...(reportLang === 'hu' ? { huSubject: val } : { enSubject: val }),
                          }
                        : prev,
                    );
                  }}
                />
              </div>

              {/* Editable Email Body */}
              <div>
                <label className="mb-1 block text-xs font-medium text-[#475569]">
                  {reportLang === 'hu' ? 'Ügyfélnek küldhető szöveg' : 'Ready-to-Send Client Email'}
                </label>
                <textarea
                  rows={11}
                  value={activeBody}
                  onChange={(e) => {
                    const val = e.target.value;
                    setReport((prev) =>
                      prev
                        ? {
                            ...prev,
                            ...(reportLang === 'hu' ? { huBody: val } : { enBody: val }),
                          }
                        : prev,
                    );
                  }}
                  className="w-full rounded-lg border border-[#E5E7EB] bg-white p-3.5 text-sm leading-relaxed text-[#0F172A] focus:border-[#0F766E] focus:outline-none focus:ring-2 focus:ring-[#0F766E]/20"
                />
              </div>

              {/* Action Checklist */}
              {activeChecklist.length > 0 && (
                <div className="rounded-lg border border-[#E5E7EB] bg-[#FAFAF9] p-4">
                  <div className="text-xs font-semibold text-[#0F172A]">
                    {reportLang === 'hu'
                      ? 'Ügyvezetői teendők listája'
                      : 'Owner Action Checklist'}
                  </div>
                  <ul className="mt-2 space-y-1.5 text-xs text-[#475569]">
                    {activeChecklist.map((item, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span className="font-financial text-[#0F766E]">0{idx + 1}.</span>
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E5E7EB] bg-[#FAFAF9] px-6 py-4">
          <span className="text-xs text-[#475569]">
            <Mail className="mr-1.5 inline h-3.5 w-3.5 text-[#0F766E]" />
            {lang === 'hu'
              ? 'Minden forintösszeg közvetlenül a bérszámfejtési motorból származik.'
              : 'All HUF figures are sourced directly from the verified decimal.js engine.'}
          </span>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={handleDownloadPdf}
              disabled={!report || loading}
            >
              <FileDown className="h-4 w-4 text-[#0F766E]" />
              {lang === 'hu' ? 'PDF letöltése' : 'Download Branded PDF'}
            </Button>
            <Button
              type="button"
              variant="primary"
              onClick={() => void handleCopyEmail()}
              disabled={!report || loading}
            >
              {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              {copied
                ? lang === 'hu'
                  ? 'Másolva!'
                  : 'Copied!'
                : lang === 'hu'
                  ? 'E-mail másolása'
                  : '1-Click Copy Email'}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

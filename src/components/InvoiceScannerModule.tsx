import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Calculator,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  Files,
  Loader2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { toast } from 'sonner';
import Decimal from 'decimal.js';
import type {
  CompanyRecord,
  InvoiceCategory,
  Language,
  ProcessedInvoiceRecord,
  VatRate,
} from '../types/accounting.ts';
import {
  ExtractedInvoiceSchema,
  HUNGARIAN_TAX_ID_REGEX,
  INVOICE_CATEGORIES,
  VAT_RATES,
} from '../types/accounting.ts';
import {
  formatHufNumber,
  groupInvoicesByVatRate,
  verifyInvoiceVatMath,
} from '../lib/payrollEngine.ts';
import { exportInvoicesToExcel } from '../lib/excelExport.ts';
import { getTranslations } from '../lib/i18n.ts';
import { Button, Input, Select, Surface } from './ui/primitives.tsx';

interface InvoiceScannerModuleProps {
  lang: Language;
  company: CompanyRecord;
  eurHufRate: number;
  invoices: ProcessedInvoiceRecord[];
  onAddInvoice: (invoice: ProcessedInvoiceRecord) => void;
  onUpdateInvoice: (id: string, patch: Partial<ProcessedInvoiceRecord>) => void;
}

type VatFilter = 'all' | 'discrepancies' | VatRate;

export function InvoiceScannerModule({
  lang,
  company,
  eurHufRate,
  invoices,
  onAddInvoice,
  onUpdateInvoice,
}: InvoiceScannerModuleProps) {
  const t = getTranslations(lang);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const companyInvoices = useMemo(
    () => invoices.filter((inv) => inv.companyId === company.id),
    [invoices, company.id],
  );

  const vatGroups = useMemo(
    () => groupInvoicesByVatRate(companyInvoices, eurHufRate),
    [companyInvoices, eurHufRate],
  );

  const totalDiscrepancies = useMemo(
    () => vatGroups.reduce((sum, g) => sum + g.discrepancyCount, 0),
    [vatGroups],
  );

  const [vatFilter, setVatFilter] = useState<VatFilter>('all');
  const [selectedId, setSelectedId] = useState<string | null>(
    companyInvoices[0]?.id ?? invoices[0]?.id ?? null,
  );
  const [dragging, setDragging] = useState(false);
  const [batchProgress, setBatchProgress] = useState<{
    active: boolean;
    total: number;
    completed: number;
    currentFile: string;
    succeeded: number;
    failed: number;
  } | null>(null);
  const [ocrError, setOcrError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(100);

  const filteredInvoices = useMemo(() => {
    return companyInvoices.filter((inv) => {
      if (vatFilter === 'all') return true;
      if (vatFilter === 'discrepancies') {
        const check = verifyInvoiceVatMath(inv.netAmount, inv.vatRate, inv.vatAmount, inv.grossAmount);
        const lowConf = Object.values(inv.confidences).some((v) => v < 95);
        return !check.isBalanced || lowConf || inv.status === 'needs_review';
      }
      return inv.vatRate === vatFilter;
    });
  }, [companyInvoices, vatFilter]);

  const activeInvoice = useMemo(() => {
    const inFiltered = filteredInvoices.find((i) => i.id === selectedId);
    return inFiltered ?? filteredInvoices[0] ?? companyInvoices[0] ?? null;
  }, [filteredInvoices, companyInvoices, selectedId]);

  const vatCheck = useMemo(() => {
    if (!activeInvoice) return null;
    return verifyInvoiceVatMath(
      activeInvoice.netAmount,
      activeInvoice.vatRate,
      activeInvoice.vatAmount,
      activeInvoice.grossAmount,
    );
  }, [activeInvoice]);

  const taxIdValid = activeInvoice
    ? HUNGARIAN_TAX_ID_REGEX.test(activeInvoice.supplierTaxId)
    : true;

  const lowConfidenceFields = useMemo(() => {
    if (!activeInvoice) return new Set<string>();
    const set = new Set<string>();
    for (const [k, score] of Object.entries(activeInvoice.confidences)) {
      if (typeof score === 'number' && score < 95) {
        set.add(k);
      }
    }
    return set;
  }, [activeInvoice]);

  const extractSingleFile = async (file: File): Promise<ProcessedInvoiceRecord> => {
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error(`Failed to read ${file.name}`));
      reader.readAsDataURL(file);
    });

    const base64Data = dataUrl.split(',')[1] ?? '';
    const mimeType =
      file.type || (file.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/jpeg');

    const response = await fetch('/api/ocr/extract-invoice', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        base64Data,
        mimeType,
        fileName: file.name,
      }),
    });

    const json = await response.json();
    if (!response.ok) {
      throw new Error(json?.error || `HTTP ${response.status}`);
    }

    const raw = json.extracted ?? {};
    const safeVatRate: VatRate = VAT_RATES.includes(Number(raw.vatRate) as VatRate)
      ? (Number(raw.vatRate) as VatRate)
      : 27;
    const safeCategory: InvoiceCategory = INVOICE_CATEGORIES.includes(
      raw.category as InvoiceCategory,
    )
      ? (raw.category as InvoiceCategory)
      : 'Egyéb';

    const candidate = {
      supplierName: String(raw.supplierName ?? 'Ismeretlen szállító'),
      supplierTaxId: String(raw.supplierTaxId ?? ''),
      invoiceNumber: String(raw.invoiceNumber ?? 'N/A'),
      issueDate: String(raw.issueDate ?? new Date().toISOString().slice(0, 10)),
      fulfillmentDate: String(
        raw.fulfillmentDate ?? raw.issueDate ?? new Date().toISOString().slice(0, 10),
      ),
      currency: raw.currency === 'EUR' ? ('EUR' as const) : ('HUF' as const),
      netAmount: Number(raw.netAmount) || 0,
      vatRate: safeVatRate,
      vatAmount: Number(raw.vatAmount) || 0,
      grossAmount: Number(raw.grossAmount) || 0,
      category: safeCategory,
      confidences: {
        supplierName: Number(raw.confidences?.supplierName ?? 90),
        supplierTaxId: Number(raw.confidences?.supplierTaxId ?? 88),
        invoiceNumber: Number(raw.confidences?.invoiceNumber ?? 92),
        issueDate: Number(raw.confidences?.issueDate ?? 92),
        fulfillmentDate: Number(raw.confidences?.fulfillmentDate ?? 90),
        netAmount: Number(raw.confidences?.netAmount ?? 92),
        vatRate: Number(raw.confidences?.vatRate ?? 95),
        vatAmount: Number(raw.confidences?.vatAmount ?? 92),
        grossAmount: Number(raw.confidences?.grossAmount ?? 94),
        category: Number(raw.confidences?.category ?? 92),
      },
    };

    const zodResult = ExtractedInvoiceSchema.safeParse(candidate);
    const mathCheck = verifyInvoiceVatMath(
      candidate.netAmount,
      candidate.vatRate,
      candidate.vatAmount,
      candidate.grossAmount,
    );
    const anyLowConf = Object.values(candidate.confidences).some((v) => v < 95);

    return {
      id: `inv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      companyId: company.id,
      fileName: file.name,
      previewDataUrl: dataUrl,
      mimeType,
      ...candidate,
      status: !zodResult.success || !mathCheck.isBalanced || anyLowConf ? 'needs_review' : 'confirmed',
      createdAt: new Date().toISOString(),
    };
  };

  const processBatchFiles = async (fileList: FileList | File[]) => {
    const allowedExt = /\.(pdf|jpe?g|png|heic|heif|webp)$/i;
    const validFiles = Array.from(fileList).filter(
      (f) => allowedExt.test(f.name) || f.type.startsWith('image/') || f.type === 'application/pdf',
    );

    if (validFiles.length === 0) {
      toast.error(
        lang === 'hu'
          ? 'Csak PDF, JPG, PNG vagy HEIC fájl tölthető fel.'
          : 'Only PDF, JPG, PNG, or HEIC files are supported.',
      );
      return;
    }

    setOcrError(null);
    let succeeded = 0;
    let failed = 0;
    let lastAddedId: string | null = null;
    const errors: string[] = [];

    for (let i = 0; i < validFiles.length; i++) {
      const file = validFiles[i];
      setBatchProgress({
        active: true,
        total: validFiles.length,
        completed: i,
        currentFile: file.name,
        succeeded,
        failed,
      });

      try {
        const record = await extractSingleFile(file);
        onAddInvoice(record);
        lastAddedId = record.id;
        succeeded += 1;
      } catch (err) {
        failed += 1;
        errors.push(`${file.name}: ${err instanceof Error ? err.message : 'OCR error'}`);
      }
    }

    setBatchProgress(null);

    if (lastAddedId) {
      setSelectedId(lastAddedId);
      setZoom(100);
    }

    if (succeeded > 0) {
      toast.success(
        lang === 'hu'
          ? `Kötegelt OCR kész: ${succeeded}/${validFiles.length} számla feldolgozva és ÁFA-kulcs szerint csoportosítva.`
          : `Batch OCR complete: ${succeeded}/${validFiles.length} invoices extracted & grouped by ÁFA rate.`,
      );
    }

    if (errors.length > 0) {
      const combined = errors.slice(0, 2).join(' · ');
      setOcrError(combined);
      if (succeeded === 0) toast.error(combined);
    }
  };

  const handleRecalculateVat = () => {
    if (!activeInvoice) return;
    const net = new Decimal(activeInvoice.netAmount || 0);
    const vat = net.mul(activeInvoice.vatRate).div(100).toDecimalPlaces(
      activeInvoice.currency === 'HUF' ? 0 : 2,
      Decimal.ROUND_HALF_UP,
    );
    const gross = net.plus(vat);
    onUpdateInvoice(activeInvoice.id, {
      vatAmount: vat.toNumber(),
      grossAmount: gross.toNumber(),
    });
    toast.success(lang === 'hu' ? 'ÁFA és bruttó összeg újraszámolva.' : 'ÁFA and gross recalculated.');
  };

  const handleConfirmInvoice = () => {
    if (!activeInvoice) return;
    const parsed = ExtractedInvoiceSchema.safeParse(activeInvoice);
    if (!parsed.success) {
      toast.error(
        lang === 'hu'
          ? `Hibás mező: ${parsed.error.issues[0]?.message ?? 'Ellenőrizze az adatokat'}`
          : `Validation error: ${parsed.error.issues[0]?.message ?? 'Check fields'}`,
      );
      return;
    }
    if (vatCheck && !vatCheck.isBalanced) {
      toast.error(t.vatMismatch);
      return;
    }

    onUpdateInvoice(activeInvoice.id, {
      status: 'confirmed',
      confidences: {
        supplierName: 100,
        supplierTaxId: 100,
        invoiceNumber: 100,
        issueDate: 100,
        fulfillmentDate: 100,
        netAmount: 100,
        vatRate: 100,
        vatAmount: 100,
        grossAmount: 100,
        category: 100,
      },
    });
    toast.success(
      lang === 'hu'
        ? `${activeInvoice.invoiceNumber} jóváhagyva és könyvelésre rögzítve.`
        : `${activeInvoice.invoiceNumber} verified and confirmed.`,
    );
  };

  const fieldHighlightClass = (fieldName: string, extraError = false) => {
    if (extraError || lowConfidenceFields.has(fieldName)) {
      return 'border-[#D97706] bg-amber-50/60 focus-visible:border-[#D97706] focus-visible:ring-amber-200';
    }
    return '';
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#0F172A]">
            {t.invoicesTitle}
          </h1>
          <p className="mt-1 text-sm text-[#475569]">{t.invoicesSubtitle}</p>
        </div>
        <Button
          variant="secondary"
          onClick={() => {
            exportInvoicesToExcel(company, companyInvoices);
            toast.success(lang === 'hu' ? 'ÁFA lista exportálva.' : 'ÁFA ledger exported.');
          }}
          disabled={companyInvoices.length === 0}
        >
          <FileSpreadsheet className="h-4 w-4" />
          {t.exportVatExcel}
        </Button>
      </div>

      {/* Batch Multi-File Drag & Drop Zone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
            void processBatchFiles(e.dataTransfer.files);
          }
        }}
        onClick={() => !batchProgress?.active && fileInputRef.current?.click()}
        className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-7 text-center transition-colors ${
          dragging
            ? 'border-[#0F766E] bg-teal-50/40'
            : 'border-[#CBD5E1] bg-white hover:border-[#0F766E]/60 hover:bg-stone-50/70'
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept=".pdf,.jpg,.jpeg,.png,.heic,.heif,image/*,application/pdf"
          className="hidden"
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              void processBatchFiles(e.target.files);
            }
            e.target.value = '';
          }}
        />
        {batchProgress?.active ? (
          <div className="w-full max-w-md space-y-2">
            <div className="flex items-center justify-center gap-2.5 text-sm font-medium text-[#0F766E]">
              <Loader2 className="h-5 w-5 animate-spin" />
              <span>
                {lang === 'hu'
                  ? `Kötegelt feldolgozás (${batchProgress.completed + 1}/${batchProgress.total}): ${batchProgress.currentFile}`
                  : `Batch extracting (${batchProgress.completed + 1}/${batchProgress.total}): ${batchProgress.currentFile}`}
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-stone-200">
              <div
                className="h-full bg-[#0F766E] transition-all duration-200"
                style={{
                  width: `${Math.round(((batchProgress.completed + 0.5) / batchProgress.total) * 100)}%`,
                }}
              />
            </div>
          </div>
        ) : (
          <>
            <Files className="h-6 w-6 text-[#0F766E]" />
            <div className="mt-2 text-sm font-medium text-[#0F172A]">
              {lang === 'hu'
                ? 'Húzzon ide egy vagy több számlát egyszerre (PDF, JPG, PNG, HEIC) kötegelt feldolgozáshoz'
                : 'Drop one or multiple fuel receipts & invoices at once (PDF, JPG, PNG, HEIC) for batch extraction'}
            </div>
            <div className="mt-1 text-xs text-[#475569]">
              {lang === 'hu'
                ? 'Automatikus csoportosítás ÁFA-kulcs szerint (27%, 18%, 5%, 0%) és matematikai eltérés-figyelmeztetés.'
                : 'Automatically groups by Hungarian VAT rate (27%, 18%, 5%, 0%) and flags math discrepancies in Amber.'}
            </div>
          </>
        )}
      </div>

      {ocrError && (
        <div className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
          <div>{ocrError}</div>
        </div>
      )}

      {/* Auto-Reconciliation VAT Rate Grouping Strip (27%, 18%, 5%, 0%) */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-semibold text-[#0F172A]">
            {lang === 'hu'
              ? 'Automatikus ÁFA-kulcs bontás és egyeztetés (HUF egyenérték)'
              : 'Auto-Reconciliation by Hungarian ÁFA Rate (HUF equivalent)'}
          </div>
          <div className="flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-stone-100 p-1">
            <button
              type="button"
              onClick={() => setVatFilter('all')}
              className={`rounded-md px-2.5 py-1 text-xs font-medium cursor-pointer transition-colors ${
                vatFilter === 'all'
                  ? 'bg-white text-[#0F172A] shadow-xs'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              {lang === 'hu' ? `Összes (${companyInvoices.length})` : `All (${companyInvoices.length})`}
            </button>
            <button
              type="button"
              onClick={() => setVatFilter('discrepancies')}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium cursor-pointer transition-colors ${
                vatFilter === 'discrepancies'
                  ? 'bg-white text-[#D97706] shadow-xs'
                  : totalDiscrepancies > 0
                    ? 'text-[#D97706] hover:text-[#B45309]'
                    : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              {totalDiscrepancies > 0 && <AlertTriangle className="h-3 w-3" />}
              {lang === 'hu'
                ? `Eltérések / Ellenőrzendő (${companyInvoices.filter((i) => i.status === 'needs_review').length})`
                : `Review / Discrepancies (${companyInvoices.filter((i) => i.status === 'needs_review').length})`}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 divide-y divide-[#E5E7EB] rounded-xl border border-[#E5E7EB] bg-white lg:grid-cols-4 lg:divide-x lg:divide-y-0">
          {vatGroups.map((group) => {
            const isSelected = vatFilter === group.vatRate;
            const hasWarning = group.discrepancyCount > 0;
            return (
              <button
                key={group.vatRate}
                type="button"
                onClick={() => setVatFilter(isSelected ? 'all' : group.vatRate)}
                className={`p-4 text-left transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-teal-50/50'
                    : hasWarning
                      ? 'bg-amber-50/35 hover:bg-amber-50/60'
                      : 'hover:bg-stone-50'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-financial text-sm font-bold text-[#0F172A]">
                    {group.vatRate}% ÁFA
                  </span>
                  <span className="font-financial text-xs text-[#475569]">
                    {group.count} {lang === 'hu' ? 'db' : 'docs'}
                  </span>
                </div>
                <div className="mt-2 font-financial text-lg font-semibold text-[#0F172A]">
                  {formatHufNumber(group.grossTotalHuf)}{' '}
                  <span className="text-xs font-normal text-slate-400">Ft</span>
                </div>
                <div className="mt-1 flex items-center justify-between font-financial text-[11px] text-[#475569]">
                  <span>Nettó: {formatHufNumber(group.netTotalHuf)}</span>
                  <span className="text-[#059669]">ÁFA: {formatHufNumber(group.vatTotalHuf)}</span>
                </div>
                {hasWarning && (
                  <div className="mt-2 flex items-center gap-1 text-[11px] font-medium text-[#D97706]">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    {group.discrepancyCount}{' '}
                    {lang === 'hu' ? 'ÁFA matematikai eltérés' : 'VAT math discrepancy'}
                  </div>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Split-Screen Verification Workbench */}
      {activeInvoice && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left Pane: Zoomable Document Preview */}
          <Surface className="flex flex-col overflow-hidden lg:col-span-6">
            <div className="flex items-center justify-between border-b border-[#E5E7EB] bg-[#FAFAF9] px-4 py-3">
              <div className="min-w-0">
                <div className="truncate text-xs font-semibold text-[#0F172A]">
                  {activeInvoice.fileName}
                </div>
                <div className="text-[11px] text-[#475569]">
                  {activeInvoice.supplierName} ·{' '}
                  <span className="font-financial">{activeInvoice.invoiceNumber}</span>
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <Button
                  type="button"
                  variant="secondary"
                  size="icon"
                  onClick={() => setZoom((z) => Math.max(75, z - 25))}
                  aria-label="Zoom out"
                >
                  <ZoomOut className="h-3.5 w-3.5" />
                </Button>
                <span className="w-12 text-center font-financial text-xs text-[#475569]">
                  {zoom}%
                </span>
                <Button
                  type="button"
                  variant="secondary"
                  size="icon"
                  onClick={() => setZoom((z) => Math.min(200, z + 25))}
                  aria-label="Zoom in"
                >
                  <ZoomIn className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>

            <div className="flex min-h-[420px] flex-1 items-center justify-center overflow-auto bg-stone-100/70 p-6">
              {activeInvoice.previewDataUrl ? (
                activeInvoice.mimeType === 'application/pdf' ? (
                  <iframe
                    src={activeInvoice.previewDataUrl}
                    title={activeInvoice.fileName}
                    className="h-[460px] w-full rounded border border-[#E5E7EB] bg-white"
                  />
                ) : (
                  <img
                    src={activeInvoice.previewDataUrl}
                    alt={activeInvoice.fileName}
                    style={{ width: `${zoom}%` }}
                    className="max-w-none rounded border border-[#E5E7EB] bg-white shadow-sm transition-transform"
                  />
                )
              ) : (
                <div
                  style={{ transform: `scale(${zoom / 100})`, transformOrigin: 'top center' }}
                  className="w-full max-w-md rounded-lg border border-[#E5E7EB] bg-white p-6 text-xs text-[#0F172A] shadow-xs transition-transform"
                >
                  <div className="flex items-start justify-between border-b border-[#E5E7EB] pb-4">
                    <div>
                      <div className="text-[10px] font-semibold tracking-wider text-slate-400">
                        SZÁMLA / BIZONYLAT ELŐNÉZET
                      </div>
                      <div className="mt-1 text-sm font-semibold">{activeInvoice.supplierName}</div>
                      <div className="mt-0.5 font-financial text-[11px] text-[#475569]">
                        Adószám: {activeInvoice.supplierTaxId}
                      </div>
                    </div>
                    <FileText className="h-5 w-5 text-slate-300" />
                  </div>

                  <div className="mt-4 grid grid-cols-2 gap-3 border-b border-[#E5E7EB] pb-4">
                    <div>
                      <div className="text-[10px] text-slate-400">Vevő</div>
                      <div className="font-medium">{company.name}</div>
                      <div className="font-financial text-[11px] text-[#475569]">{company.taxId}</div>
                    </div>
                    <div className="text-right">
                      <div className="text-[10px] text-slate-400">Sorszám</div>
                      <div className="font-financial font-semibold">
                        {activeInvoice.invoiceNumber}
                      </div>
                      <div className="mt-1 font-financial text-[11px] text-[#475569]">
                        Telj.: {activeInvoice.fulfillmentDate}
                      </div>
                    </div>
                  </div>

                  <div className="mt-4 space-y-2 font-financial">
                    <div className="flex justify-between">
                      <span className="font-sans text-[#475569]">
                        {activeInvoice.category} (Nettó)
                      </span>
                      <span>
                        {formatHufNumber(activeInvoice.netAmount)} {activeInvoice.currency}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="font-sans text-[#475569]">
                        ÁFA ({activeInvoice.vatRate}%)
                      </span>
                      <span>
                        {formatHufNumber(activeInvoice.vatAmount)} {activeInvoice.currency}
                      </span>
                    </div>
                    <div className="flex justify-between border-t border-[#E5E7EB] pt-2 text-sm font-semibold">
                      <span className="font-sans">Fizetendő Bruttó</span>
                      <span>
                        {formatHufNumber(activeInvoice.grossAmount)} {activeInvoice.currency}
                      </span>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </Surface>

          {/* Right Pane: Structured Zod-Validated Extraction & Audit Form */}
          <Surface className="p-6 lg:col-span-6">
            <div className="flex items-center justify-between border-b border-[#E5E7EB] pb-4">
              <div>
                <h2 className="text-base font-semibold text-[#0F172A]">
                  {lang === 'hu' ? 'Kinyert ÁFA & Könyvelési Adatok' : 'Extracted Invoice & ÁFA Data'}
                </h2>
                <div className="mt-1 flex items-center gap-2 text-xs">
                  {activeInvoice.status === 'confirmed' ? (
                    <span className="inline-flex items-center gap-1 font-medium text-[#059669]">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      {t.confirmed}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 font-medium text-[#D97706]">
                      <AlertTriangle className="h-3.5 w-3.5" />
                      {t.needsReview}
                    </span>
                  )}
                  {lowConfidenceFields.size > 0 && (
                    <>
                      <span aria-hidden="true" className="text-slate-300">
                        ·
                      </span>
                      <span className="text-[#D97706]">{t.lowConfidenceFlag}</span>
                    </>
                  )}
                </div>
              </div>
            </div>

            <div className="mt-4 space-y-4">
              {/* Supplier Name */}
              <div>
                <div className="mb-1 flex items-center justify-between text-xs">
                  <label className="font-medium text-[#0F172A]">{t.supplierName}</label>
                  <span
                    className={`font-financial text-[11px] ${
                      lowConfidenceFields.has('supplierName')
                        ? 'font-semibold text-[#D97706]'
                        : 'text-slate-400'
                    }`}
                  >
                    AI {activeInvoice.confidences.supplierName}%
                  </span>
                </div>
                <Input
                  value={activeInvoice.supplierName}
                  onChange={(e) =>
                    onUpdateInvoice(activeInvoice.id, { supplierName: e.target.value })
                  }
                  className={fieldHighlightClass('supplierName')}
                />
              </div>

              {/* Tax ID & Invoice Number */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <div className="mb-1 flex items-center justify-between text-xs">
                    <label className="font-medium text-[#0F172A]">{t.supplierTaxId}</label>
                    <span
                      className={`font-financial text-[11px] ${
                        !taxIdValid || lowConfidenceFields.has('supplierTaxId')
                          ? 'font-semibold text-[#D97706]'
                          : 'text-slate-400'
                      }`}
                    >
                      AI {activeInvoice.confidences.supplierTaxId}%
                    </span>
                  </div>
                  <Input
                    value={activeInvoice.supplierTaxId}
                    onChange={(e) =>
                      onUpdateInvoice(activeInvoice.id, { supplierTaxId: e.target.value })
                    }
                    className={`font-financial ${fieldHighlightClass('supplierTaxId', !taxIdValid)}`}
                  />
                  {!taxIdValid && (
                    <p className="mt-1 text-[11px] text-[#D97706]">
                      {lang === 'hu'
                        ? 'Adószám formátum: XXXXXXXX-X-XX'
                        : 'Expected format: XXXXXXXX-X-XX'}
                    </p>
                  )}
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between text-xs">
                    <label className="font-medium text-[#0F172A]">{t.invoiceNumber}</label>
                    <span
                      className={`font-financial text-[11px] ${
                        lowConfidenceFields.has('invoiceNumber')
                          ? 'font-semibold text-[#D97706]'
                          : 'text-slate-400'
                      }`}
                    >
                      AI {activeInvoice.confidences.invoiceNumber}%
                    </span>
                  </div>
                  <Input
                    value={activeInvoice.invoiceNumber}
                    onChange={(e) =>
                      onUpdateInvoice(activeInvoice.id, { invoiceNumber: e.target.value })
                    }
                    className={`font-financial ${fieldHighlightClass('invoiceNumber')}`}
                  />
                </div>
              </div>

              {/* Dates */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <div className="mb-1 flex items-center justify-between text-xs">
                    <label className="font-medium text-[#0F172A]">{t.issueDate}</label>
                    <span className="font-financial text-[11px] text-slate-400">
                      AI {activeInvoice.confidences.issueDate}%
                    </span>
                  </div>
                  <Input
                    type="date"
                    value={activeInvoice.issueDate}
                    onChange={(e) =>
                      onUpdateInvoice(activeInvoice.id, { issueDate: e.target.value })
                    }
                    className={`font-financial ${fieldHighlightClass('issueDate')}`}
                  />
                </div>
                <div>
                  <div className="mb-1 flex items-center justify-between text-xs">
                    <label className="font-medium text-[#0F172A]">{t.fulfillmentDate}</label>
                    <span
                      className={`font-financial text-[11px] ${
                        lowConfidenceFields.has('fulfillmentDate')
                          ? 'font-semibold text-[#D97706]'
                          : 'text-slate-400'
                      }`}
                    >
                      AI {activeInvoice.confidences.fulfillmentDate}%
                    </span>
                  </div>
                  <Input
                    type="date"
                    value={activeInvoice.fulfillmentDate}
                    onChange={(e) =>
                      onUpdateInvoice(activeInvoice.id, { fulfillmentDate: e.target.value })
                    }
                    className={`font-financial ${fieldHighlightClass('fulfillmentDate')}`}
                  />
                </div>
              </div>

              {/* Currency, VAT Rate & Category */}
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#0F172A]">
                    {t.currency}
                  </label>
                  <Select
                    value={activeInvoice.currency}
                    onChange={(e) =>
                      onUpdateInvoice(activeInvoice.id, {
                        currency: e.target.value as 'HUF' | 'EUR',
                      })
                    }
                  >
                    <option value="HUF">HUF</option>
                    <option value="EUR">EUR</option>
                  </Select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#0F172A]">
                    {t.vatRate}
                  </label>
                  <Select
                    value={activeInvoice.vatRate}
                    onChange={(e) =>
                      onUpdateInvoice(activeInvoice.id, {
                        vatRate: Number(e.target.value) as VatRate,
                      })
                    }
                    className="font-financial"
                  >
                    {VAT_RATES.map((rate) => (
                      <option key={rate} value={rate}>
                        {rate}%
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#0F172A]">
                    {t.category}
                  </label>
                  <Select
                    value={activeInvoice.category}
                    onChange={(e) =>
                      onUpdateInvoice(activeInvoice.id, {
                        category: e.target.value as InvoiceCategory,
                      })
                    }
                  >
                    {INVOICE_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>

              {/* Net / VAT / Gross Amounts */}
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#0F172A]">
                    {t.netAmount}
                  </label>
                  <Input
                    type="number"
                    step="any"
                    value={activeInvoice.netAmount}
                    onChange={(e) =>
                      onUpdateInvoice(activeInvoice.id, {
                        netAmount: parseFloat(e.target.value) || 0,
                      })
                    }
                    className={`font-financial ${fieldHighlightClass(
                      'netAmount',
                      Boolean(vatCheck && !vatCheck.isBalanced),
                    )}`}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#0F172A]">
                    {t.vatAmount}
                  </label>
                  <Input
                    type="number"
                    step="any"
                    value={activeInvoice.vatAmount}
                    onChange={(e) =>
                      onUpdateInvoice(activeInvoice.id, {
                        vatAmount: parseFloat(e.target.value) || 0,
                      })
                    }
                    className={`font-financial ${fieldHighlightClass(
                      'vatAmount',
                      Boolean(vatCheck && !vatCheck.isBalanced),
                    )}`}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#0F172A]">
                    {t.grossAmount}
                  </label>
                  <Input
                    type="number"
                    step="any"
                    value={activeInvoice.grossAmount}
                    onChange={(e) =>
                      onUpdateInvoice(activeInvoice.id, {
                        grossAmount: parseFloat(e.target.value) || 0,
                      })
                    }
                    className={`font-financial font-semibold ${fieldHighlightClass(
                      'grossAmount',
                      Boolean(vatCheck && !vatCheck.isBalanced),
                    )}`}
                  />
                </div>
              </div>

              {/* VAT Math Cross-Check Status */}
              {vatCheck && (
                <div
                  className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3.5 py-2.5 text-xs ${
                    vatCheck.isBalanced
                      ? 'border-emerald-200 bg-emerald-50/70 text-[#059669]'
                      : 'border-amber-300 bg-amber-50 text-[#B45309]'
                  }`}
                >
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    {vatCheck.isBalanced ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0" />
                    ) : (
                      <AlertTriangle className="h-4 w-4 shrink-0" />
                    )}
                    {vatCheck.isBalanced
                      ? t.vatBalanced
                      : `${t.vatMismatch} (várt ÁFA: ${formatHufNumber(vatCheck.expectedVat)} ${activeInvoice.currency})`}
                  </span>
                  {!vatCheck.isBalanced && (
                    <button
                      type="button"
                      onClick={handleRecalculateVat}
                      className="inline-flex items-center gap-1 font-medium text-[#0F766E] hover:underline cursor-pointer"
                    >
                      <Calculator className="h-3.5 w-3.5" />
                      {lang === 'hu' ? 'Újraszámolás' : 'Recalculate'}
                    </button>
                  )}
                </div>
              )}

              <div className="flex justify-end pt-2">
                <Button variant="emerald" onClick={handleConfirmInvoice}>
                  <CheckCircle2 className="h-4 w-4" />
                  {t.confirmInvoice}
                </Button>
              </div>
            </div>
          </Surface>
        </div>
      )}

      {/* Processed Invoices Ledger */}
      <Surface className="overflow-hidden">
        <div className="border-b border-[#E5E7EB] bg-[#FAFAF9] px-5 py-3 text-xs font-semibold text-[#0F172A]">
          {lang === 'hu'
            ? `Feldolgozott számlák (${company.name} — ${filteredInvoices.length} / ${companyInvoices.length} db)`
            : `Processed invoices (${company.name} — ${filteredInvoices.length} / ${companyInvoices.length})`}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-[#E5E7EB] bg-white text-xs font-medium text-[#475569]">
                <th className="px-5 py-3">{t.supplierName}</th>
                <th className="px-4 py-3">{t.invoiceNumber}</th>
                <th className="px-4 py-3">{t.category}</th>
                <th className="px-4 py-3 text-right">{t.netAmount}</th>
                <th className="px-4 py-3 text-right">{t.vatAmount}</th>
                <th className="px-4 py-3 text-right">{t.grossAmount}</th>
                <th className="px-5 py-3 text-right">{lang === 'hu' ? 'Állapot' : 'Status'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB]">
              {filteredInvoices.map((inv) => {
                const isSel = activeInvoice?.id === inv.id;
                const rowVat = verifyInvoiceVatMath(
                  inv.netAmount,
                  inv.vatRate,
                  inv.vatAmount,
                  inv.grossAmount,
                );
                return (
                  <tr
                    key={inv.id}
                    onClick={() => setSelectedId(inv.id)}
                    className={`cursor-pointer transition-colors hover:bg-stone-50 ${
                      !rowVat.isBalanced
                        ? 'bg-amber-50/45'
                        : isSel
                          ? 'bg-teal-50/40'
                          : 'bg-white'
                    }`}
                  >
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-1.5 font-medium text-[#0F172A]">
                        {!rowVat.isBalanced && (
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[#D97706]" />
                        )}
                        <span>{inv.supplierName}</span>
                      </div>
                      <div className="font-financial text-[11px] text-[#475569]">
                        {inv.supplierTaxId} · {inv.fulfillmentDate}
                      </div>
                    </td>
                    <td className="px-4 py-3 font-financial text-xs text-[#0F172A]">
                      {inv.invoiceNumber}
                    </td>
                    <td className="px-4 py-3 text-xs text-[#475569]">{inv.category}</td>
                    <td className="px-4 py-3 text-right font-financial text-xs text-[#0F172A]">
                      {formatHufNumber(inv.netAmount)} {inv.currency}
                    </td>
                    <td
                      className={`px-4 py-3 text-right font-financial text-xs ${
                        !rowVat.isBalanced ? 'font-semibold text-[#D97706]' : 'text-[#475569]'
                      }`}
                    >
                      {formatHufNumber(inv.vatAmount)} ({inv.vatRate}%)
                    </td>
                    <td className="px-4 py-3 text-right font-financial text-xs font-semibold text-[#0F172A]">
                      {formatHufNumber(inv.grossAmount)} {inv.currency}
                    </td>
                    <td className="px-5 py-3 text-right text-xs">
                      {!rowVat.isBalanced ? (
                        <span className="font-medium text-[#D97706]">
                          {lang === 'hu' ? 'ÁFA eltérés' : 'VAT mismatch'}
                        </span>
                      ) : inv.status === 'confirmed' ? (
                        <span className="font-medium text-[#059669]">{t.confirmed}</span>
                      ) : (
                        <span className="font-medium text-[#D97706]">{t.needsReview}</span>
                      )}
                    </td>
                  </tr>
                );
              })}
              {filteredInvoices.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-5 py-10 text-center text-sm text-[#475569]">
                    {lang === 'hu'
                      ? 'Nincs a kiválasztott ÁFA-szűrőnek megfelelő számla.'
                      : 'No invoices match the selected VAT rate filter.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Surface>
    </div>
  );
}

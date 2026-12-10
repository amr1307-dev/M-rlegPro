import { z } from 'zod';

export type Language = 'hu' | 'en';

export type CompanyLegalForm = 'Kft' | 'Bt' | 'Zrt' | 'EV';
export type CompanyMonthlyStatus = 'docs_received' | 'payroll_ready' | 'nav_deadline';
export type SzjaExemptionType = 'none' | 'under25' | 'mother4';

export const HUNGARIAN_TAX_ID_REGEX = /^\d{8}-\d-\d{2}$/;

export interface CompanyRecord {
  id: string;
  name: string;
  legalForm: CompanyLegalForm;
  taxId: string;
  sector: string;
  monthlyStatus: CompanyMonthlyStatus;
  missingDocs: string[];
  navDeadline: string;
  contactName: string;
  employeeCount: number;
}

export interface PayrollRunConfig {
  id: string;
  companyId: string;
  period: string; // e.g. '2026-11'
  periodLabelHu: string; // '2026. november'
  periodLabelEn: string; // 'November 2026'
  workingDays: number;
  eurHufRate: number;
  rateSource: string;
  rateDate: string;
  rateLocked: boolean;
  dailyEurRate: number; // default 85 EUR
  domesticHufRate: number; // default 9000 HUF
  fuelCapHuf: number; // default 100000 HUF
  payoutDate: string; // '2026-12-02'
  cashRounding5Huf: boolean; // Hungarian 5 Ft cash payout rounding
  status: 'draft' | 'verified' | 'exported';
}

export interface EmployeePayrollInput {
  id: string;
  employeeId: string;
  name: string;
  taxId: string; // 10-digit adóazonosító jel
  role: string;
  employmentType: string; // '1 főfoglalkozású'
  isDriver: boolean;
  foreignDays: number;
  domesticDays: number;
  leaveDaysText: string; // e.g. '20, 27'
  unpaidAbsenceDays: number;
  paidLeaveDays: number;
  workedDays: number;
  workedHours: number;
  workedTimeWageHuf: number;
  wageSupplementHuf: number;
  paidLeaveWageHuf: number;
  fuelSavingsHuf: number;
  salaryAdvanceHuf: number;
  szjaExemption: SzjaExemptionType;
  familyTaxAllowanceHuf: number; // monthly SZJA base reduction in HUF
  notes: string;
}

export interface AuditStep {
  code: string;
  labelHu: string;
  labelEn: string;
  formula: string;
  amountHuf: number;
  category: 'allowance' | 'wage' | 'deduction' | 'net' | 'employer';
}

export interface PayrollCalculationResult {
  foreignPerDiemEur: number;
  foreignPerDiemHuf: number;
  domesticPerDiemHuf: number;
  fuelSavingsHuf: number;
  fuelSavingsOverCap: boolean;
  fuelSavingsExcessHuf: number;
  totalTaxFreeAllowancesHuf: number;

  workedTimeWageHuf: number;
  wageSupplementHuf: number;
  paidLeaveWageHuf: number;
  grossTaxableWageHuf: number;

  szjaBaseHuf: number;
  szjaHuf: number;
  tbContributionHuf: number;
  totalDeductionsHuf: number;

  netTaxableWageHuf: number;
  exactNetBeforeRoundingHuf: number;
  cashRoundingAdjustmentHuf: number;
  salaryAdvanceHuf: number;
  netPayableHuf: number;

  employerSzochoHuf: number;
  totalEmployerCostHuf: number;

  auditStrings: {
    foreignPerDiem: string;
    domesticPerDiem: string;
    fuelSavings: string;
    taxFreeTotal: string;
    grossWage: string;
    szja: string;
    tbContribution: string;
    netPayable: string;
    szocho: string;
  };
  auditSteps: AuditStep[];
}

export interface PayrollEntryWithCalc {
  input: EmployeePayrollInput;
  calc: PayrollCalculationResult;
}

export const INVOICE_CATEGORIES = [
  'Üzemanyag',
  'Útdíj',
  'Szerviz',
  'Irodaszer',
  'Egyéb',
] as const;

export type InvoiceCategory = (typeof INVOICE_CATEGORIES)[number];

export const VAT_RATES = [27, 18, 5, 0] as const;
export type VatRate = (typeof VAT_RATES)[number];

export const InvoiceFieldConfidencesSchema = z.object({
  supplierName: z.number().min(0).max(100),
  supplierTaxId: z.number().min(0).max(100),
  invoiceNumber: z.number().min(0).max(100),
  issueDate: z.number().min(0).max(100),
  fulfillmentDate: z.number().min(0).max(100),
  netAmount: z.number().min(0).max(100),
  vatRate: z.number().min(0).max(100),
  vatAmount: z.number().min(0).max(100),
  grossAmount: z.number().min(0).max(100),
  category: z.number().min(0).max(100),
});

export const ExtractedInvoiceSchema = z.object({
  supplierName: z.string().min(1, 'Supplier name is required'),
  supplierTaxId: z
    .string()
    .regex(HUNGARIAN_TAX_ID_REGEX, 'Adószám must match XXXXXXXX-X-XX'),
  invoiceNumber: z.string().min(1, 'Invoice number is required'),
  issueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD format'),
  fulfillmentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD format'),
  currency: z.enum(['HUF', 'EUR']),
  netAmount: z.number().nonnegative(),
  vatRate: z.union([z.literal(27), z.literal(18), z.literal(5), z.literal(0)]),
  vatAmount: z.number().nonnegative(),
  grossAmount: z.number().nonnegative(),
  category: z.enum(INVOICE_CATEGORIES),
  confidences: InvoiceFieldConfidencesSchema,
});

export type ExtractedInvoiceData = z.infer<typeof ExtractedInvoiceSchema>;

export interface ProcessedInvoiceRecord extends ExtractedInvoiceData {
  id: string;
  companyId: string;
  fileName: string;
  previewDataUrl?: string;
  mimeType?: string;
  status: 'needs_review' | 'confirmed';
  createdAt: string;
}

export interface VatRateGroupSummary {
  vatRate: VatRate;
  count: number;
  netTotalHuf: number;
  vatTotalHuf: number;
  grossTotalHuf: number;
  discrepancyCount: number;
  reviewCount: number;
}

export interface ClientFinancialMetrics {
  employeeCount: number;
  driverCount: number;
  totalGrossWageHuf: number;
  totalTaxFreeAllowancesHuf: number;
  totalSzjaHuf: number;
  totalTbHuf: number;
  totalSzochoHuf: number;
  totalNavTransferHuf: number;
  totalNetPayableHuf: number;
  totalEmployerCostHuf: number;
  invoiceCount: number;
  invoiceNetTotalHuf: number;
  invoiceDeductibleVatHuf: number;
  invoiceGrossTotalHuf: number;
  invoiceDiscrepancyCount: number;
  vatGroups: VatRateGroupSummary[];
}

export interface GeneratedClientReport {
  huSubject: string;
  huBody: string;
  enSubject: string;
  enBody: string;
  actionChecklistHu: string[];
  actionChecklistEn: string[];
  generatedAt: string;
}

export interface WorkspaceState {
  companies: CompanyRecord[];
  activeCompanyId: string;
  activePeriodByCompany: Record<string, string>;
  payrollRunsByKey: Record<string, PayrollRunConfig>;
  entriesByKey: Record<string, EmployeePayrollInput[]>;
  invoices: ProcessedInvoiceRecord[];
}

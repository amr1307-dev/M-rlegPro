import Decimal from 'decimal.js';
import type {
  AuditStep,
  EmployeePayrollInput,
  PayrollCalculationResult,
  PayrollRunConfig,
} from '../types/accounting.ts';

// Configure high-precision decimal arithmetic with Hungarian HALF_UP rounding
Decimal.set({
  precision: 20,
  rounding: Decimal.ROUND_HALF_UP,
});

export const HUNGARIAN_2026_RATES = {
  SZJA_RATE: new Decimal('0.15'), // 15% Személyi jövedelemadó
  TB_RATE: new Decimal('0.185'), // 18.5% Társadalombiztosítási járulék
  SZOCHO_RATE: new Decimal('0.13'), // 13% Szociális hozzájárulási adó
  UNDER_25_MONTHLY_CAP_HUF: new Decimal('656785'), // 2026 Under-25 monthly SZJA-exempt cap
  DEFAULT_DAILY_EUR_PER_DIEM: new Decimal('85'),
  DEFAULT_DOMESTIC_HUF_PER_DIEM: new Decimal('9000'),
  DEFAULT_FUEL_SAVINGS_CAP_HUF: new Decimal('100000'),
} as const;

export function roundHuf(value: Decimal): number {
  return value.toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();
}

/**
 * Hungarian 5-HUF cash rounding (2008. évi III. törvény):
 * Ends in 1,2 -> 0; 3,4,6,7 -> 5; 8,9 -> next 10.
 */
export function roundToNearest5Huf(amount: number): { rounded: number; adjustment: number } {
  const dec = new Decimal(amount);
  const rounded = dec.div(5).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).mul(5).toNumber();
  return {
    rounded,
    adjustment: rounded - amount,
  };
}

export function formatHufNumber(value: number): string {
  return new Intl.NumberFormat('en-US', {
    maximumFractionDigits: 0,
  }).format(value);
}

export function formatDecimalRate(value: number, decimals = 2): string {
  return new Decimal(value).toFixed(decimals);
}

/**
 * Pure, deterministic 2026 Hungarian International Transport Payroll Engine.
 * Uses decimal.js exclusively for all monetary multiplications and rounding.
 */
export function calculateEmployeePayroll(
  input: EmployeePayrollInput,
  config: Pick<
    PayrollRunConfig,
    'eurHufRate' | 'dailyEurRate' | 'domesticHufRate' | 'fuelCapHuf' | 'cashRounding5Huf'
  >,
): PayrollCalculationResult {
  const eurRate = new Decimal(Math.max(0, config.eurHufRate));
  const dailyEur = new Decimal(Math.max(0, config.dailyEurRate));
  const domesticRate = new Decimal(Math.max(0, config.domesticHufRate));
  const fuelCap = new Decimal(Math.max(0, config.fuelCapHuf));

  // A. International Transport Driver Allowances (Tax-Free / Adómentes juttatások)
  const foreignDays = new Decimal(input.isDriver ? Math.max(0, Math.trunc(input.foreignDays)) : 0);
  const domesticDays = new Decimal(input.isDriver ? Math.max(0, Math.trunc(input.domesticDays)) : 0);
  const fuelSavingsDec = new Decimal(input.isDriver ? Math.max(0, Math.round(input.fuelSavingsHuf)) : 0);

  const foreignPerDiemEurDec = foreignDays.mul(dailyEur);
  const foreignPerDiemHuf = roundHuf(foreignPerDiemEurDec.mul(eurRate));
  const domesticPerDiemHuf = roundHuf(domesticDays.mul(domesticRate));
  const fuelSavingsHuf = fuelSavingsDec.toNumber();
  const fuelSavingsOverCap = fuelSavingsDec.gt(fuelCap);
  const fuelSavingsExcessHuf = fuelSavingsOverCap ? fuelSavingsDec.minus(fuelCap).toNumber() : 0;

  const totalTaxFreeAllowancesHuf = new Decimal(foreignPerDiemHuf)
    .plus(domesticPerDiemHuf)
    .plus(fuelSavingsHuf)
    .toNumber();

  // B. Taxable Base & Statutory Deductions (2026 Hungarian Rules)
  const workedTimeWageHuf = Math.max(0, Math.round(input.workedTimeWageHuf));
  const wageSupplementHuf = Math.max(0, Math.round(input.wageSupplementHuf));
  const paidLeaveWageHuf = Math.max(0, Math.round(input.paidLeaveWageHuf));

  const grossTaxableWageDec = new Decimal(workedTimeWageHuf)
    .plus(wageSupplementHuf)
    .plus(paidLeaveWageHuf);
  const grossTaxableWageHuf = grossTaxableWageDec.toNumber();

  // Apply statutory SZJA exemptions (Under-25, Mothers of 4+, Family Tax Allowance)
  let szjaBaseDec = grossTaxableWageDec;
  let szjaExemptionNote = '';

  if (input.szjaExemption === 'mother4') {
    szjaBaseDec = new Decimal(0);
    szjaExemptionNote = ' (4+ gyerm. anyák kedvezménye: 0%)';
  } else if (input.szjaExemption === 'under25') {
    szjaBaseDec = Decimal.max(
      0,
      grossTaxableWageDec.minus(HUNGARIAN_2026_RATES.UNDER_25_MONTHLY_CAP_HUF),
    );
    szjaExemptionNote = ` (25 év alatti kedvezmény max. ${formatHufNumber(
      HUNGARIAN_2026_RATES.UNDER_25_MONTHLY_CAP_HUF.toNumber(),
    )} Ft alapig)`;
  }

  const familyAllowanceDec = new Decimal(Math.max(0, Math.round(input.familyTaxAllowanceHuf)));
  if (familyAllowanceDec.gt(0) && szjaBaseDec.gt(0)) {
    szjaBaseDec = Decimal.max(0, szjaBaseDec.minus(familyAllowanceDec));
    szjaExemptionNote += ` (-${formatHufNumber(familyAllowanceDec.toNumber())} Ft családi kedv. alap)`;
  }

  const szjaBaseHuf = szjaBaseDec.toNumber();
  const szjaHuf = roundHuf(szjaBaseDec.mul(HUNGARIAN_2026_RATES.SZJA_RATE));
  const tbContributionHuf = roundHuf(grossTaxableWageDec.mul(HUNGARIAN_2026_RATES.TB_RATE));
  const totalDeductionsHuf = new Decimal(szjaHuf).plus(tbContributionHuf).toNumber();

  // C. Net Payable Salary (Kifizetendő nettó bér)
  const netTaxableWageHuf = grossTaxableWageDec.minus(szjaHuf).minus(tbContributionHuf).toNumber();
  const salaryAdvanceHuf = Math.max(0, Math.round(input.salaryAdvanceHuf));

  const exactNetBeforeRoundingHuf = new Decimal(netTaxableWageHuf)
    .plus(totalTaxFreeAllowancesHuf)
    .minus(salaryAdvanceHuf)
    .toNumber();

  const { rounded: roundedNet, adjustment: cashRoundingAdjustmentHuf } = config.cashRounding5Huf
    ? roundToNearest5Huf(exactNetBeforeRoundingHuf)
    : { rounded: exactNetBeforeRoundingHuf, adjustment: 0 };

  const netPayableHuf = Math.max(0, roundedNet);

  // D. Employer Social Contribution Tax (Szocho adó - 13%)
  const employerSzochoHuf = roundHuf(grossTaxableWageDec.mul(HUNGARIAN_2026_RATES.SZOCHO_RATE));
  const totalEmployerCostHuf = new Decimal(grossTaxableWageHuf)
    .plus(totalTaxFreeAllowancesHuf)
    .plus(employerSzochoHuf)
    .toNumber();

  // Audit Formulas (100% transparent math strings)
  const foreignPerDiemStr = `${foreignDays.toNumber()} nap × ${formatDecimalRate(
    dailyEur.toNumber(),
    dailyEur.isInteger() ? 0 : 2,
  )} EUR × ${formatDecimalRate(eurRate.toNumber(), 2)} HUF = ${formatHufNumber(
    foreignPerDiemHuf,
  )} HUF`;

  const domesticPerDiemStr = `${domesticDays.toNumber()} nap × ${formatHufNumber(
    domesticRate.toNumber(),
  )} HUF = ${formatHufNumber(domesticPerDiemHuf)} HUF`;

  const fuelSavingsStr = fuelSavingsOverCap
    ? `${formatHufNumber(fuelSavingsHuf)} HUF (keret: ${formatHufNumber(
        fuelCap.toNumber(),
      )} HUF, túllépés: +${formatHufNumber(fuelSavingsExcessHuf)} HUF)`
    : `${formatHufNumber(fuelSavingsHuf)} HUF (adómentes keret ≤ ${formatHufNumber(
        fuelCap.toNumber(),
      )} HUF)`;

  const taxFreeTotalStr = `${formatHufNumber(foreignPerDiemHuf)} + ${formatHufNumber(
    domesticPerDiemHuf,
  )} + ${formatHufNumber(fuelSavingsHuf)} = ${formatHufNumber(totalTaxFreeAllowancesHuf)} HUF`;

  const grossWageStr = `${formatHufNumber(workedTimeWageHuf)} + ${formatHufNumber(
    wageSupplementHuf,
  )} + ${formatHufNumber(paidLeaveWageHuf)} = ${formatHufNumber(grossTaxableWageHuf)} HUF`;

  const szjaStr = `${formatHufNumber(szjaBaseHuf)} HUF × 15%${szjaExemptionNote} = ${formatHufNumber(
    szjaHuf,
  )} HUF`;

  const tbStr = `${formatHufNumber(grossTaxableWageHuf)} HUF × 18.5% = ${formatHufNumber(
    tbContributionHuf,
  )} HUF`;

  const roundingNote =
    cashRoundingAdjustmentHuf !== 0
      ? ` ${cashRoundingAdjustmentHuf > 0 ? '+' : ''}${cashRoundingAdjustmentHuf} HUF (5 Ft kerekítés)`
      : '';

  const advanceNote =
    salaryAdvanceHuf > 0 ? ` - ${formatHufNumber(salaryAdvanceHuf)} (előleg)` : '';

  const netPayableStr = `(${formatHufNumber(grossTaxableWageHuf)} - ${formatHufNumber(
    szjaHuf,
  )} - ${formatHufNumber(tbContributionHuf)}) + ${formatHufNumber(
    totalTaxFreeAllowancesHuf,
  )}${advanceNote}${roundingNote} = ${formatHufNumber(netPayableHuf)} HUF`;

  const szochoStr = `${formatHufNumber(grossTaxableWageHuf)} HUF × 13% = ${formatHufNumber(
    employerSzochoHuf,
  )} HUF`;

  const auditSteps: AuditStep[] = [
    {
      code: 'FOREIGN_DIEM',
      labelHu: 'Külföldi napidíj (adómentes)',
      labelEn: 'International Per Diem (Tax-Free)',
      formula: foreignPerDiemStr,
      amountHuf: foreignPerDiemHuf,
      category: 'allowance',
    },
    {
      code: 'DOMESTIC_DIEM',
      labelHu: 'Belföldi napidíj (adómentes)',
      labelEn: 'Domestic Per Diem (Tax-Free)',
      formula: domesticPerDiemStr,
      amountHuf: domesticPerDiemHuf,
      category: 'allowance',
    },
    {
      code: 'FUEL_SAVINGS',
      labelHu: 'Üzemanyag megtakarítás',
      labelEn: 'Fuel Savings Allowance',
      formula: fuelSavingsStr,
      amountHuf: fuelSavingsHuf,
      category: 'allowance',
    },
    {
      code: 'ALLOWANCES_TOTAL',
      labelHu: 'Egyéb juttatások összesen',
      labelEn: 'Total Tax-Free Allowances',
      formula: taxFreeTotalStr,
      amountHuf: totalTaxFreeAllowancesHuf,
      category: 'allowance',
    },
    {
      code: 'GROSS_WAGE',
      labelHu: 'Munkabér összesen (adóköteles alap)',
      labelEn: 'Gross Taxable Wage',
      formula: grossWageStr,
      amountHuf: grossTaxableWageHuf,
      category: 'wage',
    },
    {
      code: 'SZJA',
      labelHu: 'SZJA (15%)',
      labelEn: 'Personal Income Tax (SZJA 15%)',
      formula: szjaStr,
      amountHuf: szjaHuf,
      category: 'deduction',
    },
    {
      code: 'TB',
      labelHu: 'Társadalombiztosítási járulék (18,5%)',
      labelEn: 'Social Security Contribution (TB 18.5%)',
      formula: tbStr,
      amountHuf: tbContributionHuf,
      category: 'deduction',
    },
    {
      code: 'NET_PAYABLE',
      labelHu: 'Kifizetendő nettó bér',
      labelEn: 'Net Payable Salary',
      formula: netPayableStr,
      amountHuf: netPayableHuf,
      category: 'net',
    },
    {
      code: 'SZOCHO',
      labelHu: 'Munkáltatói Szocho adó (13%)',
      labelEn: 'Employer Social Tax (Szocho 13%)',
      formula: szochoStr,
      amountHuf: employerSzochoHuf,
      category: 'employer',
    },
  ];

  return {
    foreignPerDiemEur: foreignPerDiemEurDec.toNumber(),
    foreignPerDiemHuf,
    domesticPerDiemHuf,
    fuelSavingsHuf,
    fuelSavingsOverCap,
    fuelSavingsExcessHuf,
    totalTaxFreeAllowancesHuf,
    workedTimeWageHuf,
    wageSupplementHuf,
    paidLeaveWageHuf,
    grossTaxableWageHuf,
    szjaBaseHuf,
    szjaHuf,
    tbContributionHuf,
    totalDeductionsHuf,
    netTaxableWageHuf,
    exactNetBeforeRoundingHuf,
    cashRoundingAdjustmentHuf,
    salaryAdvanceHuf,
    netPayableHuf,
    employerSzochoHuf,
    totalEmployerCostHuf,
    auditStrings: {
      foreignPerDiem: foreignPerDiemStr,
      domesticPerDiem: domesticPerDiemStr,
      fuelSavings: fuelSavingsStr,
      taxFreeTotal: taxFreeTotalStr,
      grossWage: grossWageStr,
      szja: szjaStr,
      tbContribution: tbStr,
      netPayable: netPayableStr,
      szocho: szochoStr,
    },
    auditSteps,
  };
}

/**
 * Verifies VAT equation (Net + VAT === Gross) using decimal.js without floating-point drift.
 */
export function verifyInvoiceVatMath(
  netAmount: number,
  vatRate: number,
  vatAmount: number,
  grossAmount: number,
): {
  isBalanced: boolean;
  expectedVat: number;
  expectedGross: number;
  diffGross: number;
  diffVat: number;
} {
  const net = new Decimal(netAmount || 0);
  const rate = new Decimal(vatRate || 0).div(100);
  const vat = new Decimal(vatAmount || 0);
  const gross = new Decimal(grossAmount || 0);

  const expectedVat = net.mul(rate).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  const sumGross = net.plus(vat);
  const diffGross = gross.minus(sumGross).abs();
  const diffVat = vat.minus(expectedVat).abs();

  // Allow up to 1 HUF / 0.02 EUR statutory rounding tolerance on VAT line
  const isBalanced = diffGross.lte(new Decimal('1')) && diffVat.lte(new Decimal('2'));

  return {
    isBalanced,
    expectedVat: expectedVat.toNumber(),
    expectedGross: sumGross.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber(),
    diffGross: diffGross.toNumber(),
    diffVat: diffVat.toNumber(),
  };
}

const HU_MONTH_NAMES = [
  'január',
  'február',
  'március',
  'április',
  'május',
  'június',
  'július',
  'augusztus',
  'szeptember',
  'október',
  'november',
  'december',
] as const;

const EN_MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

// Standard Hungarian statutory working days lookup for 2026–2027 (excluding HU national holidays)
const HU_WORKING_DAYS: Record<string, number> = {
  '2026-09': 22,
  '2026-10': 21,
  '2026-11': 21,
  '2026-12': 22,
  '2027-01': 20,
  '2027-02': 20,
  '2027-03': 22,
  '2027-04': 21,
  '2027-05': 20,
  '2027-06': 22,
};

export function makePeriodKey(companyId: string, period: string): string {
  return `${companyId}::${period}`;
}

export function getPeriodLabels(period: string): {
  labelHu: string;
  labelEn: string;
  workingDays: number;
  defaultPayoutDate: string;
} {
  const [yearStr, monthStr] = period.split('-');
  const year = Number(yearStr) || 2026;
  const monthIdx = Math.max(0, Math.min(11, (Number(monthStr) || 11) - 1));

  // Payout date: 2nd of the following month
  const nextMonthDate = new Date(Date.UTC(year, monthIdx + 1, 2));
  const nextYear = nextMonthDate.getUTCFullYear();
  const nextMonth = String(nextMonthDate.getUTCMonth() + 1).padStart(2, '0');

  return {
    labelHu: `${year}. ${HU_MONTH_NAMES[monthIdx]}`,
    labelEn: `${EN_MONTH_NAMES[monthIdx]} ${year}`,
    workingDays: HU_WORKING_DAYS[period] ?? 21,
    defaultPayoutDate: `${nextYear}-${nextMonth}-02`,
  };
}

export function getNextPeriod(period: string): string {
  const [yearStr, monthStr] = period.split('-');
  const year = Number(yearStr) || 2026;
  const month = Number(monthStr) || 11;
  if (month >= 12) {
    return `${year + 1}-01`;
  }
  return `${year}-${String(month + 1).padStart(2, '0')}`;
}

/**
 * One-Click Month Cloning ("Előző hónap másolása"):
 * Duplicates employee roster, fixed base wages, tax exemptions, and recurring
 * company settings while resetting variable monthly inputs (foreign/domestic days,
 * leave days, unpaid absences, fuel savings, salary advances).
 */
export function clonePreviousMonthPayroll(
  sourceRun: PayrollRunConfig,
  sourceEntries: EmployeePayrollInput[],
  targetPeriod: string,
): { run: PayrollRunConfig; entries: EmployeePayrollInput[] } {
  const meta = getPeriodLabels(targetPeriod);

  const clonedRun: PayrollRunConfig = {
    ...sourceRun,
    id: `run-${sourceRun.companyId}-${targetPeriod}`,
    period: targetPeriod,
    periodLabelHu: meta.labelHu,
    periodLabelEn: meta.labelEn,
    workingDays: meta.workingDays,
    payoutDate: meta.defaultPayoutDate,
    rateLocked: false,
    status: 'draft',
  };

  const clonedEntries: EmployeePayrollInput[] = sourceEntries.map((emp, index) => ({
    ...emp,
    id: `entry-${sourceRun.companyId}-${targetPeriod}-${index + 1}`,
    // Reset variable monthly inputs so the accountant only reviews/adjusts changes
    foreignDays: 0,
    domesticDays: 0,
    leaveDaysText: '',
    unpaidAbsenceDays: 0,
    paidLeaveDays: 0,
    workedDays: meta.workingDays,
    workedHours: meta.workingDays * 8,
    // Keep fixed base wage & supplement, reset variable paid-leave wage, fuel savings, and advance
    paidLeaveWageHuf: 0,
    fuelSavingsHuf: 0,
    salaryAdvanceHuf: 0,
    notes: '',
  }));

  return { run: clonedRun, entries: clonedEntries };
}

/**
 * Groups company invoices by Hungarian statutory VAT rates (27%, 18%, 5%, 0%)
 * using decimal.js and counts math discrepancies or low-confidence reviews.
 */
export function groupInvoicesByVatRate(
  invoices: import('../types/accounting.ts').ProcessedInvoiceRecord[],
  eurHufRate = 370.25,
): import('../types/accounting.ts').VatRateGroupSummary[] {
  const rates: Array<import('../types/accounting.ts').VatRate> = [27, 18, 5, 0];
  const eurRateDec = new Decimal(eurHufRate || 370.25);

  return rates.map((rate) => {
    const matching = invoices.filter((inv) => inv.vatRate === rate);
    let netSum = new Decimal(0);
    let vatSum = new Decimal(0);
    let grossSum = new Decimal(0);
    let discrepancyCount = 0;
    let reviewCount = 0;

    for (const inv of matching) {
      const multiplier = inv.currency === 'EUR' ? eurRateDec : new Decimal(1);
      netSum = netSum.plus(new Decimal(inv.netAmount || 0).mul(multiplier));
      vatSum = vatSum.plus(new Decimal(inv.vatAmount || 0).mul(multiplier));
      grossSum = grossSum.plus(new Decimal(inv.grossAmount || 0).mul(multiplier));

      const check = verifyInvoiceVatMath(inv.netAmount, inv.vatRate, inv.vatAmount, inv.grossAmount);
      if (!check.isBalanced) discrepancyCount += 1;
      if (inv.status !== 'confirmed') reviewCount += 1;
    }

    return {
      vatRate: rate,
      count: matching.length,
      netTotalHuf: roundHuf(netSum),
      vatTotalHuf: roundHuf(vatSum),
      grossTotalHuf: roundHuf(grossSum),
      discrepancyCount,
      reviewCount,
    };
  });
}

/**
 * Aggregates exact deterministic payroll, NAV transfer, and ÁFA figures
 * for a company & period prior to AI narrative summary generation.
 */
export function computeClientFinancialMetrics(
  rows: import('../types/accounting.ts').PayrollEntryWithCalc[],
  invoices: import('../types/accounting.ts').ProcessedInvoiceRecord[],
  eurHufRate = 370.25,
): import('../types/accounting.ts').ClientFinancialMetrics {
  let grossWage = new Decimal(0);
  let allowances = new Decimal(0);
  let szja = new Decimal(0);
  let tb = new Decimal(0);
  let szocho = new Decimal(0);
  let netPayable = new Decimal(0);
  let employerCost = new Decimal(0);
  let driverCount = 0;

  for (const { input, calc } of rows) {
    if (input.isDriver) driverCount += 1;
    grossWage = grossWage.plus(calc.grossTaxableWageHuf);
    allowances = allowances.plus(calc.totalTaxFreeAllowancesHuf);
    szja = szja.plus(calc.szjaHuf);
    tb = tb.plus(calc.tbContributionHuf);
    szocho = szocho.plus(calc.employerSzochoHuf);
    netPayable = netPayable.plus(calc.netPayableHuf);
    employerCost = employerCost.plus(calc.totalEmployerCostHuf);
  }

  const vatGroups = groupInvoicesByVatRate(invoices, eurHufRate);
  let invNet = new Decimal(0);
  let invVat = new Decimal(0);
  let invGross = new Decimal(0);
  let invDiscrepancies = 0;

  for (const g of vatGroups) {
    invNet = invNet.plus(g.netTotalHuf);
    invVat = invVat.plus(g.vatTotalHuf);
    invGross = invGross.plus(g.grossTotalHuf);
    invDiscrepancies += g.discrepancyCount;
  }

  const totalNavTransfer = szja.plus(tb).plus(szocho);

  return {
    employeeCount: rows.length,
    driverCount,
    totalGrossWageHuf: grossWage.toNumber(),
    totalTaxFreeAllowancesHuf: allowances.toNumber(),
    totalSzjaHuf: szja.toNumber(),
    totalTbHuf: tb.toNumber(),
    totalSzochoHuf: szocho.toNumber(),
    totalNavTransferHuf: totalNavTransfer.toNumber(),
    totalNetPayableHuf: netPayable.toNumber(),
    totalEmployerCostHuf: employerCost.toNumber(),
    invoiceCount: invoices.length,
    invoiceNetTotalHuf: invNet.toNumber(),
    invoiceDeductibleVatHuf: invVat.toNumber(),
    invoiceGrossTotalHuf: invGross.toNumber(),
    invoiceDiscrepancyCount: invDiscrepancies,
    vatGroups,
  };
}

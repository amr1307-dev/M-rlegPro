import * as XLSX from 'xlsx';
import type {
  CompanyRecord,
  PayrollEntryWithCalc,
  PayrollRunConfig,
  ProcessedInvoiceRecord,
} from '../types/accounting.ts';

export function exportPayrollWorkbookToExcel(
  company: CompanyRecord,
  run: PayrollRunConfig,
  rows: PayrollEntryWithCalc[],
): void {
  const wb = XLSX.utils.book_new();

  // Sheet 1: Executive Summary (Összesítő)
  const summaryHeaders = [
    'Munkavállaló neve',
    'Adóazonosító jel',
    'Munkakör',
    'Szabadság napok',
    'Ledolgozott nap',
    'Ledolgozott óra',
    'Külföldi nap',
    'Külföldi napidíj (EUR)',
    'Külföldi napidíj (HUF)',
    'Belföldi nap',
    'Belföldi napidíj (HUF)',
    'Üzemanyag megtakarítás (HUF)',
    'Egyéb juttatások összesen (HUF)',
    'Ledolgozott idő bére (HUF)',
    'Bérpótlék (HUF)',
    'Fizetett távollét bére (HUF)',
    'Munkabér összesen (HUF)',
    'SZJA 15% (HUF)',
    'TB járulék 18,5% (HUF)',
    'Előleg (HUF)',
    'Kerekítés 5 Ft (HUF)',
    'Kifizetendő nettó bér (HUF)',
    'Szocho adó 13% (HUF)',
  ];

  const summaryRows = rows.map(({ input, calc }) => [
    input.name,
    input.taxId,
    input.role,
    input.leaveDaysText || '—',
    input.workedDays,
    input.workedHours,
    input.foreignDays,
    calc.foreignPerDiemEur,
    calc.foreignPerDiemHuf,
    input.domesticDays,
    calc.domesticPerDiemHuf,
    calc.fuelSavingsHuf,
    calc.totalTaxFreeAllowancesHuf,
    calc.workedTimeWageHuf,
    calc.wageSupplementHuf,
    calc.paidLeaveWageHuf,
    calc.grossTaxableWageHuf,
    calc.szjaHuf,
    calc.tbContributionHuf,
    calc.salaryAdvanceHuf,
    calc.cashRoundingAdjustmentHuf,
    calc.netPayableHuf,
    calc.employerSzochoHuf,
  ]);

  const totals = rows.reduce(
    (acc, { input, calc }) => ({
      foreignDays: acc.foreignDays + input.foreignDays,
      foreignEur: acc.foreignEur + calc.foreignPerDiemEur,
      foreignHuf: acc.foreignHuf + calc.foreignPerDiemHuf,
      domesticDays: acc.domesticDays + input.domesticDays,
      domesticHuf: acc.domesticHuf + calc.domesticPerDiemHuf,
      fuelHuf: acc.fuelHuf + calc.fuelSavingsHuf,
      allowancesHuf: acc.allowancesHuf + calc.totalTaxFreeAllowancesHuf,
      workedWage: acc.workedWage + calc.workedTimeWageHuf,
      supplement: acc.supplement + calc.wageSupplementHuf,
      leaveWage: acc.leaveWage + calc.paidLeaveWageHuf,
      grossWage: acc.grossWage + calc.grossTaxableWageHuf,
      szja: acc.szja + calc.szjaHuf,
      tb: acc.tb + calc.tbContributionHuf,
      advance: acc.advance + calc.salaryAdvanceHuf,
      rounding: acc.rounding + calc.cashRoundingAdjustmentHuf,
      net: acc.net + calc.netPayableHuf,
      szocho: acc.szocho + calc.employerSzochoHuf,
    }),
    {
      foreignDays: 0,
      foreignEur: 0,
      foreignHuf: 0,
      domesticDays: 0,
      domesticHuf: 0,
      fuelHuf: 0,
      allowancesHuf: 0,
      workedWage: 0,
      supplement: 0,
      leaveWage: 0,
      grossWage: 0,
      szja: 0,
      tb: 0,
      advance: 0,
      rounding: 0,
      net: 0,
      szocho: 0,
    },
  );

  const summarySheetData = [
    [`${company.name} — Bérszámfejtési Összesítő (${run.periodLabelHu})`],
    [
      `Adószám: ${company.taxId}`,
      `Munkanapok: ${run.workingDays}`,
      `EUR/HUF árfolyam: ${run.eurHufRate} (${run.rateSource})`,
      `Kifizetés kelte: ${run.payoutDate}`,
    ],
    [],
    summaryHeaders,
    ...summaryRows,
    [
      'ÖSSZESEN',
      '',
      '',
      '',
      '',
      '',
      totals.foreignDays,
      totals.foreignEur,
      totals.foreignHuf,
      totals.domesticDays,
      totals.domesticHuf,
      totals.fuelHuf,
      totals.allowancesHuf,
      totals.workedWage,
      totals.supplement,
      totals.leaveWage,
      totals.grossWage,
      totals.szja,
      totals.tb,
      totals.advance,
      totals.rounding,
      totals.net,
      totals.szocho,
    ],
  ];

  const summaryWs = XLSX.utils.aoa_to_sheet(summarySheetData);
  summaryWs['!cols'] = summaryHeaders.map((_, idx) => ({ wch: idx === 0 ? 24 : idx === 2 ? 26 : 16 }));
  XLSX.utils.book_append_sheet(wb, summaryWs, 'Összesítő');

  // Individual Employee Breakdown Sheets (Bérprogram 2026 Bridge Format)
  for (const { input, calc } of rows) {
    const safeSheetName = input.name
      .replace(/[\\/?*[\]:]/g, '')
      .slice(0, 31);

    const slipData = [
      [`BÉRPROGRAM 2026 ÁTVEZETŐ LAP — ${input.name}`],
      [`Cég: ${company.name}`, `Adószám: ${company.taxId}`, `Időszak: ${run.periodLabelHu}`],
      [
        `Adóazonosító jel: ${input.taxId}`,
        `Jogviszony: ${input.employmentType}`,
        `Kifizetés: ${run.payoutDate}`,
      ],
      [
        `Ledolgozott: ${input.workedDays} nap / ${input.workedHours} óra`,
        `Fizetett szabadság: ${input.paidLeaveDays} nap (${input.leaveDaysText || '—'})`,
        `Fizetés nélküli távollét: ${input.unpaidAbsenceDays} nap`,
      ],
      [],
      ['Bérprogram 2026 Mező', 'Összeg (HUF)', 'Ellenőrző képlet (Audit)'],
      ['Munkabér — Ledolgozott idő bére', calc.workedTimeWageHuf, 'Alapbér arányosítva'],
      ['Munkabér — Bérpótlék', calc.wageSupplementHuf, 'Műszak / éjszakai / egyéb pótlék'],
      ['Munkabér — Fizetett távollét bére', calc.paidLeaveWageHuf, 'Szabadság / távolléti díj'],
      ['Munkabér összesen (adóköteles alap)', calc.grossTaxableWageHuf, calc.auditStrings.grossWage],
      [],
      ['Külföldi napidíj (adómentes)', calc.foreignPerDiemHuf, calc.auditStrings.foreignPerDiem],
      ['Belföldi napidíj (adómentes)', calc.domesticPerDiemHuf, calc.auditStrings.domesticPerDiem],
      ['Üzemanyag megtakarítás (adómentes)', calc.fuelSavingsHuf, calc.auditStrings.fuelSavings],
      ['Egyéb juttatások összesen', calc.totalTaxFreeAllowancesHuf, calc.auditStrings.taxFreeTotal],
      [],
      ['SZJA (15%)', calc.szjaHuf, calc.auditStrings.szja],
      ['Társadalombiztosítási járulék (18,5%)', calc.tbContributionHuf, calc.auditStrings.tbContribution],
      ['Előleg levonás', calc.salaryAdvanceHuf, 'Hóközi kifizetett előleg'],
      ['Kerekítési különbözet (5 Ft)', calc.cashRoundingAdjustmentHuf, '2008. évi III. tv. kerekítés'],
      ['KIFIZETENDŐ NETTÓ BÉR', calc.netPayableHuf, calc.auditStrings.netPayable],
      [],
      ['Munkáltatói Szocho adó (13%)', calc.employerSzochoHuf, calc.auditStrings.szocho],
      ['Teljes munkáltatói bérköltség', calc.totalEmployerCostHuf, 'Bruttó + Adómentes + Szocho'],
    ];

    const empWs = XLSX.utils.aoa_to_sheet(slipData);
    empWs['!cols'] = [{ wch: 38 }, { wch: 18 }, { wch: 56 }];
    XLSX.utils.book_append_sheet(wb, empWs, safeSheetName);
  }

  const safeCompanySlug = company.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  XLSX.writeFile(wb, `${safeCompanySlug}_berszamfejtes_${run.period}.xlsx`);
}

export function exportInvoicesToExcel(
  company: CompanyRecord,
  invoices: ProcessedInvoiceRecord[],
): void {
  const wb = XLSX.utils.book_new();
  const headers = [
    'Szállító neve',
    'Adószám',
    'Számla sorszáma',
    'Kiállítás kelte',
    'Teljesítés kelte',
    'Deviza',
    'Nettó összeg',
    'ÁFA kulcs (%)',
    'ÁFA összeg',
    'Bruttó összeg',
    'Könyvelési kategória',
    'Állapot',
    'Fájlnév',
  ];

  const rows = invoices.map((inv) => [
    inv.supplierName,
    inv.supplierTaxId,
    inv.invoiceNumber,
    inv.issueDate,
    inv.fulfillmentDate,
    inv.currency,
    inv.netAmount,
    inv.vatRate,
    inv.vatAmount,
    inv.grossAmount,
    inv.category,
    inv.status === 'confirmed' ? 'Jóváhagyva' : 'Ellenőrzésre vár',
    inv.fileName,
  ]);

  const ws = XLSX.utils.aoa_to_sheet([
    [`${company.name} — ÁFA & Bejövő Számla Analitika`],
    [`Adószám: ${company.taxId}`, `Exportálás dátuma: ${new Date().toISOString().slice(0, 10)}`],
    [],
    headers,
    ...rows,
  ]);

  ws['!cols'] = headers.map((_, i) => ({ wch: i === 0 ? 32 : i === 2 ? 20 : 16 }));
  XLSX.utils.book_append_sheet(wb, ws, 'ÁFA Analitika');
  XLSX.writeFile(wb, `${company.id}_afa_szamlak.xlsx`);
}

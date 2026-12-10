import { jsPDF } from 'jspdf';
import * as XLSX from 'xlsx';
import type {
  ClientFinancialMetrics,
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
  verifyInvoiceVatMath,
} from './payrollEngine.ts';

function slugifyFileName(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
}

function triggerTextDownload(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function xmlEscape(val: string | number): string {
  return String(val)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function csvEscape(val: string | number): string {
  const str = String(val);
  if (str.includes(';') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * 1A. Official Hungarian Payslip ("Bérjegyzék PDF") Canvas Renderer
 * Renders at 150 DPI A4 (1240×1754) using browser's Unicode-complete Plus Jakarta Sans & JetBrains Mono
 * so Hungarian accented characters (ő, ű, á, é, í, ó, ö, ú, ü) render crisply with zero glyph issues.
 */
function renderPayslipToCanvas(
  company: CompanyRecord,
  run: PayrollRunConfig,
  row: PayrollEntryWithCalc,
): HTMLCanvasElement {
  const W = 1240;
  const H = 1754;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  const { input, calc } = row;
  const sans = '"Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  const mono = '"JetBrains Mono", ui-monospace, monospace';

  // Background
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, W, H);

  // Subtle top accent line
  ctx.fillStyle = '#0F766E';
  ctx.fillRect(0, 0, W, 10);

  const M = 76; // margin
  let y = 78;

  // Masthead
  ctx.fillStyle = '#0F172A';
  ctx.font = `700 32px ${sans}`;
  ctx.fillText('BÉRJEGYZÉK', M, y);

  ctx.fillStyle = '#475569';
  ctx.font = `500 17px ${sans}`;
  ctx.fillText('Hivatalos havi bér- és juttatás-elszámolás (2026)', M, y + 30);

  // Right masthead metadata
  ctx.textAlign = 'right';
  ctx.fillStyle = '#0F766E';
  ctx.font = `700 22px ${sans}`;
  ctx.fillText(run.periodLabelHu.toUpperCase(), W - M, y);
  ctx.fillStyle = '#475569';
  ctx.font = `500 15px ${mono}`;
  ctx.fillText(`Kifizetés kelte: ${run.payoutDate.replace(/-/g, '.')}`, W - M, y + 28);
  ctx.fillText(`EUR/HUF: ${run.eurHufRate.toFixed(2)} Ft (${run.workingDays} munkanap)`, W - M, y + 52);
  ctx.textAlign = 'left';

  y += 82;
  ctx.strokeStyle = '#E5E7EB';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(M, y);
  ctx.lineTo(W - M, y);
  ctx.stroke();

  // Two-column Employer & Employee info block
  y += 32;
  const colMid = W / 2 + 12;

  ctx.fillStyle = '#64748B';
  ctx.font = `600 13px ${sans}`;
  ctx.fillText('MUNKÁLTATÓ ADATAI', M, y);
  ctx.fillText('MUNKAVÁLLALÓ ADATAI', colMid, y);

  y += 28;
  ctx.fillStyle = '#0F172A';
  ctx.font = `700 19px ${sans}`;
  ctx.fillText(company.name, M, y);
  ctx.fillText(input.name, colMid, y);

  y += 26;
  ctx.fillStyle = '#475569';
  ctx.font = `400 15px ${mono}`;
  ctx.fillText(`Adószám: ${company.taxId}`, M, y);
  ctx.fillText(`Adóazonosító jel: ${input.taxId}`, colMid, y);

  y += 24;
  ctx.font = `400 15px ${sans}`;
  ctx.fillText(`Cégforma: ${company.legalForm} · ${company.sector}`, M, y);
  ctx.fillText(`${input.role} (${input.employmentType})`, colMid, y);

  y += 24;
  ctx.font = `400 14px ${mono}`;
  ctx.fillText(`Kapcsolattartó: ${company.contactName}`, M, y);
  ctx.fillText(
    `Ledolgozott: ${input.workedDays} nap / ${input.workedHours.toFixed(1)} óra | Szab.: ${input.paidLeaveDays} nap | FN: ${input.unpaidAbsenceDays} nap`,
    colMid,
    y,
  );

  y += 34;

  // Helper to render structured accounting section
  const drawSection = (
    title: string,
    accent: string,
    items: Array<{ label: string; formula?: string; amount: number; bold?: boolean; color?: string }>,
  ) => {
    ctx.fillStyle = '#FAFAF9';
    ctx.fillRect(M, y, W - M * 2, 38);
    ctx.strokeStyle = '#E5E7EB';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(M, y, W - M * 2, 38);

    ctx.fillStyle = accent;
    ctx.font = `700 15px ${sans}`;
    ctx.fillText(title, M + 16, y + 24);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#64748B';
    ctx.font = `600 13px ${sans}`;
    ctx.fillText('ÖSSZEG (HUF)', W - M - 16, y + 24);
    ctx.textAlign = 'left';

    y += 38;

    for (const item of items) {
      const rowH = item.formula ? 58 : 42;
      if (item.bold) {
        ctx.fillStyle = '#F8FAFC';
        ctx.fillRect(M, y, W - M * 2, rowH);
      }

      ctx.strokeStyle = '#E5E7EB';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(M, y + rowH);
      ctx.lineTo(W - M, y + rowH);
      ctx.stroke();

      ctx.fillStyle = item.color ?? '#0F172A';
      ctx.font = `${item.bold ? '700' : '500'} 16px ${sans}`;
      ctx.fillText(item.label, M + 16, y + (item.formula ? 24 : 27));

      if (item.formula) {
        ctx.fillStyle = '#64748B';
        ctx.font = `400 13px ${mono}`;
        ctx.fillText(item.formula, M + 16, y + 46);
      }

      ctx.textAlign = 'right';
      ctx.fillStyle = item.color ?? '#0F172A';
      ctx.font = `${item.bold ? '700' : '500'} 17px ${mono}`;
      ctx.fillText(`${formatHufNumber(item.amount)} Ft`, W - M - 16, y + (item.formula ? 34 : 27));
      ctx.textAlign = 'left';

      y += rowH;
    }

    y += 26;
  };

  drawSection('1. MUNKABÉR (ADÓKÖTELES JÖVEDELEM)', '#0F172A', [
    { label: 'Ledolgozott idő bére', amount: calc.workedTimeWageHuf },
    { label: 'Bérpótlék', amount: calc.wageSupplementHuf },
    {
      label: 'Fizetett távollét / szabadság bére',
      formula: input.leaveDaysText ? `Szabadság napok: ${input.leaveDaysText}` : undefined,
      amount: calc.paidLeaveWageHuf,
    },
    {
      label: 'Munkabér összesen (Bruttó alap)',
      formula: calc.auditStrings.grossWage,
      amount: calc.grossTaxableWageHuf,
      bold: true,
    },
  ]);

  drawSection('2. ADÓMENTES FUVAROZÓI JUTTATÁSOK (EGYÉB JUTTATÁSOK)', '#059669', [
    {
      label: 'Külföldi napidíj (adómentes)',
      formula: calc.auditStrings.foreignPerDiem,
      amount: calc.foreignPerDiemHuf,
    },
    {
      label: 'Belföldi napidíj (adómentes)',
      formula: calc.auditStrings.domesticPerDiem,
      amount: calc.domesticPerDiemHuf,
    },
    {
      label: 'Üzemanyag megtakarítás (adómentes)',
      formula: calc.auditStrings.fuelSavings,
      amount: calc.fuelSavingsHuf,
    },
    {
      label: 'Egyéb juttatások összesen',
      formula: calc.auditStrings.taxFreeTotal,
      amount: calc.totalTaxFreeAllowancesHuf,
      bold: true,
      color: '#059669',
    },
  ]);

  drawSection('3. LEVONÁSOK (2026-OS ADÓ- ÉS JÁRULÉKKULCSOK)', '#0F172A', [
    {
      label: 'Személyi jövedelemadó (SZJA — 15%)',
      formula: calc.auditStrings.szja,
      amount: calc.szjaHuf,
    },
    {
      label: 'Társadalombiztosítási járulék (TB — 18,5%)',
      formula: calc.auditStrings.tbContribution,
      amount: calc.tbContributionHuf,
    },
    ...(calc.salaryAdvanceHuf > 0
      ? [{ label: 'Hóközi fizetési előleg levonás', amount: calc.salaryAdvanceHuf }]
      : []),
    ...(calc.cashRoundingAdjustmentHuf !== 0
      ? [
          {
            label: '5 Ft-os kerekítési különbözet (2008. évi III. tv.)',
            amount: calc.cashRoundingAdjustmentHuf,
          },
        ]
      : []),
  ]);

  // Final Net Payable & Employer Szocho Summary Box
  ctx.fillStyle = '#F0FDFA';
  ctx.fillRect(M, y, W - M * 2, 118);
  ctx.strokeStyle = '#0F766E';
  ctx.lineWidth = 2;
  ctx.strokeRect(M, y, W - M * 2, 118);

  ctx.fillStyle = '#0F172A';
  ctx.font = `700 20px ${sans}`;
  ctx.fillText('KIFIZETENDŐ NETTÓ BÉR ÖSSZESEN', M + 22, y + 44);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#0F766E';
  ctx.font = `700 32px ${mono}`;
  ctx.fillText(`${formatHufNumber(calc.netPayableHuf)} HUF`, W - M - 22, y + 48);

  ctx.textAlign = 'left';
  ctx.fillStyle = '#475569';
  ctx.font = `500 15px ${sans}`;
  ctx.fillText('Munkáltatói Szociális hozzájárulási adó (Szocho — 13%)', M + 22, y + 92);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#0F172A';
  ctx.font = `600 18px ${mono}`;
  ctx.fillText(`${formatHufNumber(calc.employerSzochoHuf)} HUF`, W - M - 22, y + 92);
  ctx.textAlign = 'left';

  // Footer
  ctx.strokeStyle = '#E5E7EB';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(M, H - 96);
  ctx.lineTo(W - M, H - 96);
  ctx.stroke();

  ctx.fillStyle = '#64748B';
  ctx.font = `400 13px ${sans}`;
  ctx.fillText(
    `Készült: MérlegPro Bérszámfejtési Rendszer · ${company.name} · ${new Date().toISOString().slice(0, 10)}`,
    M,
    H - 64,
  );
  ctx.textAlign = 'right';
  ctx.fillText('Munkavállalói aláírás / átvétel igazolása: _______________________', W - M, H - 64);
  ctx.textAlign = 'left';

  return canvas;
}

export function exportSinglePayslipPdf(
  company: CompanyRecord,
  run: PayrollRunConfig,
  row: PayrollEntryWithCalc,
): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const canvas = renderPayslipToCanvas(company, run, row);
  const imgData = canvas.toDataURL('image/png');
  doc.addImage(imgData, 'PNG', 0, 0, 210, 297);
  doc.save(`berjegyzek_${slugifyFileName(row.input.name)}_${run.period}.pdf`);
}

export function exportBatchPayslipsPdf(
  company: CompanyRecord,
  run: PayrollRunConfig,
  rows: PayrollEntryWithCalc[],
): void {
  if (rows.length === 0) return;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

  rows.forEach((row, index) => {
    if (index > 0) doc.addPage();
    const canvas = renderPayslipToCanvas(company, run, row);
    const imgData = canvas.toDataURL('image/png');
    doc.addImage(imgData, 'PNG', 0, 0, 210, 297);
  });

  doc.save(`${slugifyFileName(company.name)}_berjegyzek_osszes_${run.period}.pdf`);
}

/**
 * 2. Bérprogram 2026 Bridge CSV Export (UTF-8 BOM + semicolon separator for Hungarian Excel / Bérprogram)
 */
export function exportBerprogramCsv(
  company: CompanyRecord,
  run: PayrollRunConfig,
  rows: PayrollEntryWithCalc[],
): void {
  const headers = [
    'Adóazonosító jel',
    'Munkavállaló neve',
    'Jogviszony',
    'Időszak',
    'Kifizetés kelte',
    'Ledolgozott nap',
    'Ledolgozott óra',
    'Fizetett szabadság nap',
    'Fizetés nélküli nap',
    'Munkabér - Ledolgozott idő (HUF)',
    'Munkabér - Bérpótlék (HUF)',
    'Munkabér - Fizetett távollét (HUF)',
    'Munkabér összesen (HUF)',
    'Külföldi nap',
    'Külföldi napidíj (HUF)',
    'Belföldi nap',
    'Belföldi napidíj (HUF)',
    'Üzemanyag megtakarítás (HUF)',
    'Egyéb juttatások összesen (HUF)',
    'SZJA 15% (HUF)',
    'TB járulék 18.5% (HUF)',
    'Előleg (HUF)',
    'Kerekítés 5 Ft (HUF)',
    'Kifizetendő nettó bér (HUF)',
    'Szocho adó 13% (HUF)',
  ];

  const lines = [
    headers.map(csvEscape).join(';'),
    ...rows.map(({ input, calc }) =>
      [
        input.taxId,
        input.name,
        input.employmentType,
        run.period,
        run.payoutDate,
        input.workedDays,
        input.workedHours,
        input.paidLeaveDays,
        input.unpaidAbsenceDays,
        calc.workedTimeWageHuf,
        calc.wageSupplementHuf,
        calc.paidLeaveWageHuf,
        calc.grossTaxableWageHuf,
        input.foreignDays,
        calc.foreignPerDiemHuf,
        input.domesticDays,
        calc.domesticPerDiemHuf,
        calc.fuelSavingsHuf,
        calc.totalTaxFreeAllowancesHuf,
        calc.szjaHuf,
        calc.tbContributionHuf,
        calc.salaryAdvanceHuf,
        calc.cashRoundingAdjustmentHuf,
        calc.netPayableHuf,
        calc.employerSzochoHuf,
      ]
        .map(csvEscape)
        .join(';'),
    ),
  ];

  // UTF-8 BOM guarantees proper Hungarian ő/ű/á/é rendering on Windows 32-bit tools
  triggerTextDownload(
    `\uFEFF${lines.join('\r\n')}`,
    `${slugifyFileName(company.name)}_berprogram2026_${run.period}.csv`,
    'text/csv;charset=utf-8',
  );
}

/**
 * 3. Bérprogram 2026 Bridge Structured XML Export
 */
export function exportBerprogramXml(
  company: CompanyRecord,
  run: PayrollRunConfig,
  rows: PayrollEntryWithCalc[],
): void {
  const employeeNodes = rows
    .map(
      ({ input, calc }) => `    <Munkavallalo adoszam="${xmlEscape(input.taxId)}">
      <Nev>${xmlEscape(input.name)}</Nev>
      <Jogviszony>${xmlEscape(input.employmentType)}</Jogviszony>
      <Munkakor>${xmlEscape(input.role)}</Munkakor>
      <Munkaido>
        <LedolgozottNap>${input.workedDays}</LedolgozottNap>
        <LedolgozottOra>${input.workedHours}</LedolgozottOra>
        <FizetettSzabadsagNap>${input.paidLeaveDays}</FizetettSzabadsagNap>
        <FizetesNelkuliNap>${input.unpaidAbsenceDays}</FizetesNelkuliNap>
      </Munkaido>
      <Munkaber>
        <LedolgozottIdoBere>${calc.workedTimeWageHuf}</LedolgozottIdoBere>
        <Berpotlek>${calc.wageSupplementHuf}</Berpotlek>
        <FizetettTavolletBere>${calc.paidLeaveWageHuf}</FizetettTavolletBere>
        <MunkaberOsszesen>${calc.grossTaxableWageHuf}</MunkaberOsszesen>
      </Munkaber>
      <EgyebJuttatasok>
        <KulfoldiNap>${input.foreignDays}</KulfoldiNap>
        <KulfoldiNapidijHuf>${calc.foreignPerDiemHuf}</KulfoldiNapidijHuf>
        <BelfoldiNap>${input.domesticDays}</BelfoldiNap>
        <BelfoldiNapidijHuf>${calc.domesticPerDiemHuf}</BelfoldiNapidijHuf>
        <UzemanyagMegtakaritasHuf>${calc.fuelSavingsHuf}</UzemanyagMegtakaritasHuf>
        <EgyebJuttatasokOsszesen>${calc.totalTaxFreeAllowancesHuf}</EgyebJuttatasokOsszesen>
      </EgyebJuttatasok>
      <Levonasok>
        <SZJA>${calc.szjaHuf}</SZJA>
        <TBJarulek>${calc.tbContributionHuf}</TBJarulek>
        <Eloleg>${calc.salaryAdvanceHuf}</Eloleg>
        <Kerekites5Ft>${calc.cashRoundingAdjustmentHuf}</Kerekites5Ft>
      </Levonasok>
      <Vegosszeg>
        <KifizetendoNetto>${calc.netPayableHuf}</KifizetendoNetto>
        <SzochoAdo>${calc.employerSzochoHuf}</SzochoAdo>
      </Vegosszeg>
    </Munkavallalo>`,
    )
    .join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Berprogram2026Export version="2026.1" generatedAt="${new Date().toISOString()}">
  <Munkaltato>
    <Cegnev>${xmlEscape(company.name)}</Cegnev>
    <Adoszam>${xmlEscape(company.taxId)}</Adoszam>
    <Cegforma>${xmlEscape(company.legalForm)}</Cegforma>
  </Munkaltato>
  <Idoszak>
    <Honap>${xmlEscape(run.period)}</Honap>
    <Munkanapok>${run.workingDays}</Munkanapok>
    <EurHufArfolyam>${run.eurHufRate}</EurHufArfolyam>
    <KifizetesKelte>${xmlEscape(run.payoutDate)}</KifizetesKelte>
  </Idoszak>
  <Dolgozok>
${employeeNodes}
  </Dolgozok>
</Berprogram2026Export>`;

  triggerTextDownload(
    xml,
    `${slugifyFileName(company.name)}_berprogram2026_${run.period}.xml`,
    'application/xml;charset=utf-8',
  );
}

/**
 * 4. Multi-Sheet Accountant Workbook (.xlsx)
 * Dedicated 4 tabs:
 *  1) Összesítő (Executive Summary + NAV transfer schedule)
 *  2) Fuvarozói Bérszámfejtés (Driver Payroll Breakdown)
 *  3) Audit Képletek (Step-by-step decimal.js verification formulas)
 *  4) ÁFA Számla Analitika (VAT Invoice Ledger + VAT rate grouping)
 */
export function exportAccountantWorkbook(
  company: CompanyRecord,
  run: PayrollRunConfig,
  rows: PayrollEntryWithCalc[],
  invoices: ProcessedInvoiceRecord[],
): void {
  const wb = XLSX.utils.book_new();
  const metrics = computeClientFinancialMetrics(rows, invoices, run.eurHufRate);

  // TAB 1: Összesítő (Executive Summary)
  const execSheetData = [
    [`${company.name} — Havi Könyvelési & Bérszámfejtési Összesítő`],
    [
      `Adószám: ${company.taxId}`,
      `Időszak: ${run.periodLabelHu}`,
      `Munkanapok: ${run.workingDays}`,
      `EUR/HUF: ${run.eurHufRate} (${run.rateSource})`,
    ],
    [],
    ['Fő pénzügyi mutató', 'Összeg (HUF)', 'Megjegyzés / Határidő'],
    ['Munkavállalók száma', metrics.employeeCount, `${metrics.driverCount} fő gépkocsivezető`],
    ['Bruttó munkabér összesen', metrics.totalGrossWageHuf, 'Adóköteles bérjövedelem'],
    ['Adómentes juttatások (napidíj + üzemanyag)', metrics.totalTaxFreeAllowancesHuf, 'SZJA & TB mentes'],
    ['Kifizetendő nettó bér összesen', metrics.totalNetPayableHuf, `Kifizetés: ${run.payoutDate}`],
    [],
    ['NAV Utalási Jegyzék (08-as bevallás)', 'Összeg (HUF)', 'NAV adónemkód / Határidő'],
    ['Személyi jövedelemadó (SZJA 15%)', metrics.totalSzjaHuf, `103 — Határidő: ${company.navDeadline}`],
    ['Társadalombiztosítási járulék (TB 18,5%)', metrics.totalTbHuf, `195 — Határidő: ${company.navDeadline}`],
    ['Szociális hozzájárulási adó (Szocho 13%)', metrics.totalSzochoHuf, `258 — Határidő: ${company.navDeadline}`],
    ['NAV utalások összesen', metrics.totalNavTransferHuf, `Utalandó legkésőbb: ${company.navDeadline}`],
    [],
    ['Teljes munkáltatói bérköltség', metrics.totalEmployerCostHuf, 'Bruttó + Adómentes + Szocho'],
    [],
    ['Bejövő számlák ÁFA összesítő (HUF egyenérték)', 'Összeg (HUF)', 'Bizonylatok száma'],
    ['Nettó alap összesen', metrics.invoiceNetTotalHuf, `${metrics.invoiceCount} db számla`],
    ['Levonható ÁFA összesen', metrics.invoiceDeductibleVatHuf, `${metrics.invoiceDiscrepancyCount} eltérés`],
    ['Bruttó számlaérték összesen', metrics.invoiceGrossTotalHuf, '27% / 18% / 5% / 0% bontásban'],
  ];
  const execWs = XLSX.utils.aoa_to_sheet(execSheetData);
  execWs['!cols'] = [{ wch: 44 }, { wch: 20 }, { wch: 36 }];
  XLSX.utils.book_append_sheet(wb, execWs, 'Összesítő');

  // TAB 2: Fuvarozói Bérszámfejtés (Driver Payroll Breakdown)
  const payrollHeaders = [
    'Munkavállaló neve',
    'Adóazonosító jel',
    'Munkakör',
    'Szabadság',
    'Ledolgozott nap',
    'Külföldi nap',
    'Külföldi napidíj (EUR)',
    'Külföldi napidíj (HUF)',
    'Belföldi nap',
    'Belföldi napidíj (HUF)',
    'Üzemanyag megtak. (HUF)',
    'Egyéb juttatások (HUF)',
    'Ledolgozott idő bére',
    'Bérpótlék',
    'Fizetett távollét',
    'Munkabér összesen',
    'SZJA 15%',
    'TB 18,5%',
    'Előleg',
    '5 Ft kerekítés',
    'Kifizetendő nettó',
    'Szocho 13%',
  ];
  const payrollRows = rows.map(({ input, calc }) => [
    input.name,
    input.taxId,
    input.role,
    input.leaveDaysText || '—',
    input.workedDays,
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
  const payrollWs = XLSX.utils.aoa_to_sheet([payrollHeaders, ...payrollRows]);
  payrollWs['!cols'] = payrollHeaders.map((_, i) => ({ wch: i === 0 ? 24 : i === 2 ? 26 : 16 }));
  XLSX.utils.book_append_sheet(wb, payrollWs, 'Fuvarozói Bérszámfejtés');

  // TAB 3: Audit Képletek (Step-by-Step Mathematical Verification)
  const auditRows: Array<Array<string | number>> = [
    ['Munkavállaló', 'Tétel kód', 'Tétel megnevezése', 'Ellenőrző képlet (decimal.js)', 'Összeg (HUF)'],
  ];
  for (const { input, calc } of rows) {
    for (const step of calc.auditSteps) {
      auditRows.push([input.name, step.code, step.labelHu, step.formula, step.amountHuf]);
    }
  }
  const auditWs = XLSX.utils.aoa_to_sheet(auditRows);
  auditWs['!cols'] = [{ wch: 24 }, { wch: 18 }, { wch: 34 }, { wch: 58 }, { wch: 16 }];
  XLSX.utils.book_append_sheet(wb, auditWs, 'Audit Képletek');

  // TAB 4: ÁFA Számla Analitika (VAT Invoice Ledger)
  const vatHeaders = [
    'Szállító neve',
    'Adószám',
    'Számla sorszáma',
    'Kiállítás',
    'Teljesítés',
    'Deviza',
    'Nettó',
    'ÁFA %',
    'ÁFA összeg',
    'Bruttó',
    'Kategória',
    'ÁFA egyenleg',
    'Állapot',
  ];
  const vatRows = invoices.map((inv) => {
    const check = verifyInvoiceVatMath(inv.netAmount, inv.vatRate, inv.vatAmount, inv.grossAmount);
    return [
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
      check.isBalanced ? 'Rendben' : `Eltérés (${check.diffVat} / ${check.diffGross})`,
      inv.status === 'confirmed' ? 'Jóváhagyva' : 'Ellenőrzésre vár',
    ];
  });
  const vatGroupSummary = [
    [],
    ['ÁFA kulcs bontás (HUF egyenérték)', 'Db', 'Nettó összesen (HUF)', 'ÁFA összesen (HUF)', 'Bruttó összesen (HUF)', 'Eltérések'],
    ...metrics.vatGroups.map((g) => [
      `${g.vatRate}% ÁFA`,
      g.count,
      g.netTotalHuf,
      g.vatTotalHuf,
      g.grossTotalHuf,
      g.discrepancyCount,
    ]),
  ];
  const vatWs = XLSX.utils.aoa_to_sheet([vatHeaders, ...vatRows, ...vatGroupSummary]);
  vatWs['!cols'] = vatHeaders.map((_, i) => ({ wch: i === 0 ? 34 : i === 2 ? 20 : 15 }));
  XLSX.utils.book_append_sheet(wb, vatWs, 'ÁFA Számla Analitika');

  XLSX.writeFile(wb, `${slugifyFileName(company.name)}_konyvelesi_munkafuzet_${run.period}.xlsx`);
}

/**
 * 5. Branded Client Summary Report PDF (Hungarian or English)
 */
function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const paragraphs = text.split('\n');
  const lines: string[] = [];

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) {
      lines.push('');
      continue;
    }
    const words = trimmed.split(/\s+/);
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (ctx.measureText(candidate).width > maxWidth && current) {
        lines.push(current);
        current = word;
      } else {
        current = candidate;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

export function exportClientSummaryReportPdf(
  company: CompanyRecord,
  run: PayrollRunConfig,
  metrics: ClientFinancialMetrics,
  report: GeneratedClientReport,
  lang: Language,
): void {
  const W = 1240;
  const H = 1754;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  const sans = '"Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  const mono = '"JetBrains Mono", ui-monospace, monospace';
  const M = 76;

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#0F766E';
  ctx.fillRect(0, 0, W, 12);

  let y = 78;
  ctx.fillStyle = '#0F766E';
  ctx.font = `700 15px ${sans}`;
  ctx.fillText('MÉRLEGPRO · HAVI ÜGYFÉL PÉNZÜGYI ÖSSZEFOGLALÓ', M, y);

  y += 40;
  ctx.fillStyle = '#0F172A';
  ctx.font = `700 28px ${sans}`;
  ctx.fillText(company.name, M, y);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#0F172A';
  ctx.font = `700 20px ${sans}`;
  ctx.fillText(lang === 'hu' ? run.periodLabelHu : run.periodLabelEn, W - M, y - 4);
  ctx.fillStyle = '#475569';
  ctx.font = `400 14px ${mono}`;
  ctx.fillText(`Adószám: ${company.taxId}`, W - M, y + 22);
  ctx.textAlign = 'left';

  y += 28;
  ctx.fillStyle = '#475569';
  ctx.font = `400 15px ${sans}`;
  ctx.fillText(
    lang === 'hu'
      ? `Címzett: ${company.contactName} · NAV határidő: ${company.navDeadline}`
      : `Prepared for: ${company.contactName} · NAV deadline: ${company.navDeadline}`,
    M,
    y,
  );

  y += 28;
  ctx.strokeStyle = '#E5E7EB';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(M, y);
  ctx.lineTo(W - M, y);
  ctx.stroke();

  // KPI Financial Box Grid (3 boxes)
  y += 28;
  const boxGap = 20;
  const boxW = (W - M * 2 - boxGap * 2) / 3;
  const boxH = 104;

  const kpis = [
    {
      label: lang === 'hu' ? 'TELJES BÉRKÖLTSÉG' : 'TOTAL PAYROLL COST',
      value: `${formatHufNumber(metrics.totalEmployerCostHuf)} Ft`,
      sub: `${metrics.employeeCount} ${lang === 'hu' ? 'fő' : 'staff'} · Nettó: ${formatHufNumber(metrics.totalNetPayableHuf)} Ft`,
      color: '#0F172A',
    },
    {
      label: lang === 'hu' ? 'NAV UTALÁSOK ÖSSZESEN' : 'TOTAL NAV TRANSFERS',
      value: `${formatHufNumber(metrics.totalNavTransferHuf)} Ft`,
      sub: `SZJA + TB + Szocho · ${company.navDeadline}`,
      color: '#0F766E',
    },
    {
      label: lang === 'hu' ? 'LEVONHATÓ ÁFA POZÍCIÓ' : 'DEDUCTIBLE ÁFA POSITION',
      value: `${formatHufNumber(metrics.invoiceDeductibleVatHuf)} Ft`,
      sub: `${metrics.invoiceCount} ${lang === 'hu' ? 'számla' : 'invoices'} · Nettó: ${formatHufNumber(metrics.invoiceNetTotalHuf)} Ft`,
      color: '#059669',
    },
  ];

  kpis.forEach((k, i) => {
    const bx = M + i * (boxW + boxGap);
    ctx.fillStyle = '#FAFAF9';
    ctx.fillRect(bx, y, boxW, boxH);
    ctx.strokeStyle = '#E5E7EB';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(bx, y, boxW, boxH);

    ctx.fillStyle = '#64748B';
    ctx.font = `600 12px ${sans}`;
    ctx.fillText(k.label, bx + 18, y + 28);

    ctx.fillStyle = k.color;
    ctx.font = `700 22px ${mono}`;
    ctx.fillText(k.value, bx + 18, y + 62);

    ctx.fillStyle = '#475569';
    ctx.font = `400 12px ${sans}`;
    ctx.fillText(k.sub, bx + 18, y + 86);
  });

  // NAV Transfer Itemized Table
  y += boxH + 34;
  ctx.fillStyle = '#0F172A';
  ctx.font = `700 16px ${sans}`;
  ctx.fillText(
    lang === 'hu'
      ? 'NAV adó- és járulékutalások részletezése'
      : 'Itemized NAV Statutory Tax Transfers',
    M,
    y,
  );
  y += 16;

  const navRows = [
    ['SZJA (15%) — Adónemkód: 103', formatHufNumber(metrics.totalSzjaHuf) + ' HUF'],
    ['TB járulék (18,5%) — Adónemkód: 195', formatHufNumber(metrics.totalTbHuf) + ' HUF'],
    ['Szocho adó (13%) — Adónemkód: 258', formatHufNumber(metrics.totalSzochoHuf) + ' HUF'],
    ['Összes NAV utalás (' + company.navDeadline + ')', formatHufNumber(metrics.totalNavTransferHuf) + ' HUF'],
  ];

  navRows.forEach(([label, val], idx) => {
    const isLast = idx === navRows.length - 1;
    ctx.fillStyle = isLast ? '#F0FDFA' : '#FFFFFF';
    ctx.fillRect(M, y, W - M * 2, 38);
    ctx.strokeStyle = '#E5E7EB';
    ctx.lineWidth = 1;
    ctx.strokeRect(M, y, W - M * 2, 38);

    ctx.fillStyle = '#0F172A';
    ctx.font = `${isLast ? '700' : '500'} 14px ${sans}`;
    ctx.fillText(label, M + 16, y + 24);

    ctx.textAlign = 'right';
    ctx.fillStyle = isLast ? '#0F766E' : '#0F172A';
    ctx.font = `${isLast ? '700' : '500'} 15px ${mono}`;
    ctx.fillText(val, W - M - 16, y + 24);
    ctx.textAlign = 'left';
    y += 38;
  });

  // Formal AI Narrative Summary
  y += 38;
  const subject = lang === 'hu' ? report.huSubject : report.enSubject;
  const body = lang === 'hu' ? report.huBody : report.enBody;

  ctx.fillStyle = '#0F172A';
  ctx.font = `700 17px ${sans}`;
  ctx.fillText(subject, M, y);

  y += 28;
  ctx.fillStyle = '#334155';
  ctx.font = `400 15px ${sans}`;
  const bodyLines = wrapTextLines(ctx, body, W - M * 2);

  for (const line of bodyLines) {
    if (y > H - 150) break;
    if (line === '') {
      y += 14;
    } else {
      ctx.fillText(line, M, y);
      y += 24;
    }
  }

  // Footer
  ctx.strokeStyle = '#E5E7EB';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(M, H - 80);
  ctx.lineTo(W - M, H - 80);
  ctx.stroke();

  ctx.fillStyle = '#64748B';
  ctx.font = `400 13px ${sans}`;
  ctx.fillText(
    `MérlegPro · ${company.name} · ${run.periodLabelHu} · Generálva: ${new Date().toISOString().slice(0, 10)}`,
    M,
    H - 48,
  );

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  doc.addImage(canvas.toDataURL('image/png'), 'PNG', 0, 0, 210, 297);
  doc.save(`${slugifyFileName(company.name)}_ugyfel_osszefoglalo_${run.period}_${lang}.pdf`);
}

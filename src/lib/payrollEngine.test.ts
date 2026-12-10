import { describe, expect, it } from 'vitest';
import {
  calculateEmployeePayroll,
  clonePreviousMonthPayroll,
  groupInvoicesByVatRate,
  verifyInvoiceVatMath,
} from './payrollEngine.ts';
import {
  INITIAL_INVOICES,
  TRANS_KATONA_EMPLOYEES,
  TRANS_KATONA_PAYROLL_RUN,
} from '../data/seedData.ts';

describe('2026 Hungarian International Transport Payroll Engine', () => {
  it('reproduces exact verified mathematical parity for Holló József Attila (November 2026)', () => {
    const hollo = TRANS_KATONA_EMPLOYEES.find((e) => e.name === 'Holló József Attila');
    expect(hollo).toBeDefined();

    const result = calculateEmployeePayroll(hollo!, TRANS_KATONA_PAYROLL_RUN);

    expect(result.grossTaxableWageHuf).toBe(260942);
    expect(result.foreignPerDiemEur).toBe(1105);
    expect(result.foreignPerDiemHuf).toBe(409126);
    expect(result.domesticPerDiemHuf).toBe(18000);
    expect(result.fuelSavingsHuf).toBe(17345);
    expect(result.totalTaxFreeAllowancesHuf).toBe(444471);

    expect(result.szjaHuf).toBe(39141);
    expect(result.tbContributionHuf).toBe(48274);

    expect(result.exactNetBeforeRoundingHuf).toBe(617998);
    expect(result.cashRoundingAdjustmentHuf).toBe(2);
    expect(result.netPayableHuf).toBe(618000);
    expect(result.employerSzochoHuf).toBe(33922);

    expect(result.auditStrings.foreignPerDiem).toBe(
      '13 nap × 85 EUR × 370.25 HUF = 409,126 HUF',
    );
    expect(result.auditStrings.domesticPerDiem).toBe('2 nap × 9,000 HUF = 18,000 HUF');
  });

  it('matches all 7 Trans-Katona Kft employees exact November 2026 payout targets', () => {
    const expectedPayouts: Record<string, number> = {
      'Bárdi László': 920000,
      'Kiss Mihály': 924000,
      'Kecskeméti Péter': 772000,
      'Holló József Attila': 618000,
      'Pácsa Zsolt': 693000,
      'Tóth László': 846000,
      'Szigeti Szilvia': 349125,
    };

    for (const emp of TRANS_KATONA_EMPLOYEES) {
      const calc = calculateEmployeePayroll(emp, TRANS_KATONA_PAYROLL_RUN);
      expect(calc.netPayableHuf).toBe(expectedPayouts[emp.name]);
    }
  });

  it('flags fuel savings exceeding statutory 100,000 HUF monthly cap', () => {
    const driver = { ...TRANS_KATONA_EMPLOYEES[0], fuelSavingsHuf: 115000 };
    const result = calculateEmployeePayroll(driver, TRANS_KATONA_PAYROLL_RUN);
    expect(result.fuelSavingsOverCap).toBe(true);
    expect(result.fuelSavingsExcessHuf).toBe(15000);
  });

  it('applies Under-25 SZJA exemption cleanly up to monthly statutory cap', () => {
    const youngEmployee = {
      ...TRANS_KATONA_EMPLOYEES[6],
      workedTimeWageHuf: 500000,
      paidLeaveWageHuf: 0,
      szjaExemption: 'under25' as const,
    };
    const result = calculateEmployeePayroll(youngEmployee, TRANS_KATONA_PAYROLL_RUN);
    expect(result.szjaHuf).toBe(0);
    expect(result.tbContributionHuf).toBe(92500);
    expect(result.netPayableHuf).toBe(407500);
  });

  it('validates Hungarian invoice VAT arithmetic with zero floating-point drift', () => {
    const valid = verifyInvoiceVatMath(1482500, 27, 400275, 1882775);
    expect(valid.isBalanced).toBe(true);

    const invalid = verifyInvoiceVatMath(100000, 27, 25000, 127000);
    expect(invalid.isBalanced).toBe(false);
    expect(invalid.expectedVat).toBe(27000);
  });

  it('clones previous month roster, fixed wages, and exemptions while resetting variable fields', () => {
    const cloned = clonePreviousMonthPayroll(
      TRANS_KATONA_PAYROLL_RUN,
      TRANS_KATONA_EMPLOYEES,
      '2026-12',
    );

    expect(cloned.run.period).toBe('2026-12');
    expect(cloned.run.periodLabelHu).toBe('2026. december');
    expect(cloned.run.workingDays).toBe(22);
    expect(cloned.run.dailyEurRate).toBe(85);
    expect(cloned.run.domesticHufRate).toBe(9000);
    expect(cloned.entries).toHaveLength(7);

    const clonedHollo = cloned.entries.find((e) => e.name === 'Holló József Attila');
    expect(clonedHollo).toBeDefined();
    expect(clonedHollo!.workedTimeWageHuf).toBe(230571);
    expect(clonedHollo!.wageSupplementHuf).toBe(15000);
    expect(clonedHollo!.foreignDays).toBe(0);
    expect(clonedHollo!.domesticDays).toBe(0);
    expect(clonedHollo!.leaveDaysText).toBe('');
    expect(clonedHollo!.fuelSavingsHuf).toBe(0);
    expect(clonedHollo!.workedDays).toBe(22);
  });

  it('groups invoices accurately by VAT rate and counts discrepancies', () => {
    const groups = groupInvoicesByVatRate(INITIAL_INVOICES, 370.25);
    const vat27 = groups.find((g) => g.vatRate === 27);
    const vat0 = groups.find((g) => g.vatRate === 0);
    expect(vat27).toBeDefined();
    expect(vat27!.count).toBeGreaterThanOrEqual(2);
    expect(vat0).toBeDefined();
  });
});

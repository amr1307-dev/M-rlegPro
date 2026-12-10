import { eq } from 'drizzle-orm';
import { db } from './index.ts';
import {
  companies,
  employees,
  payrollEntries,
  payrollRuns,
  processedInvoices,
  users,
} from './schema.ts';
import { createInitialWorkspaceState } from '../data/seedData.ts';
import { getPeriodLabels, makePeriodKey } from '../lib/payrollEngine.ts';
import type {
  CompanyLegalForm,
  CompanyMonthlyStatus,
  CompanyRecord,
  EmployeePayrollInput,
  InvoiceCategory,
  PayrollRunConfig,
  ProcessedInvoiceRecord,
  SzjaExemptionType,
  VatRate,
  WorkspaceState,
} from '../types/accounting.ts';

function scopeId(userId: number, localId: string): string {
  return `u${userId}__${localId}`;
}

function unscopeId(userId: number, scopedId: string): string {
  const prefix = `u${userId}__`;
  return scopedId.startsWith(prefix) ? scopedId.slice(prefix.length) : scopedId;
}

export async function getOrCreateUser(uid: string, email: string) {
  try {
    const result = await db
      .insert(users)
      .values({ uid, email })
      .onConflictDoUpdate({
        target: users.uid,
        set: { email },
      })
      .returning();
    return result[0];
  } catch (error) {
    console.error('Database user upsert failed:', error);
    throw new Error('Database authentication sync failed. Please try again later.', {
      cause: error,
    });
  }
}

export async function saveWorkspaceForUser(userId: number, state: WorkspaceState): Promise<void> {
  try {
    for (const c of state.companies) {
      const scopedCompanyId = scopeId(userId, c.id);
      await db
        .insert(companies)
        .values({
          id: scopedCompanyId,
          userId,
          name: c.name,
          legalForm: c.legalForm,
          taxId: c.taxId,
          sector: c.sector,
          monthlyStatus: c.monthlyStatus,
          missingDocsJson: JSON.stringify(c.missingDocs),
          navDeadline: c.navDeadline,
          contactName: c.contactName,
        })
        .onConflictDoUpdate({
          target: companies.id,
          set: {
            name: c.name,
            legalForm: c.legalForm,
            taxId: c.taxId,
            sector: c.sector,
            monthlyStatus: c.monthlyStatus,
            missingDocsJson: JSON.stringify(c.missingDocs),
            navDeadline: c.navDeadline,
            contactName: c.contactName,
          },
        });
    }

    // Persist all monthly payroll runs & entries across periods
    for (const [periodKey, run] of Object.entries(state.payrollRunsByKey)) {
      const scopedCompanyId = scopeId(userId, run.companyId);
      const scopedRunId = scopeId(userId, run.id);

      await db
        .insert(payrollRuns)
        .values({
          id: scopedRunId,
          companyId: scopedCompanyId,
          userId,
          period: run.period,
          workingDays: run.workingDays,
          eurHufRate: String(run.eurHufRate),
          rateSource: run.rateSource,
          dailyEurRate: String(run.dailyEurRate),
          domesticHufRate: run.domesticHufRate,
          fuelCapHuf: run.fuelCapHuf,
          payoutDate: run.payoutDate,
          status: run.status,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: payrollRuns.id,
          set: {
            workingDays: run.workingDays,
            eurHufRate: String(run.eurHufRate),
            rateSource: run.rateSource,
            dailyEurRate: String(run.dailyEurRate),
            domesticHufRate: run.domesticHufRate,
            fuelCapHuf: run.fuelCapHuf,
            payoutDate: run.payoutDate,
            status: run.status,
            updatedAt: new Date(),
          },
        });

      const entries = state.entriesByKey[periodKey] ?? [];
      for (const e of entries) {
        const scopedEmpId = scopeId(userId, e.employeeId);
        await db
          .insert(employees)
          .values({
            id: scopedEmpId,
            companyId: scopedCompanyId,
            userId,
            name: e.name,
            taxId: e.taxId,
            role: e.role,
            employmentType: e.employmentType,
            isDriver: e.isDriver,
            szjaExemption: e.szjaExemption,
            familyTaxAllowanceHuf: e.familyTaxAllowanceHuf,
          })
          .onConflictDoUpdate({
            target: employees.id,
            set: {
              name: e.name,
              taxId: e.taxId,
              role: e.role,
              employmentType: e.employmentType,
              isDriver: e.isDriver,
              szjaExemption: e.szjaExemption,
              familyTaxAllowanceHuf: e.familyTaxAllowanceHuf,
            },
          });

        const scopedEntryId = scopeId(userId, e.id);
        await db
          .insert(payrollEntries)
          .values({
            id: scopedEntryId,
            payrollRunId: scopedRunId,
            employeeId: scopedEmpId,
            userId,
            foreignDays: e.foreignDays,
            domesticDays: e.domesticDays,
            leaveDaysText: e.leaveDaysText,
            unpaidAbsenceDays: e.unpaidAbsenceDays,
            paidLeaveDays: e.paidLeaveDays,
            workedDays: e.workedDays,
            workedHours: String(e.workedHours),
            workedTimeWageHuf: e.workedTimeWageHuf,
            wageSupplementHuf: e.wageSupplementHuf,
            paidLeaveWageHuf: e.paidLeaveWageHuf,
            fuelSavingsHuf: e.fuelSavingsHuf,
            salaryAdvanceHuf: e.salaryAdvanceHuf,
            szjaExemption: e.szjaExemption,
            familyTaxAllowanceHuf: e.familyTaxAllowanceHuf,
            notes: e.notes,
            updatedAt: new Date(),
          })
          .onConflictDoUpdate({
            target: payrollEntries.id,
            set: {
              foreignDays: e.foreignDays,
              domesticDays: e.domesticDays,
              leaveDaysText: e.leaveDaysText,
              unpaidAbsenceDays: e.unpaidAbsenceDays,
              paidLeaveDays: e.paidLeaveDays,
              workedDays: e.workedDays,
              workedHours: String(e.workedHours),
              workedTimeWageHuf: e.workedTimeWageHuf,
              wageSupplementHuf: e.wageSupplementHuf,
              paidLeaveWageHuf: e.paidLeaveWageHuf,
              fuelSavingsHuf: e.fuelSavingsHuf,
              salaryAdvanceHuf: e.salaryAdvanceHuf,
              szjaExemption: e.szjaExemption,
              familyTaxAllowanceHuf: e.familyTaxAllowanceHuf,
              notes: e.notes,
              updatedAt: new Date(),
            },
          });
      }
    }

    for (const inv of state.invoices) {
      const scopedInvId = scopeId(userId, inv.id);
      const scopedCompanyId = scopeId(userId, inv.companyId);
      await db
        .insert(processedInvoices)
        .values({
          id: scopedInvId,
          companyId: scopedCompanyId,
          userId,
          fileName: inv.fileName,
          supplierName: inv.supplierName,
          supplierTaxId: inv.supplierTaxId,
          invoiceNumber: inv.invoiceNumber,
          issueDate: inv.issueDate,
          fulfillmentDate: inv.fulfillmentDate,
          currency: inv.currency,
          netAmount: String(inv.netAmount),
          vatRate: inv.vatRate,
          vatAmount: String(inv.vatAmount),
          grossAmount: String(inv.grossAmount),
          category: inv.category,
          fieldConfidencesJson: JSON.stringify(inv.confidences),
          status: inv.status,
        })
        .onConflictDoUpdate({
          target: processedInvoices.id,
          set: {
            supplierName: inv.supplierName,
            supplierTaxId: inv.supplierTaxId,
            invoiceNumber: inv.invoiceNumber,
            issueDate: inv.issueDate,
            fulfillmentDate: inv.fulfillmentDate,
            currency: inv.currency,
            netAmount: String(inv.netAmount),
            vatRate: inv.vatRate,
            vatAmount: String(inv.vatAmount),
            grossAmount: String(inv.grossAmount),
            category: inv.category,
            fieldConfidencesJson: JSON.stringify(inv.confidences),
            status: inv.status,
          },
        });
    }
  } catch (error) {
    console.error('Database workspace sync failed:', error);
    throw new Error('Failed to persist workspace records to PostgreSQL.', { cause: error });
  }
}

export async function loadOrSeedWorkspaceForUser(userId: number): Promise<WorkspaceState> {
  try {
    const existingCompanies = await db
      .select()
      .from(companies)
      .where(eq(companies.userId, userId));

    if (existingCompanies.length === 0) {
      const seed = createInitialWorkspaceState();
      await saveWorkspaceForUser(userId, seed);
      return seed;
    }

    const [empRows, runRows, entryRows, invRows] = await Promise.all([
      db.select().from(employees).where(eq(employees.userId, userId)),
      db.select().from(payrollRuns).where(eq(payrollRuns.userId, userId)),
      db.select().from(payrollEntries).where(eq(payrollEntries.userId, userId)),
      db.select().from(processedInvoices).where(eq(processedInvoices.userId, userId)),
    ]);

    const empMap = new Map(empRows.map((e) => [e.id, e]));
    const empCountByCompany = new Map<string, number>();
    for (const e of empRows) {
      const cid = unscopeId(userId, e.companyId);
      empCountByCompany.set(cid, (empCountByCompany.get(cid) ?? 0) + 1);
    }

    const mappedCompanies: CompanyRecord[] = existingCompanies.map((c) => {
      const localId = unscopeId(userId, c.id);
      let missingDocs: string[] = [];
      try {
        missingDocs = JSON.parse(c.missingDocsJson);
      } catch {
        missingDocs = [];
      }
      return {
        id: localId,
        name: c.name,
        legalForm: c.legalForm as CompanyLegalForm,
        taxId: c.taxId,
        sector: c.sector,
        monthlyStatus: c.monthlyStatus as CompanyMonthlyStatus,
        missingDocs,
        navDeadline: c.navDeadline,
        contactName: c.contactName,
        employeeCount: empCountByCompany.get(localId) ?? 0,
      };
    });

    const activePeriodByCompany: Record<string, string> = {};
    const payrollRunsByKey: Record<string, PayrollRunConfig> = {};
    const runKeyLookup = new Map<string, string>();

    for (const r of runRows) {
      const cid = unscopeId(userId, r.companyId);
      const key = makePeriodKey(cid, r.period);
      const meta = getPeriodLabels(r.period);
      runKeyLookup.set(r.id, key);
      payrollRunsByKey[key] = {
        id: unscopeId(userId, r.id),
        companyId: cid,
        period: r.period,
        periodLabelHu: meta.labelHu,
        periodLabelEn: meta.labelEn,
        workingDays: r.workingDays,
        eurHufRate: Number(r.eurHufRate),
        rateSource: r.rateSource,
        rateDate: r.payoutDate,
        rateLocked: r.period === '2026-11',
        dailyEurRate: Number(r.dailyEurRate),
        domesticHufRate: r.domesticHufRate,
        fuelCapHuf: r.fuelCapHuf,
        payoutDate: r.payoutDate,
        cashRounding5Huf: true,
        status: r.status as 'draft' | 'verified' | 'exported',
      };
      // Prefer latest period (lexicographic YYYY-MM)
      if (!activePeriodByCompany[cid] || r.period > activePeriodByCompany[cid]) {
        activePeriodByCompany[cid] = r.period;
      }
    }

    const entriesByKey: Record<string, EmployeePayrollInput[]> = {};
    for (const entry of entryRows) {
      const key = runKeyLookup.get(entry.payrollRunId);
      const emp = empMap.get(entry.employeeId);
      if (!key || !emp) continue;
      if (!entriesByKey[key]) entriesByKey[key] = [];
      entriesByKey[key].push({
        id: unscopeId(userId, entry.id),
        employeeId: unscopeId(userId, emp.id),
        name: emp.name,
        taxId: emp.taxId,
        role: emp.role,
        employmentType: emp.employmentType,
        isDriver: emp.isDriver,
        foreignDays: entry.foreignDays,
        domesticDays: entry.domesticDays,
        leaveDaysText: entry.leaveDaysText,
        unpaidAbsenceDays: entry.unpaidAbsenceDays,
        paidLeaveDays: entry.paidLeaveDays,
        workedDays: entry.workedDays,
        workedHours: Number(entry.workedHours),
        workedTimeWageHuf: entry.workedTimeWageHuf,
        wageSupplementHuf: entry.wageSupplementHuf,
        paidLeaveWageHuf: entry.paidLeaveWageHuf,
        fuelSavingsHuf: entry.fuelSavingsHuf,
        salaryAdvanceHuf: entry.salaryAdvanceHuf,
        szjaExemption: entry.szjaExemption as SzjaExemptionType,
        familyTaxAllowanceHuf: entry.familyTaxAllowanceHuf,
        notes: entry.notes,
      });
    }

    const mappedInvoices: ProcessedInvoiceRecord[] = invRows.map((inv) => {
      let confidences = {
        supplierName: 98,
        supplierTaxId: 98,
        invoiceNumber: 98,
        issueDate: 98,
        fulfillmentDate: 98,
        netAmount: 98,
        vatRate: 98,
        vatAmount: 98,
        grossAmount: 98,
        category: 98,
      };
      try {
        confidences = JSON.parse(inv.fieldConfidencesJson);
      } catch {
        // default confidences
      }
      return {
        id: unscopeId(userId, inv.id),
        companyId: unscopeId(userId, inv.companyId),
        fileName: inv.fileName,
        supplierName: inv.supplierName,
        supplierTaxId: inv.supplierTaxId,
        invoiceNumber: inv.invoiceNumber,
        issueDate: inv.issueDate,
        fulfillmentDate: inv.fulfillmentDate,
        currency: (inv.currency === 'EUR' ? 'EUR' : 'HUF') as 'HUF' | 'EUR',
        netAmount: Number(inv.netAmount),
        vatRate: (Number(inv.vatRate) as VatRate) || 27,
        vatAmount: Number(inv.vatAmount),
        grossAmount: Number(inv.grossAmount),
        category: inv.category as InvoiceCategory,
        confidences,
        status: inv.status === 'confirmed' ? 'confirmed' : 'needs_review',
        createdAt: inv.createdAt?.toISOString() ?? new Date().toISOString(),
      };
    });

    const activeCompanyId =
      mappedCompanies.find((c) => c.id === 'trans-katona-kft')?.id ??
      mappedCompanies[0]?.id ??
      'trans-katona-kft';

    return {
      companies: mappedCompanies,
      activeCompanyId,
      activePeriodByCompany,
      payrollRunsByKey,
      entriesByKey,
      invoices: mappedInvoices,
    };
  } catch (error) {
    console.error('Database workspace load failed:', error);
    throw new Error('Failed to load workspace records from PostgreSQL.', { cause: error });
  }
}

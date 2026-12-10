import { relations } from 'drizzle-orm';
import { boolean, integer, pgTable, serial, text, timestamp } from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  createdAt: timestamp('created_at').defaultNow(),
});

export const companies = pgTable('companies', {
  id: text('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  name: text('name').notNull(),
  legalForm: text('legal_form').notNull(),
  taxId: text('tax_id').notNull(),
  sector: text('sector').notNull(),
  monthlyStatus: text('monthly_status').notNull(),
  missingDocsJson: text('missing_docs_json').notNull().default('[]'),
  navDeadline: text('nav_deadline').notNull(),
  contactName: text('contact_name').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow(),
});

export const employees = pgTable('employees', {
  id: text('id').primaryKey(),
  companyId: text('company_id')
    .references(() => companies.id, { onDelete: 'cascade' })
    .notNull(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  name: text('name').notNull(),
  taxId: text('tax_id').notNull(),
  role: text('role').notNull(),
  employmentType: text('employment_type').notNull(),
  isDriver: boolean('is_driver').notNull().default(true),
  szjaExemption: text('szja_exemption').notNull().default('none'),
  familyTaxAllowanceHuf: integer('family_tax_allowance_huf').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow(),
});

export const payrollRuns = pgTable('payroll_runs', {
  id: text('id').primaryKey(),
  companyId: text('company_id')
    .references(() => companies.id, { onDelete: 'cascade' })
    .notNull(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  period: text('period').notNull(),
  workingDays: integer('working_days').notNull(),
  eurHufRate: text('eur_huf_rate').notNull(),
  rateSource: text('rate_source').notNull(),
  dailyEurRate: text('daily_eur_rate').notNull(),
  domesticHufRate: integer('domestic_huf_rate').notNull(),
  fuelCapHuf: integer('fuel_cap_huf').notNull(),
  payoutDate: text('payout_date').notNull(),
  status: text('status').notNull(),
  updatedAt: timestamp('updated_at').defaultNow(),
});

export const payrollEntries = pgTable('payroll_entries', {
  id: text('id').primaryKey(),
  payrollRunId: text('payroll_run_id')
    .references(() => payrollRuns.id, { onDelete: 'cascade' })
    .notNull(),
  employeeId: text('employee_id')
    .references(() => employees.id, { onDelete: 'cascade' })
    .notNull(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  foreignDays: integer('foreign_days').notNull().default(0),
  domesticDays: integer('domestic_days').notNull().default(0),
  leaveDaysText: text('leave_days_text').notNull().default(''),
  unpaidAbsenceDays: integer('unpaid_absence_days').notNull().default(0),
  paidLeaveDays: integer('paid_leave_days').notNull().default(0),
  workedDays: integer('worked_days').notNull().default(0),
  workedHours: text('worked_hours').notNull().default('0'),
  workedTimeWageHuf: integer('worked_time_wage_huf').notNull().default(0),
  wageSupplementHuf: integer('wage_supplement_huf').notNull().default(0),
  paidLeaveWageHuf: integer('paid_leave_wage_huf').notNull().default(0),
  fuelSavingsHuf: integer('fuel_savings_huf').notNull().default(0),
  salaryAdvanceHuf: integer('salary_advance_huf').notNull().default(0),
  szjaExemption: text('szja_exemption').notNull().default('none'),
  familyTaxAllowanceHuf: integer('family_tax_allowance_huf').notNull().default(0),
  notes: text('notes').notNull().default(''),
  updatedAt: timestamp('updated_at').defaultNow(),
});

export const processedInvoices = pgTable('processed_invoices', {
  id: text('id').primaryKey(),
  companyId: text('company_id')
    .references(() => companies.id, { onDelete: 'cascade' })
    .notNull(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  fileName: text('file_name').notNull(),
  supplierName: text('supplier_name').notNull(),
  supplierTaxId: text('supplier_tax_id').notNull(),
  invoiceNumber: text('invoice_number').notNull(),
  issueDate: text('issue_date').notNull(),
  fulfillmentDate: text('fulfillment_date').notNull(),
  currency: text('currency').notNull(),
  netAmount: text('net_amount').notNull(),
  vatRate: integer('vat_rate').notNull(),
  vatAmount: text('vat_amount').notNull(),
  grossAmount: text('gross_amount').notNull(),
  category: text('category').notNull(),
  fieldConfidencesJson: text('field_confidences_json').notNull(),
  status: text('status').notNull(),
  createdAt: timestamp('created_at').defaultNow(),
});

export const usersRelations = relations(users, ({ many }) => ({
  companies: many(companies),
  employees: many(employees),
  payrollRuns: many(payrollRuns),
  payrollEntries: many(payrollEntries),
  processedInvoices: many(processedInvoices),
}));

export const companiesRelations = relations(companies, ({ one, many }) => ({
  owner: one(users, { fields: [companies.userId], references: [users.id] }),
  employees: many(employees),
  payrollRuns: many(payrollRuns),
  processedInvoices: many(processedInvoices),
}));

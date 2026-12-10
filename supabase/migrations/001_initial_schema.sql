-- MérlegPro: Hungarian Accounting & International Transport Payroll Schema
-- Compatible with Supabase PostgreSQL + Row-Level Security (RLS)

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS public.companies (
  id TEXT PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  legal_form TEXT NOT NULL CHECK (legal_form IN ('Kft', 'Bt', 'Zrt', 'EV')),
  tax_id TEXT NOT NULL CHECK (tax_id ~ '^[0-9]{8}-[0-9]-[0-9]{2}$'),
  sector TEXT NOT NULL,
  monthly_status TEXT NOT NULL DEFAULT 'docs_received' CHECK (monthly_status IN ('docs_received', 'payroll_ready', 'nav_deadline')),
  missing_docs_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  nav_deadline DATE NOT NULL,
  contact_name TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.employees (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  tax_id TEXT NOT NULL,
  role TEXT NOT NULL,
  employment_type TEXT NOT NULL DEFAULT '1 főfoglalkozású',
  is_driver BOOLEAN NOT NULL DEFAULT true,
  szja_exemption TEXT NOT NULL DEFAULT 'none' CHECK (szja_exemption IN ('none', 'under25', 'mother4')),
  family_tax_allowance_huf INTEGER NOT NULL DEFAULT 0 CHECK (family_tax_allowance_huf >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.payroll_runs (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  period TEXT NOT NULL,
  working_days INTEGER NOT NULL CHECK (working_days BETWEEN 1 AND 31),
  eur_huf_rate NUMERIC(10, 4) NOT NULL CHECK (eur_huf_rate > 0),
  rate_source TEXT NOT NULL DEFAULT 'MNB',
  daily_eur_rate NUMERIC(10, 2) NOT NULL DEFAULT 85.00,
  domestic_huf_rate INTEGER NOT NULL DEFAULT 9000,
  fuel_cap_huf INTEGER NOT NULL DEFAULT 100000,
  payout_date DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'verified', 'exported')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.payroll_entries (
  id TEXT PRIMARY KEY,
  payroll_run_id TEXT NOT NULL REFERENCES public.payroll_runs(id) ON DELETE CASCADE,
  employee_id TEXT NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  foreign_days INTEGER NOT NULL DEFAULT 0 CHECK (foreign_days >= 0),
  domestic_days INTEGER NOT NULL DEFAULT 0 CHECK (domestic_days >= 0),
  leave_days_text TEXT NOT NULL DEFAULT '',
  unpaid_absence_days INTEGER NOT NULL DEFAULT 0 CHECK (unpaid_absence_days >= 0),
  paid_leave_days INTEGER NOT NULL DEFAULT 0 CHECK (paid_leave_days >= 0),
  worked_days INTEGER NOT NULL DEFAULT 0 CHECK (worked_days >= 0),
  worked_hours NUMERIC(6, 2) NOT NULL DEFAULT 0,
  worked_time_wage_huf INTEGER NOT NULL DEFAULT 0,
  wage_supplement_huf INTEGER NOT NULL DEFAULT 0,
  paid_leave_wage_huf INTEGER NOT NULL DEFAULT 0,
  fuel_savings_huf INTEGER NOT NULL DEFAULT 0,
  salary_advance_huf INTEGER NOT NULL DEFAULT 0,
  szja_exemption TEXT NOT NULL DEFAULT 'none',
  family_tax_allowance_huf INTEGER NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.processed_invoices (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  file_name TEXT NOT NULL,
  supplier_name TEXT NOT NULL,
  supplier_tax_id TEXT NOT NULL,
  invoice_number TEXT NOT NULL,
  issue_date DATE NOT NULL,
  fulfillment_date DATE NOT NULL,
  currency TEXT NOT NULL CHECK (currency IN ('HUF', 'EUR')),
  net_amount NUMERIC(14, 2) NOT NULL,
  vat_rate INTEGER NOT NULL CHECK (vat_rate IN (0, 5, 18, 27)),
  vat_amount NUMERIC(14, 2) NOT NULL,
  gross_amount NUMERIC(14, 2) NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('Üzemanyag', 'Útdíj', 'Szerviz', 'Irodaszer', 'Egyéb')),
  field_confidences_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'needs_review' CHECK (status IN ('needs_review', 'confirmed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Enable Row-Level Security on all tenant tables
ALTER TABLE public.companies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employees ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payroll_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payroll_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.processed_invoices ENABLE ROW LEVEL SECURITY;

-- Strict tenant isolation policies (auth.uid() = user_id)
CREATE POLICY "companies_owner_isolation" ON public.companies
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY "employees_owner_isolation" ON public.employees
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY "payroll_runs_owner_isolation" ON public.payroll_runs
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY "payroll_entries_owner_isolation" ON public.payroll_entries
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY "processed_invoices_owner_isolation" ON public.processed_invoices
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE INDEX IF NOT EXISTS idx_companies_user ON public.companies(user_id);
CREATE INDEX IF NOT EXISTS idx_employees_company ON public.employees(company_id);
CREATE INDEX IF NOT EXISTS idx_payroll_runs_company ON public.payroll_runs(company_id);
CREATE INDEX IF NOT EXISTS idx_payroll_entries_run ON public.payroll_entries(payroll_run_id);
CREATE INDEX IF NOT EXISTS idx_processed_invoices_company ON public.processed_invoices(company_id);

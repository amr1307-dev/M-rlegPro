import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { Toaster, toast } from 'sonner';
import {
  Building2,
  Cloud,
  Download,
  Landmark,
  LogIn,
  LogOut,
  Menu,
  ReceiptText,
  Table2,
  X,
} from 'lucide-react';
import type {
  CompanyRecord,
  EmployeePayrollInput,
  Language,
  PayrollEntryWithCalc,
  PayrollRunConfig,
  ProcessedInvoiceRecord,
  WorkspaceState,
} from './types/accounting.ts';
import { createInitialWorkspaceState, migrateWorkspaceState } from './data/seedData.ts';
import {
  calculateEmployeePayroll,
  clonePreviousMonthPayroll,
  getNextPeriod,
  getPeriodLabels,
  makePeriodKey,
} from './lib/payrollEngine.ts';
import { getTranslations } from './lib/i18n.ts';
import { auth, authFetch, logOut, signInWithGoogle } from './lib/firebase.ts';
import { ClientHubModule } from './components/ClientHubModule.tsx';
import { PayrollSheetModule } from './components/PayrollSheetModule.tsx';
import { BerprogramBridgeModule } from './components/BerprogramBridgeModule.tsx';
import { InvoiceScannerModule } from './components/InvoiceScannerModule.tsx';
import { ExportCenterDrawer } from './components/ExportCenterDrawer.tsx';
import { ClientReportModal } from './components/ClientReportModal.tsx';
import { Button } from './components/ui/primitives.tsx';

type ActiveModule = 'hub' | 'payroll' | 'bridge' | 'invoices';

const LOCAL_STORAGE_KEY = 'merlegpro_workspace_v2';
const LEGACY_STORAGE_KEY = 'merlegpro_workspace_v1';
const queryClient = new QueryClient();

function loadLocalWorkspace(): WorkspaceState {
  try {
    const raw =
      window.localStorage.getItem(LOCAL_STORAGE_KEY) ??
      window.localStorage.getItem(LEGACY_STORAGE_KEY);
    if (raw) {
      return migrateWorkspaceState(JSON.parse(raw));
    }
  } catch {
    // fallback to verified initial seed
  }
  return createInitialWorkspaceState();
}

function AccountingPlatform() {
  const [lang, setLang] = useState<Language>('hu');
  const [activeModule, setActiveModule] = useState<ActiveModule>('payroll');
  const [workspace, setWorkspace] = useState<WorkspaceState>(() => loadLocalWorkspace());
  const [selectedBridgeEmpId, setSelectedBridgeEmpId] = useState<string | null>('emp-hollo-jozsef');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Universal Export Center Drawer & AI Client Summary Report Modal
  const [exportDrawerOpen, setExportDrawerOpen] = useState(false);
  const [reportCompanyId, setReportCompanyId] = useState<string | null>(null);

  // Firebase Auth & Cloud SQL PostgreSQL sync state
  const [user, setUser] = useState<User | null>(null);
  const [syncingCloud, setSyncingCloud] = useState(false);

  const t = getTranslations(lang);

  // Persist locally on every edit for instant offline resilience
  useEffect(() => {
    try {
      window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(workspace));
    } catch {
      // ignore quota errors
    }
  }, [workspace]);

  // Listen for Firebase Auth state & auto-load from Cloud SQL PostgreSQL
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (currentUser) => {
      setUser(currentUser);
      if (currentUser) {
        try {
          setSyncingCloud(true);
          const res = await authFetch('/api/workspace');
          if (res.ok) {
            const data = await res.json();
            if (data?.workspace?.companies?.length) {
              setWorkspace(migrateWorkspaceState(data.workspace));
            }
          }
        } catch {
          // Graceful offline fallback: stay on localStorage seamlessly
        } finally {
          setSyncingCloud(false);
        }
      }
    });
    return () => unsub();
  }, []);

  const syncToPostgres = useCallback(
    async (nextState: WorkspaceState, showToast = false) => {
      if (!auth.currentUser) return;
      try {
        setSyncingCloud(true);
        const res = await authFetch('/api/workspace/sync', {
          method: 'PUT',
          body: JSON.stringify({ workspace: nextState }),
        });
        if (!res.ok) throw new Error('Sync failed');
        if (showToast) {
          toast.success(
            lang === 'hu'
              ? 'Adatok sikeresen mentve a PostgreSQL adatbázisba.'
              : 'Workspace saved to PostgreSQL.',
          );
        }
      } catch {
        if (showToast) {
          toast.error(
            lang === 'hu'
              ? 'Felhő szinkronizáció sikertelen — helyi mentés aktív.'
              : 'Cloud sync unavailable — changes saved locally.',
          );
        }
      } finally {
        setSyncingCloud(false);
      }
    },
    [lang],
  );

  const updateWorkspace = useCallback(
    (updater: (prev: WorkspaceState) => WorkspaceState) => {
      setWorkspace((prev) => {
        const next = updater(prev);
        void syncToPostgres(next, false);
        return next;
      });
    },
    [syncToPostgres],
  );

  const activeCompany: CompanyRecord = useMemo(() => {
    return (
      workspace.companies.find((c) => c.id === workspace.activeCompanyId) ??
      workspace.companies[0]
    );
  }, [workspace.companies, workspace.activeCompanyId]);

  const activePeriod = workspace.activePeriodByCompany[activeCompany.id] ?? '2026-11';
  const activePeriodKey = makePeriodKey(activeCompany.id, activePeriod);

  const availablePeriods = useMemo(() => {
    const prefix = `${activeCompany.id}::`;
    const found = Object.keys(workspace.payrollRunsByKey)
      .filter((k) => k.startsWith(prefix))
      .map((k) => k.slice(prefix.length))
      .sort();
    return found.length > 0 ? found : [activePeriod];
  }, [workspace.payrollRunsByKey, activeCompany.id, activePeriod]);

  const getRunForCompanyPeriod = useCallback(
    (companyId: string, period: string): PayrollRunConfig => {
      const key = makePeriodKey(companyId, period);
      const existing = workspace.payrollRunsByKey[key];
      if (existing) return existing;
      const meta = getPeriodLabels(period);
      return {
        id: `run-${companyId}-${period}`,
        companyId,
        period,
        periodLabelHu: meta.labelHu,
        periodLabelEn: meta.labelEn,
        workingDays: meta.workingDays,
        eurHufRate: 370.25,
        rateSource: 'MNB Hivatalos',
        rateDate: '2026-11-30',
        rateLocked: false,
        dailyEurRate: 85,
        domesticHufRate: 9000,
        fuelCapHuf: 100000,
        payoutDate: meta.defaultPayoutDate,
        cashRounding5Huf: true,
        status: 'draft',
      };
    },
    [workspace.payrollRunsByKey],
  );

  const activeRun: PayrollRunConfig = useMemo(
    () => getRunForCompanyPeriod(activeCompany.id, activePeriod),
    [getRunForCompanyPeriod, activeCompany.id, activePeriod],
  );

  const activeEntries = useMemo(
    () => workspace.entriesByKey[activePeriodKey] ?? [],
    [workspace.entriesByKey, activePeriodKey],
  );

  const calculatedRows: PayrollEntryWithCalc[] = useMemo(() => {
    return activeEntries.map((input) => ({
      input,
      calc: calculateEmployeePayroll(input, activeRun),
    }));
  }, [activeEntries, activeRun]);

  const activeCompanyInvoices = useMemo(
    () => workspace.invoices.filter((inv) => inv.companyId === activeCompany.id),
    [workspace.invoices, activeCompany.id],
  );

  // Report Modal Context (supports generating report for ANY company from Client Hub or active company)
  const reportContext = useMemo(() => {
    if (!reportCompanyId) return null;
    const comp = workspace.companies.find((c) => c.id === reportCompanyId);
    if (!comp) return null;
    const period = workspace.activePeriodByCompany[comp.id] ?? '2026-11';
    const run = getRunForCompanyPeriod(comp.id, period);
    const entries = workspace.entriesByKey[makePeriodKey(comp.id, period)] ?? [];
    const rows = entries.map((input) => ({
      input,
      calc: calculateEmployeePayroll(input, run),
    }));
    const invs = workspace.invoices.filter((i) => i.companyId === comp.id);
    return { company: comp, run, rows, invoices: invs };
  }, [
    reportCompanyId,
    workspace.companies,
    workspace.activePeriodByCompany,
    workspace.entriesByKey,
    workspace.invoices,
    getRunForCompanyPeriod,
  ]);

  // Handlers
  const handleSelectCompany = (companyId: string, openPayroll = false) => {
    updateWorkspace((prev) => ({ ...prev, activeCompanyId: companyId }));
    setSelectedBridgeEmpId(null);
    if (openPayroll) {
      setActiveModule('payroll');
    }
  };

  const handleSelectPeriod = (period: string) => {
    updateWorkspace((prev) => ({
      ...prev,
      activePeriodByCompany: {
        ...prev.activePeriodByCompany,
        [activeCompany.id]: period,
      },
    }));
  };

  const handleClonePreviousMonth = () => {
    const targetPeriod = getNextPeriod(activePeriod);
    const targetKey = makePeriodKey(activeCompany.id, targetPeriod);
    const cloned = clonePreviousMonthPayroll(activeRun, activeEntries, targetPeriod);

    updateWorkspace((prev) => ({
      ...prev,
      activePeriodByCompany: {
        ...prev.activePeriodByCompany,
        [activeCompany.id]: targetPeriod,
      },
      payrollRunsByKey: {
        ...prev.payrollRunsByKey,
        [targetKey]: cloned.run,
      },
      entriesByKey: {
        ...prev.entriesByKey,
        [targetKey]: cloned.entries,
      },
    }));

    toast.success(
      lang === 'hu'
        ? `${cloned.run.periodLabelHu} létrehozva: ${cloned.entries.length} dolgozó, alapbérek és kedvezmények átmásolva, változó napok nullázva.`
        : `${cloned.run.periodLabelEn} created: ${cloned.entries.length} employees, fixed wages & exemptions cloned, variable days reset to 0.`,
    );
  };

  const handleAddCompany = (company: CompanyRecord) => {
    const defaultKey = makePeriodKey(company.id, '2026-11');
    updateWorkspace((prev) => ({
      ...prev,
      companies: [company, ...prev.companies],
      activePeriodByCompany: {
        ...prev.activePeriodByCompany,
        [company.id]: '2026-11',
      },
      payrollRunsByKey: {
        ...prev.payrollRunsByKey,
        [defaultKey]: {
          id: `run-${company.id}-2026-11`,
          companyId: company.id,
          period: '2026-11',
          periodLabelHu: '2026. november',
          periodLabelEn: 'November 2026',
          workingDays: 21,
          eurHufRate: 370.25,
          rateSource: 'MNB Hivatalos',
          rateDate: '2026-11-30',
          rateLocked: false,
          dailyEurRate: 85,
          domesticHufRate: 9000,
          fuelCapHuf: 100000,
          payoutDate: '2026-12-05',
          cashRounding5Huf: true,
          status: 'draft',
        },
      },
      entriesByKey: {
        ...prev.entriesByKey,
        [defaultKey]: [
          {
            id: `entry-${company.id}-2026-11-1`,
            employeeId: `emp-${company.id}-1`,
            name: company.contactName,
            taxId: '8405519203',
            role: 'Ügyvezető',
            employmentType: '1 főfoglalkozású',
            isDriver: false,
            foreignDays: 0,
            domesticDays: 0,
            leaveDaysText: '',
            unpaidAbsenceDays: 0,
            paidLeaveDays: 0,
            workedDays: 21,
            workedHours: 168,
            workedTimeWageHuf: 480000,
            wageSupplementHuf: 0,
            paidLeaveWageHuf: 0,
            fuelSavingsHuf: 0,
            salaryAdvanceHuf: 0,
            szjaExemption: 'none',
            familyTaxAllowanceHuf: 0,
            notes: '',
          },
        ],
      },
    }));
  };

  const handleUpdateCompany = (companyId: string, patch: Partial<CompanyRecord>) => {
    updateWorkspace((prev) => ({
      ...prev,
      companies: prev.companies.map((c) => (c.id === companyId ? { ...c, ...patch } : c)),
    }));
  };

  const handleUpdateRun = (patch: Partial<PayrollRunConfig>) => {
    updateWorkspace((prev) => ({
      ...prev,
      payrollRunsByKey: {
        ...prev.payrollRunsByKey,
        [activePeriodKey]: {
          ...activeRun,
          ...patch,
        },
      },
    }));
  };

  const handleUpdateEntry = (entryId: string, patch: Partial<EmployeePayrollInput>) => {
    updateWorkspace((prev) => ({
      ...prev,
      entriesByKey: {
        ...prev.entriesByKey,
        [activePeriodKey]: (prev.entriesByKey[activePeriodKey] ?? []).map((e) =>
          e.id === entryId ? { ...e, ...patch } : e,
        ),
      },
    }));
  };

  const handleAddEmployee = (employee: EmployeePayrollInput) => {
    updateWorkspace((prev) => {
      const nextList = [...(prev.entriesByKey[activePeriodKey] ?? []), employee];
      return {
        ...prev,
        companies: prev.companies.map((c) =>
          c.id === activeCompany.id ? { ...c, employeeCount: nextList.length } : c,
        ),
        entriesByKey: {
          ...prev.entriesByKey,
          [activePeriodKey]: nextList,
        },
      };
    });
  };

  const handleAddInvoice = (invoice: ProcessedInvoiceRecord) => {
    updateWorkspace((prev) => ({
      ...prev,
      invoices: [invoice, ...prev.invoices],
    }));
  };

  const handleUpdateInvoice = (id: string, patch: Partial<ProcessedInvoiceRecord>) => {
    updateWorkspace((prev) => ({
      ...prev,
      invoices: prev.invoices.map((inv) => (inv.id === id ? { ...inv, ...patch } : inv)),
    }));
  };

  const handleGoogleLogin = async () => {
    try {
      await signInWithGoogle();
      toast.success(lang === 'hu' ? 'Sikeres bejelentkezés.' : 'Signed in with Google.');
    } catch {
      toast.error(
        lang === 'hu'
          ? 'Bejelentkezés megszakítva — helyi munkamenet aktív.'
          : 'Sign-in cancelled — local workspace remains active.',
      );
    }
  };

  const handleSignOut = async () => {
    await logOut();
    toast.success(lang === 'hu' ? 'Kijelentkezve.' : 'Signed out.');
  };

  const navItems: Array<{
    id: ActiveModule;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'hub', label: t.navHub, icon: Building2 },
    { id: 'payroll', label: t.navPayroll, icon: Table2 },
    { id: 'bridge', label: t.navBridge, icon: Landmark },
    { id: 'invoices', label: t.navInvoices, icon: ReceiptText },
  ];

  const activeModuleTitle = navItems.find((n) => n.id === activeModule)?.label ?? '';

  return (
    <div className="flex min-h-screen bg-[#FAFAF9] text-[#0F172A]">
      <Toaster position="bottom-right" richColors />

      {/* Mobile Sidebar Overlay */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/30 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Left Sidebar Navigation (256px desktop) */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-64 flex-col border-r border-[#E5E7EB] bg-white transition-transform duration-150 lg:static lg:translate-x-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Brand Zone */}
        <div className="flex h-16 items-center justify-between border-b border-[#E5E7EB] px-5">
          <button
            type="button"
            onClick={() => setActiveModule('hub')}
            className="text-lg font-bold tracking-tight text-[#0F172A] whitespace-nowrap cursor-pointer"
          >
            MérlegPro
          </button>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="rounded p-1 text-slate-400 hover:bg-stone-100 lg:hidden"
            aria-label="Close navigation"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Active Client Quick Switcher */}
        <div className="border-b border-[#E5E7EB] px-4 py-4">
          <label
            htmlFor="client-switcher"
            className="block text-[11px] font-medium text-[#475569]"
          >
            {t.activeClient}
          </label>
          <select
            id="client-switcher"
            value={activeCompany.id}
            onChange={(e) => handleSelectCompany(e.target.value, false)}
            className="mt-1.5 h-9 w-full rounded-lg border border-[#E5E7EB] bg-[#FAFAF9] px-2.5 text-xs font-semibold text-[#0F172A] focus:border-[#0F766E] focus:bg-white focus:outline-none"
          >
            {workspace.companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <div className="mt-1.5 flex items-center justify-between text-[11px] text-[#475569]">
            <span className="font-financial">{activeCompany.taxId}</span>
            <span>{lang === 'hu' ? activeRun.periodLabelHu : activeRun.periodLabelEn}</span>
          </div>
        </div>

        {/* Primary Module Navigation */}
        <nav className="flex-1 space-y-1 px-3 py-4">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isCurrent = activeModule === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveModule(item.id);
                  setMobileMenuOpen(false);
                }}
                className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium whitespace-nowrap transition-colors cursor-pointer ${
                  isCurrent
                    ? 'bg-teal-50/80 text-[#0F766E]'
                    : 'text-[#475569] hover:bg-stone-100 hover:text-[#0F172A]'
                }`}
              >
                <Icon
                  className={`h-4 w-4 shrink-0 ${isCurrent ? 'text-[#0F766E]' : 'text-slate-400'}`}
                />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Bottom Account & Cloud Persistence Section */}
        <div className="border-t border-[#E5E7EB] p-4 space-y-3">
          {user ? (
            <div className="space-y-2">
              <div className="truncate text-xs font-medium text-[#0F172A]">{user.email}</div>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="flex-1"
                  onClick={() => void syncToPostgres(workspace, true)}
                  disabled={syncingCloud}
                >
                  <Cloud className="h-3.5 w-3.5 text-[#0F766E]" />
                  {syncingCloud ? '...' : t.syncCloud}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => void handleSignOut()}
                  title={t.signOut}
                >
                  <LogOut className="h-4 w-4" />
                </Button>
              </div>
            </div>
          ) : (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="w-full"
              onClick={() => void handleGoogleLogin()}
            >
              <LogIn className="h-3.5 w-3.5 text-[#0F766E]" />
              {t.signInGoogle}
            </Button>
          )}

          {/* Language Toggle */}
          <div className="flex items-center justify-between rounded-lg bg-stone-100 p-1">
            <button
              type="button"
              onClick={() => setLang('hu')}
              className={`flex-1 rounded-md py-1 text-xs font-medium transition-colors cursor-pointer ${
                lang === 'hu'
                  ? 'bg-white text-[#0F172A] shadow-xs'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              Magyar (HU)
            </button>
            <button
              type="button"
              onClick={() => setLang('en')}
              className={`flex-1 rounded-md py-1 text-xs font-medium transition-colors cursor-pointer ${
                lang === 'en'
                  ? 'bg-white text-[#0F172A] shadow-xs'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              English (EN)
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Clean Contextual Top Bar */}
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-4 border-b border-[#E5E7EB] bg-white/95 px-4 backdrop-blur-xs lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="rounded-lg p-2 text-[#475569] hover:bg-stone-100 lg:hidden"
              aria-label="Open navigation"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex min-w-0 items-center gap-2 text-sm">
              <span className="truncate font-medium text-[#475569]">{activeCompany.name}</span>
              <span className="text-slate-300" aria-hidden="true">
                /
              </span>
              <span className="truncate font-semibold text-[#0F172A]">{activeModuleTitle}</span>
              <span className="hidden text-slate-300 sm:inline" aria-hidden="true">
                ·
              </span>
              <span className="hidden font-financial text-xs text-[#475569] sm:inline">
                {lang === 'hu' ? activeRun.periodLabelHu : activeRun.periodLabelEn}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => setExportDrawerOpen(true)}
            >
              <Download className="h-4 w-4" />
              <span>{lang === 'hu' ? 'Export központ' : 'Export All Formats'}</span>
            </Button>
          </div>
        </header>

        {/* Main Viewport */}
        <main className="mx-auto w-full max-w-[1380px] flex-1 px-4 py-6 lg:px-8 lg:py-8">
          {activeModule === 'hub' && (
            <ClientHubModule
              lang={lang}
              companies={workspace.companies}
              activeCompanyId={activeCompany.id}
              onSelectCompany={handleSelectCompany}
              onOpenClientReport={(companyId) => setReportCompanyId(companyId)}
              onAddCompany={handleAddCompany}
              onUpdateCompany={handleUpdateCompany}
            />
          )}

          {activeModule === 'payroll' && (
            <PayrollSheetModule
              lang={lang}
              company={activeCompany}
              run={activeRun}
              availablePeriods={availablePeriods}
              rows={calculatedRows}
              onSelectPeriod={handleSelectPeriod}
              onClonePreviousMonth={handleClonePreviousMonth}
              onOpenClientReport={() => setReportCompanyId(activeCompany.id)}
              onUpdateRun={handleUpdateRun}
              onUpdateEntry={handleUpdateEntry}
              onAddEmployee={handleAddEmployee}
              onOpenInBridge={(empId) => {
                setSelectedBridgeEmpId(empId);
                setActiveModule('bridge');
              }}
            />
          )}

          {activeModule === 'bridge' && (
            <BerprogramBridgeModule
              lang={lang}
              company={activeCompany}
              run={activeRun}
              rows={calculatedRows}
              selectedEmployeeId={selectedBridgeEmpId}
              onSelectEmployee={setSelectedBridgeEmpId}
              onOpenExportCenter={() => setExportDrawerOpen(true)}
            />
          )}

          {activeModule === 'invoices' && (
            <InvoiceScannerModule
              lang={lang}
              company={activeCompany}
              eurHufRate={activeRun.eurHufRate}
              invoices={workspace.invoices}
              onAddInvoice={handleAddInvoice}
              onUpdateInvoice={handleUpdateInvoice}
            />
          )}
        </main>
      </div>

      {/* Universal Multi-Format Export Center Drawer */}
      <ExportCenterDrawer
        open={exportDrawerOpen}
        onClose={() => setExportDrawerOpen(false)}
        lang={lang}
        company={activeCompany}
        run={activeRun}
        rows={calculatedRows}
        companyInvoices={activeCompanyInvoices}
      />

      {/* AI Automated Client Report & Email Generator Modal */}
      {reportContext && (
        <ClientReportModal
          open={Boolean(reportCompanyId)}
          onClose={() => setReportCompanyId(null)}
          lang={lang}
          company={reportContext.company}
          run={reportContext.run}
          rows={reportContext.rows}
          companyInvoices={reportContext.invoices}
        />
      )}
    </div>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AccountingPlatform />
    </QueryClientProvider>
  );
}

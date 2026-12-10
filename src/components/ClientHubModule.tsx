import React, { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FileText,
  FileWarning,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import type {
  CompanyLegalForm,
  CompanyMonthlyStatus,
  CompanyRecord,
  Language,
} from '../types/accounting.ts';
import { HUNGARIAN_TAX_ID_REGEX } from '../types/accounting.ts';
import { getTranslations } from '../lib/i18n.ts';
import { Button, Input, ModalDialog, Select, Surface } from './ui/primitives.tsx';

const newCompanySchema = z.object({
  name: z.string().min(2, 'Cégnév kötelező'),
  legalForm: z.enum(['Kft', 'Bt', 'Zrt', 'EV']),
  taxId: z.string().regex(HUNGARIAN_TAX_ID_REGEX, 'Formátum: XXXXXXXX-X-XX'),
  sector: z.string().min(2, 'Tevékenységi kör kötelező'),
  contactName: z.string().min(2, 'Kapcsolattartó kötelező'),
  navDeadline: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'ÉÉÉÉ-HH-NN formátum'),
});

type NewCompanyFormValues = z.infer<typeof newCompanySchema>;

interface ClientHubModuleProps {
  lang: Language;
  companies: CompanyRecord[];
  activeCompanyId: string;
  onSelectCompany: (companyId: string, openPayroll?: boolean) => void;
  onOpenClientReport: (companyId: string) => void;
  onAddCompany: (company: CompanyRecord) => void;
  onUpdateCompany: (companyId: string, patch: Partial<CompanyRecord>) => void;
}

export function ClientHubModule({
  lang,
  companies,
  activeCompanyId,
  onSelectCompany,
  onOpenClientReport,
  onAddCompany,
  onUpdateCompany,
}: ClientHubModuleProps) {
  const t = getTranslations(lang);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | CompanyMonthlyStatus>('all');
  const [addOpen, setAddOpen] = useState(false);
  const [docInputByCompany, setDocInputByCompany] = useState<Record<string, string>>({});

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<NewCompanyFormValues>({
    resolver: zodResolver(newCompanySchema),
    defaultValues: {
      legalForm: 'Kft',
      navDeadline: '2026-12-12',
    },
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return companies.filter((c) => {
      const matchesStatus = statusFilter === 'all' || c.monthlyStatus === statusFilter;
      const matchesQuery =
        !q ||
        c.name.toLowerCase().includes(q) ||
        c.taxId.toLowerCase().includes(q) ||
        c.sector.toLowerCase().includes(q) ||
        c.contactName.toLowerCase().includes(q);
      return matchesStatus && matchesQuery;
    });
  }, [companies, search, statusFilter]);

  const metrics = useMemo(() => {
    const payrollReady = companies.filter((c) => c.monthlyStatus === 'payroll_ready').length;
    const navUrgent = companies.filter((c) => c.monthlyStatus === 'nav_deadline').length;
    const missingTotal = companies.reduce((sum, c) => sum + c.missingDocs.length, 0);
    return {
      total: companies.length,
      payrollReady,
      navUrgent,
      missingTotal,
    };
  }, [companies]);

  const onSubmitNewCompany = (values: NewCompanyFormValues) => {
    const slug =
      values.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') +
      '-' +
      Math.random().toString(36).slice(2, 6);

    onAddCompany({
      id: slug,
      name: values.name,
      legalForm: values.legalForm as CompanyLegalForm,
      taxId: values.taxId,
      sector: values.sector,
      monthlyStatus: 'docs_received',
      missingDocs: [],
      navDeadline: values.navDeadline,
      contactName: values.contactName,
      employeeCount: 1,
    });

    toast.success(
      lang === 'hu'
        ? `${values.name} sikeresen hozzáadva az ügyfélközponthoz.`
        : `${values.name} added to client hub.`,
    );
    reset();
    setAddOpen(false);
  };

  const handleResolveDoc = (company: CompanyRecord, docIndex: number) => {
    const nextDocs = company.missingDocs.filter((_, idx) => idx !== docIndex);
    onUpdateCompany(company.id, {
      missingDocs: nextDocs,
      monthlyStatus:
        nextDocs.length === 0 && company.monthlyStatus === 'nav_deadline'
          ? 'docs_received'
          : company.monthlyStatus,
    });
    toast.success(lang === 'hu' ? 'Bizonylat beérkezettként jelölve.' : 'Document marked received.');
  };

  const handleAddMissingDoc = (company: CompanyRecord) => {
    const label = (docInputByCompany[company.id] ?? '').trim();
    if (!label) return;
    onUpdateCompany(company.id, {
      missingDocs: [...company.missingDocs, label],
    });
    setDocInputByCompany((prev) => ({ ...prev, [company.id]: '' }));
  };

  const renderStatusText = (status: CompanyMonthlyStatus) => {
    if (status === 'payroll_ready') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#059669]">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          {t.statusPayrollReady}
        </span>
      );
    }
    if (status === 'nav_deadline') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#D97706]">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          {t.statusNavDeadline}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0F766E]">
        <FileWarning className="h-3.5 w-3.5 shrink-0" />
        {t.statusDocsReceived}
      </span>
    );
  };

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#0F172A]">{t.hubTitle}</h1>
          <p className="mt-1 text-sm text-[#475569]">{t.hubSubtitle}</p>
        </div>
        <Button onClick={() => setAddOpen(true)}>
          <Plus className="h-4 w-4" />
          {t.addClient}
        </Button>
      </div>

      {/* KPI Strip — Flat Hairline Grid (No Nested Card Sandwiches) */}
      <div className="grid grid-cols-2 divide-y divide-[#E5E7EB] rounded-xl border border-[#E5E7EB] bg-white sm:grid-cols-4 sm:divide-x sm:divide-y-0">
        <div className="p-5">
          <div className="text-xs font-medium text-[#475569]">
            {lang === 'hu' ? 'Kezelt cégek (Kft / Bt)' : 'Managed entities (Kft / Bt)'}
          </div>
          <div className="mt-2 font-financial text-2xl font-semibold text-[#0F172A]">
            {metrics.total}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {lang === 'hu' ? '2026. novemberi időszak' : 'November 2026 cycle'}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-[#475569]">{t.statusPayrollReady}</div>
          <div className="mt-2 font-financial text-2xl font-semibold text-[#059669]">
            {metrics.payrollReady}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {lang === 'hu' ? 'Bérprogram átvezetésre kész' : 'Ready for Bérprogram 2026'}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-[#475569]">{t.statusNavDeadline}</div>
          <div className="mt-2 font-financial text-2xl font-semibold text-[#D97706]">
            {metrics.navUrgent}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {lang === 'hu' ? '08-as járulék / ÁFA határidő' : '08 payroll / ÁFA filing'}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-[#475569]">{t.missingDocs}</div>
          <div className="mt-2 font-financial text-2xl font-semibold text-[#0F172A]">
            {metrics.missingTotal}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {lang === 'hu' ? 'Bekérendő bizonylat' : 'Pending client uploads'}
          </div>
        </div>
      </div>

      {/* Filter & Search Bar */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="relative w-full lg:max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t.searchClients}
            className="pl-9"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-lg border border-[#E5E7EB] bg-stone-100/80 p-1">
          {(
            [
              { key: 'all', label: t.allClients },
              { key: 'payroll_ready', label: t.statusPayrollReady },
              { key: 'docs_received', label: t.statusDocsReceived },
              { key: 'nav_deadline', label: t.statusNavDeadline },
            ] as const
          ).map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setStatusFilter(tab.key)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                statusFilter === tab.key
                  ? 'bg-white text-[#0F172A] shadow-xs'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Client Companies Table */}
      <Surface className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-[#E5E7EB] bg-[#FAFAF9] text-xs font-medium text-[#475569]">
                <th className="px-5 py-3">{lang === 'hu' ? 'Ügyfél / Adószám' : 'Client / Adószám'}</th>
                <th className="px-4 py-3">{lang === 'hu' ? 'Havi státusz' : 'Monthly status'}</th>
                <th className="px-4 py-3">{t.missingDocs}</th>
                <th className="px-4 py-3 text-right">{lang === 'hu' ? 'NAV határidő' : 'NAV deadline'}</th>
                <th className="px-5 py-3 text-right">{lang === 'hu' ? 'Művelet' : 'Action'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB]">
              {filtered.map((company) => {
                const isActive = company.id === activeCompanyId;
                return (
                  <tr
                    key={company.id}
                    className={`transition-colors hover:bg-stone-50/80 ${
                      isActive ? 'bg-teal-50/35' : 'bg-white'
                    }`}
                  >
                    <td className="px-5 py-4 align-top">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-[#0F172A]">{company.name}</span>
                        {isActive && (
                          <span className="text-xs font-medium text-[#0F766E]">
                            · {t.activeClient}
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#475569]">
                        <span className="font-financial">{company.taxId}</span>
                        <span aria-hidden="true">·</span>
                        <span>{company.sector}</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {company.contactName} ({company.employeeCount}{' '}
                          {lang === 'hu' ? 'fő' : 'staff'})
                        </span>
                      </div>
                    </td>

                    <td className="px-4 py-4 align-top">
                      <div className="space-y-1.5">
                        {renderStatusText(company.monthlyStatus)}
                        <div>
                          <select
                            aria-label={`Status for ${company.name}`}
                            value={company.monthlyStatus}
                            onChange={(e) =>
                              onUpdateCompany(company.id, {
                                monthlyStatus: e.target.value as CompanyMonthlyStatus,
                              })
                            }
                            className="mt-1 rounded border border-[#E5E7EB] bg-white px-2 py-1 text-xs text-[#475569] focus:border-[#0F766E] focus:outline-none"
                          >
                            <option value="docs_received">{t.statusDocsReceived}</option>
                            <option value="payroll_ready">{t.statusPayrollReady}</option>
                            <option value="nav_deadline">{t.statusNavDeadline}</option>
                          </select>
                        </div>
                      </div>
                    </td>

                    <td className="px-4 py-4 align-top">
                      {company.missingDocs.length === 0 ? (
                        <span className="text-xs text-[#059669]">{t.noMissingDocs}</span>
                      ) : (
                        <ul className="space-y-1.5">
                          {company.missingDocs.map((doc, idx) => (
                            <li
                              key={`${company.id}-doc-${idx}`}
                              className="flex items-center justify-between gap-2 text-xs text-[#D97706]"
                            >
                              <span>{doc}</span>
                              <button
                                type="button"
                                onClick={() => handleResolveDoc(company, idx)}
                                className="text-slate-400 hover:text-[#059669] cursor-pointer"
                                title={lang === 'hu' ? 'Beérkezett' : 'Mark received'}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                      <div className="mt-2 flex items-center gap-1.5">
                        <input
                          type="text"
                          value={docInputByCompany[company.id] ?? ''}
                          onChange={(e) =>
                            setDocInputByCompany((prev) => ({
                              ...prev,
                              [company.id]: e.target.value,
                            }))
                          }
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleAddMissingDoc(company);
                            }
                          }}
                          placeholder={lang === 'hu' ? '+ Hiányzó bizonylat...' : '+ Track missing doc...'}
                          className="h-7 w-44 rounded border border-transparent bg-stone-50 px-2 text-xs text-[#0F172A] placeholder:text-slate-400 hover:border-[#E5E7EB] focus:border-[#0F766E] focus:bg-white focus:outline-none"
                        />
                      </div>
                    </td>

                    <td className="px-4 py-4 text-right align-top">
                      <span className="font-financial text-xs font-medium text-[#0F172A]">
                        {company.navDeadline}
                      </span>
                    </td>

                    <td className="px-5 py-4 text-right align-top">
                      <div className="flex flex-wrap items-center justify-end gap-2">
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => onOpenClientReport(company.id)}
                        >
                          <FileText className="h-3.5 w-3.5 text-[#0F766E]" />
                          {lang === 'hu' ? 'AI Riport' : 'AI Report'}
                        </Button>
                        <Button
                          size="sm"
                          variant={isActive ? 'primary' : 'secondary'}
                          onClick={() => onSelectCompany(company.id, true)}
                        >
                          {t.openPayroll}
                          <ArrowRight className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}

              {filtered.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-6 py-12 text-center text-sm text-[#475569]">
                    {lang === 'hu'
                      ? 'Nincs a szűrésnek megfelelő ügyfél.'
                      : 'No client companies match your current search.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Surface>

      {/* Add Client Modal */}
      <ModalDialog
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title={t.addClient}
        description={
          lang === 'hu'
            ? 'Magyar adószám formátum ellenőrzéssel (XXXXXXXX-X-XX).'
            : 'Validated against Hungarian Adószám format (XXXXXXXX-X-XX).'
        }
      >
        <form onSubmit={handleSubmit(onSubmitNewCompany)} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-[#0F172A]">
              {lang === 'hu' ? 'Cégnév' : 'Company Name'}
            </label>
            <Input {...register('name')} placeholder="pl. Tisza-Trans Fuvarozó Kft." />
            {errors.name && <p className="mt-1 text-xs text-red-600">{errors.name.message}</p>}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-[#0F172A]">
                {lang === 'hu' ? 'Cégforma' : 'Legal Form'}
              </label>
              <Select {...register('legalForm')}>
                <option value="Kft">Kft</option>
                <option value="Bt">Bt</option>
                <option value="Zrt">Zrt</option>
                <option value="EV">EV</option>
              </Select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#0F172A]">Adószám</label>
              <Input
                {...register('taxId')}
                placeholder="24891734-2-08"
                className="font-financial"
              />
              {errors.taxId && <p className="mt-1 text-xs text-red-600">{errors.taxId.message}</p>}
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-[#0F172A]">
              {lang === 'hu' ? 'Fő tevékenység' : 'Sector'}
            </label>
            <Input {...register('sector')} placeholder="Nemzetközi közúti áruszállítás" />
            {errors.sector && <p className="mt-1 text-xs text-red-600">{errors.sector.message}</p>}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-[#0F172A]">
                {lang === 'hu' ? 'Kapcsolattartó' : 'Primary Contact'}
              </label>
              <Input {...register('contactName')} placeholder="Kovács Péter" />
              {errors.contactName && (
                <p className="mt-1 text-xs text-red-600">{errors.contactName.message}</p>
              )}
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#0F172A]">
                {lang === 'hu' ? 'NAV határidő' : 'NAV Deadline'}
              </label>
              <Input type="date" {...register('navDeadline')} className="font-financial" />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setAddOpen(false)}>
              {lang === 'hu' ? 'Mégse' : 'Cancel'}
            </Button>
            <Button type="submit">{lang === 'hu' ? 'Ügyfél mentése' : 'Save Client'}</Button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}

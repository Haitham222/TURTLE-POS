import React, { useMemo, useState } from 'react';
import { OmrText } from '../OmrSymbol.tsx';
import {
  Activity,
  BarChart2,
  Building2,
  CalendarRange,
  CheckCircle2,
  CreditCard,
  FileSpreadsheet,
  FileText,
  GitBranch,
  Layers,
  MapPin,
  Package,
  Printer,
  Receipt,
  RotateCcw,
  Scale,
  Search,
  ShoppingBag,
  Tag,
  UserCheck,
  Users,
  Wallet,
} from 'lucide-react';
import { resolveBranchCurrency } from '../../core/gccCountries.ts';
import {
  buildCustomerPaymentsReport,
  buildCustomerTransactionsReport,
  buildExpensesByCategoryReport,
  buildExpensesDetailedReport,
  buildProductsSoldToCustomerReport,
  buildSalesByBranchReport,
  buildSalesByCategoryReport,
  buildSalesByChannelReport,
  buildSalesByCustomerReport,
  buildSalesByEmployeeReport,
  buildSalesByInvoiceReport,
  buildSalesByPaymentMethodReport,
  buildSalesByPaymentStatusReport,
  buildSalesByPeriodChartData,
  buildSalesByPeriodReport,
  buildSalesByProductReport,
  buildSalesDetailedReport,
  buildSalesVsExpensesReport,
  buildTransactionsByBranchReport,
  type ReportDataset,
  type ReportFilterOptions,
  type ReportType,
} from '../../core/reportsEngine.ts';
import {
  exportAllReportsToExcel,
  exportReportToExcel,
  printOrganizedPdfReport,
  type ReportExportMeta,
} from '../../lib/reportExporter.ts';
import type { ERPStateSnapshot } from '../../offline/indexedDbStore.ts';
import { SalesPeriodCharts } from './SalesPeriodCharts.tsx';

interface SalesExpensesReportsPanelProps {
  snapshot: ERPStateSnapshot;
  activeBranchId: string;
  isConsolidatedAdminView?: boolean;
  defaultReport?: ReportType;
}

type DatePreset = 'all' | 'today' | 'last7' | 'thisMonth' | 'custom';

function toLocalDateStr(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

type SalesExpenseReportType = Extract<
  ReportType,
  | 'sales_vs_expenses'
  | 'sales_detailed'
  | 'sales_by_product'
  | 'expenses_detailed'
  | 'expenses_by_category'
  | 'customer_payments'
  | 'sales_by_branch'
  | 'sales_by_category'
  | 'sales_by_invoice'
  | 'sales_by_employee'
  | 'sales_by_payment_status'
  | 'sales_by_customer'
  | 'sales_by_channel'
  | 'customer_transactions'
  | 'transactions_by_branch'
  | 'products_sold_to_customer'
  | 'sales_by_period'
  | 'sales_by_payment_method'
>;

type ReportGroupId = 'summary' | 'sales' | 'customers_sites';

interface ReportTabMeta {
  id: SalesExpenseReportType;
  label: string;
  group: ReportGroupId;
  icon: React.ComponentType<{ className?: string }>;
}

const REPORT_GROUPS: Array<{ id: ReportGroupId; label: string }> = [
  { id: 'summary', label: 'الملخص والمصاريف' },
  { id: 'sales', label: 'تقارير المبيعات' },
  { id: 'customers_sites', label: 'العملاء والمواقع' },
];

const REPORT_TABS: ReportTabMeta[] = [
  // الملخص والمصاريف
  { id: 'sales_vs_expenses', label: 'المبيعات مقابل المصاريف', group: 'summary', icon: Scale },
  { id: 'sales_detailed', label: 'المبيعات التفصيلي', group: 'summary', icon: FileText },
  { id: 'sales_by_product', label: 'المبيعات حسب الصنف', group: 'summary', icon: Package },
  { id: 'expenses_detailed', label: 'المصاريف التفصيلي', group: 'summary', icon: Receipt },
  { id: 'expenses_by_category', label: 'المصاريف حسب البند', group: 'summary', icon: Layers },

  // تقارير المبيعات
  { id: 'sales_by_period', label: 'المبيعات حسب الفترة الزمنية', group: 'sales', icon: CalendarRange },
  { id: 'sales_by_invoice', label: 'المبيعات من كل فاتورة', group: 'sales', icon: FileText },
  { id: 'sales_by_branch', label: 'المبيعات لكل موقع', group: 'sales', icon: MapPin },
  { id: 'sales_by_category', label: 'المبيعات حسب الفئات', group: 'sales', icon: Tag },
  { id: 'sales_by_employee', label: 'المبيعات من كل موظف', group: 'sales', icon: UserCheck },
  { id: 'sales_by_payment_status', label: 'المبيعات لكل حالة دفع', group: 'sales', icon: CheckCircle2 },
  { id: 'sales_by_channel', label: 'المبيعات من كل قناة بيع', group: 'sales', icon: GitBranch },
  { id: 'sales_by_payment_method', label: 'المبيعات من طرق الدفع', group: 'sales', icon: CreditCard },

  // العملاء والمواقع
  { id: 'customer_payments', label: 'مدفوعات العملاء', group: 'customers_sites', icon: Wallet },
  { id: 'sales_by_customer', label: 'المبيعات من كل عميل', group: 'customers_sites', icon: Users },
  { id: 'customer_transactions', label: 'معاملات العملاء', group: 'customers_sites', icon: Activity },
  { id: 'products_sold_to_customer', label: 'المنتجات المباعة للعميل', group: 'customers_sites', icon: ShoppingBag },
  { id: 'transactions_by_branch', label: 'المعاملات في كل موقع', group: 'customers_sites', icon: Building2 },
];

const SALES_FILTER_REPORTS = new Set<SalesExpenseReportType>([
  'sales_detailed',
  'sales_by_product',
  'sales_by_period',
  'sales_by_invoice',
  'sales_by_branch',
  'sales_by_category',
  'sales_by_employee',
  'sales_by_payment_status',
  'sales_by_customer',
  'sales_by_channel',
  'sales_by_payment_method',
  'customer_payments',
  'customer_transactions',
  'products_sold_to_customer',
]);

const SEARCHABLE_REPORTS: Partial<Record<SalesExpenseReportType, string>> = {
  sales_detailed: 'رقم الفاتورة / العميل / الهاتف...',
  sales_by_product: 'اسم الصنف / SKU / الفئة...',
  expenses_detailed: 'البيان / البند / اسم المرفق...',
  sales_by_invoice: 'رقم الفاتورة / العميل / الموظف...',
  sales_by_category: 'اسم الفئة...',
  sales_by_employee: 'اسم الموظف...',
  sales_by_customer: 'اسم العميل / الهاتف...',
  customer_payments: 'اسم العميل / رقم الفاتورة / الهاتف...',
  customer_transactions: 'اسم العميل / المرجع / ملاحظات...',
  products_sold_to_customer: 'اسم المنتج / SKU / العميل...',
};

export const SalesExpensesReportsPanel: React.FC<SalesExpensesReportsPanelProps> = ({
  snapshot,
  activeBranchId,
  isConsolidatedAdminView = false,
  defaultReport = 'sales_vs_expenses',
}) => {
  const initialTab =
    REPORT_TABS.find((t) => t.id === (defaultReport as SalesExpenseReportType)) ?? REPORT_TABS[0];

  const [reportType, setReportType] = useState<SalesExpenseReportType>(initialTab.id);
  const [activeGroup, setActiveGroup] = useState<ReportGroupId>(initialTab.group);
  const [datePreset, setDatePreset] = useState<DatePreset>('all');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const [branchScope, setBranchScope] = useState<string>(
    isConsolidatedAdminView ? 'all' : activeBranchId,
  );
  const [paymentMethod, setPaymentMethod] = useState<ReportFilterOptions['paymentMethod']>('all');
  const [salesDocType, setSalesDocType] = useState<ReportFilterOptions['salesDocType']>('all');
  const [expenseAccountId, setExpenseAccountId] = useState<string>('all');
  const [groupByPeriod, setGroupByPeriod] = useState<'day' | 'month'>('day');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  const effectiveBranchId = isConsolidatedAdminView ? branchScope : activeBranchId;

  const expenseAccounts = useMemo(
    () => snapshot.accounts.filter((a) => a.accountType === 'expense' && a.subType === 'operating_expense'),
    [snapshot.accounts],
  );

  const visibleTabs = useMemo(
    () => REPORT_TABS.filter((t) => t.group === activeGroup),
    [activeGroup],
  );

  const handleGroupChange = (groupId: ReportGroupId) => {
    setActiveGroup(groupId);
    const currentInGroup = REPORT_TABS.some((t) => t.id === reportType && t.group === groupId);
    if (!currentInGroup) {
      const first = REPORT_TABS.find((t) => t.group === groupId);
      if (first) setReportType(first.id);
    }
  };

  const applyPreset = (preset: DatePreset) => {
    setDatePreset(preset);
    const now = new Date();
    if (preset === 'all') {
      setDateFrom('');
      setDateTo('');
    } else if (preset === 'today') {
      const today = toLocalDateStr(now);
      setDateFrom(today);
      setDateTo(today);
    } else if (preset === 'last7') {
      const past = new Date(now);
      past.setDate(now.getDate() - 6);
      setDateFrom(toLocalDateStr(past));
      setDateTo(toLocalDateStr(now));
    } else if (preset === 'thisMonth') {
      const first = new Date(now.getFullYear(), now.getMonth(), 1);
      setDateFrom(toLocalDateStr(first));
      setDateTo(toLocalDateStr(now));
    }
  };

  const resetFilters = () => {
    setDatePreset('all');
    setDateFrom('');
    setDateTo('');
    setBranchScope(isConsolidatedAdminView ? 'all' : activeBranchId);
    setPaymentMethod('all');
    setSalesDocType('all');
    setExpenseAccountId('all');
    setGroupByPeriod('day');
    setSearchQuery('');
    setExportNotice(null);
  };

  const filters: ReportFilterOptions = useMemo(
    () => ({
      dateFrom: dateFrom || undefined,
      dateTo: dateTo || undefined,
      branchId: effectiveBranchId,
      paymentMethod,
      salesDocType,
      expenseAccountId,
      groupByPeriod,
      searchQuery,
    }),
    [dateFrom, dateTo, effectiveBranchId, paymentMethod, salesDocType, expenseAccountId, groupByPeriod, searchQuery],
  );

  const allDatasets = useMemo<Record<SalesExpenseReportType, ReportDataset>>(() => {
    return {
      sales_vs_expenses: buildSalesVsExpensesReport({
        invoices: snapshot.invoices,
        expenses: snapshot.expenses,
        filters,
      }),
      sales_detailed: buildSalesDetailedReport({
        invoices: snapshot.invoices,
        branches: snapshot.branches,
        parties: snapshot.parties,
        filters,
      }),
      sales_by_product: buildSalesByProductReport({
        invoices: snapshot.invoices,
        products: snapshot.products,
        filters,
      }),
      expenses_detailed: buildExpensesDetailedReport({
        expenses: snapshot.expenses,
        branches: snapshot.branches,
        accounts: snapshot.accounts,
        treasuries: snapshot.treasuries,
        filters,
      }),
      expenses_by_category: buildExpensesByCategoryReport({
        expenses: snapshot.expenses,
        accounts: snapshot.accounts,
        filters,
      }),
      customer_payments: buildCustomerPaymentsReport({
        invoices: snapshot.invoices,
        journalEntries: snapshot.journalEntries,
        branches: snapshot.branches,
        parties: snapshot.parties,
        filters,
      }),
      sales_by_branch: buildSalesByBranchReport({
        invoices: snapshot.invoices,
        branches: snapshot.branches,
        filters,
      }),
      sales_by_category: buildSalesByCategoryReport({
        invoices: snapshot.invoices,
        products: snapshot.products,
        filters,
      }),
      sales_by_invoice: buildSalesByInvoiceReport({
        invoices: snapshot.invoices,
        branches: snapshot.branches,
        parties: snapshot.parties,
        users: snapshot.users,
        filters,
      }),
      sales_by_employee: buildSalesByEmployeeReport({
        invoices: snapshot.invoices,
        branches: snapshot.branches,
        users: snapshot.users,
        filters,
      }),
      sales_by_payment_status: buildSalesByPaymentStatusReport({
        invoices: snapshot.invoices,
        filters,
      }),
      sales_by_customer: buildSalesByCustomerReport({
        invoices: snapshot.invoices,
        parties: snapshot.parties,
        filters,
      }),
      sales_by_channel: buildSalesByChannelReport({
        invoices: snapshot.invoices,
        filters,
      }),
      customer_transactions: buildCustomerTransactionsReport({
        invoices: snapshot.invoices,
        journalEntries: snapshot.journalEntries,
        branches: snapshot.branches,
        parties: snapshot.parties,
        users: snapshot.users,
        filters,
      }),
      transactions_by_branch: buildTransactionsByBranchReport({
        invoices: snapshot.invoices,
        expenses: snapshot.expenses,
        branchTransfers: snapshot.branchTransfers,
        registerShifts: snapshot.registerShifts,
        branches: snapshot.branches,
        filters,
      }),
      products_sold_to_customer: buildProductsSoldToCustomerReport({
        invoices: snapshot.invoices,
        products: snapshot.products,
        parties: snapshot.parties,
        filters,
      }),
      sales_by_period: buildSalesByPeriodReport({
        invoices: snapshot.invoices,
        filters,
      }),
      sales_by_payment_method: buildSalesByPaymentMethodReport({
        invoices: snapshot.invoices,
        filters,
      }),
    };
  }, [
    snapshot.invoices,
    snapshot.branches,
    snapshot.parties,
    snapshot.products,
    snapshot.expenses,
    snapshot.accounts,
    snapshot.treasuries,
    snapshot.journalEntries,
    snapshot.branchTransfers,
    snapshot.registerShifts,
    snapshot.users,
    filters,
  ]);

  const periodChartData = useMemo(() => {
    if (reportType !== 'sales_by_period') return null;
    return buildSalesByPeriodChartData({
      invoices: snapshot.invoices,
      filters,
    });
  }, [reportType, snapshot.invoices, filters]);

  const activeDataset = allDatasets[reportType];

  const exportMeta = useMemo<ReportExportMeta>(() => {
    const branchScopeLabel =
      effectiveBranchId === 'all'
        ? 'جميع الفروع (تقرير موحد)'
        : snapshot.branches.find((b) => b.id === effectiveBranchId)?.name ?? effectiveBranchId;

    let dateRangeLabel = 'جميع الفترات المسجلة';
    if (dateFrom && dateTo) {
      dateRangeLabel = dateFrom === dateTo ? dateFrom : `من ${dateFrom} إلى ${dateTo}`;
    } else if (dateFrom) {
      dateRangeLabel = `من ${dateFrom} حتى اليوم`;
    } else if (dateTo) {
      dateRangeLabel = `حتى ${dateTo}`;
    }

    const selectedBranchObj =
      effectiveBranchId === 'all'
        ? null
        : snapshot.branches.find((b) => b.id === effectiveBranchId) ?? null;
    const branchCurrency = selectedBranchObj
      ? resolveBranchCurrency(selectedBranchObj, snapshot.currencies)
      : resolveBranchCurrency({ countryCode: 'OM', currencyCode: 'OMR' }, snapshot.currencies);

    return {
      companyProfile: snapshot.companyProfile,
      branchScopeLabel,
      dateRangeLabel,
      generatedAt: new Date().toISOString(),
      branchCurrency,
    };
  }, [effectiveBranchId, snapshot.branches, snapshot.currencies, snapshot.companyProfile, dateFrom, dateTo]);

  const flashNotice = (msg: string) => {
    setExportNotice(msg);
    setTimeout(() => {
      setExportNotice((prev) => (prev === msg ? null : prev));
    }, 4000);
  };

  const handleExportSingleExcel = () => {
    exportReportToExcel(activeDataset, exportMeta);
    flashNotice(`تم تصدير "${activeDataset.title}" إلى ملف Excel بنجاح.`);
  };

  const handleExportFullExcel = () => {
    exportAllReportsToExcel(
      REPORT_TABS.map((t) => allDatasets[t.id]),
      exportMeta,
    );
    flashNotice(`تم تصدير المصنّف الشامل (${REPORT_TABS.length} تقريراً منظماً) إلى ملف Excel بنجاح.`);
  };

  const handleExportPdf = () => {
    printOrganizedPdfReport(activeDataset, exportMeta);
    flashNotice('تم تجهيز التقرير للطباعة أو الحفظ كملف PDF منظم.');
  };

  const isSalesTab = SALES_FILTER_REPORTS.has(reportType);
  const isExpenseTab = reportType === 'expenses_detailed' || reportType === 'expenses_by_category';
  const showGroupByPeriod = reportType === 'sales_vs_expenses' || reportType === 'sales_by_period';
  const searchPlaceholder = SEARCHABLE_REPORTS[reportType];
  const supportsSearch = Boolean(searchPlaceholder);

  return (
    <div className="space-y-4">
      {/* Header & Export Actions */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
              <BarChart2 className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900">تقارير المبيعات والمصاريف</h3>
              <p className="text-xs text-slate-500">
                استخراج تقارير المبيعات والعملاء والمواقع والمصاريف مع رسوم بيانية وتصدير منظم بصيغة Excel أو PDF
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportSingleExcel}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              تصدير Excel
            </button>
            <button
              type="button"
              onClick={handleExportFullExcel}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
              Excel شامل ({REPORT_TABS.length} تقرير)
            </button>
            <button
              type="button"
              onClick={handleExportPdf}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              <Printer className="w-3.5 h-3.5" />
              تصدير / طباعة PDF
            </button>
          </div>
        </div>

        {/* Grouped Report Navigation */}
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit max-w-full">
            {REPORT_GROUPS.map((grp) => {
              const active = activeGroup === grp.id;
              const count = REPORT_TABS.filter((t) => t.group === grp.id).length;
              return (
                <button
                  key={grp.id}
                  type="button"
                  onClick={() => handleGroupChange(grp.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    active ? 'bg-slate-900 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {grp.label}
                  <span
                    className={`text-[10px] font-mono-num px-1.5 py-0.5 rounded-sm ${
                      active ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-600'
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {visibleTabs.map((tab) => {
              const Icon = tab.icon;
              const active = reportType === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setReportType(tab.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    active
                      ? 'border-slate-900 bg-slate-900/5 text-slate-900 font-semibold ring-1 ring-slate-900/10'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Filters Row */}
        <div className="space-y-3 pt-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-semibold text-slate-500 ml-1">الفترة السريعة:</span>
              {(
                [
                  { id: 'all', label: 'الكل' },
                  { id: 'today', label: 'اليوم' },
                  { id: 'last7', label: 'آخر 7 أيام' },
                  { id: 'thisMonth', label: 'هذا الشهر' },
                ] as const
              ).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => applyPreset(p.id)}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded-md border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    datePreset === p.id
                      ? 'border-slate-900 bg-slate-900 text-white'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-slate-900 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              إعادة ضبط الفلاتر
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 items-end">
            <div>
              <label className="block text-[11px] text-slate-600 mb-1">من تاريخ</label>
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => {
                  setDateFrom(e.target.value);
                  setDatePreset('custom');
                }}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-mono-num text-slate-900"
              />
            </div>

            <div>
              <label className="block text-[11px] text-slate-600 mb-1">إلى تاريخ</label>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => {
                  setDateTo(e.target.value);
                  setDatePreset('custom');
                }}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-mono-num text-slate-900"
              />
            </div>

            {isConsolidatedAdminView ? (
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">نطاق الفرع</label>
                <select
                  value={branchScope}
                  onChange={(e) => setBranchScope(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                >
                  <option value="all">جميع الفروع (موحد)</option>
                  {snapshot.branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">الفرع</label>
                <div className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700 truncate">
                  {snapshot.branches.find((b) => b.id === activeBranchId)?.name ?? activeBranchId}
                </div>
              </div>
            )}

            {isSalesTab && (
              <>
                <div>
                  <label className="block text-[11px] text-slate-600 mb-1">نوع المستند</label>
                  <select
                    value={salesDocType}
                    onChange={(e) => setSalesDocType(e.target.value as ReportFilterOptions['salesDocType'])}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                  >
                    <option value="all">الكل (مبيعات ومرتجعات)</option>
                    <option value="sale">فواتير المبيعات فقط</option>
                    <option value="sale_return">مرتجعات المبيعات فقط</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600 mb-1">طريقة السداد</label>
                  <select
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value as ReportFilterOptions['paymentMethod'])}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                  >
                    <option value="all">جميع الطرق</option>
                    <option value="cash">نقدي</option>
                    <option value="bank">بطاقة / تحويل</option>
                    <option value="split">دفع متعدد</option>
                  </select>
                </div>
              </>
            )}

            {isExpenseTab && (
              <div className={reportType === 'expenses_by_category' ? 'lg:col-span-2' : ''}>
                <label className="block text-[11px] text-slate-600 mb-1">بند المصروف</label>
                <select
                  value={expenseAccountId}
                  onChange={(e) => setExpenseAccountId(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                >
                  <option value="all">جميع البنود المحاسبية</option>
                  {expenseAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.code} — {a.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {showGroupByPeriod && (
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">التجميع الزمني</label>
                <div className="grid grid-cols-2 rounded-lg border border-slate-200 overflow-hidden bg-slate-50">
                  <button
                    type="button"
                    onClick={() => setGroupByPeriod('day')}
                    className={`py-1.5 text-xs font-medium cursor-pointer transition-colors ${
                      groupByPeriod === 'day' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-white'
                    }`}
                  >
                    يومي
                  </button>
                  <button
                    type="button"
                    onClick={() => setGroupByPeriod('month')}
                    className={`py-1.5 text-xs font-medium cursor-pointer transition-colors ${
                      groupByPeriod === 'month' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-white'
                    }`}
                  >
                    شهري
                  </button>
                </div>
              </div>
            )}

            {supportsSearch && (
              <div className={isExpenseTab ? 'lg:col-span-2' : ''}>
                <label className="block text-[11px] text-slate-600 mb-1">بحث</label>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={searchPlaceholder}
                    className="w-full rounded-lg border border-slate-200 bg-white pr-8 pl-2.5 py-1.5 text-xs text-slate-900"
                  />
                </div>
              </div>
            )}
          </div>
        </div>

        {exportNotice && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
            {exportNotice}
          </div>
        )}
      </div>

      {/* Report Dataset Table Card */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-sm font-bold text-slate-900">{activeDataset.title}</h4>
            <p className="text-[11px] text-slate-500">{activeDataset.subtitle}</p>
          </div>
          <div className="text-[11px] text-slate-500 font-mono-num">
            {exportMeta.branchScopeLabel} · {exportMeta.dateRangeLabel} · {activeDataset.rows.length} سجل
          </div>
        </div>

        {/* Compact Inline Summary Strip */}
        <div className="px-5 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center gap-x-6 gap-y-2">
          {activeDataset.summaryMetrics.map((m, idx) => (
            <div key={`${m.label}-${idx}`} className="flex items-baseline gap-1.5">
              <span className="text-[11px] text-slate-500">{m.label}:</span>
              <span
                className={`text-xs font-bold font-mono-num ${
                  m.tone === 'emerald'
                    ? 'text-emerald-700'
                    : m.tone === 'red'
                    ? 'text-red-700'
                    : 'text-slate-900'
                }`}
                dir="ltr"
              >
                <OmrText text={m.value} />
              </span>
            </div>
          ))}
        </div>

        {/* Visual Charts for Sales by Period Report */}
        {reportType === 'sales_by_period' && periodChartData && (
          <SalesPeriodCharts
            periodSeries={periodChartData.periodSeries}
            topProducts={periodChartData.topProducts}
            groupByPeriod={groupByPeriod}
          />
        )}

        {activeDataset.rows.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            لا توجد بيانات مطابقة لمعايير التقرير والفترة المحددة.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="bg-slate-50/80 text-slate-600 border-b border-slate-200">
                <tr>
                  {activeDataset.columns.map((col) => (
                    <th
                      key={col.key}
                      className={`px-3.5 py-2.5 font-semibold whitespace-nowrap ${
                        col.align === 'center' ? 'text-center' : col.align === 'left' ? 'text-left' : 'text-right'
                      }`}
                    >
                      <OmrText text={col.label} />
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {activeDataset.rows.map((row, rIdx) => {
                  const isReturn =
                    (reportType === 'sales_detailed' || reportType === 'sales_by_invoice') &&
                    row.docType === 'مرتجع بيع';
                  const isReturnOp =
                    (reportType === 'customer_payments' && row.operation === 'مرتجع مبيعات') ||
                    (reportType === 'customer_transactions' && row.operationType === 'مرتجع بيع');
                  const highlightRed = isReturn || isReturnOp;

                  return (
                    <tr
                      key={rIdx}
                      className={highlightRed ? 'bg-red-50/40 hover:bg-red-50/70' : 'hover:bg-slate-50/70'}
                    >
                      {activeDataset.columns.map((col) => {
                        const raw = row[col.key] ?? '';
                        const strVal = String(raw);
                        const isNum = col.type === 'omr' || col.type === 'number' || col.type === 'percent';
                        const isNeg = isNum && strVal.trim().startsWith('-');
                        const isProfitCol =
                          col.key === 'profitOMR' || col.key === 'netProfitOMR' || col.key === 'netCashFlowOMR';
                        const isDocType =
                          (reportType === 'sales_detailed' || reportType === 'sales_by_invoice') &&
                          col.key === 'docType';
                        const isStatusCol =
                          col.key === 'status' &&
                          (reportType === 'sales_by_invoice' ||
                            reportType === 'sales_by_payment_status' ||
                            reportType === 'customer_payments');
                        const isAttachment = reportType === 'expenses_detailed' && col.key === 'attachment';
                        return (
                          <td
                            key={col.key}
                            className={`px-3.5 py-2.5 whitespace-nowrap ${
                              isNum ? 'font-mono-num' : ''
                            } ${
                              col.align === 'center'
                                ? 'text-center'
                                : col.align === 'left'
                                ? 'text-left'
                                : 'text-right'
                            } ${
                              isNeg
                                ? 'text-red-700 font-semibold'
                                : isProfitCol && !isNeg
                                ? 'text-emerald-700 font-semibold'
                                : isDocType
                                ? isReturn
                                  ? 'text-red-700 font-semibold'
                                  : 'text-emerald-700 font-medium'
                                : isStatusCol
                                ? strVal === 'مدفوعة بالكامل'
                                  ? 'text-emerald-700 font-semibold'
                                  : strVal === 'مدفوعة جزئياً'
                                  ? 'text-amber-700 font-semibold'
                                  : 'text-red-700 font-semibold'
                                : isAttachment
                                ? strVal.startsWith('مرفق')
                                  ? 'text-emerald-700 font-medium'
                                  : 'text-slate-400'
                                : 'text-slate-800'
                            }`}
                            dir={isNum || col.align === 'left' ? 'ltr' : undefined}
                          >
                            {raw}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
              {activeDataset.totalsRow && (
                <tfoot className="bg-slate-100 border-t-2 border-slate-300 font-bold text-slate-900">
                  <tr>
                    {activeDataset.columns.map((col) => {
                      const val = activeDataset.totalsRow?.[col.key] ?? '';
                      const isNum = col.type === 'omr' || col.type === 'number' || col.type === 'percent';
                      const isNeg = isNum && String(val).trim().startsWith('-');
                      return (
                        <td
                          key={col.key}
                          className={`px-3.5 py-2.5 whitespace-nowrap ${isNum ? 'font-mono-num' : ''} ${
                            col.align === 'center'
                              ? 'text-center'
                              : col.align === 'left'
                              ? 'text-left'
                              : 'text-right'
                          } ${isNeg ? 'text-red-700' : ''}`}
                          dir={isNum || col.align === 'left' ? 'ltr' : undefined}
                        >
                          {val}
                        </td>
                      );
                    })}
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

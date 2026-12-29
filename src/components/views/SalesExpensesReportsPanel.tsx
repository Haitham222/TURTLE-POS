import React, { useMemo, useState } from 'react';
import { OmrText } from '../OmrSymbol.tsx';
import {
  FileSpreadsheet,
  FileText,
  Printer,
  Search,
  BarChart2,
  Receipt,
  Package,
  Layers,
  Scale,
  RotateCcw,
} from 'lucide-react';
import { resolveBranchCurrency } from '../../core/gccCountries.ts';
import {
  buildExpensesByCategoryReport,
  buildExpensesDetailedReport,
  buildSalesByProductReport,
  buildSalesDetailedReport,
  buildSalesVsExpensesReport,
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
  'sales_detailed' | 'sales_by_product' | 'expenses_detailed' | 'expenses_by_category' | 'sales_vs_expenses'
>;

const REPORT_TABS: Array<{ id: SalesExpenseReportType; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'sales_vs_expenses', label: 'المبيعات مقابل المصاريف', icon: Scale },
  { id: 'sales_detailed', label: 'المبيعات التفصيلي', icon: FileText },
  { id: 'sales_by_product', label: 'المبيعات حسب الصنف', icon: Package },
  { id: 'expenses_detailed', label: 'المصاريف التفصيلي', icon: Receipt },
  { id: 'expenses_by_category', label: 'المصاريف حسب البند', icon: Layers },
];

export const SalesExpensesReportsPanel: React.FC<SalesExpensesReportsPanelProps> = ({
  snapshot,
  activeBranchId,
  isConsolidatedAdminView = false,
  defaultReport = 'sales_vs_expenses',
}) => {
  const allowedDefaults: SalesExpenseReportType[] = [
    'sales_vs_expenses',
    'sales_detailed',
    'sales_by_product',
    'expenses_detailed',
    'expenses_by_category',
  ];
  const [reportType, setReportType] = useState<SalesExpenseReportType>(
    allowedDefaults.includes(defaultReport as SalesExpenseReportType)
      ? (defaultReport as SalesExpenseReportType)
      : 'sales_vs_expenses',
  );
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
      sales_vs_expenses: buildSalesVsExpensesReport({
        invoices: snapshot.invoices,
        expenses: snapshot.expenses,
        filters,
      }),
    };
  }, [snapshot.invoices, snapshot.branches, snapshot.parties, snapshot.products, snapshot.expenses, snapshot.accounts, snapshot.treasuries, filters]);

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
      [
        allDatasets.sales_vs_expenses,
        allDatasets.sales_detailed,
        allDatasets.sales_by_product,
        allDatasets.expenses_detailed,
        allDatasets.expenses_by_category,
      ],
      exportMeta,
    );
    flashNotice('تم تصدير المصنّف الشامل (5 تقارير منظمة) إلى ملف Excel بنجاح.');
  };

  const handleExportPdf = () => {
    printOrganizedPdfReport(activeDataset, exportMeta);
    flashNotice('تم تجهيز التقرير للطباعة أو الحفظ كملف PDF منظم.');
  };

  const isSalesTab = reportType === 'sales_detailed' || reportType === 'sales_by_product';
  const isExpenseTab = reportType === 'expenses_detailed' || reportType === 'expenses_by_category';
  const supportsSearch =
    reportType === 'sales_detailed' ||
    reportType === 'sales_by_product' ||
    reportType === 'expenses_detailed';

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
                استخراج تقارير تفصيلية وتجميعية مع تصدير منظم بصيغة Excel أو PDF جاهز للطباعة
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
              Excel شامل (5 تقارير)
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

        {/* Report Type Switcher */}
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit max-w-full overflow-x-auto">
          {REPORT_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = reportType === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setReportType(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  active ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
              </button>
            );
          })}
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
                    <option value="credit">آجل</option>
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

            {reportType === 'sales_vs_expenses' && (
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
                    placeholder={
                      reportType === 'sales_detailed'
                        ? 'رقم الفاتورة / العميل / الهاتف...'
                        : reportType === 'sales_by_product'
                        ? 'اسم الصنف / SKU / الفئة...'
                        : 'البيان / البند / اسم المرفق...'
                    }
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

        {/* Compact Inline Summary Strip (NOT a dashboard KPI grid) */}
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
                  const isReturn = reportType === 'sales_detailed' && row.docType === 'مرتجع بيع';
                  return (
                    <tr
                      key={rIdx}
                      className={isReturn ? 'bg-red-50/40 hover:bg-red-50/70' : 'hover:bg-slate-50/70'}
                    >
                      {activeDataset.columns.map((col) => {
                        const raw = row[col.key] ?? '';
                        const isNum = col.type === 'omr' || col.type === 'number' || col.type === 'percent';
                        const isNeg = isNum && String(raw).trim().startsWith('-');
                        const isProfitCol = col.key === 'profitOMR' || col.key === 'netProfitOMR';
                        const isDocType = reportType === 'sales_detailed' && col.key === 'docType';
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
                                : isAttachment
                                ? String(raw).startsWith('مرفق')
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

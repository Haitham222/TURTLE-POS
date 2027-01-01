import React, { useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  ClipboardCheck,
  FileSpreadsheet,
  FileText,
  Layers,
  Printer,
  RotateCcw,
  Search,
  TrendingDown,
  Truck,
  Users,
  Warehouse,
} from 'lucide-react';
import { resolveBranchCurrency } from '../../core/gccCountries.ts';
import {
  buildCostPriceChangesReport,
  buildPayablesToSuppliersReport,
  buildPurchaseInvoiceDetailsReport,
  buildPurchaseInvoicesSummaryReport,
  buildReceivablesFromSuppliersReport,
  buildStocktakeSummaryReport,
  buildSupplierTransactionsReport,
  buildSupplierTransactionsSummaryReport,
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
import { OmrText } from '../OmrSymbol.tsx';

interface WarehouseReportsPanelProps {
  snapshot: ERPStateSnapshot;
  activeBranchId: string;
  isConsolidatedAdminView?: boolean;
}

type DatePreset = 'all' | 'today' | 'last7' | 'thisMonth' | 'custom';

function toLocalDateStr(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

type WarehouseReportType = Extract<
  ReportType,
  | 'supplier_transactions'
  | 'purchase_invoices_summary'
  | 'receivables_from_suppliers'
  | 'payables_to_suppliers'
  | 'purchase_invoice_details'
  | 'cost_price_changes'
  | 'stocktake_summary'
  | 'supplier_transactions_summary'
>;

const REPORT_TABS: Array<{
  id: WarehouseReportType;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'supplier_transactions', label: 'معاملات الموردين', icon: Truck },
  { id: 'purchase_invoices_summary', label: 'ملخص فواتير المشتريات', icon: Layers },
  { id: 'receivables_from_suppliers', label: 'مستحقات من الموردين', icon: ArrowDownLeft },
  { id: 'payables_to_suppliers', label: 'مستحقات للموردين', icon: ArrowUpRight },
  { id: 'purchase_invoice_details', label: 'تفاصيل فاتورة الشراء', icon: FileText },
  { id: 'cost_price_changes', label: 'التغير في سعر التكلفة', icon: TrendingDown },
  { id: 'stocktake_summary', label: 'ملخص جرد المخزون', icon: ClipboardCheck },
  { id: 'supplier_transactions_summary', label: 'ملخص معاملات الموردين', icon: Users },
];

const SEARCH_PLACEHOLDERS: Partial<Record<WarehouseReportType, string>> = {
  supplier_transactions: 'اسم المورد / المرجع / الهاتف...',
  receivables_from_suppliers: 'اسم المورد / المرجع / الهاتف...',
  payables_to_suppliers: 'اسم المورد / المرجع / الهاتف...',
  purchase_invoice_details: 'رقم الفاتورة / المورد / SKU / المنتج...',
  cost_price_changes: 'اسم المنتج / SKU / الفئة...',
  stocktake_summary: 'اسم المنتج / SKU / ملاحظات...',
  supplier_transactions_summary: 'اسم المورد / الهاتف / الرقم الضريبي...',
};

export const WarehouseReportsPanel: React.FC<WarehouseReportsPanelProps> = ({
  snapshot,
  activeBranchId,
  isConsolidatedAdminView = false,
}) => {
  const [reportType, setReportType] = useState<WarehouseReportType>('supplier_transactions');
  const [datePreset, setDatePreset] = useState<DatePreset>('all');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const [branchScope, setBranchScope] = useState<string>(
    isConsolidatedAdminView ? 'all' : activeBranchId,
  );
  const [paymentMethod, setPaymentMethod] = useState<ReportFilterOptions['paymentMethod']>('all');
  const [groupByPeriod, setGroupByPeriod] = useState<'day' | 'month'>('day');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  const effectiveBranchId = isConsolidatedAdminView ? branchScope : activeBranchId;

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
      groupByPeriod,
      searchQuery,
    }),
    [dateFrom, dateTo, effectiveBranchId, paymentMethod, groupByPeriod, searchQuery],
  );

  const allDatasets = useMemo<Record<WarehouseReportType, ReportDataset>>(() => {
    return {
      supplier_transactions: buildSupplierTransactionsReport({
        invoices: snapshot.invoices,
        journalEntries: snapshot.journalEntries,
        stockReceipts: snapshot.stockReceipts,
        branches: snapshot.branches,
        parties: snapshot.parties,
        users: snapshot.users,
        filters,
      }),
      purchase_invoices_summary: buildPurchaseInvoicesSummaryReport({
        invoices: snapshot.invoices,
        filters,
      }),
      receivables_from_suppliers: buildReceivablesFromSuppliersReport({
        invoices: snapshot.invoices,
        journalEntries: snapshot.journalEntries,
        branches: snapshot.branches,
        parties: snapshot.parties,
        filters,
      }),
      payables_to_suppliers: buildPayablesToSuppliersReport({
        invoices: snapshot.invoices,
        journalEntries: snapshot.journalEntries,
        branches: snapshot.branches,
        parties: snapshot.parties,
        filters,
      }),
      purchase_invoice_details: buildPurchaseInvoiceDetailsReport({
        invoices: snapshot.invoices,
        products: snapshot.products,
        branches: snapshot.branches,
        parties: snapshot.parties,
        filters,
      }),
      cost_price_changes: buildCostPriceChangesReport({
        inventoryLayers: snapshot.inventoryLayers,
        products: snapshot.products,
        branches: snapshot.branches,
        filters,
      }),
      stocktake_summary: buildStocktakeSummaryReport({
        stocktakes: snapshot.stocktakes,
        products: snapshot.products,
        branches: snapshot.branches,
        filters,
      }),
      supplier_transactions_summary: buildSupplierTransactionsSummaryReport({
        invoices: snapshot.invoices,
        journalEntries: snapshot.journalEntries,
        stockReceipts: snapshot.stockReceipts,
        branches: snapshot.branches,
        parties: snapshot.parties,
        filters,
      }),
    };
  }, [
    snapshot.invoices,
    snapshot.journalEntries,
    snapshot.stockReceipts,
    snapshot.branches,
    snapshot.parties,
    snapshot.users,
    snapshot.products,
    snapshot.inventoryLayers,
    snapshot.stocktakes,
    filters,
  ]);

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
    flashNotice(`تم تصدير مصنّف تقارير المخزن (${REPORT_TABS.length} تقارير) إلى ملف Excel بنجاح.`);
  };

  const handleExportPdf = () => {
    printOrganizedPdfReport(activeDataset, exportMeta);
    flashNotice('تم تجهيز التقرير للطباعة أو الحفظ كملف PDF منظم.');
  };

  const searchPlaceholder = SEARCH_PLACEHOLDERS[reportType];
  const showPaymentFilter =
    reportType === 'supplier_transactions' ||
    reportType === 'purchase_invoices_summary' ||
    reportType === 'receivables_from_suppliers' ||
    reportType === 'payables_to_suppliers' ||
    reportType === 'purchase_invoice_details';
  const showGroupByPeriod = reportType === 'purchase_invoices_summary';

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
              <Warehouse className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900">تقارير المخزن والموردين</h3>
              <p className="text-xs text-slate-500">
                متابعة المشتريات ومعاملات الموردين والمستحقات وتغيرات التكلفة ونتائج الجرد مع تصدير Excel و PDF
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
              Excel شامل ({REPORT_TABS.length} تقارير)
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

        {/* Report Selector Pills */}
        <div className="flex flex-wrap items-center gap-1.5">
          {REPORT_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = reportType === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setReportType(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  active
                    ? 'border-slate-900 bg-slate-900 text-white font-semibold shadow-xs'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Filters */}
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

            {showPaymentFilter && (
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
                  <option value="credit">غير مدفوعة</option>
                  <option value="split">دفع متعدد</option>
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

            {searchPlaceholder && (
              <div className={showPaymentFilter ? 'lg:col-span-2' : 'lg:col-span-3'}>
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

      {/* Table Card */}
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

        {/* Summary Metrics Strip */}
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
                  const isReturn =
                    String(row.operationType ?? '').includes('مرتجع') ||
                    String(row.docType ?? '') === 'مرتجع شراء';
                  return (
                    <tr
                      key={rIdx}
                      className={isReturn ? 'bg-red-50/35 hover:bg-red-50/60' : 'hover:bg-slate-50/70'}
                    >
                      {activeDataset.columns.map((col) => {
                        const raw = row[col.key] ?? '';
                        const strVal = String(raw);
                        const isNum = col.type === 'omr' || col.type === 'number' || col.type === 'percent';
                        const isNeg = isNum && strVal.trim().startsWith('-');
                        const isResultCol = col.key === 'resultType';
                        const isImpactCol = col.key === 'profitImpact';
                        const isStatusCol = col.key === 'status' && reportType === 'payables_to_suppliers';
                        return (
                          <td
                            key={col.key}
                            className={`px-3.5 py-2.5 whitespace-nowrap ${isNum ? 'font-mono-num' : ''} ${
                              col.align === 'center'
                                ? 'text-center'
                                : col.align === 'left'
                                ? 'text-left'
                                : 'text-right'
                            } ${
                              isNeg
                                ? 'text-red-700 font-semibold'
                                : isResultCol
                                ? strVal === 'زيادة جرد'
                                  ? 'text-emerald-700 font-semibold'
                                  : strVal === 'عجز جرد'
                                  ? 'text-red-700 font-semibold'
                                  : 'text-slate-600'
                                : isImpactCol
                                ? strVal === 'تحسن في الربح'
                                  ? 'text-emerald-700 font-semibold'
                                  : strVal === 'انخفاض في الربح'
                                  ? 'text-red-700 font-semibold'
                                  : 'text-slate-600'
                                : isStatusCol
                                ? strVal === 'مدفوعة بالكامل'
                                  ? 'text-emerald-700 font-semibold'
                                  : strVal === 'مدفوعة جزئياً'
                                  ? 'text-amber-700 font-semibold'
                                  : 'text-red-700 font-semibold'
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

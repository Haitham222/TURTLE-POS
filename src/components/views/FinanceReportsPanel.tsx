import React, { useMemo, useState } from 'react';
import {
  Activity,
  BookOpen,
  FileSpreadsheet,
  FileText,
  Landmark,
  PieChart,
  Printer,
  RotateCcw,
  Scale,
  Search,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { resolveBranchCurrency } from '../../core/gccCountries.ts';
import {
  buildAccountStatementsReport,
  buildBalanceSheetReport,
  buildCashFlowIndirectReport,
  buildExpenseCategoriesRankedReport,
  buildGeneralLedgerReport,
  buildIncomeStatementReport,
  buildTrialBalanceReport,
  buildWalletTransactionsReport,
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

interface FinanceReportsPanelProps {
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

type FinanceReportType = Extract<
  ReportType,
  | 'cash_flow_indirect'
  | 'accounting_balance_sheet'
  | 'accounting_income_statement'
  | 'accounting_general_ledger'
  | 'accounting_trial_balance'
  | 'account_statements'
  | 'wallet_transactions'
  | 'expense_categories_ranked'
>;

const REPORT_TABS: Array<{
  id: FinanceReportType;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'cash_flow_indirect', label: 'التدفقات النقدية (غير المباشرة)', icon: Activity },
  { id: 'accounting_balance_sheet', label: 'قائمة المركز المالي', icon: Landmark },
  { id: 'accounting_income_statement', label: 'قائمة الدخل', icon: TrendingUp },
  { id: 'accounting_general_ledger', label: 'دفتر الأستاذ العام', icon: BookOpen },
  { id: 'accounting_trial_balance', label: 'ميزان المراجعة', icon: Scale },
  { id: 'account_statements', label: 'كشوف الحسابات', icon: FileText },
  { id: 'wallet_transactions', label: 'معاملات المحفظة', icon: Wallet },
  { id: 'expense_categories_ranked', label: 'فئات المصروفات', icon: PieChart },
];

export const FinanceReportsPanel: React.FC<FinanceReportsPanelProps> = ({
  snapshot,
  activeBranchId,
  isConsolidatedAdminView = false,
}) => {
  const [reportType, setReportType] = useState<FinanceReportType>('cash_flow_indirect');
  const [datePreset, setDatePreset] = useState<DatePreset>('all');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const [branchScope, setBranchScope] = useState<string>(
    isConsolidatedAdminView ? 'all' : activeBranchId,
  );
  const [selectedAccountId, setSelectedAccountId] = useState<string>('all');
  const [selectedWalletAccountId, setSelectedWalletAccountId] = useState<string>('all');
  const [expenseAccountId, setExpenseAccountId] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  const effectiveBranchId = isConsolidatedAdminView ? branchScope : activeBranchId;

  const sortedAccounts = useMemo(
    () =>
      snapshot.accounts
        .slice()
        .sort((a, b) => a.code.localeCompare(b.code, 'en', { numeric: true })),
    [snapshot.accounts],
  );

  const cashBankAccounts = useMemo(
    () =>
      sortedAccounts.filter(
        (a) => a.subType === 'cash' || a.subType === 'bank' || a.code === '1010' || a.code === '1020',
      ),
    [sortedAccounts],
  );

  const expenseAccounts = useMemo(
    () => sortedAccounts.filter((a) => a.accountType === 'expense'),
    [sortedAccounts],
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
    setSelectedAccountId('all');
    setSelectedWalletAccountId('all');
    setExpenseAccountId('all');
    setSearchQuery('');
    setExportNotice(null);
  };

  const filters: ReportFilterOptions = useMemo(
    () => ({
      dateFrom: dateFrom || undefined,
      dateTo: dateTo || undefined,
      branchId: effectiveBranchId,
      expenseAccountId,
      searchQuery,
    }),
    [dateFrom, dateTo, effectiveBranchId, expenseAccountId, searchQuery],
  );

  const scopedPostedEntries = useMemo(() => {
    return snapshot.journalEntries.filter((je) => {
      if (je.status !== 'posted') return false;
      if (effectiveBranchId !== 'all' && je.branchId !== effectiveBranchId) return false;
      const day = (je.entryDate || je.createdAt).slice(0, 10);
      if (dateFrom && day < dateFrom) return false;
      if (dateTo && day > dateTo) return false;
      return true;
    });
  }, [snapshot.journalEntries, effectiveBranchId, dateFrom, dateTo]);

  const balanceSheetEntries = useMemo(() => {
    return snapshot.journalEntries.filter((je) => {
      if (je.status !== 'posted') return false;
      if (effectiveBranchId !== 'all' && je.branchId !== effectiveBranchId) return false;
      const day = (je.entryDate || je.createdAt).slice(0, 10);
      if (dateTo && day > dateTo) return false;
      return true;
    });
  }, [snapshot.journalEntries, effectiveBranchId, dateTo]);

  const allDatasets = useMemo<Record<FinanceReportType, ReportDataset>>(() => {
    return {
      cash_flow_indirect: buildCashFlowIndirectReport({
        entries: snapshot.journalEntries,
        accounts: snapshot.accounts,
        filters,
      }),
      accounting_balance_sheet: buildBalanceSheetReport({
        entries: balanceSheetEntries,
        accounts: snapshot.accounts,
      }),
      accounting_income_statement: buildIncomeStatementReport({
        entries: scopedPostedEntries,
        accounts: snapshot.accounts,
      }),
      accounting_general_ledger: buildGeneralLedgerReport({
        entries: scopedPostedEntries,
        accounts: snapshot.accounts,
        branches: snapshot.branches,
        selectedAccountId,
      }),
      accounting_trial_balance: buildTrialBalanceReport({
        entries: scopedPostedEntries,
        accounts: snapshot.accounts,
      }),
      account_statements: buildAccountStatementsReport({
        entries: snapshot.journalEntries,
        accounts: snapshot.accounts,
        branches: snapshot.branches,
        filters,
        selectedAccountId,
      }),
      wallet_transactions: buildWalletTransactionsReport({
        entries: snapshot.journalEntries,
        accounts: snapshot.accounts,
        branches: snapshot.branches,
        filters,
        selectedAccountId: selectedWalletAccountId,
      }),
      expense_categories_ranked: buildExpenseCategoriesRankedReport({
        expenses: snapshot.expenses,
        accounts: snapshot.accounts,
        filters,
      }),
    };
  }, [
    snapshot.journalEntries,
    snapshot.accounts,
    snapshot.branches,
    snapshot.expenses,
    balanceSheetEntries,
    scopedPostedEntries,
    selectedAccountId,
    selectedWalletAccountId,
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
    flashNotice(`تم تصدير مصنّف التقارير المالية (${REPORT_TABS.length} تقارير) إلى ملف Excel بنجاح.`);
  };

  const handleExportPdf = () => {
    printOrganizedPdfReport(activeDataset, exportMeta);
    flashNotice('تم تجهيز التقرير للطباعة أو الحفظ كملف PDF منظم.');
  };

  const showAccountFilter =
    reportType === 'accounting_general_ledger' || reportType === 'account_statements';
  const showWalletFilter = reportType === 'wallet_transactions';
  const showExpenseFilter = reportType === 'expense_categories_ranked';
  const showSearch =
    reportType === 'account_statements' ||
    reportType === 'wallet_transactions' ||
    reportType === 'expense_categories_ranked';

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
              <Landmark className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900">التقارير المالية والمحاسبية</h3>
              <p className="text-xs text-slate-500">
                القوائم المالية الختامية والتدفقات النقدية ودفتر الأستاذ وميزان المراجعة وكشوف الحسابات والمحفظة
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
              <label className="block text-[11px] text-slate-600 mb-1">
                {reportType === 'accounting_balance_sheet' ? 'من تاريخ (غير مطبق على المركز المالي)' : 'من تاريخ'}
              </label>
              <input
                type="date"
                value={dateFrom}
                disabled={reportType === 'accounting_balance_sheet'}
                onChange={(e) => {
                  setDateFrom(e.target.value);
                  setDatePreset('custom');
                }}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-mono-num text-slate-900 disabled:bg-slate-50 disabled:text-slate-400"
              />
            </div>

            <div>
              <label className="block text-[11px] text-slate-600 mb-1">
                {reportType === 'accounting_balance_sheet' ? 'كما في تاريخ' : 'إلى تاريخ'}
              </label>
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

            {showAccountFilter && (
              <div className="lg:col-span-2">
                <label className="block text-[11px] text-slate-600 mb-1">الحساب المحاسبي</label>
                <select
                  value={selectedAccountId}
                  onChange={(e) => setSelectedAccountId(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                >
                  <option value="all">جميع الحسابات</option>
                  {sortedAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.code} — {a.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {showWalletFilter && (
              <div className="lg:col-span-2">
                <label className="block text-[11px] text-slate-600 mb-1">المحفظة / الحساب النقدي</label>
                <select
                  value={selectedWalletAccountId}
                  onChange={(e) => setSelectedWalletAccountId(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                >
                  <option value="all">جميع الصناديق والبنوك</option>
                  {cashBankAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.code} — {a.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {showExpenseFilter && (
              <div className="lg:col-span-2">
                <label className="block text-[11px] text-slate-600 mb-1">فئة المصروف</label>
                <select
                  value={expenseAccountId}
                  onChange={(e) => setExpenseAccountId(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                >
                  <option value="all">جميع فئات المصروفات</option>
                  {expenseAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.code} — {a.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {showSearch && (
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">بحث</label>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={
                      reportType === 'account_statements'
                        ? 'اسم أو رمز الحساب...'
                        : reportType === 'wallet_transactions'
                        ? 'البيان / القيد / الحساب...'
                        : 'اسم فئة المصروف...'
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
                  const sectionStr = String(row.section ?? '');
                  const isSummaryRow =
                    sectionStr.startsWith('ملخص') ||
                    sectionStr.includes('صافي') ||
                    sectionStr === 'الربح' ||
                    sectionStr === 'النتيجة';
                  return (
                    <tr
                      key={rIdx}
                      className={
                        isSummaryRow
                          ? 'bg-slate-100/80 font-bold text-slate-900'
                          : 'hover:bg-slate-50/70'
                      }
                    >
                      {activeDataset.columns.map((col) => {
                        const raw = row[col.key] ?? '';
                        const strVal = String(raw);
                        const isNum = col.type === 'omr' || col.type === 'number' || col.type === 'percent';
                        const isNeg = isNum && strVal.trim().startsWith('-');
                        const isPositionCol = col.key === 'position';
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
                                : isPositionCol
                                ? strVal === 'مدين'
                                  ? 'text-emerald-700 font-semibold'
                                  : strVal === 'دائن'
                                  ? 'text-sky-700 font-semibold'
                                  : 'text-slate-500'
                                : isSummaryRow
                                ? 'text-slate-900 font-bold'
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

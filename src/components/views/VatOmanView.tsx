import React, { useMemo, useState } from 'react';
import { CurrencySymbol, MoneyValue, OmrSymbol, OmrText } from '../OmrSymbol.tsx';
import {
  FileSpreadsheet,
  Plus,
  Printer,
  RotateCcw,
  Search,
  Sliders,
} from 'lucide-react';
import { addOMR, d, subOMR, sumOMR, toOMR } from '../../core/decimal.ts';
import { resolveBranchCurrency } from '../../core/gccCountries.ts';
import { buildVatSalesLinesReport } from '../../core/reportsEngine.ts';
import { generateOmanVATReturn } from '../../core/vatEngine.ts';
import {
  exportReportToExcel,
  printOrganizedPdfReport,
  type ReportExportMeta,
} from '../../lib/reportExporter.ts';
import type { TaxRule, TaxType } from '../../core/types.ts';
import type { ERPStateSnapshot } from '../../offline/indexedDbStore.ts';

interface VatOmanViewProps {
  snapshot: ERPStateSnapshot;
  activeBranchId: string;
  isConsolidatedAdminView: boolean;
  isCentralAdmin: boolean;
  onAddTaxRule: (rule: TaxRule) => Promise<void>;
  onToggleTaxRule: (ruleId: string) => Promise<void>;
}

type DatePreset = 'all' | 'today' | 'last7' | 'thisMonth' | 'lastMonth' | 'thisQuarter' | 'thisYear' | 'custom';

function toLocalDateStr(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function matchesDateRange(isoDate: string, dateFrom?: string, dateTo?: string): boolean {
  const day = isoDate.slice(0, 10);
  if (dateFrom && day < dateFrom) return false;
  if (dateTo && day > dateTo) return false;
  return true;
}

export const VatOmanView: React.FC<VatOmanViewProps> = ({
  snapshot,
  activeBranchId,
  isConsolidatedAdminView,
  isCentralAdmin,
  onAddTaxRule,
  onToggleTaxRule,
}) => {
  const canPickAnyBranch = isCentralAdmin || isConsolidatedAdminView;

  const [subTab, setSubTab] = useState<'return' | 'sales_details' | 'rules'>('return');
  const [datePreset, setDatePreset] = useState<DatePreset>('all');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const [branchScope, setBranchScope] = useState<string>(
    isConsolidatedAdminView ? 'all' : activeBranchId,
  );
  const [salesDocType, setSalesDocType] = useState<'all' | 'sale' | 'sale_return'>('all');
  const [taxTypeFilter, setTaxTypeFilter] = useState<'all' | TaxType>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  // Tax rule form state
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [ratePercent, setRatePercent] = useState('5.000');
  const [taxType, setTaxType] = useState<TaxType>('standard');
  const [msg, setMsg] = useState<string | null>(null);

  const effectiveBranchId = canPickAnyBranch ? branchScope : activeBranchId;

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
    } else if (preset === 'lastMonth') {
      const first = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const last = new Date(now.getFullYear(), now.getMonth(), 0);
      setDateFrom(toLocalDateStr(first));
      setDateTo(toLocalDateStr(last));
    } else if (preset === 'thisQuarter') {
      const qStartMonth = Math.floor(now.getMonth() / 3) * 3;
      const first = new Date(now.getFullYear(), qStartMonth, 1);
      const last = new Date(now.getFullYear(), qStartMonth + 3, 0);
      setDateFrom(toLocalDateStr(first));
      setDateTo(toLocalDateStr(last));
    } else if (preset === 'thisYear') {
      const first = new Date(now.getFullYear(), 0, 1);
      setDateFrom(toLocalDateStr(first));
      setDateTo(toLocalDateStr(now));
    }
  };

  const resetFilters = () => {
    setDatePreset('all');
    setDateFrom('');
    setDateTo('');
    setBranchScope(isConsolidatedAdminView ? 'all' : activeBranchId);
    setSalesDocType('all');
    setTaxTypeFilter('all');
    setSearchQuery('');
    setExportNotice(null);
  };

  const scopedInvoices = useMemo(
    () =>
      snapshot.invoices.filter((i) => {
        if (effectiveBranchId !== 'all' && i.branchId !== effectiveBranchId) return false;
        return matchesDateRange(i.createdAt, dateFrom || undefined, dateTo || undefined);
      }),
    [snapshot.invoices, effectiveBranchId, dateFrom, dateTo],
  );

  const scopedExpenses = useMemo(
    () =>
      snapshot.expenses.filter((e) => {
        if (effectiveBranchId !== 'all' && e.branchId !== effectiveBranchId) return false;
        return matchesDateRange(e.createdAt, dateFrom || undefined, dateTo || undefined);
      }),
    [snapshot.expenses, effectiveBranchId, dateFrom, dateTo],
  );

  const vatSummary = useMemo(() => generateOmanVATReturn(scopedInvoices), [scopedInvoices]);
  const expensesInputVat = useMemo(
    () => sumOMR(scopedExpenses.map((e) => e.vatAmountOMR)),
    [scopedExpenses],
  );
  const totalRecoverableInputVat = addOMR(vatSummary.recoverableInputVatOMR, expensesInputVat);
  const finalNetVatPayable = subOMR(vatSummary.totalOutputVatOMR, totalRecoverableInputVat);

  const vatLinesDataset = useMemo(
    () =>
      buildVatSalesLinesReport({
        invoices: snapshot.invoices,
        products: snapshot.products,
        branches: snapshot.branches,
        filters: {
          branchId: effectiveBranchId,
          dateFrom: dateFrom || undefined,
          dateTo: dateTo || undefined,
          salesDocType,
          taxType: taxTypeFilter,
          searchQuery,
        },
      }),
    [snapshot.invoices, snapshot.products, snapshot.branches, effectiveBranchId, dateFrom, dateTo, salesDocType, taxTypeFilter, searchQuery],
  );

  const branchScopeLabel = useMemo(() => {
    if (effectiveBranchId === 'all') return 'جميع الفروع (تقرير موحد)';
    const br = snapshot.branches.find((b) => b.id === effectiveBranchId);
    return br ? `${br.name} (${br.code})` : effectiveBranchId;
  }, [effectiveBranchId, snapshot.branches]);

  const dateRangeLabel = useMemo(() => {
    if (dateFrom && dateTo) {
      return dateFrom === dateTo ? dateFrom : `من ${dateFrom} إلى ${dateTo}`;
    }
    if (dateFrom) return `من ${dateFrom} حتى اليوم`;
    if (dateTo) return `حتى ${dateTo}`;
    return 'جميع الفترات المسجلة';
  }, [dateFrom, dateTo]);

  const selectedBranchObj =
    effectiveBranchId === 'all'
      ? null
      : snapshot.branches.find((b) => b.id === effectiveBranchId) ?? null;
  const scopeCurrency = selectedBranchObj
    ? resolveBranchCurrency(selectedBranchObj, snapshot.currencies)
    : resolveBranchCurrency({ countryCode: 'OM', currencyCode: 'OMR' }, snapshot.currencies);

  const selectedVatNumber =
    effectiveBranchId === 'all'
      ? snapshot.companyProfile?.vatNumber || snapshot.branches[0]?.vatNumber || 'OM1100294810'
      : selectedBranchObj?.vatNumber ||
        snapshot.companyProfile?.vatNumber ||
        'OM1100294810';

  const exportMeta: ReportExportMeta = useMemo(
    () => ({
      companyProfile: {
        ...(snapshot.companyProfile ?? {
          companyName: 'نظام إدارة المبيعات والمخزون',
          showLogoOnReceipt: true,
        }),
        vatNumber: selectedVatNumber,
      },
      branchScopeLabel,
      dateRangeLabel,
      generatedAt: new Date().toISOString(),
      branchCurrency: scopeCurrency,
    }),
    [snapshot.companyProfile, selectedVatNumber, branchScopeLabel, dateRangeLabel, scopeCurrency],
  );

  const flashNotice = (text: string) => {
    setExportNotice(text);
    setTimeout(() => {
      setExportNotice((prev) => (prev === text ? null : prev));
    }, 4000);
  };

  const handleExportExcel = () => {
    exportReportToExcel(vatLinesDataset, exportMeta);
    flashNotice(`تم تصدير تفاصيل مبيعات الضريبة (${vatLinesDataset.rows.length} بند) إلى ملف Excel بنجاح.`);
  };

  const handleExportPdf = () => {
    printOrganizedPdfReport(vatLinesDataset, exportMeta);
    flashNotice('تم تجهيز ملف PDF منظم لتفاصيل مبيعات الضريبة والباركود للطباعة أو الحفظ.');
  };

  const handleCreateRule = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    if (!code.trim() || !name.trim()) return;
    await onAddTaxRule({
      id: `tax-${Date.now()}`,
      code: code.trim().toUpperCase(),
      name: name.trim(),
      ratePercent: taxType === 'standard' ? toOMR(ratePercent) : '0.000',
      taxType,
      isDefault: false,
      isActive: true,
      createdAt: new Date().toISOString(),
    });
    setCode('');
    setName('');
    setMsg('تمت إضافة القاعدة الضريبية بنجاح — جميع الفواتير السابقة تحتفظ بنسبتها التاريخية.');
  };

  return (
    <div className="space-y-5">
      {/* Sub-tabs */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
        {[
          { id: 'return' as const, label: 'إقرار ضريبة القيمة المضافة (OTA)' },
          { id: 'sales_details' as const, label: `تفاصيل المبيعات والضريبة (${vatLinesDataset.rows.length})` },
          { id: 'rules' as const, label: 'محرك وقواعد الضرائب' },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setSubTab(tab.id)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              subTab === tab.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Shared Period & Branch Scope Controls + Quick Export */}
      {subTab !== 'rules' && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-semibold text-slate-500 ml-1">الفترة:</span>
              {(
                [
                  { id: 'all', label: 'الكل' },
                  { id: 'today', label: 'اليوم' },
                  { id: 'last7', label: 'آخر 7 أيام' },
                  { id: 'thisMonth', label: 'هذا الشهر' },
                  { id: 'lastMonth', label: 'الشهر الماضي' },
                  { id: 'thisQuarter', label: 'الربع الحالي' },
                  { id: 'thisYear', label: 'هذه السنة' },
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

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleExportExcel}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                تصدير المبيعات Excel
              </button>
              <button
                type="button"
                onClick={handleExportPdf}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              >
                <Printer className="w-3.5 h-3.5" />
                تصدير المبيعات PDF
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 items-end pt-1 border-t border-slate-100">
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

            <div>
              <label className="block text-[11px] text-slate-600 mb-1">نطاق الفرع</label>
              {canPickAnyBranch ? (
                <select
                  value={branchScope}
                  onChange={(e) => setBranchScope(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                >
                  <option value="all">جميع الفروع (موحد)</option>
                  {snapshot.branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} ({b.code})
                    </option>
                  ))}
                </select>
              ) : (
                <div className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700 truncate">
                  {branchScopeLabel}
                </div>
              )}
            </div>

            <div>
              <label className="block text-[11px] text-slate-600 mb-1">نوع المستند</label>
              <select
                value={salesDocType}
                onChange={(e) => setSalesDocType(e.target.value as 'all' | 'sale' | 'sale_return')}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900"
              >
                <option value="all">مبيعات ومرتجعات</option>
                <option value="sale">مبيعات فقط</option>
                <option value="sale_return">مرتجعات فقط</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] text-slate-600 mb-1">فئة الضريبة</label>
              <select
                value={taxTypeFilter}
                onChange={(e) => setTaxTypeFilter(e.target.value as 'all' | TaxType)}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900"
              >
                <option value="all">جميع الفئات</option>
                <option value="standard">قياسي (خاضع للضريبة)</option>
                <option value="zero_rated">نسبة الصفر (0%)</option>
                <option value="exempt">معفى</option>
              </select>
            </div>

            <div className="flex items-end gap-2">
              <div className="flex-1 min-w-0">
                <label className="block text-[11px] text-slate-600 mb-1">بحث (منتج / باركود)</label>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="المنتج / الباركود / الفاتورة"
                    className="w-full rounded-lg border border-slate-200 bg-white pr-8 pl-2 py-1.5 text-xs text-slate-900"
                  />
                </div>
              </div>
              <button
                type="button"
                onClick={resetFilters}
                title="إعادة ضبط الفلاتر"
                className="p-2 rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-900 cursor-pointer shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {exportNotice && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
              {exportNotice}
            </div>
          )}
        </div>
      )}

      {/* Tab 1: OTA VAT Return Summary */}
      {subTab === 'return' && (
        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FileSpreadsheet className="w-4 h-4 text-slate-700" />
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  إقرار ضريبة القيمة المضافة — {selectedBranchObj ? scopeCurrency.countryNameAr : 'سلطنة عُمان ودول الخليج (موحد)'}
                </h3>
                <p className="text-xs text-slate-500">
                  الرقم الضريبي: <span className="font-mono-num">{selectedVatNumber}</span> · الجهة: {scopeCurrency.taxAuthorityAr} · الفترة: {dateRangeLabel}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
              {!scopeCurrency.isBaseOMR && (
                <span className="rounded border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-sky-900 font-mono-num">
                  {scopeCurrency.currencyCode} (<CurrencySymbol code={scopeCurrency.currencyCode} />) · 1 = {scopeCurrency.rateToOMR} <OmrSymbol />
                </span>
              )}
              <span>
                النطاق: <strong>{branchScopeLabel}</strong>
              </span>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-semibold">البند الضريبي ({scopeCurrency.taxAuthorityAr})</th>
                  <th className="px-4 py-3 font-semibold">المبلغ الخاضع / الصافي (<CurrencySymbol code={scopeCurrency.currencyCode} />)</th>
                  <th className="px-4 py-3 font-semibold">مبلغ الضريبة VAT (<CurrencySymbol code={scopeCurrency.currencyCode} />)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                <tr>
                  <td className="px-4 py-3 font-medium text-slate-900">1. التوريدات الخاضعة للنسبة الأساسية (Standard Rated Sales)</td>
                  <td className="px-4 py-3"><MoneyValue amountOMR={vatSummary.standardSalesNetOMR} branchCurrency={scopeCurrency} showOmrEquivalent /></td>
                  <td className="px-4 py-3 font-semibold text-slate-900"><MoneyValue amountOMR={vatSummary.standardSalesVatOMR} branchCurrency={scopeCurrency} showOmrEquivalent /></td>
                </tr>
                <tr>
                  <td className="px-4 py-3 text-slate-700">2. التوريدات الخاضعة لنسبة الصفر (Zero-Rated 0%)</td>
                  <td className="px-4 py-3"><MoneyValue amountOMR={vatSummary.zeroRatedSalesOMR} branchCurrency={scopeCurrency} showOmrEquivalent /></td>
                  <td className="px-4 py-3 font-mono-num text-slate-500">{scopeCurrency.decimals === 2 ? '0.00' : '0.000'}</td>
                </tr>
                <tr>
                  <td className="px-4 py-3 text-slate-700">3. التوريدات المعفاة من الضريبة (Exempt)</td>
                  <td className="px-4 py-3"><MoneyValue amountOMR={vatSummary.exemptSalesOMR} branchCurrency={scopeCurrency} showOmrEquivalent /></td>
                  <td className="px-4 py-3 font-mono-num text-slate-500">{scopeCurrency.decimals === 2 ? '0.00' : '0.000'}</td>
                </tr>
                <tr>
                  <td className="px-4 py-3 text-slate-700">4. تسويات ومردودات المبيعات (تخفيض المخرجات)</td>
                  <td className="px-4 py-3 text-red-700">(<MoneyValue amountOMR={vatSummary.salesReturnsNetOMR} branchCurrency={scopeCurrency} />)</td>
                  <td className="px-4 py-3 text-red-700">(<MoneyValue amountOMR={vatSummary.salesReturnsVatOMR} branchCurrency={scopeCurrency} />)</td>
                </tr>
                <tr className="bg-slate-50/60 font-semibold">
                  <td className="px-4 py-3 text-slate-900">إجمالي ضريبة المخرجات المستحقة (Output VAT)</td>
                  <td className="px-4 py-3 font-mono-num">—</td>
                  <td className="px-4 py-3 text-slate-900"><MoneyValue amountOMR={vatSummary.totalOutputVatOMR} branchCurrency={scopeCurrency} showOmrEquivalent /></td>
                </tr>
                <tr>
                  <td className="px-4 py-3 text-slate-700">5. المشتريات المحلية الخاضعة للضريبة (صافي بعد المرتجعات)</td>
                  <td className="px-4 py-3">
                    <MoneyValue amountOMR={subOMR(vatSummary.standardPurchasesNetOMR, vatSummary.purchaseReturnsNetOMR)} branchCurrency={scopeCurrency} showOmrEquivalent />
                  </td>
                  <td className="px-4 py-3 text-emerald-700"><MoneyValue amountOMR={vatSummary.recoverableInputVatOMR} branchCurrency={scopeCurrency} showOmrEquivalent /></td>
                </tr>
                <tr>
                  <td className="px-4 py-3 text-slate-700">6. ضريبة المدخلات على المصروفات التشغيلية</td>
                  <td className="px-4 py-3 font-mono-num">—</td>
                  <td className="px-4 py-3 text-emerald-700"><MoneyValue amountOMR={expensesInputVat} branchCurrency={scopeCurrency} showOmrEquivalent /></td>
                </tr>
                <tr className="bg-slate-50/60 font-semibold">
                  <td className="px-4 py-3 text-slate-900">إجمالي ضريبة المدخلات القابلة للاسترداد (Input VAT)</td>
                  <td className="px-4 py-3 font-mono-num">—</td>
                  <td className="px-4 py-3 text-emerald-700"><MoneyValue amountOMR={totalRecoverableInputVat} branchCurrency={scopeCurrency} showOmrEquivalent /></td>
                </tr>
              </tbody>
              <tfoot className="bg-slate-900 text-white font-bold">
                <tr>
                  <td colSpan={2} className="px-4 py-3.5">
                    {d(finalNetVatPayable).gte(0)
                      ? `صافي ضريبة القيمة المضافة المستحقة السداد (${scopeCurrency.taxAuthorityAr})`
                      : 'صافي الرصيد الضريبي الدائن القابل للاسترداد'}
                  </td>
                  <td className="px-4 py-3.5 text-sm">
                    <MoneyValue amountOMR={finalNetVatPayable} branchCurrency={scopeCurrency} showOmrEquivalent className="text-white" />
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {/* Tab 2: Detailed Product-Level Sales VAT Report */}
      {subTab === 'sales_details' && (
        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">{vatLinesDataset.title}</h3>
              <p className="text-[11px] text-slate-500">{vatLinesDataset.subtitle}</p>
            </div>
            <div className="text-[11px] text-slate-500 font-mono-num">
              {branchScopeLabel} · {dateRangeLabel} · {vatLinesDataset.rows.length} بند
            </div>
          </div>

          <div className="px-5 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center gap-x-6 gap-y-2">
            {vatLinesDataset.summaryMetrics.map((m, idx) => (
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

          {vatLinesDataset.rows.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              لا توجد بنود مبيعات أو مرتجعات مطابقة للفترة والفرع المحددين.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-right text-xs">
                <thead className="bg-slate-50/80 text-slate-600 border-b border-slate-200">
                  <tr>
                    {vatLinesDataset.columns.map((col) => (
                      <th
                        key={col.key}
                        className={`px-3 py-2.5 font-semibold whitespace-nowrap ${
                          col.align === 'center' ? 'text-center' : col.align === 'left' ? 'text-left' : 'text-right'
                        }`}
                      >
                        <OmrText text={col.label} />
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {vatLinesDataset.rows.map((row, rIdx) => {
                    const isReturn = row.docType === 'مرتجع بيع';
                    return (
                      <tr
                        key={rIdx}
                        className={isReturn ? 'bg-red-50/40 hover:bg-red-50/70' : 'hover:bg-slate-50/70'}
                      >
                        {vatLinesDataset.columns.map((col) => {
                          const raw = row[col.key] ?? '';
                          const isNum = col.type === 'omr' || col.type === 'number' || col.type === 'percent';
                          const isNeg = isNum && String(raw).trim().startsWith('-');
                          const isVatCol = col.key === 'vatOMR';
                          const isDocType = col.key === 'docType';
                          return (
                            <td
                              key={col.key}
                              className={`px-3 py-2.5 whitespace-nowrap ${isNum || col.key === 'barcode' ? 'font-mono-num' : ''} ${
                                col.align === 'center'
                                  ? 'text-center'
                                  : col.align === 'left'
                                  ? 'text-left'
                                  : 'text-right'
                              } ${
                                isNeg
                                  ? 'text-red-700 font-semibold'
                                  : isVatCol && !isNeg
                                  ? 'text-emerald-700 font-semibold'
                                  : isDocType
                                  ? isReturn
                                    ? 'text-red-700 font-semibold'
                                    : 'text-emerald-700 font-medium'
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
                {vatLinesDataset.totalsRow && (
                  <tfoot className="bg-slate-100 border-t-2 border-slate-300 font-bold text-slate-900">
                    <tr>
                      {vatLinesDataset.columns.map((col) => {
                        const val = vatLinesDataset.totalsRow?.[col.key] ?? '';
                        const isNum = col.type === 'omr' || col.type === 'number' || col.type === 'percent';
                        const isNeg = isNum && String(val).trim().startsWith('-');
                        return (
                          <td
                            key={col.key}
                            className={`px-3 py-2.5 whitespace-nowrap ${isNum ? 'font-mono-num' : ''} ${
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
      )}

      {/* Tab 3: Tax Rules Engine */}
      {subTab === 'rules' && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
            <Sliders className="w-4 h-4 text-slate-700" />
            <h3 className="text-sm font-bold text-slate-900">محرك الضرائب القابل للإعداد (بدون نسب ثابتة في الشيفرة)</h3>
          </div>

          <form onSubmit={handleCreateRule} className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
            <div className="sm:col-span-2">
              <label className="block text-xs text-slate-600 mb-1">رمز القاعدة</label>
              <input
                type="text"
                placeholder="OM-VAT-10"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-mono-num text-slate-900"
              />
            </div>
            <div className="sm:col-span-4">
              <label className="block text-xs text-slate-600 mb-1">اسم القاعدة الضريبية</label>
              <input
                type="text"
                placeholder="ضريبة قياسية مخصصة"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs text-slate-600 mb-1">النوع</label>
              <select
                value={taxType}
                onChange={(e) => setTaxType(e.target.value as TaxType)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
              >
                <option value="standard">خاضع بنسبة قياسية</option>
                <option value="zero_rated">نسبة الصفر (0%)</option>
                <option value="exempt">معفى</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs text-slate-600 mb-1">النسبة %</label>
              <input
                type="text"
                inputMode="decimal"
                disabled={taxType !== 'standard'}
                value={taxType === 'standard' ? ratePercent : '0.000'}
                onChange={(e) => setRatePercent(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-mono-num text-slate-900 disabled:bg-slate-50"
              />
            </div>
            <div className="sm:col-span-2">
              <button
                type="submit"
                disabled={!isCentralAdmin}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                إضافة قاعدة
              </button>
            </div>
          </form>

          {msg && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">{msg}</div>}

          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">الرمز</th>
                  <th className="px-4 py-2.5 font-semibold">الوصف</th>
                  <th className="px-4 py-2.5 font-semibold">النوع</th>
                  <th className="px-4 py-2.5 font-semibold">النسبة</th>
                  <th className="px-4 py-2.5 font-semibold">الحالة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {snapshot.taxRules.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-2.5 font-mono-num font-semibold text-slate-900">{r.code}</td>
                    <td className="px-4 py-2.5 text-slate-800">{r.name}</td>
                    <td className="px-4 py-2.5 text-slate-600">
                      {r.taxType === 'standard' ? 'قياسي' : r.taxType === 'zero_rated' ? 'نسبة الصفر' : 'معفى'}
                    </td>
                    <td className="px-4 py-2.5 font-mono-num font-semibold">{r.ratePercent}%</td>
                    <td className="px-4 py-2.5">
                      <button
                        type="button"
                        disabled={!isCentralAdmin}
                        onClick={() => onToggleTaxRule(r.id)}
                        className={`text-xs font-medium cursor-pointer disabled:opacity-50 ${
                          r.isActive ? 'text-emerald-700' : 'text-slate-400'
                        }`}
                      >
                        {r.isActive ? 'مفعل (اضغط للتعطيل)' : 'معطل (اضغط للتفعيل)'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};

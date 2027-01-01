import React, { useMemo, useState } from 'react';
import { CurrencySymbol, MoneyValue, OmrSymbol } from '../OmrSymbol.tsx';
import { BarChart3, Download, TrendingUp } from 'lucide-react';
import { d, toOMR, toQty } from '../../core/decimal.ts';
import { resolveBranchCurrency } from '../../core/gccCountries.ts';
import type { ERPStateSnapshot } from '../../offline/indexedDbStore.ts';
import { SalesExpensesReportsPanel } from './SalesExpensesReportsPanel.tsx';
import { WarehouseReportsPanel } from './WarehouseReportsPanel.tsx';
import { FinanceReportsPanel } from './FinanceReportsPanel.tsx';

interface AnalyticsViewProps {
  snapshot: ERPStateSnapshot;
  activeBranchId: string;
  isConsolidatedAdminView: boolean;
}

export const AnalyticsView: React.FC<AnalyticsViewProps> = ({
  snapshot,
  activeBranchId,
  isConsolidatedAdminView,
}) => {
  const [subTab, setSubTab] = useState<'reports' | 'warehouse' | 'finance' | 'margins'>('reports');
  const activeBranchObj = snapshot.branches.find((b) => b.id === activeBranchId);
  const scopeCurrency = isConsolidatedAdminView
    ? resolveBranchCurrency({ countryCode: 'OM', currencyCode: 'OMR' }, snapshot.currencies)
    : resolveBranchCurrency(activeBranchObj, snapshot.currencies);

  const scopedInvoices = useMemo(
    () =>
      isConsolidatedAdminView
        ? snapshot.invoices
        : snapshot.invoices.filter((i) => i.branchId === activeBranchId),
    [snapshot.invoices, activeBranchId, isConsolidatedAdminView],
  );

  const scopedShifts = useMemo(
    () =>
      isConsolidatedAdminView
        ? snapshot.registerShifts ?? []
        : (snapshot.registerShifts ?? []).filter((s) => s.branchId === activeBranchId),
    [snapshot.registerShifts, activeBranchId, isConsolidatedAdminView],
  );

  const productMetrics = useMemo(() => {
    const map = new Map<
      string,
      {
        productId: string;
        sku: string;
        productName: string;
        category?: string;
        variants: Map<string, ReturnType<typeof d>>;
        unitsSold: ReturnType<typeof d>;
        netRevenue: ReturnType<typeof d>;
        cogs: ReturnType<typeof d>;
      }
    >();

    for (const inv of scopedInvoices) {
      if (inv.docType !== 'sale' && inv.docType !== 'sale_return') continue;
      const sign = inv.docType === 'sale' ? 1 : -1;
      for (const line of inv.lines) {
        const prod = snapshot.products.find((p) => p.id === line.productId);
        const existing = map.get(line.productId) ?? {
          productId: line.productId,
          sku: prod?.sku ?? line.productId,
          productName: line.productName,
          category: prod?.category,
          variants: new Map<string, ReturnType<typeof d>>(),
          unitsSold: d(0),
          netRevenue: d(0),
          cogs: d(0),
        };
        existing.unitsSold = existing.unitsSold.plus(d(line.quantity).times(sign));
        existing.netRevenue = existing.netRevenue.plus(d(line.netOMR).times(sign));
        existing.cogs = existing.cogs.plus(d(line.fifoCostOMR).times(sign));
        if (line.color || line.size) {
          const vKey = [line.color, line.size ? `مقاس ${line.size}` : ''].filter(Boolean).join(' / ');
          existing.variants.set(vKey, (existing.variants.get(vKey) ?? d(0)).plus(d(line.quantity).times(sign)));
        }
        map.set(line.productId, existing);
      }
    }

    return Array.from(map.values())
      .map((r) => {
        const grossProfit = r.netRevenue.minus(r.cogs);
        const marginPct = r.netRevenue.gt(0)
          ? grossProfit.dividedBy(r.netRevenue).times(100).toDecimalPlaces(1).toString()
          : '0.0';
        const topVariants = Array.from(r.variants.entries())
          .filter(([, q]) => q.gt(0))
          .sort((a, b) => b[1].comparedTo(a[1]))
          .slice(0, 3)
          .map(([label, q]) => `${label} (${toQty(q)})`);
        return {
          productId: r.productId,
          sku: r.sku,
          productName: r.productName,
          category: r.category,
          topVariants,
          unitsSoldQty: toQty(r.unitsSold),
          netRevenueOMR: toOMR(r.netRevenue),
          cogsOMR: toOMR(r.cogs),
          grossProfitOMR: toOMR(grossProfit),
          marginPct,
        };
      })
      .sort((a, b) => d(b.netRevenueOMR).comparedTo(d(a.netRevenueOMR)));
  }, [scopedInvoices, snapshot.products]);

  const handleExportCsv = () => {
    const header = ['SKU', 'Product', 'UnitsSold', 'NetRevenueOMR', 'FIFOCOGSOMR', 'GrossProfitOMR', 'MarginPercent'];
    const rows = productMetrics.map((m) =>
      [m.sku, `"${m.productName.replace(/"/g, '""')}"`, m.unitsSoldQty, m.netRevenueOMR, m.cogsOMR, m.grossProfitOMR, m.marginPct].join(','),
    );
    const csv = '\uFEFF' + [header.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `turtle-erp-product-margins-${isConsolidatedAdminView ? 'consolidated' : activeBranchId}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      {!isConsolidatedAdminView && !scopeCurrency.isBaseOMR && (
        <div className="rounded-lg border border-sky-200 bg-sky-50 px-4 py-2.5 text-xs text-sky-900 flex flex-wrap items-center justify-between gap-2">
          <span>
            <strong>{scopeCurrency.countryNameAr}</strong> — عملة الفرع:{' '}
            <strong>{scopeCurrency.currencyCode} (<CurrencySymbol code={scopeCurrency.currencyCode} />)</strong>
          </span>
          <span className="font-mono-num text-[11px]">
            1 {scopeCurrency.currencyCode} = {scopeCurrency.rateToOMR} <OmrSymbol />
          </span>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
        {[
          { id: 'reports' as const, label: 'المبيعات والمصاريف' },
          { id: 'warehouse' as const, label: 'المخزن' },
          { id: 'finance' as const, label: 'المالية' },
          { id: 'margins' as const, label: 'الأرباح ونقاط البيع' },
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

      {subTab === 'reports' ? (
        <SalesExpensesReportsPanel
          snapshot={snapshot}
          activeBranchId={activeBranchId}
          isConsolidatedAdminView={isConsolidatedAdminView}
          defaultReport="sales_vs_expenses"
        />
      ) : subTab === 'warehouse' ? (
        <WarehouseReportsPanel
          snapshot={snapshot}
          activeBranchId={activeBranchId}
          isConsolidatedAdminView={isConsolidatedAdminView}
        />
      ) : subTab === 'finance' ? (
        <FinanceReportsPanel
          snapshot={snapshot}
          activeBranchId={activeBranchId}
          isConsolidatedAdminView={isConsolidatedAdminView}
        />
      ) : (
        <div className="space-y-6">
          {/* Product Profitability & Best Sellers (FIFO Precision) */}
          <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-emerald-700" />
                <div>
                  <h3 className="text-sm font-bold text-slate-900">أرباح المنتجات والأكثر مبيعاً</h3>
                  <p className="text-xs text-slate-500">
                    {isConsolidatedAdminView ? 'تقرير موحد لجميع الفروع' : 'بيانات الفرع النشط فقط'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleExportCsv}
                disabled={productMetrics.length === 0}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                تصدير تقرير الربحية CSV
              </button>
            </div>

            {productMetrics.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                لا توجد مبيعات مسجلة بعد لعرض تحليل ربحية الأصناف.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-right text-xs">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-3 font-semibold">SKU</th>
                      <th className="px-4 py-3 font-semibold">الصنف</th>
                      <th className="px-4 py-3 font-semibold">صافي الكمية المباعة</th>
                      <th className="px-4 py-3 font-semibold">صافي الإيراد (<CurrencySymbol code={scopeCurrency.currencyCode} />)</th>
                      <th className="px-4 py-3 font-semibold">التكلفة (<CurrencySymbol code={scopeCurrency.currencyCode} />)</th>
                      <th className="px-4 py-3 font-semibold">مجمل الربح (<CurrencySymbol code={scopeCurrency.currencyCode} />)</th>
                      <th className="px-4 py-3 font-semibold">هامش الربح</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {productMetrics.map((m) => (
                      <tr key={m.productId}>
                        <td className="px-4 py-3 font-mono-num text-slate-600">{m.sku}</td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-slate-900">{m.productName}</div>
                          {(m.category || m.topVariants.length > 0) && (
                            <div className="text-[11px] text-slate-500">
                              {[m.category, ...m.topVariants].filter(Boolean).join(' · ')}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 font-mono-num">{m.unitsSoldQty}</td>
                        <td className="px-4 py-3 text-slate-900">
                          <MoneyValue amountOMR={m.netRevenueOMR} branchCurrency={scopeCurrency} showOmrEquivalent />
                        </td>
                        <td className="px-4 py-3 text-slate-600">
                          <MoneyValue amountOMR={m.cogsOMR} branchCurrency={scopeCurrency} showOmrEquivalent />
                        </td>
                        <td className="px-4 py-3 font-bold text-emerald-700">
                          <MoneyValue amountOMR={m.grossProfitOMR} branchCurrency={scopeCurrency} showOmrEquivalent />
                        </td>
                        <td className="px-4 py-3 font-mono-num font-semibold text-slate-800">{m.marginPct}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Register Shifts History & Cash Variance Audit */}
          <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-slate-700" />
              <h3 className="text-sm font-bold text-slate-900">سجل نقاط البيع وفروقات الصندوق</h3>
            </div>
            {scopedShifts.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">لا توجد نقاط بيع مسجلة بعد.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-right text-xs">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-3 font-semibold">نقطة البيع</th>
                      <th className="px-4 py-3 font-semibold">بداية التشغيل</th>
                      <th className="px-4 py-3 font-semibold">الرصيد الافتتاحي</th>
                      <th className="px-4 py-3 font-semibold">المتوقع بالصندوق</th>
                      <th className="px-4 py-3 font-semibold">المعدود الفعلي</th>
                      <th className="px-4 py-3 font-semibold">الفرق (<OmrSymbol />)</th>
                      <th className="px-4 py-3 font-semibold">الحالة</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {scopedShifts.map((s) => (
                      <tr key={s.id}>
                        <td className="px-4 py-2.5 font-medium text-slate-900">{s.registerName}</td>
                        <td className="px-4 py-2.5 font-mono-num text-slate-500">{s.openedAt.slice(0, 16).replace('T', ' ')}</td>
                        <td className="px-4 py-2.5 font-mono-num">{s.openingCashOMR}</td>
                        <td className="px-4 py-2.5 font-mono-num">{s.expectedCashOMR}</td>
                        <td className="px-4 py-2.5 font-mono-num">{s.countedCashOMR ?? '—'}</td>
                        <td
                          className={`px-4 py-2.5 font-mono-num font-semibold ${
                            s.varianceOMR && d(s.varianceOMR).lt(0) ? 'text-red-700' : 'text-emerald-700'
                          }`}
                        >
                          {s.varianceOMR ?? '—'}
                        </td>
                        <td className="px-4 py-2.5 font-medium">
                          {s.status === 'open' ? (
                            <span className="text-emerald-700">مفتوحة</span>
                          ) : (
                            <span className="text-slate-600">مغلقة ومراجعة</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

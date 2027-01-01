import React from 'react';
import { BarChart3, TrendingUp } from 'lucide-react';
import { toOMR, toQty } from '../../core/decimal.ts';
import type { SalesPeriodChartPoint, SalesTopProductChartPoint } from '../../core/reportsEngine.ts';
import { OmrText } from '../OmrSymbol.tsx';

interface SalesPeriodChartsProps {
  periodSeries: SalesPeriodChartPoint[];
  topProducts: SalesTopProductChartPoint[];
  groupByPeriod: 'day' | 'month';
}

export const SalesPeriodCharts: React.FC<SalesPeriodChartsProps> = ({
  periodSeries,
  topProducts,
  groupByPeriod,
}) => {
  const maxSales = Math.max(
    1,
    ...periodSeries.map((p) => Math.max(Math.abs(p.netSales), Math.abs(p.profit))),
  );
  const maxProductSales = Math.max(1, ...topProducts.map((p) => Math.max(0, p.netSales)));

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 px-5 py-4 border-b border-slate-200 bg-slate-50/40">
      {/* Sales Volume Over Time Chart */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-col">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div className="flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-slate-700" />
            <h5 className="text-xs font-bold text-slate-900">
              {groupByPeriod === 'month' ? 'حجم المبيعات الشهري' : 'حجم المبيعات اليومي'}
            </h5>
          </div>
          <div className="flex items-center gap-3 text-[10px] text-slate-600">
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-xs bg-slate-900 inline-block" />
              صافي المبيعات
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500 inline-block" />
              الربح
            </span>
          </div>
        </div>

        {periodSeries.length === 0 ? (
          <div className="flex-1 flex items-center justify-center py-8 text-xs text-slate-400">
            لا توجد بيانات مبيعات لعرض الرسم البياني في الفترة المحددة.
          </div>
        ) : (
          <div className="overflow-x-auto pb-1">
            <div className="flex items-end gap-2.5 min-h-[168px] pt-4 px-1 border-b border-slate-200">
              {periodSeries.map((point) => {
                const salesHeightPct = Math.max(
                  4,
                  Math.round((Math.abs(point.netSales) / maxSales) * 100),
                );
                const profitHeightPct = Math.max(
                  point.profit === 0 ? 0 : 4,
                  Math.round((Math.abs(point.profit) / maxSales) * 100),
                );
                const label =
                  groupByPeriod === 'month' ? point.period : point.period.slice(5);
                return (
                  <div
                    key={point.period}
                    className="flex flex-col items-center gap-1.5 min-w-[44px] flex-1 group"
                    title={`${point.period} | صافي المبيعات: ${toOMR(point.netSales)} | الربح: ${toOMR(point.profit)} | فواتير: ${point.salesCount}`}
                  >
                    <div className="w-full flex items-end justify-center gap-1 h-[132px]">
                      <div
                        style={{ height: `${salesHeightPct}%` }}
                        className={`w-3.5 rounded-t-sm transition-all ${
                          point.netSales < 0 ? 'bg-red-500' : 'bg-slate-900 group-hover:bg-slate-700'
                        }`}
                      />
                      <div
                        style={{ height: `${profitHeightPct}%` }}
                        className={`w-3.5 rounded-t-sm transition-all ${
                          point.profit < 0 ? 'bg-red-400' : 'bg-emerald-500 group-hover:bg-emerald-400'
                        }`}
                      />
                    </div>
                    <span className="text-[10px] font-mono-num text-slate-600 whitespace-nowrap" dir="ltr">
                      {label}
                    </span>
                  </div>
                );
              })}
            </div>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-500">
              <span>أعلى فترة: <span className="font-mono-num font-semibold text-slate-700" dir="ltr"><OmrText text={`${toOMR(maxSales)} ⃄`} /></span></span>
              <span>عدد الفترات: <span className="font-mono-num font-semibold text-slate-700">{periodSeries.length}</span></span>
            </div>
          </div>
        )}
      </div>

      {/* Top Selling Products Chart */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-col">
        <div className="flex items-center gap-2 mb-3">
          <BarChart3 className="w-4 h-4 text-emerald-700" />
          <h5 className="text-xs font-bold text-slate-900">المنتجات الأكثر مبيعاً</h5>
        </div>

        {topProducts.length === 0 ? (
          <div className="flex-1 flex items-center justify-center py-8 text-xs text-slate-400">
            لا توجد مبيعات منتجات لعرضها في الفترة المحددة.
          </div>
        ) : (
          <div className="space-y-2.5">
            {topProducts.map((item, idx) => {
              const widthPct = Math.max(4, Math.round((Math.max(0, item.netSales) / maxProductSales) * 100));
              return (
                <div key={`${item.productName}-${idx}`} className="space-y-1">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-medium text-slate-800 truncate" title={item.productName}>
                      {idx + 1}. {item.productName}
                    </span>
                    <span className="font-mono-num text-slate-600 shrink-0 whitespace-nowrap" dir="ltr">
                      <OmrText text={`${toOMR(item.netSales)} ⃄`} /> · {toQty(item.units)}
                    </span>
                  </div>
                  <div className="w-full h-2.5 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      style={{ width: `${widthPct}%` }}
                      className={`h-full rounded-full transition-all ${
                        idx === 0 ? 'bg-emerald-600' : idx < 3 ? 'bg-slate-800' : 'bg-slate-400'
                      }`}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

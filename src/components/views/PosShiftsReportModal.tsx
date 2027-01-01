import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  Clock,
  FileSpreadsheet,
  Printer,
  X,
} from 'lucide-react';
import { resolveCompanyLogoUrl } from '../../core/branding.ts';
import { d, toOMR } from '../../core/decimal.ts';
import type { Branch, CompanyProfile } from '../../core/types.ts';
import { isSafeImageSrc } from '../../lib/imageUtils.ts';
import {
  buildPosShiftsReportRows,
  exportPosShiftsReportToExcel,
  getVarianceLabelAr,
  printPosShiftsReport,
  summarizePosShiftsReport,
  type ShiftVarianceStatus,
} from '../../lib/posShiftReport.ts';
import type { ERPStateSnapshot } from '../../offline/indexedDbStore.ts';
import { OmrSymbol } from '../OmrSymbol.tsx';

interface PosShiftsReportModalProps {
  open: boolean;
  onClose: () => void;
  snapshot: ERPStateSnapshot;
  activeBranchId: string;
  accessibleBranches: Branch[];
  companyName: string;
  companyProfile?: CompanyProfile;
}

type DatePreset = 'today' | 'last7' | 'month' | 'all' | 'custom';

function toLocalDateStr(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function fmtDateTime(iso?: string): string {
  if (!iso) return '—';
  return iso.slice(0, 16).replace('T', ' ');
}

function varianceBadgeClass(status: ShiftVarianceStatus): string {
  switch (status) {
    case 'shortage':
      return 'bg-rose-50 text-rose-700 border border-rose-200';
    case 'surplus':
      return 'bg-amber-50 text-amber-800 border border-amber-200';
    case 'match':
      return 'bg-emerald-50 text-emerald-700 border border-emerald-200';
    default:
      return 'bg-slate-100 text-slate-700 border border-slate-200';
  }
}

export const PosShiftsReportModal: React.FC<PosShiftsReportModalProps> = ({
  open,
  onClose,
  snapshot,
  activeBranchId,
  accessibleBranches,
  companyName,
  companyProfile,
}) => {
  const [branchFilter, setBranchFilter] = useState<string>(activeBranchId);
  const [preset, setPreset] = useState<DatePreset>('month');
  const [fromDate, setFromDate] = useState<string>(() => {
    const now = new Date();
    return toLocalDateStr(new Date(now.getFullYear(), now.getMonth(), 1));
  });
  const [toDate, setToDate] = useState<string>(() => toLocalDateStr(new Date()));

  useEffect(() => {
    if (open) {
      setBranchFilter(activeBranchId);
    }
  }, [open, activeBranchId]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const applyPreset = (nextPreset: DatePreset) => {
    setPreset(nextPreset);
    const now = new Date();
    if (nextPreset === 'today') {
      const today = toLocalDateStr(now);
      setFromDate(today);
      setToDate(today);
    } else if (nextPreset === 'last7') {
      const start = new Date(now);
      start.setDate(now.getDate() - 6);
      setFromDate(toLocalDateStr(start));
      setToDate(toLocalDateStr(now));
    } else if (nextPreset === 'month') {
      setFromDate(toLocalDateStr(new Date(now.getFullYear(), now.getMonth(), 1)));
      setToDate(toLocalDateStr(now));
    } else if (nextPreset === 'all') {
      setFromDate('');
      setToDate('');
    }
  };

  const allowedBranchIds = useMemo(
    () => new Set(accessibleBranches.map((b) => b.id)),
    [accessibleBranches],
  );

  const branchNames = useMemo(() => {
    const map: Record<string, string> = {};
    for (const b of snapshot.branches) {
      map[b.id] = b.name;
    }
    return map;
  }, [snapshot.branches]);

  const scopedShifts = useMemo(() => {
    const all = snapshot.registerShifts ?? [];
    if (accessibleBranches.length === 0) return all;
    return all.filter((s) => allowedBranchIds.has(s.branchId));
  }, [snapshot.registerShifts, accessibleBranches.length, allowedBranchIds]);

  const rows = useMemo(
    () =>
      buildPosShiftsReportRows(scopedShifts, snapshot.invoices, branchNames, {
        branchId: branchFilter === 'all' ? undefined : branchFilter,
        fromDate: fromDate || undefined,
        toDate: toDate || undefined,
      }),
    [scopedShifts, snapshot.invoices, branchNames, branchFilter, fromDate, toDate],
  );

  const summary = useMemo(() => summarizePosShiftsReport(rows), [rows]);

  const allWithdrawals = useMemo(
    () =>
      rows.flatMap((r) =>
        r.cashWithdrawals.map((w) => ({
          registerName: r.shift.registerName,
          branchName: r.branchName,
          ...w,
        })),
      ),
    [rows],
  );

  const selectedBranchLabel =
    branchFilter === 'all'
      ? 'جميع الفروع'
      : branchNames[branchFilter] ?? branchFilter;

  const resolvedProfile = companyProfile ?? snapshot.companyProfile;
  const resolvedLogo = resolveCompanyLogoUrl(resolvedProfile?.logoDataUrl);
  const headerLogoSrc =
    resolvedProfile?.showLogoOnReceipt !== false &&
    resolvedLogo &&
    isSafeImageSrc(resolvedLogo)
      ? resolvedLogo
      : '';

  const reportMeta = useMemo(
    () => ({
      companyName: resolvedProfile?.companyName || companyName,
      companyProfile: resolvedProfile,
      branchName: selectedBranchLabel,
      fromDate,
      toDate,
      generatedAt: new Date().toISOString(),
    }),
    [resolvedProfile, companyName, selectedBranchLabel, fromDate, toDate],
  );

  if (!open) return null;

  const handlePrint = () => {
    printPosShiftsReport(rows, reportMeta);
  };

  const handleExportExcel = () => {
    exportPosShiftsReportToExcel(rows, reportMeta);
  };

  const netVarianceNum = d(summary.totalVarianceOMR || '0');
  const varianceCardTone =
    summary.shiftsWithVarianceCount === 0
      ? 'border-emerald-200 bg-emerald-50/60'
      : netVarianceNum.lt(0)
        ? 'border-rose-200 bg-rose-50/70'
        : netVarianceNum.gt(0)
          ? 'border-amber-200 bg-amber-50/70'
          : 'border-amber-200 bg-amber-50/60';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 sm:p-5"
      onClick={onClose}
      dir="rtl"
    >
      <div
        className="w-full max-w-6xl max-h-[92vh] rounded-2xl bg-white shadow-2xl border border-slate-200 flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 bg-slate-50">
          <div className="flex items-center gap-3 min-w-0">
            {headerLogoSrc && (
              <img
                src={headerLogoSrc}
                alt={resolvedProfile?.companyName || companyName}
                className="h-10 max-w-[96px] object-contain shrink-0 rounded bg-white border border-slate-200 p-1"
              />
            )}
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900">تقرير نقاط البيع</h2>
              <p className="text-xs text-slate-600 mt-0.5">
                تفاصيل المبالغ من فتح نقطة البيع حتى الإغلاق مع توضيح الفوارق المالية وسجل المسحوبات النقدية
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportExcel}
              disabled={rows.length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50 cursor-pointer"
            >
              <FileSpreadsheet className="w-4 h-4" />
              تصدير Excel
            </button>
            <button
              type="button"
              onClick={handlePrint}
              disabled={rows.length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              طباعة التقرير
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-slate-100 cursor-pointer"
              aria-label="إغلاق"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Filters */}
        <div className="border-b border-slate-200 px-5 py-3 bg-white flex flex-wrap items-end justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'today', label: 'اليوم' },
                { id: 'last7', label: 'آخر 7 أيام' },
                { id: 'month', label: 'هذا الشهر' },
                { id: 'all', label: 'الكل' },
              ] as const
            ).map((btn) => (
              <button
                key={btn.id}
                type="button"
                onClick={() => applyPreset(btn.id)}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-medium border cursor-pointer transition-colors ${
                  preset === btn.id
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {btn.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-end gap-2.5">
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">من تاريخ</label>
              <input
                type="date"
                value={fromDate}
                onChange={(e) => {
                  setPreset('custom');
                  setFromDate(e.target.value);
                }}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">إلى تاريخ</label>
              <input
                type="date"
                value={toDate}
                onChange={(e) => {
                  setPreset('custom');
                  setToDate(e.target.value);
                }}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900"
              />
            </div>
            {accessibleBranches.length > 1 && (
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">الفرع</label>
                <select
                  value={branchFilter}
                  onChange={(e) => setBranchFilter(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                >
                  <option value="all">جميع الفروع</option>
                  {accessibleBranches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* KPI Summary */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <div className="text-[11px] text-slate-500">عدد النقاط</div>
              <div className="text-lg font-bold font-mono-num text-slate-900 mt-1">
                {summary.totalShifts}
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5">
                مفتوحة: {summary.openShifts} · مغلقة: {summary.closedShifts}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-3">
              <div className="text-[11px] text-slate-500">مبيعات نقدية</div>
              <div className="text-base font-bold font-mono-num text-slate-900 mt-1">
                {summary.totalCashSalesOMR} <OmrSymbol />
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-3">
              <div className="text-[11px] text-slate-500">مبيعات بطاقة/بنك</div>
              <div className="text-base font-bold font-mono-num text-slate-900 mt-1">
                {summary.totalBankSalesOMR} <OmrSymbol />
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-3">
              <div className="text-[11px] text-slate-500">إجمالي المبيعات</div>
              <div className="text-base font-bold font-mono-num text-emerald-700 mt-1">
                {summary.totalSalesOMR} <OmrSymbol />
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5">
                الفواتير: {summary.totalSalesCount}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-3">
              <div className="text-[11px] text-slate-500">المسحوبات النقدية</div>
              <div className="text-base font-bold font-mono-num text-amber-800 mt-1">
                {summary.totalWithdrawnOMR} <OmrSymbol />
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5">
                العمليات: {allWithdrawals.length}
              </div>
            </div>

            <div className={`rounded-xl border p-3 ${varianceCardTone}`}>
              <div className="text-[11px] text-slate-600">صافي الفوارق المالية</div>
              <div
                className={`text-base font-bold font-mono-num mt-1 ${
                  summary.shiftsWithVarianceCount === 0
                    ? 'text-emerald-700'
                    : netVarianceNum.lt(0)
                      ? 'text-rose-700'
                      : 'text-amber-800'
                }`}
              >
                {summary.totalVarianceOMR} <OmrSymbol />
              </div>
              <div className="text-[10px] text-slate-600 mt-0.5">
                نقاط بفارق: {summary.shiftsWithVarianceCount}
              </div>
            </div>
          </div>

          {/* Variance Alert Banner */}
          {summary.shiftsWithVarianceCount > 0 ? (
            <div className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-900">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <div>
                <strong className="font-bold">تنبيه فوارق مالية:</strong>{' '}
                يوجد <span className="font-mono-num font-bold">{summary.shiftsWithVarianceCount}</span> نقطة بيع مغلقة بها فارق مالي (عجز أو زيادة) خلال الفترة المحددة. يرجى مراجعة عمود الفارق المالي أدناه.
              </div>
            </div>
          ) : (
            summary.closedShifts > 0 && (
              <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800">
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                جميع نقاط البيع المغلقة خلال الفترة المحددة متطابقة مالياً بدون أي فوارق.
              </div>
            )
          )}

          {/* Shifts Table */}
          <div className="space-y-2">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <Clock className="w-4 h-4 text-slate-500" />
              تفاصيل نقاط البيع من الفتح حتى الإغلاق
            </h3>
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="min-w-full text-xs">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">نقطة البيع</th>
                    {accessibleBranches.length > 1 && (
                      <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">الفرع</th>
                    )}
                    <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">الموظف</th>
                    <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">وقت الفتح</th>
                    <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">وقت الإغلاق</th>
                    <th className="px-3 py-2.5 text-center font-semibold whitespace-nowrap">الافتتاحي</th>
                    <th className="px-3 py-2.5 text-center font-semibold whitespace-nowrap">نقدي</th>
                    <th className="px-3 py-2.5 text-center font-semibold whitespace-nowrap">بطاقة/بنك</th>
                    <th className="px-3 py-2.5 text-center font-semibold whitespace-nowrap">المرتجعات</th>
                    <th className="px-3 py-2.5 text-center font-semibold whitespace-nowrap">المسحوبات</th>
                    <th className="px-3 py-2.5 text-center font-semibold whitespace-nowrap">المتوقع</th>
                    <th className="px-3 py-2.5 text-center font-semibold whitespace-nowrap">الفعلي</th>
                    <th className="px-3 py-2.5 text-center font-semibold whitespace-nowrap">الفارق المالي</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {rows.length === 0 ? (
                    <tr>
                      <td
                        colSpan={accessibleBranches.length > 1 ? 13 : 12}
                        className="px-4 py-8 text-center text-slate-500"
                      >
                        لا توجد نقاط بيع مسجلة خلال الفترة المحددة.
                      </td>
                    </tr>
                  ) : (
                    rows.map((r) => (
                      <tr
                        key={r.shift.id}
                        className={
                          r.varianceStatus === 'shortage'
                            ? 'bg-rose-50/40'
                            : r.varianceStatus === 'surplus'
                              ? 'bg-amber-50/40'
                              : 'hover:bg-slate-50/70'
                        }
                      >
                        <td className="px-3 py-2.5 font-semibold text-slate-900 whitespace-nowrap">
                          {r.shift.registerName}
                        </td>
                        {accessibleBranches.length > 1 && (
                          <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">
                            {r.branchName}
                          </td>
                        )}
                        <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">
                          {r.shift.cashierName}
                        </td>
                        <td className="px-3 py-2.5 font-mono-num text-slate-600 whitespace-nowrap">
                          {fmtDateTime(r.shift.openedAt)}
                        </td>
                        <td className="px-3 py-2.5 font-mono-num text-slate-600 whitespace-nowrap">
                          {fmtDateTime(r.shift.closedAt)}
                        </td>
                        <td className="px-3 py-2.5 text-center font-mono-num text-slate-800 whitespace-nowrap">
                          {r.openingCashOMR}
                        </td>
                        <td className="px-3 py-2.5 text-center font-mono-num text-slate-800 whitespace-nowrap">
                          {r.cashSalesOMR}
                        </td>
                        <td className="px-3 py-2.5 text-center font-mono-num text-slate-800 whitespace-nowrap">
                          {r.bankSalesOMR}
                        </td>
                        <td className="px-3 py-2.5 text-center font-mono-num text-rose-700 whitespace-nowrap">
                          {r.totalReturnsOMR}
                        </td>
                        <td className="px-3 py-2.5 text-center font-mono-num text-amber-800 whitespace-nowrap">
                          {r.totalWithdrawnOMR}
                        </td>
                        <td className="px-3 py-2.5 text-center font-mono-num font-semibold text-slate-900 whitespace-nowrap">
                          {r.expectedCashOMR}
                        </td>
                        <td className="px-3 py-2.5 text-center font-mono-num font-semibold text-slate-900 whitespace-nowrap">
                          {r.countedCashOMR ?? '—'}
                        </td>
                        <td className="px-3 py-2.5 text-center whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${varianceBadgeClass(r.varianceStatus)}`}
                          >
                            {r.shift.status === 'closed' && (
                              <span className="font-mono-num">{r.varianceOMR}</span>
                            )}
                            <span>{getVarianceLabelAr(r.varianceStatus)}</span>
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Cash Withdrawals Log */}
          <div className="space-y-2">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <Banknote className="w-4 h-4 text-amber-700" />
              سجل المسحوبات النقدية من صندوق الكاش
            </h3>
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="min-w-full text-xs">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">نقطة البيع</th>
                    {accessibleBranches.length > 1 && (
                      <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">الفرع</th>
                    )}
                    <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">التاريخ والوقت</th>
                    <th className="px-3 py-2.5 text-center font-semibold whitespace-nowrap">المبلغ المسحوب</th>
                    <th className="px-3 py-2.5 text-right font-semibold">السبب</th>
                    <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">اسم الموظف</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {allWithdrawals.length === 0 ? (
                    <tr>
                      <td
                        colSpan={accessibleBranches.length > 1 ? 6 : 5}
                        className="px-4 py-6 text-center text-slate-500"
                      >
                        لا توجد عمليات سحب نقدي خلال الفترة المحددة.
                      </td>
                    </tr>
                  ) : (
                    allWithdrawals.map((w) => (
                      <tr key={w.id} className="hover:bg-slate-50/70">
                        <td className="px-3 py-2 font-medium text-slate-900 whitespace-nowrap">
                          {w.registerName}
                        </td>
                        {accessibleBranches.length > 1 && (
                          <td className="px-3 py-2 text-slate-600 whitespace-nowrap">
                            {w.branchName}
                          </td>
                        )}
                        <td className="px-3 py-2 font-mono-num text-slate-600 whitespace-nowrap">
                          {fmtDateTime(w.createdAt)}
                        </td>
                        <td className="px-3 py-2 text-center font-mono-num font-semibold text-amber-800 whitespace-nowrap">
                          {toOMR(w.amountOMR)} <OmrSymbol />
                        </td>
                        <td className="px-3 py-2 text-slate-800">{w.reason}</td>
                        <td className="px-3 py-2 text-slate-700 whitespace-nowrap">
                          {w.withdrawnByName}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

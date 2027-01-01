import React, { useMemo, useState } from 'react';
import { OmrSymbol } from './OmrSymbol.tsx';
import { Award, Calendar, FileSpreadsheet, FileText, X } from 'lucide-react';
import {
  ARABIC_MONTH_NAMES,
  buildSingleEmployeeCommissionReportDataset,
  computeEmployeeCommissionReport,
  getAvailableInvoiceYears,
  getRemainingToTargetOMR,
} from '../core/commissionEngine.ts';
import { d } from '../core/decimal.ts';
import { ROLE_LABELS } from '../core/permissions.ts';
import { exportReportToExcel, printOrganizedPdfReport } from '../lib/reportExporter.ts';
import type { ERPStateSnapshot } from '../offline/indexedDbStore.ts';

interface EmployeeRewardModalProps {
  open: boolean;
  onClose: () => void;
  snapshot: ERPStateSnapshot;
  employeeId: string;
  employeeName: string;
}

export const EmployeeRewardModal: React.FC<EmployeeRewardModalProps> = ({
  open,
  onClose,
  snapshot,
  employeeId,
  employeeName,
}) => {
  const now = new Date();
  const [selectedYear, setSelectedYear] = useState<number>(now.getFullYear());
  const [selectedMonth, setSelectedMonth] = useState<number>(now.getMonth() + 1);

  const availableYears = useMemo(
    () => getAvailableInvoiceYears(snapshot.invoices, now.getFullYear()),
    [snapshot.invoices],
  );

  const report = useMemo(
    () =>
      computeEmployeeCommissionReport({
        invoices: snapshot.invoices,
        config: snapshot.salesCommissionConfig,
        employeeId,
        employeeName,
        year: selectedYear,
        month: selectedMonth,
      }),
    [snapshot.invoices, snapshot.salesCommissionConfig, employeeId, employeeName, selectedYear, selectedMonth],
  );

  const employeeProfile = useMemo(
    () => snapshot.users.find((u) => u.uid === employeeId),
    [snapshot.users, employeeId],
  );
  const employeeBranchLabel = useMemo(() => {
    const bId = employeeProfile?.branchId;
    if (!bId) return undefined;
    return snapshot.branches.find((b) => b.id === bId)?.name ?? bId;
  }, [employeeProfile, snapshot.branches]);
  const employeeRoleLabel = employeeProfile?.role
    ? ROLE_LABELS[employeeProfile.role] ?? employeeProfile.role
    : undefined;

  if (!open) return null;

  const isEnabled = Boolean(snapshot.salesCommissionConfig?.enabled);
  const monthlyRem = getRemainingToTargetOMR(report.monthly.netSalesOMR, report.monthly.targetOMR);
  const yearlyRem = getRemainingToTargetOMR(report.yearly.netSalesOMR, report.yearly.targetOMR);

  const handleExport = (format: 'pdf' | 'excel') => {
    const dataset = buildSingleEmployeeCommissionReportDataset({
      report,
      selectedYear,
      selectedMonth,
      branchLabel: employeeBranchLabel,
      roleLabel: employeeRoleLabel,
    });
    const meta = {
      companyProfile: snapshot.companyProfile,
      branchScopeLabel: employeeBranchLabel ?? 'جميع الفروع',
      dateRangeLabel: `${ARABIC_MONTH_NAMES[selectedMonth - 1]} ${selectedYear} (تفاصيل عام ${selectedYear})`,
    };
    if (format === 'excel') {
      exportReportToExcel(dataset, meta);
    } else {
      printOrganizedPdfReport(dataset, meta);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-2 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl max-h-[92dvh] sm:max-h-[88vh] flex flex-col rounded-xl border border-slate-200 bg-white shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2 px-4 sm:px-5 py-3.5 border-b border-slate-200 bg-slate-50 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <Award className="w-5 h-5 text-emerald-700 shrink-0" />
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-slate-900 truncate">مكافآت وعمولات مبيعاتي — {employeeName}</h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {isEnabled
                  ? `النسبة المعتمدة لك: ${report.ratePercent}% ${report.hasCustomRate ? '(نسبة مخصصة)' : '(النسبة العامة)'}`
                  : 'نظام مكافآت المبيعات غير مفعّل حالياً من مدير النظام'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-500 hover:text-slate-900 shrink-0 cursor-pointer"
            aria-label="إغلاق"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-5 overflow-y-auto min-h-0 flex-1 space-y-5">
          {/* Period Selectors & Export Buttons */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600">
                <Calendar className="w-3.5 h-3.5 text-slate-400" />
                <span>تحديد الفترة:</span>
              </div>
              <select
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(Number(e.target.value))}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-800"
              >
                {ARABIC_MONTH_NAMES.map((mName, idx) => (
                  <option key={mName} value={idx + 1}>
                    {mName}
                  </option>
                ))}
              </select>
              <select
                value={selectedYear}
                onChange={(e) => setSelectedYear(Number(e.target.value))}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-mono-num font-medium text-slate-800"
              >
                {availableYears.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handleExport('pdf')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
              >
                <FileText className="w-3.5 h-3.5 text-rose-600" />
                تصدير PDF
              </button>
              <button
                type="button"
                onClick={() => handleExport('excel')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 cursor-pointer whitespace-nowrap"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
                تصدير Excel
              </button>
            </div>
          </div>

          {/* Monthly & Yearly Reward Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-800">مكافأة شهر {report.monthly.label}</span>
                <span className="text-[11px] font-mono-num font-semibold text-emerald-700">
                  {report.monthly.ratePercent}%
                </span>
              </div>
              <div className="text-2xl font-bold font-mono-num text-emerald-700">
                {report.monthly.rewardOMR} <OmrSymbol />
              </div>
              <div className="grid grid-cols-1 min-[380px]:grid-cols-3 gap-2 pt-2 border-t border-emerald-100 text-[11px]">
                <div>
                  <div className="text-slate-500">المبيعات</div>
                  <div className="font-mono-num font-semibold text-slate-800">{report.monthly.grossSalesOMR}</div>
                </div>
                <div>
                  <div className="text-slate-500">المرتجعات</div>
                  <div className="font-mono-num font-semibold text-rose-700">{report.monthly.returnsOMR}</div>
                </div>
                <div>
                  <div className="text-slate-500">صافي المبيعات</div>
                  <div className="font-mono-num font-bold text-slate-900">{report.monthly.netSalesOMR}</div>
                </div>
              </div>
              {d(report.monthly.targetOMR).gt(0) && (
                <div className="text-[11px] pt-1">
                  {report.monthly.targetMet ? (
                    <span className="text-emerald-700 font-semibold">
                      تم تحقيق الحد الأدنى الشهري ({report.monthly.targetOMR} <OmrSymbol />).
                    </span>
                  ) : (
                    <span className="text-amber-800">
                      المتبقي لتحقيق الهدف الشهري ({report.monthly.targetOMR} <OmrSymbol />):{' '}
                      <strong className="font-mono-num">{monthlyRem} <OmrSymbol /></strong>
                    </span>
                  )}
                </div>
              )}
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-800">مكافأة {report.yearly.label}</span>
                <span className="text-[11px] font-mono-num font-semibold text-slate-700">
                  {report.yearly.ratePercent}%
                </span>
              </div>
              <div className="text-2xl font-bold font-mono-num text-slate-900">
                {report.yearly.rewardOMR} <OmrSymbol />
              </div>
              <div className="grid grid-cols-1 min-[380px]:grid-cols-3 gap-2 pt-2 border-t border-slate-200 text-[11px]">
                <div>
                  <div className="text-slate-500">المبيعات</div>
                  <div className="font-mono-num font-semibold text-slate-800">{report.yearly.grossSalesOMR}</div>
                </div>
                <div>
                  <div className="text-slate-500">المرتجعات</div>
                  <div className="font-mono-num font-semibold text-rose-700">{report.yearly.returnsOMR}</div>
                </div>
                <div>
                  <div className="text-slate-500">صافي المبيعات</div>
                  <div className="font-mono-num font-bold text-slate-900">{report.yearly.netSalesOMR}</div>
                </div>
              </div>
              {d(report.yearly.targetOMR).gt(0) && (
                <div className="text-[11px] pt-1">
                  {report.yearly.targetMet ? (
                    <span className="text-emerald-700 font-semibold">
                      تم تحقيق الحد الأدنى السنوي ({report.yearly.targetOMR} <OmrSymbol />).
                    </span>
                  ) : (
                    <span className="text-amber-800">
                      المتبقي لتحقيق الهدف السنوي ({report.yearly.targetOMR} <OmrSymbol />):{' '}
                      <strong className="font-mono-num">{yearlyRem} <OmrSymbol /></strong>
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* 12-Month Breakdown Table */}
          <div className="rounded-xl border border-slate-200 overflow-hidden">
            <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-800">
              تفاصيل مبيعات ومكافآت أشهر عام {selectedYear}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-right text-xs">
                <thead className="bg-white text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-3 py-2 font-semibold">الشهر</th>
                    <th className="px-3 py-2 font-semibold">عدد الفواتير</th>
                    <th className="px-3 py-2 font-semibold">إجمالي المبيعات</th>
                    <th className="px-3 py-2 font-semibold">المرتجعات</th>
                    <th className="px-3 py-2 font-semibold">صافي المبيعات</th>
                    <th className="px-3 py-2 font-semibold">المكافأة (<OmrSymbol />)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {report.monthlyBreakdown.map((mRow) => {
                    const isSelected = mRow.month === selectedMonth;
                    return (
                      <tr
                        key={mRow.month}
                        onClick={() => setSelectedMonth(mRow.month)}
                        className={`cursor-pointer ${
                          isSelected ? 'bg-emerald-50/60 font-semibold' : 'hover:bg-slate-50'
                        }`}
                      >
                        <td className="px-3 py-2 text-slate-900">{ARABIC_MONTH_NAMES[mRow.month - 1]}</td>
                        <td className="px-3 py-2 font-mono-num text-slate-700">{mRow.salesCount}</td>
                        <td className="px-3 py-2 font-mono-num text-slate-700">{mRow.grossSalesOMR}</td>
                        <td className="px-3 py-2 font-mono-num text-rose-700">{mRow.returnsOMR}</td>
                        <td className="px-3 py-2 font-mono-num text-slate-900">{mRow.netSalesOMR}</td>
                        <td className="px-3 py-2 font-mono-num font-bold text-emerald-700">{mRow.rewardOMR}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <p className="text-[11px] text-slate-500">
            تُحتسب المكافأة بناءً على صافي قيمة المبيعات المسجلة باسمك بعد خصم المرتجعات وأي خصم مكافأة عميل، ولا تشمل فواتير المشتريات.
          </p>
        </div>
      </div>
    </div>
  );
};

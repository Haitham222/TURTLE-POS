import React, { useEffect, useMemo, useState } from 'react';
import { OmrSymbol } from './OmrSymbol.tsx';
import { Award, Calendar, Eye, FileSpreadsheet, FileText } from 'lucide-react';
import {
  ARABIC_MONTH_NAMES,
  buildAllEmployeesCommissionReportDataset,
  buildSingleEmployeeCommissionReportDataset,
  computeAllEmployeesCommissionReports,
  getAvailableInvoiceYears,
  type EmployeeCommissionReport,
} from '../core/commissionEngine.ts';
import { d, toOMR } from '../core/decimal.ts';
import { ROLE_LABELS } from '../core/permissions.ts';
import type { SalesCommissionConfig } from '../core/types.ts';
import { exportReportToExcel, printOrganizedPdfReport } from '../lib/reportExporter.ts';
import type { ERPStateSnapshot } from '../offline/indexedDbStore.ts';
import { EmployeeRewardModal } from './EmployeeRewardModal.tsx';

interface SalesCommissionsAdminPanelProps {
  snapshot: ERPStateSnapshot;
  isCentralAdmin: boolean;
  onSaveSalesCommissionConfig?: (input: {
    enabled: boolean;
    defaultPercent: string;
    monthlyTargetOMR: string;
    yearlyTargetOMR: string;
    employeeOverrides?: Record<string, string>;
  }) => Promise<SalesCommissionConfig>;
}

export const SalesCommissionsAdminPanel: React.FC<SalesCommissionsAdminPanelProps> = ({
  snapshot,
  isCentralAdmin,
  onSaveSalesCommissionConfig,
}) => {
  const now = new Date();
  const [selectedYear, setSelectedYear] = useState<number>(now.getFullYear());
  const [selectedMonth, setSelectedMonth] = useState<number>(now.getMonth() + 1);
  const [branchFilter, setBranchFilter] = useState<string>('all');

  const [enabled, setEnabled] = useState<boolean>(snapshot.salesCommissionConfig?.enabled ?? false);
  const [defaultPercent, setDefaultPercent] = useState<string>(
    snapshot.salesCommissionConfig?.defaultPercent ?? '2.000',
  );
  const [monthlyTarget, setMonthlyTarget] = useState<string>(
    snapshot.salesCommissionConfig?.monthlyTargetOMR ?? '0.000',
  );
  const [yearlyTarget, setYearlyTarget] = useState<string>(
    snapshot.salesCommissionConfig?.yearlyTargetOMR ?? '0.000',
  );
  const [overridesDraft, setOverridesDraft] = useState<Record<string, string>>(
    snapshot.salesCommissionConfig?.employeeOverrides ?? {},
  );
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [detailEmployee, setDetailEmployee] = useState<{ id: string; name: string } | null>(null);

  useEffect(() => {
    const cfg = snapshot.salesCommissionConfig;
    if (!cfg) return;
    setEnabled(cfg.enabled);
    setDefaultPercent(cfg.defaultPercent);
    setMonthlyTarget(cfg.monthlyTargetOMR);
    setYearlyTarget(cfg.yearlyTargetOMR);
    setOverridesDraft(cfg.employeeOverrides ?? {});
  }, [snapshot.salesCommissionConfig]);

  const availableYears = useMemo(
    () => getAvailableInvoiceYears(snapshot.invoices, now.getFullYear()),
    [snapshot.invoices],
  );

  const report = useMemo(
    () =>
      computeAllEmployeesCommissionReports({
        invoices: snapshot.invoices,
        users: snapshot.users,
        config: snapshot.salesCommissionConfig,
        year: selectedYear,
        month: selectedMonth,
        branchFilter,
      }),
    [snapshot.invoices, snapshot.users, snapshot.salesCommissionConfig, selectedYear, selectedMonth, branchFilter],
  );

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onSaveSalesCommissionConfig) return;
    setFeedback(null);
    setSaving(true);
    try {
      await onSaveSalesCommissionConfig({
        enabled,
        defaultPercent,
        monthlyTargetOMR: monthlyTarget,
        yearlyTargetOMR: yearlyTarget,
        employeeOverrides: overridesDraft,
      });
      setFeedback({
        type: 'ok',
        text: enabled
          ? 'تم حفظ وتفعيل نسب عمولات ومكافآت موظفي المبيعات بنجاح — تظهر المكافأة الآن لكل موظف.'
          : 'تم حفظ الإعدادات (احتساب عمولات الموظفين متوقف حالياً).',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر حفظ إعدادات العمولات',
      });
    } finally {
      setSaving(false);
    }
  };

  const exampleReward = useMemo(() => {
    try {
      const pct = d(defaultPercent || '0');
      if (!pct.isFinite() || pct.lt(0) || pct.gt(100)) return null;
      return toOMR(d(1000).times(pct).dividedBy(100));
    } catch {
      return null;
    }
  }, [defaultPercent]);

  const branchNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const b of snapshot.branches) map.set(b.id, b.name);
    return map;
  }, [snapshot.branches]);

  const branchScopeLabel =
    branchFilter === 'all' ? 'جميع الفروع' : branchNameById.get(branchFilter) ?? branchFilter;

  const buildExportMeta = (customBranchLabel?: string) => ({
    companyProfile: snapshot.companyProfile,
    branchScopeLabel: customBranchLabel ?? branchScopeLabel,
    dateRangeLabel: `${ARABIC_MONTH_NAMES[selectedMonth - 1]} ${selectedYear} (مع ملخص عام ${selectedYear})`,
  });

  const handleExportAll = (format: 'pdf' | 'excel') => {
    const dataset = buildAllEmployeesCommissionReportDataset({
      report,
      selectedYear,
      selectedMonth,
      branchScopeLabel,
      roleLabels: ROLE_LABELS,
      branchNameById,
    });
    if (format === 'excel') {
      exportReportToExcel(dataset, buildExportMeta());
    } else {
      printOrganizedPdfReport(dataset, buildExportMeta());
    }
  };

  const handleExportEmployee = (row: EmployeeCommissionReport, format: 'pdf' | 'excel') => {
    const empBranchLabel = row.branchId ? branchNameById.get(row.branchId) ?? row.branchId : undefined;
    const empRoleLabel = row.role ? ROLE_LABELS[row.role] ?? row.role : undefined;
    const dataset = buildSingleEmployeeCommissionReportDataset({
      report: row,
      selectedYear,
      selectedMonth,
      branchLabel: empBranchLabel,
      roleLabel: empRoleLabel,
    });
    const meta = buildExportMeta(empBranchLabel ?? branchScopeLabel);
    if (format === 'excel') {
      exportReportToExcel(dataset, meta);
    } else {
      printOrganizedPdfReport(dataset, meta);
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Award className="w-5 h-5 text-emerald-700" />
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              عمولات ومكافآت موظفي المبيعات (شهرية وسنوية)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              حدد نسبة المكافأة العامة أو نسبة مخصصة لكل موظف والحد الأدنى المستهدف لتُحتسب المكافأة تلقائياً وتظهر للموظف.
            </p>
          </div>
        </div>
        <span
          className={`text-xs font-semibold ${
            snapshot.salesCommissionConfig?.enabled ? 'text-emerald-700' : 'text-slate-500'
          }`}
        >
          {snapshot.salesCommissionConfig?.enabled ? 'النظام مفعّل' : 'غير مفعّل'}
        </span>
      </div>

      {/* Admin Config Form */}
      {isCentralAdmin && onSaveSalesCommissionConfig && (
        <form onSubmit={handleSave} className="p-5 border-b border-slate-200 space-y-3 bg-emerald-50/30">
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
            <div className="sm:col-span-3 flex items-center pb-2">
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={(e) => setEnabled(e.target.checked)}
                  className="rounded border-slate-300"
                />
                تفعيل مكافآت موظفي المبيعات
              </label>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-600 mb-1">النسبة العامة (%)</label>
              <input
                type="text"
                inputMode="decimal"
                dir="ltr"
                value={defaultPercent}
                onChange={(e) => setDefaultPercent(e.target.value)}
                placeholder="2.000"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-mono-num text-slate-900"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-600 mb-1">هدف شهري (<OmrSymbol />)</label>
              <input
                type="text"
                inputMode="decimal"
                dir="ltr"
                value={monthlyTarget}
                onChange={(e) => setMonthlyTarget(e.target.value)}
                placeholder="0.000"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-mono-num text-slate-900"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-600 mb-1">هدف سنوي (<OmrSymbol />)</label>
              <input
                type="text"
                inputMode="decimal"
                dir="ltr"
                value={yearlyTarget}
                onChange={(e) => setYearlyTarget(e.target.value)}
                placeholder="0.000"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-mono-num text-slate-900"
              />
            </div>

            <div className="sm:col-span-3 flex justify-end">
              <button
                type="submit"
                disabled={saving}
                className="w-full rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
              >
                {saving ? 'جاري الحفظ...' : 'حفظ نسب المكافآت'}
              </button>
            </div>
          </div>

          {exampleReward !== null && (
            <p className="text-[11px] text-emerald-900">
              مثال: عند صافي مبيعات <strong className="font-mono-num">1,000.000 <OmrSymbol /></strong> تكون المكافأة{' '}
              <strong className="font-mono-num">{exampleReward} <OmrSymbol /></strong> ({defaultPercent || '0'}%). ضع الهدف{' '}
              <strong className="font-mono-num">0.000</strong> لاحتساب المكافأة على كامل المبيعات دون حد أدنى.
            </p>
          )}
          <p className="text-[11px] text-slate-600">
            ملاحظة محاسبية: عند إرجاع فاتورة مبيعات مرتبطة بفاتورة أصلية، يُخصم مبلغ المرتجع تلقائياً من مبيعات ومكافأة الموظف الأول الذي أتم البيعة وليس الموظف الذي نفّذ الاسترجاع.
          </p>

          {feedback && (
            <div
              className={`rounded-lg border px-3.5 py-2 text-xs font-medium ${
                feedback.type === 'ok'
                  ? 'border-emerald-200 bg-white text-emerald-800'
                  : 'border-red-200 bg-red-50 text-red-800'
              }`}
            >
              {feedback.text}
            </div>
          )}
        </form>
      )}

      {/* Period & Branch Filter Controls */}
      <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600">
            <Calendar className="w-3.5 h-3.5 text-slate-400" />
            <span>فترة الحساب:</span>
          </div>
          <select
            value={selectedMonth}
            onChange={(e) => setSelectedMonth(Number(e.target.value))}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800"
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
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-mono-num font-medium text-slate-800"
          >
            {availableYears.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={branchFilter}
            onChange={(e) => setBranchFilter(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800"
          >
            <option value="all">جميع الفروع</option>
            {snapshot.branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            disabled={report.rows.length === 0}
            onClick={() => handleExportAll('pdf')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer whitespace-nowrap"
            title="تصدير تقرير مكافآت جميع الموظفين بصيغة PDF"
          >
            <FileText className="w-3.5 h-3.5 text-rose-600" />
            تقرير PDF (الكل)
          </button>

          <button
            type="button"
            disabled={report.rows.length === 0}
            onClick={() => handleExportAll('excel')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-40 cursor-pointer whitespace-nowrap"
            title="تصدير تقرير مكافآت جميع الموظفين بصيغة Excel"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
            تقرير Excel (الكل)
          </button>
        </div>
      </div>

      {/* Employee Sales & Commission Table */}
      {report.rows.length === 0 ? (
        <div className="p-8 text-center text-xs text-slate-500">لا توجد بيانات موظفين أو مبيعات في هذه الفترة.</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3 font-semibold">الموظف</th>
                <th className="px-4 py-3 font-semibold">الدور / الفرع</th>
                <th className="px-4 py-3 font-semibold">النسبة (%)</th>
                <th className="px-4 py-3 font-semibold">مبيعات {ARABIC_MONTH_NAMES[selectedMonth - 1]}</th>
                <th className="px-4 py-3 font-semibold">مكافأة الشهر</th>
                <th className="px-4 py-3 font-semibold">مبيعات {selectedYear}</th>
                <th className="px-4 py-3 font-semibold">مكافأة السنة</th>
                <th className="px-4 py-3 font-semibold">تفاصيل</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {report.rows.map((row) => (
                <tr key={row.employeeId} className="hover:bg-slate-50/70">
                  <td className="px-4 py-3 font-semibold text-slate-900">{row.employeeName}</td>
                  <td className="px-4 py-3 text-slate-600">
                    <div>{row.role ? ROLE_LABELS[row.role] : '—'}</div>
                    <div className="text-[11px] text-slate-400">
                      {row.branchId ? branchNameById.get(row.branchId) ?? row.branchId : '—'}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    {isCentralAdmin && onSaveSalesCommissionConfig ? (
                      <input
                        type="text"
                        inputMode="decimal"
                        dir="ltr"
                        value={overridesDraft[row.employeeId] ?? ''}
                        onChange={(e) =>
                          setOverridesDraft((prev) => ({ ...prev, [row.employeeId]: e.target.value }))
                        }
                        placeholder={defaultPercent || '0.000'}
                        title="اتركه فارغاً لاستخدام النسبة العامة، ثم اضغط حفظ نسب المكافآت"
                        className="w-20 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-mono-num text-slate-900"
                      />
                    ) : (
                      <span className="font-mono-num font-semibold text-slate-800">{row.ratePercent}%</span>
                    )}
                  </td>
                  <td className="px-4 py-3 font-mono-num text-slate-800">
                    <div>{row.monthly.netSalesOMR} <OmrSymbol /></div>
                    <div className="text-[10px] text-slate-400">{row.monthly.salesCount} فاتورة</div>
                  </td>
                  <td className="px-4 py-3 font-mono-num font-bold text-emerald-700">
                    {row.monthly.rewardOMR} <OmrSymbol />
                  </td>
                  <td className="px-4 py-3 font-mono-num text-slate-800">
                    <div>{row.yearly.netSalesOMR} <OmrSymbol /></div>
                    <div className="text-[10px] text-slate-400">{row.yearly.salesCount} فاتورة</div>
                  </td>
                  <td className="px-4 py-3 font-mono-num font-bold text-slate-900">
                    {row.yearly.rewardOMR} <OmrSymbol />
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap items-center gap-2 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => setDetailEmployee({ id: row.employeeId, name: row.employeeName })}
                        className="inline-flex items-center gap-1 text-emerald-700 hover:text-emerald-900 font-medium cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        الشهور
                      </button>
                      <button
                        type="button"
                        onClick={() => handleExportEmployee(row, 'pdf')}
                        className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                        title={`تصدير تقرير مكافآت ${row.employeeName} (PDF)`}
                      >
                        <FileText className="w-3 h-3 text-rose-600" />
                        PDF
                      </button>
                      <button
                        type="button"
                        onClick={() => handleExportEmployee(row, 'excel')}
                        className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[11px] font-medium text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                        title={`تصدير تقرير مكافآت ${row.employeeName} (Excel)`}
                      >
                        <FileSpreadsheet className="w-3 h-3 text-emerald-700" />
                        Excel
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot className="bg-slate-50 border-t border-slate-200 font-bold text-slate-900">
              <tr>
                <td className="px-4 py-3" colSpan={3}>الإجمالي العام</td>
                <td className="px-4 py-3 font-mono-num">{report.totalMonthlyNetSalesOMR} <OmrSymbol /></td>
                <td className="px-4 py-3 font-mono-num text-emerald-700">{report.totalMonthlyRewardOMR} <OmrSymbol /></td>
                <td className="px-4 py-3 font-mono-num">{report.totalYearlyNetSalesOMR} <OmrSymbol /></td>
                <td className="px-4 py-3 font-mono-num">{report.totalYearlyRewardOMR} <OmrSymbol /></td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      {detailEmployee && (
        <EmployeeRewardModal
          open={true}
          onClose={() => setDetailEmployee(null)}
          snapshot={snapshot}
          employeeId={detailEmployee.id}
          employeeName={detailEmployee.name}
        />
      )}
    </div>
  );
};

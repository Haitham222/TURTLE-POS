import { d, subOMR, sumOMR, toOMR } from './decimal.ts';
import type { ReportDataset } from './reportsEngine.ts';
import type { Invoice, SalesCommissionConfig, UserProfile } from './types.ts';

export const ARABIC_MONTH_NAMES = [
  'يناير',
  'فبراير',
  'مارس',
  'أبريل',
  'مايو',
  'يونيو',
  'يوليو',
  'أغسطس',
  'سبتمبر',
  'أكتوبر',
  'نوفمبر',
  'ديسمبر',
] as const;

export interface PeriodCommissionSummary {
  label: string;
  salesCount: number;
  returnsCount: number;
  grossSalesOMR: string;
  returnsOMR: string;
  netSalesOMR: string;
  targetOMR: string;
  targetMet: boolean;
  ratePercent: string;
  rewardOMR: string;
}

export interface MonthlyBreakdownRow extends PeriodCommissionSummary {
  year: number;
  month: number; // 1..12
}

export interface EmployeeCommissionReport {
  employeeId: string;
  employeeName: string;
  role?: UserProfile['role'];
  branchId?: string;
  hasCustomRate: boolean;
  ratePercent: string;
  monthly: PeriodCommissionSummary & { year: number; month: number };
  yearly: PeriodCommissionSummary & { year: number };
  monthlyBreakdown: MonthlyBreakdownRow[];
}

export function getEmployeeCommissionRate(
  config: SalesCommissionConfig | undefined,
  employeeId: string,
): { ratePercent: string; hasCustomRate: boolean } {
  if (!config) return { ratePercent: '0.000', hasCustomRate: false };
  const override = config.employeeOverrides?.[employeeId];
  if (override !== undefined && override.trim() !== '') {
    try {
      const ovDec = d(override);
      if (ovDec.isFinite() && ovDec.gte(0) && ovDec.lte(100)) {
        return { ratePercent: toOMR(ovDec), hasCustomRate: true };
      }
    } catch {
      // Fall through to default rate
    }
  }
  try {
    const defDec = d(config.defaultPercent || '0');
    if (defDec.isFinite() && defDec.gte(0) && defDec.lte(100)) {
      return { ratePercent: toOMR(defDec), hasCustomRate: false };
    }
  } catch {
    // Fall through
  }
  return { ratePercent: '0.000', hasCustomRate: false };
}

function getInvoiceYearMonth(iso: string): { year: number; month: number } | null {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return null;
  return { year: dt.getFullYear(), month: dt.getMonth() + 1 };
}

/**
 * Resolves which employee a sale or sale_return counts toward for commissions.
 * When a sale_return is linked to an original sale via `originalInvoiceId`,
 * the return is charged back to the original salesperson who made the sale
 * (falling back to `inv.createdBy` only for unlinked returns or missing originals).
 */
export function resolveCommissionEmployeeId(
  inv: Invoice,
  invoiceById: ReadonlyMap<string, Invoice>,
): string {
  if (inv.docType !== 'sale_return' || !inv.originalInvoiceId) {
    return inv.createdBy;
  }
  const visited = new Set<string>([inv.id]);
  let current: Invoice | undefined = invoiceById.get(inv.originalInvoiceId);
  while (current && !visited.has(current.id)) {
    visited.add(current.id);
    if (current.docType === 'sale' && current.createdBy) {
      return current.createdBy;
    }
    if (current.originalInvoiceId) {
      current = invoiceById.get(current.originalInvoiceId);
      continue;
    }
    if (current.createdBy) {
      return current.createdBy;
    }
    break;
  }
  return inv.createdBy;
}

function buildInvoiceIndex(invoices: readonly Invoice[]): Map<string, Invoice> {
  const map = new Map<string, Invoice>();
  for (const inv of invoices) {
    map.set(inv.id, inv);
  }
  return map;
}

function buildPeriodSummary(params: {
  invoices: Invoice[];
  label: string;
  enabled: boolean;
  ratePercent: string;
  targetOMR: string;
}): PeriodCommissionSummary {
  const sales = params.invoices.filter((i) => i.docType === 'sale');
  const returns = params.invoices.filter((i) => i.docType === 'sale_return');

  const grossSalesOMR = sumOMR(sales.map((i) => i.totalOMR));
  const returnsOMR = sumOMR(returns.map((i) => i.totalOMR));
  const rawNet = d(grossSalesOMR).minus(d(returnsOMR));
  const netSalesOMR = rawNet.gt(0) ? toOMR(rawNet) : '0.000';

  const normalizedTarget = (() => {
    try {
      const t = d(params.targetOMR || '0');
      return t.isFinite() && t.gt(0) ? toOMR(t) : '0.000';
    } catch {
      return '0.000';
    }
  })();

  const targetMet = d(netSalesOMR).gte(d(normalizedTarget));
  const canEarn = params.enabled && targetMet && d(params.ratePercent).gt(0) && d(netSalesOMR).gt(0);
  const rewardOMR = canEarn
    ? toOMR(d(netSalesOMR).times(d(params.ratePercent)).dividedBy(100))
    : '0.000';

  return {
    label: params.label,
    salesCount: sales.length,
    returnsCount: returns.length,
    grossSalesOMR,
    returnsOMR,
    netSalesOMR,
    targetOMR: normalizedTarget,
    targetMet,
    ratePercent: params.ratePercent,
    rewardOMR,
  };
}

function computeEmployeeCommissionReportWithIndex(params: {
  invoices: Invoice[];
  invoiceById: ReadonlyMap<string, Invoice>;
  config: SalesCommissionConfig | undefined;
  employeeId: string;
  employeeName: string;
  role?: UserProfile['role'];
  branchId?: string;
  year: number;
  month: number; // 1..12
}): EmployeeCommissionReport {
  const { invoices, invoiceById, config, employeeId, employeeName, role, branchId, year, month } = params;
  const enabled = Boolean(config?.enabled);
  const { ratePercent, hasCustomRate } = getEmployeeCommissionRate(config, employeeId);
  const monthlyTargetOMR = config?.monthlyTargetOMR ?? '0.000';
  const yearlyTargetOMR = config?.yearlyTargetOMR ?? '0.000';

  const employeeYearInvoices = invoices.filter((inv) => {
    if (inv.docType !== 'sale' && inv.docType !== 'sale_return') return false;
    if (resolveCommissionEmployeeId(inv, invoiceById) !== employeeId) return false;
    const ym = getInvoiceYearMonth(inv.createdAt);
    return ym !== null && ym.year === year;
  });

  const monthlyBreakdown: MonthlyBreakdownRow[] = ARABIC_MONTH_NAMES.map((mName, idx) => {
    const m = idx + 1;
    const monthInvs = employeeYearInvoices.filter((inv) => getInvoiceYearMonth(inv.createdAt)?.month === m);
    const summary = buildPeriodSummary({
      invoices: monthInvs,
      label: `${mName} ${year}`,
      enabled,
      ratePercent,
      targetOMR: monthlyTargetOMR,
    });
    return { year, month: m, ...summary };
  });

  const selectedMonthRow = monthlyBreakdown[month - 1] ?? monthlyBreakdown[0];
  const yearlySummary = buildPeriodSummary({
    invoices: employeeYearInvoices,
    label: `عام ${year}`,
    enabled,
    ratePercent,
    targetOMR: yearlyTargetOMR,
  });

  return {
    employeeId,
    employeeName,
    role,
    branchId,
    hasCustomRate,
    ratePercent,
    monthly: selectedMonthRow,
    yearly: { year, ...yearlySummary },
    monthlyBreakdown,
  };
}

export function computeEmployeeCommissionReport(params: {
  invoices: Invoice[];
  config: SalesCommissionConfig | undefined;
  employeeId: string;
  employeeName: string;
  role?: UserProfile['role'];
  branchId?: string;
  year: number;
  month: number; // 1..12
}): EmployeeCommissionReport {
  return computeEmployeeCommissionReportWithIndex({
    ...params,
    invoiceById: buildInvoiceIndex(params.invoices),
  });
}

export function computeAllEmployeesCommissionReports(params: {
  invoices: Invoice[];
  users: UserProfile[];
  config: SalesCommissionConfig | undefined;
  year: number;
  month: number; // 1..12
  branchFilter?: string; // 'all' or branchId
}): {
  rows: EmployeeCommissionReport[];
  totalMonthlyNetSalesOMR: string;
  totalMonthlyRewardOMR: string;
  totalYearlyNetSalesOMR: string;
  totalYearlyRewardOMR: string;
} {
  const { invoices, users, config, year, month, branchFilter = 'all' } = params;
  const allInvoiceById = buildInvoiceIndex(invoices);
  const scopedInvoices =
    branchFilter === 'all' ? invoices : invoices.filter((i) => i.branchId === branchFilter);
  const allUserMap = new Map<string, UserProfile>();
  for (const u of users) {
    allUserMap.set(u.uid, u);
  }

  const userMap = new Map<string, UserProfile>();
  for (const u of users) {
    if (branchFilter === 'all' || u.branchId === branchFilter) {
      userMap.set(u.uid, u);
    }
  }

  const candidateIds = new Set<string>(userMap.keys());
  for (const inv of scopedInvoices) {
    if (inv.docType === 'sale' || inv.docType === 'sale_return') {
      const ym = getInvoiceYearMonth(inv.createdAt);
      const attributedId = resolveCommissionEmployeeId(inv, allInvoiceById);
      if (ym && ym.year === year && attributedId) {
        candidateIds.add(attributedId);
      }
    }
  }

  const rows: EmployeeCommissionReport[] = [];
  for (const uid of candidateIds) {
    const profile = userMap.get(uid) ?? allUserMap.get(uid);
    const anyInvBranch = scopedInvoices.find(
      (i) => resolveCommissionEmployeeId(i, allInvoiceById) === uid,
    )?.branchId;
    rows.push(
      computeEmployeeCommissionReportWithIndex({
        invoices: scopedInvoices,
        invoiceById: allInvoiceById,
        config,
        employeeId: uid,
        employeeName: profile?.displayName ?? (uid === 'local-operator' ? 'مشغّل محلي' : `موظف (${uid.slice(0, 6)})`),
        role: profile?.role,
        branchId: profile?.branchId ?? anyInvBranch,
        year,
        month,
      }),
    );
  }

  rows.sort((a, b) => {
    const diff = d(b.yearly.netSalesOMR).minus(d(a.yearly.netSalesOMR));
    if (!diff.isZero()) return diff.gt(0) ? 1 : -1;
    return a.employeeName.localeCompare(b.employeeName, 'ar');
  });

  return {
    rows,
    totalMonthlyNetSalesOMR: sumOMR(rows.map((r) => r.monthly.netSalesOMR)),
    totalMonthlyRewardOMR: sumOMR(rows.map((r) => r.monthly.rewardOMR)),
    totalYearlyNetSalesOMR: sumOMR(rows.map((r) => r.yearly.netSalesOMR)),
    totalYearlyRewardOMR: sumOMR(rows.map((r) => r.yearly.rewardOMR)),
  };
}

export function getRemainingToTargetOMR(netSalesOMR: string, targetOMR: string): string {
  const diff = subOMR(targetOMR, netSalesOMR);
  return d(diff).gt(0) ? diff : '0.000';
}

export function getAvailableInvoiceYears(invoices: Invoice[], currentYear = new Date().getFullYear()): number[] {
  const years = new Set<number>([currentYear, currentYear - 1]);
  for (const inv of invoices) {
    const ym = getInvoiceYearMonth(inv.createdAt);
    if (ym) years.add(ym.year);
  }
  return Array.from(years).sort((a, b) => b - a);
}

export function buildAllEmployeesCommissionReportDataset(params: {
  report: ReturnType<typeof computeAllEmployeesCommissionReports>;
  selectedYear: number;
  selectedMonth: number;
  branchScopeLabel: string;
  roleLabels: Record<string, string>;
  branchNameById: ReadonlyMap<string, string>;
}): ReportDataset {
  const { report, selectedYear, selectedMonth, branchScopeLabel, roleLabels, branchNameById } = params;
  const monthName = ARABIC_MONTH_NAMES[selectedMonth - 1] ?? String(selectedMonth);

  const totalMonthlyGross = sumOMR(report.rows.map((r) => r.monthly.grossSalesOMR));
  const totalMonthlyReturns = sumOMR(report.rows.map((r) => r.monthly.returnsOMR));
  const totalMonthlyInvoices = report.rows.reduce((acc, r) => acc + r.monthly.salesCount, 0);
  const totalYearlyGross = sumOMR(report.rows.map((r) => r.yearly.grossSalesOMR));
  const totalYearlyReturns = sumOMR(report.rows.map((r) => r.yearly.returnsOMR));
  const totalYearlyInvoices = report.rows.reduce((acc, r) => acc + r.yearly.salesCount, 0);

  return {
    type: 'employee_commissions',
    title: `تقرير مكافآت وعمولات الموظفين — ${monthName} ${selectedYear}`,
    subtitle: `النطاق: ${branchScopeLabel} · يشمل صافي المبيعات بعد خصم المرتجعات (يُخصم المرتجع المرتبط من البائع الأول تلقائياً)`,
    sheetName: 'مكافآت الموظفين',
    columns: [
      { key: 'employeeName', label: 'الموظف', align: 'right', type: 'text' },
      { key: 'role', label: 'الدور', align: 'right', type: 'text' },
      { key: 'branch', label: 'الفرع', align: 'right', type: 'text' },
      { key: 'ratePercent', label: 'النسبة (%)', align: 'center', type: 'percent' },
      { key: 'monthInvoices', label: `فواتير ${monthName}`, align: 'center', type: 'number' },
      { key: 'monthGross', label: `مبيعات ${monthName}`, align: 'left', type: 'omr' },
      { key: 'monthReturns', label: `مرتجعات ${monthName}`, align: 'left', type: 'omr' },
      { key: 'monthNet', label: `صافي ${monthName}`, align: 'left', type: 'omr' },
      { key: 'monthReward', label: `مكافأة ${monthName}`, align: 'left', type: 'omr' },
      { key: 'yearGross', label: `مبيعات ${selectedYear}`, align: 'left', type: 'omr' },
      { key: 'yearReturns', label: `مرتجعات ${selectedYear}`, align: 'left', type: 'omr' },
      { key: 'yearNet', label: `صافي ${selectedYear}`, align: 'left', type: 'omr' },
      { key: 'yearReward', label: `مكافأة ${selectedYear}`, align: 'left', type: 'omr' },
    ],
    rows: report.rows.map((r) => ({
      employeeName: r.employeeName,
      role: r.role ? roleLabels[r.role] ?? r.role : '—',
      branch: r.branchId ? branchNameById.get(r.branchId) ?? r.branchId : '—',
      ratePercent: r.ratePercent,
      monthInvoices: r.monthly.salesCount,
      monthGross: r.monthly.grossSalesOMR,
      monthReturns: r.monthly.returnsOMR,
      monthNet: r.monthly.netSalesOMR,
      monthReward: r.monthly.rewardOMR,
      yearGross: r.yearly.grossSalesOMR,
      yearReturns: r.yearly.returnsOMR,
      yearNet: r.yearly.netSalesOMR,
      yearReward: r.yearly.rewardOMR,
    })),
    totalsRow: {
      employeeName: 'الإجمالي العام',
      role: '',
      branch: '',
      ratePercent: '',
      monthInvoices: totalMonthlyInvoices,
      monthGross: totalMonthlyGross,
      monthReturns: totalMonthlyReturns,
      monthNet: report.totalMonthlyNetSalesOMR,
      monthReward: report.totalMonthlyRewardOMR,
      yearGross: totalYearlyGross,
      yearReturns: totalYearlyReturns,
      yearNet: report.totalYearlyNetSalesOMR,
      yearReward: report.totalYearlyRewardOMR,
    },
    summaryMetrics: [
      { label: 'عدد الموظفين', value: String(report.rows.length) },
      { label: `صافي مبيعات ${monthName}`, value: `${report.totalMonthlyNetSalesOMR} ⃄` },
      { label: `إجمالي مكافآت ${monthName}`, value: `${report.totalMonthlyRewardOMR} ⃄`, tone: 'emerald' },
      { label: `إجمالي مكافآت ${selectedYear}`, value: `${report.totalYearlyRewardOMR} ⃄`, tone: 'emerald' },
      { label: `إجمالي فواتير ${selectedYear}`, value: String(totalYearlyInvoices) },
    ],
  };
}

export function buildSingleEmployeeCommissionReportDataset(params: {
  report: EmployeeCommissionReport;
  selectedYear: number;
  selectedMonth: number;
  branchLabel?: string;
  roleLabel?: string;
}): ReportDataset {
  const { report, selectedYear, selectedMonth, branchLabel, roleLabel } = params;
  const monthName = ARABIC_MONTH_NAMES[selectedMonth - 1] ?? String(selectedMonth);
  const subtitleParts = [
    `الموظف: ${report.employeeName}`,
    roleLabel ? `الدور: ${roleLabel}` : null,
    branchLabel ? `الفرع: ${branchLabel}` : null,
    `النسبة المعتمدة: ${report.ratePercent}% ${report.hasCustomRate ? '(مخصصة)' : '(عامة)'}`,
    `الشهر المحدد: ${monthName} ${selectedYear}`,
  ].filter(Boolean);

  return {
    type: 'employee_commission_detail',
    title: `تقرير مكافآت الموظف: ${report.employeeName} — عام ${selectedYear}`,
    subtitle: subtitleParts.join(' · '),
    sheetName: `مكافأة ${report.employeeName}`.slice(0, 31),
    columns: [
      { key: 'month', label: 'الشهر', align: 'right', type: 'text' },
      { key: 'salesCount', label: 'فواتير البيع', align: 'center', type: 'number' },
      { key: 'returnsCount', label: 'فواتير المرتجع', align: 'center', type: 'number' },
      { key: 'grossSales', label: 'إجمالي المبيعات', align: 'left', type: 'omr' },
      { key: 'returns', label: 'المرتجعات', align: 'left', type: 'omr' },
      { key: 'netSales', label: 'صافي المبيعات', align: 'left', type: 'omr' },
      { key: 'target', label: 'الهدف الشهري', align: 'left', type: 'omr' },
      { key: 'status', label: 'حالة الهدف', align: 'center', type: 'text' },
      { key: 'ratePercent', label: 'النسبة (%)', align: 'center', type: 'percent' },
      { key: 'reward', label: 'المكافأة', align: 'left', type: 'omr' },
    ],
    rows: report.monthlyBreakdown.map((mRow) => ({
      month: ARABIC_MONTH_NAMES[mRow.month - 1] ?? String(mRow.month),
      salesCount: mRow.salesCount,
      returnsCount: mRow.returnsCount,
      grossSales: mRow.grossSalesOMR,
      returns: mRow.returnsOMR,
      netSales: mRow.netSalesOMR,
      target: mRow.targetOMR,
      status: d(mRow.targetOMR).lte(0) ? 'بدون حد أدنى' : mRow.targetMet ? 'محقق' : 'غير محقق',
      ratePercent: mRow.ratePercent,
      reward: mRow.rewardOMR,
    })),
    totalsRow: {
      month: `الإجمالي السنوي (${selectedYear})`,
      salesCount: report.yearly.salesCount,
      returnsCount: report.yearly.returnsCount,
      grossSales: report.yearly.grossSalesOMR,
      returns: report.yearly.returnsOMR,
      netSales: report.yearly.netSalesOMR,
      target: report.yearly.targetOMR,
      status: d(report.yearly.targetOMR).lte(0) ? 'بدون حد أدنى' : report.yearly.targetMet ? 'محقق' : 'غير محقق',
      ratePercent: report.ratePercent,
      reward: report.yearly.rewardOMR,
    },
    summaryMetrics: [
      { label: `صافي مبيعات ${monthName}`, value: `${report.monthly.netSalesOMR} ⃄` },
      { label: `مكافأة ${monthName}`, value: `${report.monthly.rewardOMR} ⃄`, tone: 'emerald' },
      { label: `صافي مبيعات ${selectedYear}`, value: `${report.yearly.netSalesOMR} ⃄` },
      { label: `مكافأة ${selectedYear}`, value: `${report.yearly.rewardOMR} ⃄`, tone: 'emerald' },
    ],
  };
}

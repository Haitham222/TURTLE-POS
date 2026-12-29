import React, { useEffect, useMemo, useState } from 'react';
import { CurrencySymbol, MoneyValue, OmrSymbol } from '../OmrSymbol.tsx';
import {
  AlertTriangle,
  ArrowUpLeft,
  Award,
  BarChart3,
  Building2,
  Calculator,
  Calendar,
  Check,
  Clock,
  FileSpreadsheet,
  Landmark,
  Layers,
  Package,
  Receipt,
  RefreshCw,
  RotateCcw,
  ShoppingCart,
  Users,
} from 'lucide-react';
import { computeFinancialStatements } from '../../core/accountingEngine.ts';
import { computeEmployeeCommissionReport } from '../../core/commissionEngine.ts';
import {
  DASHBOARD_PERIOD_OPTIONS,
  formatDashboardPeriodLabel,
  matchesIsoDateRange,
  resolvePeriodDateRange,
  toLocalDateStr,
  type DashboardPeriodPreset,
} from '../../core/dateRanges.ts';
import { d, mulOMR, sumOMR, toOMR, toQty } from '../../core/decimal.ts';
import { resolveBranchCurrency } from '../../core/gccCountries.ts';
import { getUserAllowedBranchIds, hasAnyPermission, hasPermission } from '../../core/permissions.ts';
import type { Branch, PermissionKey } from '../../core/types.ts';
import type { ERPStateSnapshot } from '../../offline/indexedDbStore.ts';
import { EmployeeRewardModal } from '../EmployeeRewardModal.tsx';

export type AppSectionId =
  | 'home'
  | 'pos'
  | 'customers'
  | 'gift_cards'
  | 'inventory'
  | 'accounting'
  | 'vat'
  | 'treasury'
  | 'analytics'
  | 'branches'
  | 'users';

interface HomeDashboardViewProps {
  snapshot: ERPStateSnapshot;
  activeBranchId: string;
  accessibleBranches?: Branch[];
  isConsolidatedAdminView: boolean;
  canSelectAllBranches?: boolean;
  pendingQueueCount: number;
  isOnline: boolean;
  isAuthenticated: boolean;
  showSyncControls?: boolean;
  effectivePermissions: PermissionKey[];
  currentUserId?: string;
  currentUserName?: string;
  onNavigate: (section: AppSectionId) => void;
  onFlushSync: () => Promise<void>;
}

export const HomeDashboardView: React.FC<HomeDashboardViewProps> = ({
  snapshot,
  activeBranchId,
  accessibleBranches,
  isConsolidatedAdminView,
  canSelectAllBranches = false,
  pendingQueueCount,
  isOnline,
  isAuthenticated,
  showSyncControls = false,
  effectivePermissions,
  currentUserId = 'local-operator',
  currentUserName = 'موظف المبيعات',
  onNavigate,
  onFlushSync,
}) => {
  const availableBranches = useMemo(
    () =>
      accessibleBranches && accessibleBranches.length > 0
        ? accessibleBranches
        : snapshot.branches,
    [accessibleBranches, snapshot.branches],
  );
  const availableBranchIds = useMemo(
    () => availableBranches.map((b) => b.id),
    [availableBranches],
  );
  const allSystemBranchIds = useMemo(
    () => snapshot.branches.map((b) => b.id),
    [snapshot.branches],
  );
  const canMultiSelect = canSelectAllBranches || availableBranches.length > 1;
  const availableIdsKey = availableBranchIds.join('|');

  const getDefaultSelectedIds = (): string[] => {
    if (isConsolidatedAdminView && availableBranchIds.length > 1) {
      return [...availableBranchIds];
    }
    if (availableBranchIds.includes(activeBranchId)) {
      return [activeBranchId];
    }
    return availableBranchIds.length > 0 ? [availableBranchIds[0]] : [];
  };

  const [selectedBranchIds, setSelectedBranchIds] = useState<string[]>(getDefaultSelectedIds);
  const [periodPreset, setPeriodPreset] = useState<DashboardPeriodPreset>('all');
  const [customFrom, setCustomFrom] = useState<string>('');
  const [customTo, setCustomTo] = useState<string>('');
  const [showMyRewardsModal, setShowMyRewardsModal] = useState<boolean>(false);

  const myCommissionReport = useMemo(() => {
    const now = new Date();
    return computeEmployeeCommissionReport({
      invoices: snapshot.invoices,
      config: snapshot.salesCommissionConfig,
      employeeId: currentUserId,
      employeeName: currentUserName,
      year: now.getFullYear(),
      month: now.getMonth() + 1,
    });
  }, [snapshot.invoices, snapshot.salesCommissionConfig, currentUserId, currentUserName]);

  useEffect(() => {
    setSelectedBranchIds(
      isConsolidatedAdminView && availableBranchIds.length > 1
        ? [...availableBranchIds]
        : availableBranchIds.includes(activeBranchId)
          ? [activeBranchId]
          : availableBranchIds.slice(0, 1),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isConsolidatedAdminView, activeBranchId, availableIdsKey]);

  const effectiveBranchIds = useMemo(() => {
    const filtered = selectedBranchIds.filter((id) => availableBranchIds.includes(id));
    if (filtered.length > 0) return filtered;
    return availableBranchIds.includes(activeBranchId)
      ? [activeBranchId]
      : availableBranchIds.slice(0, 1);
  }, [selectedBranchIds, availableBranchIds, activeBranchId]);

  const selectedBranchSet = useMemo(
    () => new Set(effectiveBranchIds),
    [effectiveBranchIds],
  );
  const selectedBranches = useMemo(
    () => availableBranches.filter((b) => selectedBranchSet.has(b.id)),
    [availableBranches, selectedBranchSet],
  );

  const isSingleSelected = effectiveBranchIds.length === 1;
  const isAllAccessibleSelected =
    availableBranchIds.length > 1 && effectiveBranchIds.length === availableBranchIds.length;
  const isAllSystemBranches =
    snapshot.branches.length > 1 && effectiveBranchIds.length === snapshot.branches.length;
  const selectedBranch = selectedBranches[0] ?? availableBranches[0] ?? snapshot.branches[0];

  const distinctCurrencyCodes = useMemo(
    () =>
      Array.from(
        new Set(
          selectedBranches.map(
            (b) => resolveBranchCurrency(b, snapshot.currencies).currencyCode,
          ),
        ),
      ),
    [selectedBranches, snapshot.currencies],
  );
  const hasMixedCurrencies = !isSingleSelected && distinctCurrencyCodes.length > 1;

  const branchScopeTitle = isSingleSelected
    ? selectedBranch.name
    : isAllSystemBranches
      ? 'جميع الفروع (موحد)'
      : `مجموع ${effectiveBranchIds.length} فروع`;
  const branchScopeShort = isSingleSelected
    ? selectedBranch.code
    : isAllSystemBranches
      ? 'جميع الفروع'
      : `${effectiveBranchIds.length} فروع`;
  const scopeCurrency = isSingleSelected
    ? resolveBranchCurrency(selectedBranch, snapshot.currencies)
    : resolveBranchCurrency({ countryCode: 'OM', currencyCode: 'OMR' }, snapshot.currencies);

  const handleToggleBranchChip = (targetId: string) => {
    if (!canMultiSelect) return;
    setSelectedBranchIds((prev) => {
      const current = prev.filter((id) => availableBranchIds.includes(id));
      const base = current.length > 0 ? current : [...availableBranchIds];
      // Smart drill-down: when all accessible branches are selected and user clicks one, focus on it
      if (availableBranchIds.length > 1 && base.length === availableBranchIds.length) {
        return [targetId];
      }
      if (base.includes(targetId)) {
        if (base.length <= 1) {
          return base;
        }
        return base.filter((id) => id !== targetId);
      }
      return [...base, targetId];
    });
  };

  const handleSelectAllBranches = () => {
    if (!canMultiSelect) return;
    setSelectedBranchIds([...availableBranchIds]);
  };

  const dateRange = useMemo(
    () => resolvePeriodDateRange(periodPreset, new Date(), customFrom, customTo),
    [periodPreset, customFrom, customTo],
  );
  const periodLabel = useMemo(
    () => formatDashboardPeriodLabel(periodPreset, dateRange),
    [periodPreset, dateRange],
  );

  const handleSelectPreset = (preset: DashboardPeriodPreset) => {
    setPeriodPreset(preset);
    if (preset === 'custom' && !customFrom && !customTo) {
      const now = new Date();
      const firstOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
      setCustomFrom(toLocalDateStr(firstOfMonth));
      setCustomTo(toLocalDateStr(now));
    }
  };

  const defaultSelectedIds = useMemo(() => {
    if (isConsolidatedAdminView && availableBranchIds.length > 1) {
      return [...availableBranchIds];
    }
    return availableBranchIds.includes(activeBranchId)
      ? [activeBranchId]
      : availableBranchIds.slice(0, 1);
  }, [isConsolidatedAdminView, availableBranchIds, activeBranchId]);

  const isBranchSelectionChanged =
    canMultiSelect &&
    (effectiveBranchIds.length !== defaultSelectedIds.length ||
      effectiveBranchIds.some((id) => !defaultSelectedIds.includes(id)));

  const isFiltered = periodPreset !== 'all' || isBranchSelectionChanged;

  const handleResetFilters = () => {
    setPeriodPreset('all');
    setCustomFrom('');
    setCustomTo('');
    setSelectedBranchIds([...defaultSelectedIds]);
  };

  const stats = useMemo(() => {
    const branchInvoices = snapshot.invoices.filter((i) => selectedBranchSet.has(i.branchId));
    const scopedInvoices = branchInvoices
      .filter((i) => matchesIsoDateRange(i.createdAt, dateRange.dateFrom, dateRange.dateTo))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    const scopedLayers = snapshot.inventoryLayers.filter((l) => selectedBranchSet.has(l.branchId));

    const branchEntries = snapshot.journalEntries.filter((j) => selectedBranchSet.has(j.branchId));
    const scopedEntries = branchEntries.filter((j) =>
      matchesIsoDateRange(j.entryDate || j.createdAt, dateRange.dateFrom, dateRange.dateTo),
    );

    const branchExpenses = snapshot.expenses.filter((e) => selectedBranchSet.has(e.branchId));
    const scopedExpenses = branchExpenses.filter((e) =>
      matchesIsoDateRange(e.createdAt, dateRange.dateFrom, dateRange.dateTo),
    );

    const scopedTreasuries = snapshot.treasuries.filter((t) => selectedBranchSet.has(t.branchId));

    const salesInvoices = scopedInvoices.filter((i) => i.docType === 'sale');
    const totalSalesOMR = sumOMR(salesInvoices.map((i) => i.totalOMR));
    const totalShippingOMR = sumOMR(salesInvoices.map((i) => i.shippingFeeOMR ?? '0.000'));
    const totalExpensesOMR = sumOMR([
      ...scopedExpenses.map((e) => e.totalOMR),
      ...salesInvoices.map((i) => i.shippingFeeOMR ?? '0.000'),
    ]);
    const inventoryValOMR = sumOMR(scopedLayers.map((l) => mulOMR(l.remainingQty, l.unitCostOMR)));
    const totalUnitsQty = toQty(
      scopedLayers.reduce((acc, l) => acc.plus(d(l.remainingQty)), d(0)),
    );
    const treasuriesTotalOMR = sumOMR(scopedTreasuries.map((t) => t.balanceOMR));
    const fin = computeFinancialStatements(scopedEntries, snapshot.accounts);

    let cashSales = d(0);
    let bankSales = d(0);
    let creditSales = d(0);
    for (const inv of salesInvoices) {
      if (inv.paymentMethod === 'split' && inv.paymentBreakdown) {
        cashSales = cashSales.plus(d(inv.paymentBreakdown.cashOMR));
        bankSales = bankSales.plus(d(inv.paymentBreakdown.bankOMR));
        creditSales = creditSales.plus(d(inv.paymentBreakdown.creditOMR));
      } else if (inv.paymentMethod === 'cash') {
        cashSales = cashSales.plus(d(inv.totalOMR));
      } else if (inv.paymentMethod === 'bank') {
        bankSales = bankSales.plus(d(inv.totalOMR));
      } else if (inv.paymentMethod === 'credit') {
        creditSales = creditSales.plus(d(inv.totalOMR));
      }
    }

    const lowStockProducts = snapshot.products.filter((p) => {
      if (!p.minStockAlert) return false;
      const totalRemaining = scopedLayers
        .filter((l) => l.productId === p.id)
        .reduce((acc, l) => acc.plus(d(l.remainingQty)), d(0));
      return totalRemaining.lte(d(p.minStockAlert));
    });

    const openShifts = (snapshot.registerShifts ?? []).filter(
      (s) => s.status === 'open' && selectedBranchSet.has(s.branchId),
    );
    const openShift = openShifts[0];
    const openShiftsExpectedOMR = sumOMR(openShifts.map((s) => s.expectedCashOMR));

    const activeUsersCount = snapshot.users.filter((u) => {
      if (!u.active) return false;
      const uBranches = getUserAllowedBranchIds(u, allSystemBranchIds);
      return uBranches.some((bid) => selectedBranchSet.has(bid));
    }).length;

    return {
      totalSalesOMR,
      salesCount: salesInvoices.length,
      totalInvoicesCount: scopedInvoices.length,
      inventoryValOMR,
      totalUnitsQty,
      netProfitOMR: fin.incomeStatement.netProfitOMR,
      totalExpensesOMR,
      totalShippingOMR,
      treasuriesTotalOMR,
      cashSalesOMR: toOMR(cashSales),
      bankSalesOMR: toOMR(bankSales),
      creditSalesOMR: toOMR(creditSales),
      lowStockProducts,
      openShift,
      openShiftsCount: openShifts.length,
      openShiftsExpectedOMR,
      activeUsersCount,
      recentInvoices: scopedInvoices.slice(0, 5),
    };
  }, [snapshot, selectedBranchSet, allSystemBranchIds, dateRange.dateFrom, dateRange.dateTo]);

  const allShortcuts: {
    id: AppSectionId;
    title: string;
    subtitle: string;
    icon: React.ComponentType<{ className?: string }>;
    visible: boolean;
  }[] = [
    {
      id: 'pos',
      title: 'نقطة البيع والورديات',
      subtitle: 'إصدار الفواتير، مسح الباركود، وإغلاق الوردية',
      icon: ShoppingCart,
      visible: hasAnyPermission(effectivePermissions, [
        'pos_sell',
        'pos_returns',
        'pos_edit_invoice',
        'pos_shifts_manage',
        'pos_receipt_branding',
      ]),
    },
    {
      id: 'customers',
      title: 'قائمة العملاء',
      subtitle: 'إضافة وتعديل العملاء ومتابعة هواتفهم وفواتيرهم',
      icon: Users,
      visible: hasAnyPermission(effectivePermissions, [
        'customers_view',
        'customers_manage',
        'customers_settle',
        'pos_sell',
      ]),
    },
    {
      id: 'inventory',
      title: 'المنتجات والمخزون FIFO',
      subtitle: 'إضافة وحذف الموديلات، الباركودات، والجرد',
      icon: Layers,
      visible: hasAnyPermission(effectivePermissions, [
        'inventory_view',
        'inventory_manage',
        'inventory_delete',
        'inventory_barcode_print',
        'inventory_stock_receipt',
        'inventory_stocktake',
        'inventory_transfer',
        'inventory_quotas_manage',
      ]),
    },
    {
      id: 'accounting',
      title: 'المحاسبة والأصول',
      subtitle: 'القيود المزدوجة، ميزان المراجعة، والإهلاك',
      icon: Calculator,
      visible: hasAnyPermission(effectivePermissions, [
        'accounting_view',
        'accounting_manage',
        'fixed_assets_manage',
      ]),
    },
    {
      id: 'vat',
      title: 'ضريبة القيمة المضافة VAT',
      subtitle: 'إقرار جهاز الضرائب العُماني وإدارة النسب',
      icon: FileSpreadsheet,
      visible: hasAnyPermission(effectivePermissions, ['vat_view', 'vat_manage']),
    },
    {
      id: 'treasury',
      title: 'الخزائن والذمم',
      subtitle: 'المصروفات التشغيلية وسندات العملاء والموردين',
      icon: Landmark,
      visible: hasAnyPermission(effectivePermissions, [
        'treasury_view',
        'treasury_manage',
        'treasury_attachments_view',
        'suppliers_settle',
        'customers_settle',
        'reports_sales_expenses',
      ]),
    },
    {
      id: 'analytics',
      title: 'التحليلات والربحية',
      subtitle: 'هامش ربح الأصناف وتقارير المبيعات والمصاريف',
      icon: BarChart3,
      visible: hasAnyPermission(effectivePermissions, [
        'analytics_view',
        'reports_sales_expenses',
        'reports_export',
      ]),
    },
    {
      id: 'branches',
      title: 'الفروع والمزامنة',
      subtitle: 'إدارة الفروع وحالة المزامنة السحابية',
      icon: Building2,
      visible: showSyncControls && hasAnyPermission(effectivePermissions, ['branches_sync', 'branches_manage']),
    },
    {
      id: 'users',
      title: 'المستخدمون والصلاحيات',
      subtitle: 'إضافة وحذف الموظفين وتخصيص الصلاحيات',
      icon: Users,
      visible: hasAnyPermission(effectivePermissions, ['users_manage', 'users_preview']),
    },
  ];
  const shortcuts = allShortcuts.filter((item) => item.visible);

  return (
    <div className="space-y-6">
      {/* Header Summary */}
      <div className="rounded-xl border border-slate-200 bg-white px-5 py-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-base font-bold text-slate-900">
              لوحة الإحصائيات والملخص العام — {branchScopeTitle}
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              الفترة المعروضة: <span className="font-semibold text-slate-700">{periodLabel}</span> · أرصدة المخزون والخزائن تمثل الرصيد الحالي.
              {isSingleSelected && !scopeCurrency.isBaseOMR && (
                <span className="inline-flex items-center gap-1 ms-2 rounded border border-sky-200 bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-sky-900">
                  العملة المحلية: {scopeCurrency.currencyCode} (<CurrencySymbol code={scopeCurrency.currencyCode} />) · 1 = {scopeCurrency.rateToOMR} <OmrSymbol />
                </span>
              )}
              {hasMixedCurrencies && (
                <span className="inline-flex items-center gap-1 ms-2 rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900">
                  عملات متعددة ({distinctCurrencyCodes.join('، ')}) · الإجماليات موحدة بـ <OmrSymbol />
                </span>
              )}
            </p>
            {!isSingleSelected && !isAllSystemBranches && (
              <p className="text-[11px] text-slate-500 mt-0.5">
                الفروع المحددة:{' '}
                <span className="font-medium text-slate-700">
                  {selectedBranches.map((b) => b.name).join(' · ')}
                </span>
              </p>
            )}
          </div>
          {hasPermission(effectivePermissions, 'pos_sell') && (
            <button
              type="button"
              onClick={() => onNavigate('pos')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
            >
              <ShoppingCart className="w-3.5 h-3.5" />
              الانتقال إلى نقطة البيع
            </button>
          )}
        </div>

        {/* Period & Branch Filter Bar */}
        <div className="pt-3 border-t border-slate-100 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 shrink-0">
              <Calendar className="w-3.5 h-3.5 text-slate-400" />
              <span>الفترة:</span>
            </div>
            <div
              className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1"
              role="group"
              aria-label="فترة الإحصائيات"
            >
              {DASHBOARD_PERIOD_OPTIONS.map((opt) => {
                const active = periodPreset === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handleSelectPreset(opt.id)}
                    aria-pressed={active}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:bg-white hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            {periodPreset === 'custom' && (
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-1.5 text-xs text-slate-600">
                  <span>من</span>
                  <input
                    type="date"
                    value={customFrom}
                    onChange={(e) => setCustomFrom(e.target.value)}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-mono-num text-slate-800 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-400"
                  />
                </label>
                <label className="inline-flex items-center gap-1.5 text-xs text-slate-600">
                  <span>إلى</span>
                  <input
                    type="date"
                    value={customTo}
                    onChange={(e) => setCustomTo(e.target.value)}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-mono-num text-slate-800 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-400"
                  />
                </label>
              </div>
            )}
          </div>

          {isFiltered && (
            <button
              type="button"
              onClick={handleResetFilters}
              className="inline-flex items-center gap-1 self-start xl:self-auto rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900 cursor-pointer shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              إعادة تعيين
            </button>
          )}
        </div>

        {/* Multi-Branch Selection Chips */}
        <div className="pt-2.5 border-t border-slate-100 flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 shrink-0">
            <Building2 className="w-3.5 h-3.5 text-slate-400" />
            <span>{canMultiSelect ? 'الفروع المعروضة:' : 'الفرع:'}</span>
          </div>

          {canMultiSelect && (
            <button
              type="button"
              onClick={handleSelectAllBranches}
              aria-pressed={isAllAccessibleSelected}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                isAllAccessibleSelected
                  ? 'border-slate-900 bg-slate-900 text-white'
                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-white hover:border-slate-300'
              }`}
            >
              {isAllAccessibleSelected && <Check className="w-3 h-3 shrink-0" />}
              <span>
                {availableBranches.length === snapshot.branches.length
                  ? `الكل (${availableBranches.length})`
                  : `كل المسموح (${availableBranches.length})`}
              </span>
            </button>
          )}

          <div
            className="flex flex-wrap items-center gap-1.5"
            role="group"
            aria-label="تحديد الفروع لعرض الإحصائيات"
          >
            {availableBranches.map((branch) => {
              const bc = resolveBranchCurrency(branch, snapshot.currencies);
              const selected = selectedBranchSet.has(branch.id);
              const chipActive = selected && !isAllAccessibleSelected;
              return (
                <button
                  key={branch.id}
                  type="button"
                  disabled={!canMultiSelect}
                  onClick={() => handleToggleBranchChip(branch.id)}
                  aria-pressed={selected}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    !canMultiSelect
                      ? 'border-slate-200 bg-slate-50 text-slate-700 cursor-default'
                      : chipActive
                        ? 'border-emerald-600 bg-emerald-600 text-white cursor-pointer'
                        : selected
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-900 hover:bg-emerald-100 cursor-pointer'
                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900 cursor-pointer'
                  }`}
                >
                  {chipActive && <Check className="w-3 h-3 shrink-0" />}
                  <span>
                    {branch.name}
                  </span>
                  {!bc.isBaseOMR && (
                    <span
                      className={`text-[10px] font-mono-num ${
                        chipActive ? 'text-emerald-100' : 'text-slate-400'
                      }`}
                    >
                      {bc.currencyCode}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {periodPreset === 'custom' && dateRange.isReversed && (
          <div className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-1.5">
            تاريخ البداية أكبر من تاريخ النهاية، لذا تم احتساب الفترة من {dateRange.dateFrom} إلى {dateRange.dateTo} تلقائياً.
          </div>
        )}
      </div>

      {/* Sales Employee Personal Commission & Rewards Card */}
      {snapshot.salesCommissionConfig?.enabled && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 px-4 sm:px-5 py-3.5 sm:py-4 flex flex-wrap items-center justify-between gap-3 sm:gap-4">
          <div className="flex items-start gap-3">
            <Award className="w-5 h-5 text-emerald-700 mt-0.5 shrink-0" />
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                مكافآت مبيعاتي — {currentUserName}
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                النسبة المخصصة لك:{' '}
                <strong className="font-mono-num text-emerald-800">{myCommissionReport.ratePercent}%</strong>
                {myCommissionReport.hasCustomRate ? ' (نسبة مخصصة)' : ''}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 sm:gap-5 w-full sm:w-auto">
            <div className="text-right">
              <div className="text-[11px] text-slate-500">مكافأة {myCommissionReport.monthly.label}</div>
              <div className="text-base sm:text-lg font-bold font-mono-num text-emerald-700">
                {myCommissionReport.monthly.rewardOMR} <OmrSymbol />
              </div>
              <div className="text-[10px] text-slate-500 font-mono-num">
                صافي مبيعاتك: {myCommissionReport.monthly.netSalesOMR} <OmrSymbol />
              </div>
            </div>

            <div className="h-9 w-px bg-emerald-200 hidden sm:block" aria-hidden="true" />

            <div className="text-right">
              <div className="text-[11px] text-slate-500">مكافأة {myCommissionReport.yearly.label}</div>
              <div className="text-base sm:text-lg font-bold font-mono-num text-slate-900">
                {myCommissionReport.yearly.rewardOMR} <OmrSymbol />
              </div>
              <div className="text-[10px] text-slate-500 font-mono-num">
                صافي مبيعاتك: {myCommissionReport.yearly.netSalesOMR} <OmrSymbol />
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowMyRewardsModal(true)}
              className="w-full sm:w-auto rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-800 cursor-pointer whitespace-nowrap"
            >
              تفاصيل الأشهر والسنوات
            </button>
          </div>
        </div>
      )}

      {/* Primary Financial Statistics (Exclusive to Home Page) */}
      <div className="grid grid-cols-1 min-[420px]:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-4 min-w-0">
          <div className="text-xs text-slate-500">إجمالي المبيعات ({branchScopeShort})</div>
          <div className="mt-1 text-lg sm:text-xl font-bold text-slate-900">
            <MoneyValue amountOMR={stats.totalSalesOMR} branchCurrency={scopeCurrency} showOmrEquivalent />
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            عدد فواتير البيع: <span className="font-mono-num font-semibold text-slate-700">{stats.salesCount}</span>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-4 min-w-0">
          <div className="text-xs text-slate-500">قيمة المخزون الحالي (FIFO)</div>
          <div className="mt-1 text-lg sm:text-xl font-bold text-slate-900">
            <MoneyValue amountOMR={stats.inventoryValOMR} branchCurrency={scopeCurrency} showOmrEquivalent />
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            الرصيد المتاح: <span className="font-mono-num font-semibold text-slate-700">{stats.totalUnitsQty} زوج</span>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-4 min-w-0">
          <div className="text-xs text-slate-500">صافي الربح المحاسبي</div>
          <div
            className={`mt-1 text-lg sm:text-xl font-bold ${
              d(stats.netProfitOMR).lt(0) ? 'text-red-700' : 'text-emerald-700'
            }`}
          >
            <MoneyValue amountOMR={stats.netProfitOMR} branchCurrency={scopeCurrency} showOmrEquivalent />
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            المصروفات المسجلة:{' '}
            <span className="font-mono-num font-semibold text-slate-700">
              <MoneyValue amountOMR={stats.totalExpensesOMR} branchCurrency={scopeCurrency} />
            </span>
            {d(stats.totalShippingOMR).gt(0) && (
              <span className="text-sky-700"> (منها شحن: <span className="font-mono-num">{stats.totalShippingOMR}</span>)</span>
            )}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-4 min-w-0 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-xs text-slate-500">أرصدة الخزائن والبنوك</div>
            <div className="mt-1 text-lg sm:text-xl font-bold text-slate-900">
              <MoneyValue amountOMR={stats.treasuriesTotalOMR} branchCurrency={scopeCurrency} showOmrEquivalent />
            </div>
            {showSyncControls ? (
              <div className="mt-1 text-[11px] text-slate-500">
                طابور المزامنة:{' '}
                <span className={`font-mono-num font-semibold ${pendingQueueCount > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
                  {pendingQueueCount}
                </span>
              </div>
            ) : (
              <div className="mt-1 text-[11px] text-slate-500">
                إجمالي السيولة النقدية والبنكية
              </div>
            )}
          </div>
          {showSyncControls && pendingQueueCount > 0 && isOnline && isAuthenticated && (
            <button
              type="button"
              onClick={onFlushSync}
              className="p-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 shrink-0 cursor-pointer"
              title="مزامنة الطابور الآن"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Operational & Retail Statistics */}
      <div className="grid grid-cols-1 min-[420px]:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-4 min-w-0 space-y-1">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>توزيع تحصيل المبيعات</span>
            <Receipt className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          </div>
          <div className="text-xs font-mono-num text-slate-800 space-y-0.5 pt-1">
            <div>نقدي: <strong>{stats.cashSalesOMR}</strong> <OmrSymbol /></div>
            <div>بطاقة / بنك: <strong>{stats.bankSalesOMR}</strong> · آجل: <strong>{stats.creditSalesOMR}</strong></div>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>دليل المنتجات والكتالوج</span>
            <Package className="w-3.5 h-3.5 text-slate-400" />
          </div>
          <div className="text-lg font-bold font-mono-num text-slate-900 pt-0.5">
            {snapshot.products.length} موديل
          </div>
          <div className="text-[11px] text-slate-500">
            {stats.lowStockProducts.length > 0 ? (
              <span className="text-amber-700 font-medium inline-flex items-center gap-1">
                <AlertTriangle className="w-3 h-3" />
                {stats.lowStockProducts.length} موديل عند حد التنبيه
              </span>
            ) : (
              <span className="text-emerald-700">جميع الموديلات فوق حد الأمان</span>
            )}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>حالة الوردية النشطة</span>
            <Clock className="w-3.5 h-3.5 text-slate-400" />
          </div>
          {stats.openShift ? (
            <>
              <div className="text-sm font-bold text-emerald-700 pt-0.5 truncate">
                {stats.openShiftsCount > 1
                  ? `${stats.openShiftsCount} ورديات مفتوحة`
                  : stats.openShift.registerName}
              </div>
              <div className="text-[11px] font-mono-num text-slate-600">
                المتوقع بالدرج: <strong>{stats.openShiftsExpectedOMR} <OmrSymbol /></strong>
              </div>
            </>
          ) : (
            <>
              <div className="text-sm font-bold text-slate-600 pt-0.5">لا توجد وردية مفتوحة</div>
              <div className="text-[11px] text-slate-500">يمكنك فتح وردية من صفحة نقطة البيع</div>
            </>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>الفريق والفروع</span>
            <Users className="w-3.5 h-3.5 text-slate-400" />
          </div>
          <div className="text-lg font-bold font-mono-num text-slate-900 pt-0.5">
            {stats.activeUsersCount} موظف نشط
          </div>
          <div className="text-[11px] text-slate-500">
            الفروع المعروضة:{' '}
            <span className="font-mono-num font-semibold text-slate-700">
              {effectiveBranchIds.length}
            </span>{' '}
            من{' '}
            <span className="font-mono-num font-semibold text-slate-700">
              {availableBranches.length}
            </span>
          </div>
        </div>
      </div>

      {/* Quick Navigation & Recent Invoices */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-5 space-y-3">
          <h2 className="text-sm font-bold text-slate-900">الأقسام المتخصصة المتاحة لك</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {shortcuts.map((sc) => {
              const Icon = sc.icon;
              return (
                <button
                  key={sc.id}
                  type="button"
                  onClick={() => onNavigate(sc.id)}
                  className="text-right rounded-lg border border-slate-200 bg-slate-50/70 hover:bg-white hover:border-slate-300 p-3 transition-colors flex items-start justify-between gap-2.5 cursor-pointer"
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    <div className="p-2 rounded-lg bg-white border border-slate-200 text-slate-700 shrink-0">
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900">{sc.title}</div>
                      <div className="text-[11px] text-slate-500 mt-0.5 line-clamp-1">{sc.subtitle}</div>
                    </div>
                  </div>
                  <ArrowUpLeft className="w-4 h-4 text-slate-400 shrink-0 mt-1" />
                </button>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="px-4 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900">آخر العمليات والفواتير</h2>
            <span className="text-[11px] font-mono-num text-slate-500">إجمالي: {stats.totalInvoicesCount}</span>
          </div>
          {stats.recentInvoices.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              {isFiltered
                ? 'لا توجد فواتير مطابقة للفترة والفرع المحددين.'
                : 'لا توجد فواتير مسجلة حتى الآن.'}
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {stats.recentInvoices.map((inv) => {
                const invBranch = !isSingleSelected
                  ? snapshot.branches.find((b) => b.id === inv.branchId)
                  : undefined;
                return (
                  <div key={inv.id} className="px-4 py-3 flex items-center justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono-num font-semibold text-slate-900">{inv.invoiceNumber}</span>
                        {invBranch && (
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 truncate max-w-[110px]">
                            {invBranch.code}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {inv.docType === 'sale'
                          ? 'مبيعات'
                          : inv.docType === 'purchase'
                          ? 'مشتريات'
                          : inv.docType === 'sale_return'
                          ? 'مرتجع بيع'
                          : 'مرتجع شراء'}{' '}
                        · {inv.createdAt.slice(0, 10)}
                      </div>
                    </div>
                    <div className="font-mono-num font-bold text-slate-900 shrink-0">{inv.totalOMR} <OmrSymbol /></div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
      <EmployeeRewardModal
        open={showMyRewardsModal}
        onClose={() => setShowMyRewardsModal(false)}
        snapshot={snapshot}
        employeeId={currentUserId}
        employeeName={currentUserName}
      />
    </div>
  );
};

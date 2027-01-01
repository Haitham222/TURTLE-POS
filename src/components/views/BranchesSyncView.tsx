import React, { useMemo, useState } from 'react';
import { CurrencySymbol, MoneyValue, OmrSymbol } from '../OmrSymbol.tsx';
import { AlertTriangle, Building2, CheckCircle2, Coins, Pencil, RefreshCw, Save, ShieldCheck, Trash2, Wifi, WifiOff, X } from 'lucide-react';
import { sumOMR } from '../../core/decimal.ts';
import {
  GCC_COUNTRY_LIST,
  getGccCountryMeta,
  resolveBranchCurrency,
  type GccCountryCode,
} from '../../core/gccCountries.ts';
import type { Branch, SyncQueueItem, SyncQueueOpType, UserRole } from '../../core/types.ts';
import type { ERPStateSnapshot } from '../../offline/indexedDbStore.ts';

interface BranchesSyncViewProps {
  snapshot: ERPStateSnapshot;
  queue: SyncQueueItem[];
  activeRole: UserRole;
  activeBranchId: string;
  isOnline: boolean;
  simulatedOffline: boolean;
  onToggleSimulatedOffline: (val: boolean) => void;
  onFlushSync: () => Promise<void>;
  onResolveConflict: (queueItemId: string, resolutionNote: string) => Promise<{ resolved: boolean; errorMessage?: string }>;
  onResolveAllConflicts: (resolutionNote: string) => Promise<{ resolvedCount: number; failedCount: number; errorMessage?: string }>;
  onRetryQueueItem: (queueItemId: string) => Promise<void>;
  onSwitchPersona: (role: UserRole, branchId: string) => void;
  canManageBranches: boolean;
  onAddBranch: (branch: Branch) => Promise<void>;
  onUpdateBranch: (input: {
    id: string;
    code: string;
    name: string;
    nameEn?: string;
    location: string;
    vatNumber?: string;
    countryCode?: GccCountryCode;
    currencyCode?: string;
    defaultVatRate?: string;
    isActive: boolean;
  }) => Promise<void>;
  onDeleteBranch: (branchId: string) => Promise<void>;
  onSaveCurrencyRate: (currencyId: string, rateToOMR: string) => Promise<void>;
  onSeedToFirestore: () => Promise<void>;
  onOrganizeDatabase?: () => Promise<void>;
  isAuthenticated: boolean;
  autoResolveConflicts?: boolean;
  onToggleAutoResolveConflicts?: (enabled: boolean) => void;
}

type QueueFilter = 'all' | 'conflict' | 'pending' | 'confirmed';

const OP_TYPE_LABELS: Record<SyncQueueOpType, string> = {
  create_sale: 'فاتورة بيع',
  create_purchase: 'فاتورة شراء',
  create_return: 'مرتجع فاتورة',
  edit_invoice: 'تعديل فاتورة',
  delete_invoice: 'حذف فاتورة',
  create_expense: 'سند مصروف',
  create_transfer: 'تحويل بين الفروع',
  create_stocktake: 'جرد مخزون',
  deliver_stock_receipt: 'اعتماد سند إضافة',
  party_settlement: 'تحصيل / سداد ذمم',
  post_depreciation: 'قيد إهلاك',
  close_shift: 'إغلاق نقطة بيع',
  reverse_journal: 'عكس قيد محاسبي',
};

export const BranchesSyncView: React.FC<BranchesSyncViewProps> = ({
  snapshot,
  queue,
  activeRole,
  activeBranchId,
  isOnline,
  simulatedOffline,
  onToggleSimulatedOffline,
  onFlushSync,
  onResolveConflict,
  onResolveAllConflicts,
  onRetryQueueItem,
  onSwitchPersona,
  canManageBranches,
  onAddBranch,
  onUpdateBranch,
  onDeleteBranch,
  onSaveCurrencyRate,
  onSeedToFirestore,
  onOrganizeDatabase,
  isAuthenticated,
  autoResolveConflicts = true,
  onToggleAutoResolveConflicts,
}) => {
  const [branchName, setBranchName] = useState('');
  const [branchCode, setBranchCode] = useState('');
  const [branchLoc, setBranchLoc] = useState('');
  const [branchCountry, setBranchCountry] = useState<GccCountryCode>('OM');
  const [branchVatNumber, setBranchVatNumber] = useState('');
  const [branchVatRate, setBranchVatRate] = useState('5.000');
  const [branchFeedback, setBranchFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [editingBranch, setEditingBranch] = useState<Branch | null>(null);
  const [editCode, setEditCode] = useState('');
  const [editName, setEditName] = useState('');
  const [editNameEn, setEditNameEn] = useState('');
  const [editLocation, setEditLocation] = useState('');
  const [editCountry, setEditCountry] = useState<GccCountryCode>('OM');
  const [editVatRate, setEditVatRate] = useState('5.000');
  const [editVatNumber, setEditVatNumber] = useState('');
  const [editIsActive, setEditIsActive] = useState(true);
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [deletingBranch, setDeletingBranch] = useState<Branch | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [rateDrafts, setRateDrafts] = useState<Record<string, string>>({});
  const [savingCurrencyId, setSavingCurrencyId] = useState<string | null>(null);
  const [rateFeedback, setRateFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [syncingNow, setSyncingNow] = useState(false);
  const [queueFilter, setQueueFilter] = useState<QueueFilter>('all');
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [resolutionNote, setResolutionNote] = useState('تمت مراجعة العجز واعتماد الفاتورة');
  const [busyActionId, setBusyActionId] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const pendingItems = useMemo(
    () =>
      queue.filter(
        (q) => q.status === 'pending' || q.status === 'syncing' || (q.status === 'conflict' && !q.confirmedAt),
      ),
    [queue],
  );
  const failedCount = useMemo(
    () => queue.filter((q) => q.status === 'pending' && Boolean(q.errorMessage)).length,
    [queue],
  );
  const pendingCount = pendingItems.length;
  const confirmedCount = useMemo(() => queue.filter((q) => q.status === 'confirmed').length, [queue]);
  const resolvedConflictCount = useMemo(
    () => queue.filter((q) => q.status === 'confirmed' && Boolean(q.resolvedAt)).length,
    [queue],
  );
  const conflictCount = useMemo(() => queue.filter((q) => q.status === 'conflict').length, [queue]);

  const filteredQueue = useMemo(() => {
    const sorted = [...queue].sort((a, b) => b.sequenceNumber - a.sequenceNumber);
    if (queueFilter === 'conflict') return sorted.filter((q) => q.status === 'conflict');
    if (queueFilter === 'pending') {
      return sorted.filter(
        (q) => q.status === 'pending' || q.status === 'syncing' || (q.status === 'conflict' && !q.confirmedAt),
      );
    }
    if (queueFilter === 'confirmed') return sorted.filter((q) => q.status === 'confirmed');
    return sorted;
  }, [queue, queueFilter]);

  const handleSelectNewBranchCountry = (code: GccCountryCode) => {
    const meta = getGccCountryMeta(code);
    setBranchCountry(code);
    setBranchVatRate(meta.defaultVatRate);
    if (!branchLoc.trim() || GCC_COUNTRY_LIST.some((c) => c.defaultLocationAr === branchLoc.trim())) {
      setBranchLoc(meta.defaultLocationAr);
    }
  };

  const handleCreateBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageBranches) return;
    if (!branchName.trim() || !branchCode.trim()) return;
    setBranchFeedback(null);
    const cleanCode = branchCode.trim().toUpperCase().slice(0, 20);
    const cleanName = branchName.trim().slice(0, 120);
    const countryMeta = getGccCountryMeta(branchCountry);
    const dup = snapshot.branches.find((b) => b.code.trim().toLowerCase() === cleanCode.toLowerCase());
    if (dup) {
      setBranchFeedback({
        type: 'error',
        message: `رمز الفرع (${cleanCode}) مستخدم مسبقاً للفرع "${dup.name}".`,
      });
      return;
    }
    const vatNum = Number(branchVatRate);
    const normalizedVatRate = Number.isFinite(vatNum) && vatNum >= 0 ? vatNum.toFixed(3) : countryMeta.defaultVatRate;
    try {
      await onAddBranch({
        id: `branch-${Date.now()}`,
        code: cleanCode,
        name: cleanName,
        location: branchLoc.trim().slice(0, 200) || countryMeta.defaultLocationAr,
        vatNumber: branchVatNumber.trim().slice(0, 40) || undefined,
        countryCode: countryMeta.code,
        currencyCode: countryMeta.currencyCode,
        defaultVatRate: normalizedVatRate,
        isActive: true,
        createdAt: new Date().toISOString(),
      });
      setBranchName('');
      setBranchCode('');
      setBranchLoc('');
      setBranchVatNumber('');
      setBranchCountry('OM');
      setBranchVatRate('5.000');
      setBranchFeedback({
        type: 'success',
        message: `تمت إضافة فرع "${cleanName}" (${countryMeta.nameAr} — ${countryMeta.currencyCode}) بنجاح.`,
      });
    } catch (err) {
      setBranchFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'تعذر إضافة الفرع.',
      });
    }
  };

  const openEditBranch = (branch: Branch) => {
    if (!canManageBranches) return;
    const resolved = resolveBranchCurrency(branch, snapshot.currencies);
    setEditingBranch(branch);
    setEditCode(branch.code);
    setEditName(branch.name);
    setEditNameEn(branch.nameEn ?? '');
    setEditLocation(branch.location);
    setEditCountry(resolved.countryCode);
    setEditVatRate(resolved.defaultVatRate);
    setEditVatNumber(branch.vatNumber ?? '');
    setEditIsActive(branch.isActive);
    setEditError(null);
  };

  const handleSaveBranchEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingBranch || !canManageBranches) return;
    setEditSaving(true);
    setEditError(null);
    setBranchFeedback(null);
    const countryMeta = getGccCountryMeta(editCountry);
    const vatNum = Number(editVatRate);
    const normalizedVatRate = Number.isFinite(vatNum) && vatNum >= 0 ? vatNum.toFixed(3) : countryMeta.defaultVatRate;
    try {
      await onUpdateBranch({
        id: editingBranch.id,
        code: editCode,
        name: editName,
        nameEn: editNameEn || undefined,
        location: editLocation,
        vatNumber: editVatNumber || undefined,
        countryCode: countryMeta.code,
        currencyCode: countryMeta.currencyCode,
        defaultVatRate: normalizedVatRate,
        isActive: editIsActive,
      });
      const updatedName = editName.trim();
      setEditingBranch(null);
      setBranchFeedback({
        type: 'success',
        message: `تم حفظ تعديلات فرع "${updatedName}" (${countryMeta.currencyCode}) بنجاح.`,
      });
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'تعذر حفظ تعديلات الفرع.');
    } finally {
      setEditSaving(false);
    }
  };

  const handleSaveRate = async (currencyId: string, code: string, fallbackRate: string) => {
    if (!canManageBranches) return;
    const draft = (rateDrafts[currencyId] ?? fallbackRate).trim();
    setSavingCurrencyId(currencyId);
    setRateFeedback(null);
    try {
      await onSaveCurrencyRate(currencyId, draft);
      setRateDrafts((prev) => {
        const copy = { ...prev };
        delete copy[currencyId];
        return copy;
      });
      setRateFeedback({ type: 'success', message: `تم تحديث سعر صرف ${code} مقابل الريال العُماني وحفظه سحابياً.` });
    } catch (err) {
      setRateFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'تعذر حفظ سعر الصرف.',
      });
    } finally {
      setSavingCurrencyId(null);
    }
  };

  const openDeleteBranch = (branch: Branch) => {
    if (!canManageBranches) return;
    setDeletingBranch(branch);
    setDeleteError(null);
  };

  const handleConfirmDeleteBranch = async () => {
    if (!deletingBranch || !canManageBranches) return;
    setDeleteBusy(true);
    setDeleteError(null);
    setBranchFeedback(null);
    try {
      const removedName = deletingBranch.name;
      await onDeleteBranch(deletingBranch.id);
      setDeletingBranch(null);
      setBranchFeedback({ type: 'success', message: `تم حذف فرع "${removedName}" بنجاح.` });
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'تعذر حذف الفرع.');
    } finally {
      setDeleteBusy(false);
    }
  };

  const handleSync = async () => {
    setSyncingNow(true);
    setActionFeedback(null);
    try {
      await onFlushSync();
    } finally {
      setSyncingNow(false);
    }
  };

  const handleConfirmResolve = async (itemId: string) => {
    setBusyActionId(itemId);
    setActionFeedback(null);
    try {
      const res = await onResolveConflict(itemId, resolutionNote);
      if (res.resolved) {
        setResolvingId(null);
        setResolutionNote('تمت مراجعة العجز واعتماد الفاتورة');
        setActionFeedback({ type: 'success', message: 'تمت معالجة التعارض واعتماد الفاتورة بنجاح.' });
      } else {
        setActionFeedback({
          type: 'error',
          message: res.errorMessage ?? 'تعذر معالجة التعارض حالياً. تحقق من الاتصال بالخادم.',
        });
      }
    } finally {
      setBusyActionId(null);
    }
  };

  const handleResolveAll = async () => {
    setBusyActionId('all');
    setActionFeedback(null);
    try {
      const res = await onResolveAllConflicts('معالجة جماعية بعد مراجعة المخزون');
      if (res.failedCount > 0) {
        setActionFeedback({
          type: 'error',
          message: `تمت معالجة ${res.resolvedCount} تعارض، وتعذر معالجة ${res.failedCount}. ${res.errorMessage ?? ''}`.trim(),
        });
      } else if (res.resolvedCount > 0) {
        setActionFeedback({
          type: 'success',
          message: `تمت معالجة واعتماد جميع التعارضات (${res.resolvedCount}) بنجاح.`,
        });
      }
    } finally {
      setBusyActionId(null);
    }
  };

  const handleRetry = async (itemId: string) => {
    setBusyActionId(itemId);
    setActionFeedback(null);
    try {
      await onRetryQueueItem(itemId);
    } finally {
      setBusyActionId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-6 rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              {isOnline ? <Wifi className="w-4 h-4 text-emerald-600" /> : <WifiOff className="w-4 h-4 text-amber-600" />}
              <h3 className="text-sm font-bold text-slate-900">المزامنة التلقائية</h3>
            </div>
            <span className={`text-xs font-semibold ${isOnline ? 'text-emerald-700' : 'text-amber-700'}`}>
              {isOnline ? 'متصل — رفع فوري تلقائي' : 'وضع عدم الاتصال — يُرفع تلقائياً عند العودة'}
            </span>
          </div>

          <div className="grid grid-cols-1 min-[380px]:grid-cols-3 gap-2 sm:gap-3 text-center">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="text-[11px] text-slate-500">بانتظار الرفع</div>
              <div className="mt-1 text-lg font-bold font-mono-num text-amber-700">{pendingCount}</div>
              {failedCount > 0 && (
                <div className="mt-0.5 text-[10px] font-medium text-rose-700">{failedCount} جاري إعادة المحاولة</div>
              )}
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="text-[11px] text-slate-500">مؤكدة مركزياً</div>
              <div className="mt-1 text-lg font-bold font-mono-num text-emerald-700">{confirmedCount}</div>
              {resolvedConflictCount > 0 && (
                <div className="mt-0.5 text-[10px] font-medium text-slate-500">
                  منها {resolvedConflictCount} معالجة
                </div>
              )}
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="text-[11px] text-slate-500">تعارضات بانتظار المعالجة</div>
              <div className={`mt-1 text-lg font-bold font-mono-num ${conflictCount > 0 ? 'text-amber-700' : 'text-slate-900'}`}>
                {conflictCount}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => onToggleSimulatedOffline(!simulatedOffline)}
              className={`rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors cursor-pointer ${
                simulatedOffline
                  ? 'border-amber-300 bg-amber-50 text-amber-900'
                  : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
              }`}
            >
              {simulatedOffline ? 'إنهاء محاكاة الانقطاع والعودة للاتصال' : 'محاكاة انقطاع الإنترنت (اختبار Offline)'}
            </button>

            <button
              type="button"
              disabled={!isOnline || syncingNow || pendingCount === 0}
              onClick={handleSync}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncingNow ? 'animate-spin' : ''}`} />
              إعادة الرفع فوراً
            </button>

            {conflictCount > 0 && (
              <button
                type="button"
                disabled={busyActionId !== null}
                onClick={handleResolveAll}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50 cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                معالجة جميع التعارضات ({conflictCount})
              </button>
            )}

            {isAuthenticated && (
              <button
                type="button"
                disabled={!isOnline}
                onClick={onSeedToFirestore}
                className="rounded-lg border border-emerald-300 bg-emerald-50 px-3.5 py-2 text-xs font-medium text-emerald-900 hover:bg-emerald-100 disabled:opacity-50 cursor-pointer"
              >
                رفع البيانات الأساسية للقاعدة السحابية
              </button>
            )}

            {onOrganizeDatabase && (
              <button
                type="button"
                onClick={onOrganizeDatabase}
                className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 cursor-pointer"
              >
                تنظيم وفحص قاعدة البيانات
              </button>
            )}
          </div>
        </div>

        <div className="lg:col-span-6 rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
            <ShieldCheck className="w-4 h-4 text-slate-700" />
            <h3 className="text-sm font-bold text-slate-900">صلاحيات الفروع</h3>
          </div>

          <p className="text-xs text-slate-600 leading-relaxed">
            تفرض قواعد Firestore الأمنية عزل أرصدة المخزون والمبيعات والمصروفات على مستوى كل فرع. اختبر تبديل الدور والفرع للتحقق من تطبيق العزل:
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-600 mb-1">الدور الوظيفي</label>
              <select
                value={activeRole}
                onChange={(e) => onSwitchPersona(e.target.value as UserRole, activeBranchId)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
              >
                <option value="central_admin">مدير نظام (تقارير موحدة + جميع الفروع)</option>
                <option value="branch_manager">مدير فرع (معزول بالفرع)</option>
                <option value="cashier">موظف مبيعات (معزول بالفرع)</option>
                <option value="accountant">محاسب (معزول بالفرع)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">الفرع المعين</label>
              <select
                value={activeBranchId}
                onChange={(e) => onSwitchPersona(activeRole, e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
              >
                {snapshot.branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.code})
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
          <Building2 className="w-4 h-4 text-slate-700" />
          <h3 className="text-sm font-bold text-slate-900">الفروع المعتمدة والتقرير المركزي الموحد</h3>
        </div>

        {canManageBranches && (
          <form onSubmit={handleCreateBranch} className="rounded-lg border border-slate-200 bg-slate-50/60 p-4 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
              <div className="sm:col-span-3">
                <label className="block text-xs text-slate-600 mb-1">دولة الخليج العربي</label>
                <select
                  value={branchCountry}
                  onChange={(e) => handleSelectNewBranchCountry(e.target.value as GccCountryCode)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
                >
                  {GCC_COUNTRY_LIST.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.nameAr} ({c.currencyCode})
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs text-slate-600 mb-1">رمز الفرع</label>
                <input
                  type="text"
                  placeholder={branchCountry === 'OM' ? 'NZW-04' : `${branchCountry}-01`}
                  value={branchCode}
                  onChange={(e) => setBranchCode(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-mono-num"
                />
              </div>
              <div className="sm:col-span-3">
                <label className="block text-xs text-slate-600 mb-1">اسم الفرع</label>
                <input
                  type="text"
                  placeholder={branchCountry === 'SA' ? 'فرع الرياض' : branchCountry === 'AE' ? 'فرع دبي' : 'فرع نزوى'}
                  value={branchName}
                  onChange={(e) => setBranchName(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                />
              </div>
              <div className="sm:col-span-4">
                <label className="block text-xs text-slate-600 mb-1">الموقع</label>
                <input
                  type="text"
                  placeholder={getGccCountryMeta(branchCountry).defaultLocationAr}
                  value={branchLoc}
                  onChange={(e) => setBranchLoc(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
              <div className="sm:col-span-4">
                <label className="block text-xs text-slate-600 mb-1">الرقم الضريبي للفرع (اختياري)</label>
                <input
                  type="text"
                  maxLength={40}
                  placeholder={branchCountry === 'OM' ? 'OM1100294810' : `${branchCountry}...`}
                  value={branchVatNumber}
                  onChange={(e) => setBranchVatNumber(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-mono-num"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs text-slate-600 mb-1">ضريبة VAT %</label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={branchVatRate}
                  onChange={(e) => setBranchVatRate(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-mono-num"
                />
              </div>
              <div className="sm:col-span-4 text-[11px] text-slate-600 py-2">
                العملة المعتمدة للفرع:{' '}
                <strong className="text-slate-900">
                  {getGccCountryMeta(branchCountry).currencyNameAr} ({getGccCountryMeta(branchCountry).currencyCode}{' '}
                  <CurrencySymbol code={getGccCountryMeta(branchCountry).currencyCode} />)
                </strong>{' '}
                · {getGccCountryMeta(branchCountry).taxAuthorityAr}
              </div>
              <div className="sm:col-span-2">
                <button
                  type="submit"
                  className="w-full rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
                >
                  إضافة فرع
                </button>
              </div>
            </div>
          </form>
        )}

        {branchFeedback && (
          <div
            className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
              branchFeedback.type === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-rose-200 bg-rose-50 text-rose-800'
            }`}
          >
            <div className="flex items-center gap-2">
              {branchFeedback.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0" />
              )}
              <span>{branchFeedback.message}</span>
            </div>
            <button
              type="button"
              onClick={() => setBranchFeedback(null)}
              className="text-current opacity-60 hover:opacity-100 cursor-pointer"
              aria-label="إغلاق التنبيه"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="px-4 py-2.5 font-semibold">الرمز</th>
                <th className="px-4 py-2.5 font-semibold">الفرع</th>
                <th className="px-4 py-2.5 font-semibold">الدولة / العملة</th>
                <th className="px-4 py-2.5 font-semibold">الموقع</th>
                <th className="px-4 py-2.5 font-semibold">الحالة</th>
                <th className="px-4 py-2.5 font-semibold">مبيعات الفرع</th>
                <th className="px-4 py-2.5 font-semibold">مصروفات الفرع</th>
                {canManageBranches && <th className="px-4 py-2.5 font-semibold">إجراءات</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {snapshot.branches
                .filter((b) => activeRole === 'central_admin' || b.id === activeBranchId)
                .map((b) => {
                  const salesSum = sumOMR(
                    snapshot.invoices.filter((i) => i.branchId === b.id && i.docType === 'sale').map((i) => i.totalOMR),
                  );
                  const expSum = sumOMR(
                    snapshot.expenses.filter((e) => e.branchId === b.id).map((e) => e.totalOMR),
                  );
                  const bc = resolveBranchCurrency(b, snapshot.currencies);
                  return (
                    <tr key={b.id} className={!b.isActive ? 'bg-slate-50/70 opacity-80' : undefined}>
                      <td className="px-4 py-2.5 font-mono-num font-semibold text-slate-900">{b.code}</td>
                      <td className="px-4 py-2.5 font-medium text-slate-900">
                        <div>{b.name}</div>
                        {b.vatNumber && (
                          <div className="text-[10px] font-mono-num text-slate-500 mt-0.5">{b.vatNumber}</div>
                        )}
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="font-medium text-slate-900">
                          {bc.countryNameAr}
                        </div>
                        <div className="text-[10px] text-slate-500 mt-0.5 font-mono-num">
                          {bc.currencyCode} (<CurrencySymbol code={bc.currencyCode} />) · VAT {bc.defaultVatRate}%
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-slate-600">{b.location}</td>
                      <td className={`px-4 py-2.5 font-semibold ${b.isActive ? 'text-emerald-700' : 'text-slate-500'}`}>
                        {b.isActive ? 'نشط' : 'موقوف'}
                      </td>
                      <td className="px-4 py-2.5 text-emerald-700 font-semibold">
                        <MoneyValue amountOMR={salesSum} branchCurrency={bc} showOmrEquivalent />
                      </td>
                      <td className="px-4 py-2.5 text-slate-700">
                        <MoneyValue amountOMR={expSum} branchCurrency={bc} showOmrEquivalent />
                      </td>
                      {canManageBranches && (
                        <td className="px-4 py-2.5">
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditBranch(b)}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                            >
                              <Pencil className="w-3 h-3" />
                              تعديل
                            </button>
                            <button
                              type="button"
                              onClick={() => openDeleteBranch(b)}
                              className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-100 cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                              حذف
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
            </tbody>
          </table>
        </div>
      </div>

      {canManageBranches && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <Coins className="w-4 h-4 text-amber-600" />
              <h3 className="text-sm font-bold text-slate-900">
                أسعار صرف عملات دول الخليج مقابل الريال العُماني (<OmrSymbol />)
              </h3>
            </div>
            <span className="text-[11px] text-slate-500">
              يُحفظ الدفتر المحاسبي المركزي بالريال العُماني وتُحوّل تقارير وفواتير الفروع الخليجية آلياً بهذه الأسعار
            </span>
          </div>

          {rateFeedback && (
            <div
              className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
                rateFeedback.type === 'success'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-rose-200 bg-rose-50 text-rose-800'
              }`}
            >
              <span>{rateFeedback.message}</span>
              <button
                type="button"
                onClick={() => setRateFeedback(null)}
                className="text-current opacity-60 hover:opacity-100 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {GCC_COUNTRY_LIST.filter((c) => c.code !== 'OM').map((country) => {
              const cur = snapshot.currencies.find((x) => x.code.toUpperCase() === country.currencyCode);
              const curId = cur?.id ?? country.currencyId;
              const currentRate = cur?.rateToOMR ?? country.defaultRateToOMR;
              const draftVal = rateDrafts[curId] ?? currentRate;
              const isSaving = savingCurrencyId === curId;
              return (
                <div
                  key={country.code}
                  className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 flex flex-col gap-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-bold text-slate-900">
                      {country.nameAr}
                    </div>
                    <span className="text-[11px] font-mono-num font-semibold text-slate-700">
                      {country.currencyCode} (<CurrencySymbol code={country.currencyCode} />)
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-500">
                    1 {country.currencyCode} = كم <OmrSymbol /> · ضريبة افتراضية: {country.defaultVatRate}%
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      inputMode="decimal"
                      value={draftVal}
                      onChange={(e) =>
                        setRateDrafts((prev) => ({ ...prev, [curId]: e.target.value }))
                      }
                      className="flex-1 min-w-0 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-mono-num text-slate-900"
                    />
                    <button
                      type="button"
                      disabled={isSaving || draftVal === currentRate}
                      onClick={() => void handleSaveRate(curId, country.currencyCode, currentRate)}
                      className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-slate-800 disabled:opacity-40 cursor-pointer shrink-0"
                    >
                      <Save className="w-3 h-3" />
                      {isSaving ? 'حفظ...' : 'حفظ'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {editingBranch && canManageBranches && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-2 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="تعديل بيانات الفرع"
        >
          <div className="w-full max-w-lg max-h-[92dvh] flex flex-col rounded-xl border border-slate-200 bg-white shadow-xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-100 px-4 sm:px-5 py-3.5 shrink-0">
              <h4 className="text-sm font-bold text-slate-900">تعديل بيانات الفرع</h4>
              <button
                type="button"
                onClick={() => setEditingBranch(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
                aria-label="إغلاق"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveBranchEdit} className="p-4 sm:p-5 space-y-4 overflow-y-auto min-h-0 flex-1">
              {editError && (
                <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{editError}</span>
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-600 mb-1">دولة الخليج العربي</label>
                  <select
                    value={editCountry}
                    onChange={(e) => {
                      const code = e.target.value as GccCountryCode;
                      const meta = getGccCountryMeta(code);
                      setEditCountry(code);
                      setEditVatRate(meta.defaultVatRate);
                    }}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
                  >
                    {GCC_COUNTRY_LIST.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.nameAr} ({c.currencyCode})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-600 mb-1">ضريبة القيمة المضافة %</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={editVatRate}
                    onChange={(e) => setEditVatRate(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-mono-num"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-600 mb-1">رمز الفرع</label>
                  <input
                    type="text"
                    required
                    maxLength={20}
                    value={editCode}
                    onChange={(e) => setEditCode(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-600 mb-1">الرقم الضريبي</label>
                  <input
                    type="text"
                    maxLength={40}
                    value={editVatNumber}
                    onChange={(e) => setEditVatNumber(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-mono-num"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-600 mb-1">اسم الفرع (بالعربية)</label>
                  <input
                    type="text"
                    required
                    maxLength={120}
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-600 mb-1">الاسم بالإنجليزية (اختياري)</label>
                  <input
                    type="text"
                    maxLength={120}
                    value={editNameEn}
                    onChange={(e) => setEditNameEn(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs text-slate-600 mb-1">الموقع</label>
                <input
                  type="text"
                  maxLength={200}
                  value={editLocation}
                  onChange={(e) => setEditLocation(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                />
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
                العملة: <strong className="text-slate-900">{getGccCountryMeta(editCountry).currencyNameAr} ({getGccCountryMeta(editCountry).currencyCode} <CurrencySymbol code={getGccCountryMeta(editCountry).currencyCode} />)</strong> · {getGccCountryMeta(editCountry).taxAuthorityAr}
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={editIsActive}
                  onChange={(e) => setEditIsActive(e.target.checked)}
                  className="rounded border-slate-300 text-slate-900"
                />
                <span>الفرع نشط ومتاح للعمليات اليومية</span>
              </label>
              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setEditingBranch(null)}
                  className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={editSaving}
                  className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                >
                  {editSaving ? 'جاري الحفظ...' : 'حفظ التعديلات'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {deletingBranch && canManageBranches && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-2 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="تأكيد حذف الفرع"
        >
          <div className="w-full max-w-md max-h-[92dvh] flex flex-col rounded-xl border border-slate-200 bg-white shadow-xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-100 px-4 sm:px-5 py-3.5 shrink-0">
              <h4 className="text-sm font-bold text-rose-700">تأكيد حذف الفرع</h4>
              <button
                type="button"
                onClick={() => setDeletingBranch(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
                aria-label="إغلاق"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 sm:p-5 space-y-4 overflow-y-auto min-h-0 flex-1">
              <p className="text-xs text-slate-700 leading-relaxed">
                هل أنت متأكد من حذف فرع <strong className="text-slate-900">{deletingBranch.name}</strong>{' '}
                (<span className="font-mono-num">{deletingBranch.code}</span>)؟ سيتم منعه تلقائياً إذا كانت هناك فواتير أو قيود أو مخزون أو موظفون مرتبطون به.
              </p>
              {deleteError && (
                <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{deleteError}</span>
                </div>
              )}
              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setDeletingBranch(null)}
                  className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="button"
                  disabled={deleteBusy}
                  onClick={handleConfirmDeleteBranch}
                  className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
                >
                  {deleteBusy ? 'جاري الحذف...' : 'تأكيد الحذف'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <h3 className="text-sm font-bold text-slate-900">حالة المزامنة</h3>
            {onToggleAutoResolveConflicts && (
              <button
                type="button"
                onClick={() => onToggleAutoResolveConflicts(!autoResolveConflicts)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                  autoResolveConflicts
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                    : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                }`}
                title="عند التفعيل يتم رفع العمليات ومعالجة تعارضات المخزون تلقائياً دون إيقاف الطابور مع حفظ سجل التدقيق"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {autoResolveConflicts ? 'المعالجة التلقائية: مفعّلة دون توقف' : 'المعالجة التلقائية: يدوية'}
              </button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {(
              [
                { id: 'all', label: `الكل (${queue.length})` },
                { id: 'conflict', label: `تعارضات (${conflictCount})` },
                { id: 'pending', label: `معلقة / أخطاء (${pendingCount})` },
                { id: 'confirmed', label: `مؤكدة (${confirmedCount})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setQueueFilter(tab.id)}
                className={`rounded-lg border px-2.5 py-1 font-medium transition-colors cursor-pointer ${
                  queueFilter === tab.id
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {actionFeedback && (
          <div
            className={`mx-5 mt-4 flex items-center gap-2 rounded-lg border px-3 py-2 text-xs ${
              actionFeedback.type === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-rose-200 bg-rose-50 text-rose-800'
            }`}
          >
            {actionFeedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>{actionFeedback.message}</span>
          </div>
        )}

        {filteredQueue.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            {queue.length === 0
              ? 'طابور المزامنة فارغ حالياً. ستظهر جميع العمليات المنفذة متصلاً أو منقطعاً هنا بترتيب تسلسلي ومعرف فريد لمنع التكرار.'
              : 'لا توجد عمليات مطابقة للتصفية المحددة حالياً.'}
          </div>
        ) : (
          <div className="overflow-x-auto mt-2">
            <table className="w-full text-right text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">التسلسل</th>
                  <th className="px-4 py-2.5 font-semibold">معرف منع التكرار</th>
                  <th className="px-4 py-2.5 font-semibold">نوع العملية</th>
                  <th className="px-4 py-2.5 font-semibold">الفرع</th>
                  <th className="px-4 py-2.5 font-semibold">الحالة</th>
                  <th className="px-4 py-2.5 font-semibold">ملاحظات التعارض / الخطأ</th>
                  <th className="px-4 py-2.5 font-semibold">الإجراء</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredQueue.map((q) => {
                  const canRetry =
                    (q.status === 'pending' && Boolean(q.errorMessage)) ||
                    (q.status === 'conflict' && !q.confirmedAt);
                  const isConflict = q.status === 'conflict';
                  const isResolvingThis = resolvingId === q.id;
                  return (
                    <React.Fragment key={q.id}>
                      <tr>
                        <td className="px-4 py-2.5 font-mono-num font-bold">#{q.sequenceNumber}</td>
                        <td className="px-4 py-2.5 font-mono-num text-slate-600">{q.idempotencyKey}</td>
                        <td className="px-4 py-2.5 text-slate-800">{OP_TYPE_LABELS[q.opType] ?? q.opType}</td>
                        <td className="px-4 py-2.5 font-mono-num text-slate-600">{q.branchId}</td>
                        <td className="px-4 py-2.5 font-semibold">
                          {q.status === 'confirmed' ? (
                            <span className="text-emerald-700">
                              {q.resolvedAt ? 'تمت المعالجة والاعتماد' : 'مؤكدة من الخادم'}
                            </span>
                          ) : q.status === 'conflict' ? (
                            <span className="text-amber-700">
                              {q.confirmedAt ? 'تعارض بانتظار المراجعة' : 'تعارض غير مرفوع للسحابة'}
                            </span>
                          ) : q.errorMessage ? (
                            <span className="text-rose-700">
                              فشل ({q.retryCount} محاولات)
                            </span>
                          ) : (
                            <span className="text-amber-700">معلقة محلياً</span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-slate-600 max-w-xs">
                          {q.conflictResolutionNote ?? q.errorMessage ?? '—'}
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="flex flex-wrap items-center gap-2">
                            {isConflict && (
                              <button
                                type="button"
                                disabled={busyActionId !== null}
                                onClick={() => {
                                  setResolvingId(isResolvingThis ? null : q.id);
                                  setResolutionNote('تمت مراجعة العجز واعتماد الفاتورة');
                                }}
                                className="rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50 cursor-pointer"
                              >
                                {isResolvingThis ? 'إغلاق' : 'اعتماد ومعالجة'}
                              </button>
                            )}
                            {canRetry && (
                              <button
                                type="button"
                                disabled={!isOnline || busyActionId !== null}
                                onClick={() => handleRetry(q.id)}
                                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
                              >
                                <RefreshCw className={`w-3 h-3 ${busyActionId === q.id ? 'animate-spin' : ''}`} />
                                إعادة المحاولة
                              </button>
                            )}
                            {!isConflict && !canRetry && <span className="text-slate-400">—</span>}
                          </div>
                        </td>
                      </tr>
                      {isResolvingThis && (
                        <tr className="bg-amber-50/50">
                          <td colSpan={7} className="px-4 py-3">
                            <div className="flex flex-wrap items-center gap-2">
                              <input
                                type="text"
                                value={resolutionNote}
                                onChange={(e) => setResolutionNote(e.target.value)}
                                placeholder="ملاحظة معالجة التعارض (مثال: تم توريد الكمية / تسوية الجرد)"
                                className="flex-1 min-w-0 w-full sm:w-auto sm:min-w-[240px] rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs text-slate-900"
                              />
                              <button
                                type="button"
                                disabled={busyActionId !== null}
                                onClick={() => handleConfirmResolve(q.id)}
                                className="rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                              >
                                {busyActionId === q.id ? 'جارٍ الاعتماد...' : 'تأكيد المعالجة'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setResolvingId(null)}
                                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-700 hover:bg-slate-50 cursor-pointer"
                              >
                                إلغاء
                              </button>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { OmrSymbol } from '../OmrSymbol.tsx';
import {
  CreditCard,
  Download,
  FileSpreadsheet,
  Gift,
  Pencil,
  Phone,
  Receipt,
  Search,
  Upload,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  formatPhoneClean,
  getCustomerInvoices,
  getCustomerSalesSummary,
  matchesCustomerQuery,
  normalizePhoneForSearch,
} from '../../core/customerUtils.ts';
import { d, sumOMR, toOMR } from '../../core/decimal.ts';
import { findCustomerGiftCards, isGiftCardRedeemable } from '../../core/giftCardEngine.ts';
import type { CustomerReward, LoyaltyRewardConfig, Party } from '../../core/types.ts';
import {
  classifyImportRows,
  downloadCustomersTemplateExcel,
  exportCustomersToExcel,
  parseCustomersExcelFile,
  type ImportCustomerPayload,
  type ImportCustomersResult,
  type ParseCustomersExcelResult,
} from '../../lib/customersExcel.ts';
import type { ERPStateSnapshot } from '../../offline/indexedDbStore.ts';

interface CustomersViewProps {
  snapshot: ERPStateSnapshot;
  activeBranchId: string;
  canManageLoyalty?: boolean;
  canExportCustomers?: boolean;
  canImportCustomers?: boolean;
  onSaveLoyaltyConfig?: (input: {
    enabled: boolean;
    minPurchaseOMR: string;
    rewardPercent: string;
  }) => Promise<LoyaltyRewardConfig>;
  onSaveCustomer: (customer: { id?: string; name: string; phone: string; taxNumber?: string }) => Promise<Party>;
  onImportCustomers?: (
    rows: ImportCustomerPayload[],
    options: { updateExisting: boolean },
  ) => Promise<ImportCustomersResult>;
  onViewCustomerInvoices: (phoneOrName: string) => void;
  onViewCustomerGiftCards?: (phoneOrCode: string) => void;
}

export const CustomersView: React.FC<CustomersViewProps> = ({
  snapshot,
  activeBranchId,
  canManageLoyalty = false,
  canExportCustomers = false,
  canImportCustomers = false,
  onSaveLoyaltyConfig,
  onSaveCustomer,
  onImportCustomers,
  onViewCustomerInvoices,
  onViewCustomerGiftCards,
}) => {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [taxNumber, setTaxNumber] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [excelFeedback, setExcelFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [rewardsModalCustomer, setRewardsModalCustomer] = useState<Party | null>(null);

  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importFileName, setImportFileName] = useState('');
  const [importParsed, setImportParsed] = useState<ParseCustomersExcelResult | null>(null);
  const [importUpdateExisting, setImportUpdateExisting] = useState(false);
  const [importBusy, setImportBusy] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [loyaltyEnabled, setLoyaltyEnabled] = useState<boolean>(snapshot.loyaltyConfig?.enabled ?? false);
  const [minPurchaseInput, setMinPurchaseInput] = useState<string>(snapshot.loyaltyConfig?.minPurchaseOMR ?? '50.000');
  const [rewardPercentInput, setRewardPercentInput] = useState<string>(snapshot.loyaltyConfig?.rewardPercent ?? '5.000');
  const [savingLoyalty, setSavingLoyalty] = useState(false);
  const [loyaltyFeedback, setLoyaltyFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    setLoyaltyEnabled(snapshot.loyaltyConfig?.enabled ?? false);
    if (snapshot.loyaltyConfig?.minPurchaseOMR !== undefined) {
      setMinPurchaseInput(snapshot.loyaltyConfig.minPurchaseOMR);
    }
    if (snapshot.loyaltyConfig?.rewardPercent !== undefined) {
      setRewardPercentInput(snapshot.loyaltyConfig.rewardPercent);
    }
  }, [snapshot.loyaltyConfig]);

  const branchCustomers = useMemo(
    () => snapshot.parties.filter((p) => p.branchId === activeBranchId && p.partyType === 'customer'),
    [snapshot.parties, activeBranchId],
  );

  const branchInvoices = useMemo(
    () => snapshot.invoices.filter((i) => i.branchId === activeBranchId),
    [snapshot.invoices, activeBranchId],
  );

  const allRewards = useMemo(() => snapshot.customerRewards ?? [], [snapshot.customerRewards]);

  const rewardsByCustomer = useMemo(() => {
    const map = new Map<string, CustomerReward[]>();
    for (const r of allRewards) {
      const list = map.get(r.partyId) ?? [];
      list.push(r);
      map.set(r.partyId, list);
    }
    return map;
  }, [allRewards]);

  const filteredCustomers = useMemo(
    () => branchCustomers.filter((c) => matchesCustomerQuery(c, searchQuery)),
    [branchCustomers, searchQuery],
  );

  const previewExampleReward = useMemo(() => {
    try {
      const minDec = d(minPurchaseInput || '0');
      const pctDec = d(rewardPercentInput || '0');
      if (minDec.lt(0) || pctDec.lt(0) || pctDec.gt(100)) return null;
      return {
        minOMR: toOMR(minDec),
        pctOMR: toOMR(pctDec),
        rewardOMR: toOMR(minDec.times(pctDec).dividedBy(100)),
      };
    } catch {
      return null;
    }
  }, [minPurchaseInput, rewardPercentInput]);

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setPhone('');
    setTaxNumber('');
  };

  const handleStartEdit = (customer: Party) => {
    setEditingId(customer.id);
    setName(customer.name);
    setPhone(customer.phone ?? '');
    setTaxNumber(customer.taxNumber ?? '');
    setFeedback(null);
  };

  const handleSaveLoyalty = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onSaveLoyaltyConfig) return;
    setLoyaltyFeedback(null);
    setSavingLoyalty(true);
    try {
      await onSaveLoyaltyConfig({
        enabled: loyaltyEnabled,
        minPurchaseOMR: minPurchaseInput,
        rewardPercent: rewardPercentInput,
      });
      setLoyaltyFeedback({
        type: 'ok',
        text: loyaltyEnabled
          ? 'تم حفظ وتفعيل نظام مكافآت العملاء بنجاح.'
          : 'تم حفظ إعدادات المكافآت (النظام متوقف حالياً).',
      });
    } catch (err) {
      setLoyaltyFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر حفظ إعدادات المكافآت',
      });
    } finally {
      setSavingLoyalty(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    const cleanName = name.trim();
    const cleanPhone = formatPhoneClean(phone);
    const normPhone = normalizePhoneForSearch(cleanPhone);

    if (!cleanName) {
      setFeedback({ type: 'err', text: 'يرجى إدخال اسم العميل' });
      return;
    }
    if (!normPhone || normPhone.length < 6) {
      setFeedback({ type: 'err', text: 'يرجى إدخال رقم هاتف صحيح للعميل' });
      return;
    }

    const duplicate = branchCustomers.find(
      (c) => c.id !== editingId && c.phone && normalizePhoneForSearch(c.phone) === normPhone,
    );
    if (duplicate) {
      setFeedback({
        type: 'err',
        text: `رقم الهاتف ${cleanPhone} مسجل مسبقاً للعميل "${duplicate.name}" في هذا الفرع`,
      });
      return;
    }

    setSubmitting(true);
    try {
      await onSaveCustomer({
        id: editingId ?? undefined,
        name: cleanName,
        phone: cleanPhone,
        taxNumber: taxNumber.trim() || undefined,
      });
      setFeedback({
        type: 'ok',
        text: editingId
          ? `تم تحديث بيانات العميل "${cleanName}" بنجاح.`
          : `تمت إضافة العميل "${cleanName}" (${cleanPhone}) إلى قائمة العملاء بنجاح.`,
      });
      resetForm();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'تعذر حفظ بيانات العميل' });
    } finally {
      setSubmitting(false);
    }
  };

  const activeModalRewards = rewardsModalCustomer
    ? (rewardsByCustomer.get(rewardsModalCustomer.id) ?? [])
    : [];

  const activeBranchName =
    snapshot.branches.find((b) => b.id === activeBranchId)?.name ?? activeBranchId;

  const importClassification = useMemo(() => {
    if (!importParsed) return { newRows: [], existingRows: [] };
    return classifyImportRows(importParsed.validRows, branchCustomers);
  }, [importParsed, branchCustomers]);

  const handleExportExcel = () => {
    if (!canExportCustomers) return;
    setExcelFeedback(null);
    const sourceCustomers = searchQuery.trim() ? filteredCustomers : branchCustomers;
    if (sourceCustomers.length === 0) {
      setExcelFeedback({ type: 'err', text: 'لا يوجد عملاء لتصديرهم حالياً.' });
      return;
    }
    try {
      const exportRows = sourceCustomers.map((cust) => {
        const custInvoices = getCustomerInvoices(cust, branchInvoices, snapshot.parties);
        const summary = getCustomerSalesSummary(custInvoices);
        const custRewards = rewardsByCustomer.get(cust.id) ?? [];
        const availTotalOMR = sumOMR(
          custRewards.filter((r) => r.status === 'available').map((r) => r.amountOMR),
        );
        const custGiftCards = findCustomerGiftCards(snapshot.giftCards ?? [], cust);
        const activeGiftCardsBalanceOMR = sumOMR(
          custGiftCards.filter((gc) => isGiftCardRedeemable(gc)).map((gc) => gc.balanceOMR),
        );
        return {
          name: cust.name,
          phone: cust.phone ?? '',
          taxNumber: cust.taxNumber ?? '',
          salesCount: summary.salesCount,
          totalSalesOMR: summary.totalSalesOMR,
          availableRewardsOMR: availTotalOMR,
          activeGiftCardsBalanceOMR,
        };
      });
      exportCustomersToExcel(exportRows, activeBranchName);
      setExcelFeedback({
        type: 'ok',
        text: `تم تصدير ${exportRows.length} عميل إلى ملف Excel بنجاح.`,
      });
    } catch (err) {
      setExcelFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر تصدير ملف Excel.',
      });
    }
  };

  const handleOpenImportModal = () => {
    if (!canImportCustomers || !onImportCustomers) return;
    setImportError(null);
    setImportFileName('');
    setImportParsed(null);
    setImportUpdateExisting(false);
    setImportModalOpen(true);
  };

  const handleSelectImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportError(null);
    setImportParsed(null);
    setImportFileName(file.name);
    setImportBusy(true);
    try {
      const result = await parseCustomersExcelFile(file);
      setImportParsed(result);
    } catch (err) {
      setImportError(
        err instanceof Error
          ? `تعذر قراءة الملف: ${err.message}`
          : 'تعذر قراءة ملف Excel. يرجى التأكد من صيغة الملف (.xlsx أو .xls أو .csv).',
      );
    } finally {
      setImportBusy(false);
    }
  };

  const handleConfirmImport = async () => {
    if (!onImportCustomers || !importParsed || importParsed.validRows.length === 0) return;
    const rowsToProcess = importUpdateExisting
      ? importParsed.validRows
      : importClassification.newRows;
    if (rowsToProcess.length === 0) {
      setImportError('لا يوجد عملاء جدد للاستيراد. فعّل خيار تحديث الموجودين إذا رغبت بتعديل بياناتهم.');
      return;
    }
    setImportBusy(true);
    setImportError(null);
    try {
      const res = await onImportCustomers(
        importParsed.validRows.map((r) => ({
          name: r.name,
          phone: r.phone,
          taxNumber: r.taxNumber,
        })),
        { updateExisting: importUpdateExisting },
      );
      setImportModalOpen(false);
      setImportParsed(null);
      setImportFileName('');
      const parts: string[] = [];
      if (res.createdCount > 0) parts.push(`إضافة ${res.createdCount} عميل جديد`);
      if (res.updatedCount > 0) parts.push(`تحديث ${res.updatedCount} عميل`);
      if (res.skippedCount > 0) parts.push(`تخطي ${res.skippedCount} عميل موجود`);
      setExcelFeedback({
        type: 'ok',
        text: `اكتمل الاستيراد بنجاح: ${parts.join(' · ')}.`,
      });
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'تعذر استيراد العملاء.');
    } finally {
      setImportBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Loyalty Reward Settings Card */}
      <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-emerald-100 pb-3">
          <div className="flex items-center gap-2">
            <Gift className="w-4 h-4 text-emerald-700" />
            <div>
              <h2 className="text-sm font-bold text-slate-900">نظام مكافآت العملاء (خصم لمرة واحدة)</h2>
              <p className="text-xs text-slate-600 mt-0.5">
                عند شراء العميل المسجل بمبلغ يساوي أو يتجاوز الحد الأدنى، تُحتسب له مكافأة بالنسبة المحددة لاستخدامها كخصم في فاتورة واحدة قادمة.
              </p>
            </div>
          </div>
          <span
            className={`text-xs font-semibold ${
              snapshot.loyaltyConfig?.enabled ? 'text-emerald-700' : 'text-slate-500'
            }`}
          >
            {snapshot.loyaltyConfig?.enabled ? 'النظام مفعّل' : 'النظام غير مفعّل'}
          </span>
        </div>

        {canManageLoyalty && onSaveLoyaltyConfig ? (
          <form onSubmit={handleSaveLoyalty} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
              <div className="sm:col-span-3 flex items-center pb-2">
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={loyaltyEnabled}
                    onChange={(e) => setLoyaltyEnabled(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  تفعيل احتساب المكافآت
                </label>
              </div>

              <div className="sm:col-span-3">
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  الحد الأدنى لقيمة الشراء (<OmrSymbol />)
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  dir="ltr"
                  value={minPurchaseInput}
                  onChange={(e) => setMinPurchaseInput(e.target.value)}
                  placeholder="50.000"
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-mono-num text-slate-900"
                />
              </div>

              <div className="sm:col-span-3">
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  نسبة المكافأة (%)
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  dir="ltr"
                  value={rewardPercentInput}
                  onChange={(e) => setRewardPercentInput(e.target.value)}
                  placeholder="5.000"
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-mono-num text-slate-900"
                />
              </div>

              <div className="sm:col-span-3 flex justify-end">
                <button
                  type="submit"
                  disabled={savingLoyalty}
                  className="w-full rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
                >
                  {savingLoyalty ? 'جاري الحفظ...' : 'حفظ إعدادات المكافآت'}
                </button>
              </div>
            </div>

            {previewExampleReward && (
              <p className="text-[11px] text-emerald-900">
                مثال تلقائي: عند شراء عميل بقيمة{' '}
                <strong className="font-mono-num">{previewExampleReward.minOMR} <OmrSymbol /></strong> يحصل على مكافأة{' '}
                <strong className="font-mono-num">{previewExampleReward.rewardOMR} <OmrSymbol /></strong> ({previewExampleReward.pctOMR}%) قابلة للخصم لمرة واحدة فقط في فاتورة مبيعات قادمة.
              </p>
            )}

            {loyaltyFeedback && (
              <div
                className={`rounded-lg border px-3.5 py-2 text-xs font-medium ${
                  loyaltyFeedback.type === 'ok'
                    ? 'border-emerald-200 bg-white text-emerald-800'
                    : 'border-red-200 bg-red-50 text-red-800'
                }`}
              >
                {loyaltyFeedback.text}
              </div>
            )}
          </form>
        ) : (
          <div className="text-xs text-slate-700 flex flex-wrap items-center gap-x-4 gap-y-1">
            <span>
              الحد الأدنى للشراء:{' '}
              <strong className="font-mono-num">{snapshot.loyaltyConfig?.minPurchaseOMR ?? '0.000'} <OmrSymbol /></strong>
            </span>
            <span>
              نسبة المكافأة:{' '}
              <strong className="font-mono-num">{snapshot.loyaltyConfig?.rewardPercent ?? '0.000'}%</strong>
            </span>
            <span className="text-slate-500">(التعديل متاح لمدير النظام فقط)</span>
          </div>
        )}
      </div>

      {/* Add / Edit Customer Form */}
      <form onSubmit={handleSubmit} className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <UserPlus className="w-4 h-4 text-slate-700" />
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                {editingId ? 'تعديل بيانات العميل' : 'إضافة عميل جديد'}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                أضف العملاء هنا أو مباشرة أثناء البيع بكتابة اسم العميل ورقم هاتفه
              </p>
            </div>
          </div>
          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              إلغاء التعديل
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
          <div className="sm:col-span-4">
            <label className="block text-xs font-medium text-slate-600 mb-1">اسم العميل</label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="مثال: أحمد سعيد البلوشي"
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
            />
          </div>

          <div className="sm:col-span-4">
            <label className="block text-xs font-medium text-slate-600 mb-1">رقم الهاتف</label>
            <div className="relative">
              <Phone className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-2.5" />
              <input
                type="tel"
                required
                dir="ltr"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="91234567 أو +968 9123 4567"
                className="w-full rounded-lg border border-slate-200 bg-white pr-8 pl-3 py-2 text-xs font-mono-num text-slate-900"
              />
            </div>
          </div>

          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-600 mb-1">الرقم الضريبي (اختياري)</label>
            <input
              type="text"
              dir="ltr"
              value={taxNumber}
              onChange={(e) => setTaxNumber(e.target.value)}
              placeholder="OM1100..."
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-mono-num text-slate-900"
            />
          </div>

          <div className="sm:col-span-2 flex justify-end">
            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              {submitting ? 'جاري الحفظ...' : editingId ? 'حفظ التعديلات' : 'إضافة العميل'}
            </button>
          </div>
        </div>

        {feedback && (
          <div
            className={`rounded-lg border px-3.5 py-2.5 text-xs font-medium ${
              feedback.type === 'ok'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-red-200 bg-red-50 text-red-800'
            }`}
          >
            {feedback.text}
          </div>
        )}
      </form>

      {/* Customers Directory Table */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-slate-700" />
            <h3 className="text-sm font-bold text-slate-900">
              قائمة العملاء المسجلين ({branchCustomers.length})
            </h3>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 sm:flex-initial min-w-0 w-full sm:w-auto sm:min-w-[230px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-2.5" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="بحث باسم العميل أو رقم الهاتف..."
                className="w-full rounded-lg border border-slate-200 bg-slate-50 pr-8 pl-3 py-1.5 text-xs text-slate-900 focus:bg-white focus:outline-none focus:border-slate-400"
              />
            </div>

            {canExportCustomers && (
              <button
                type="button"
                onClick={handleExportExcel}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                title="تصدير قائمة العملاء إلى ملف Excel"
              >
                <Download className="w-3.5 h-3.5" />
                تصدير Excel
              </button>
            )}

            {canImportCustomers && onImportCustomers && (
              <button
                type="button"
                onClick={handleOpenImportModal}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                title="استيراد قائمة العملاء من ملف Excel"
              >
                <Upload className="w-3.5 h-3.5" />
                استيراد Excel
              </button>
            )}
          </div>
        </div>

        {excelFeedback && (
          <div
            className={`mx-5 mt-3 flex items-center justify-between gap-2 rounded-lg border px-3.5 py-2 text-xs font-medium ${
              excelFeedback.type === 'ok'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-red-200 bg-red-50 text-red-800'
            }`}
          >
            <span>{excelFeedback.text}</span>
            <button
              type="button"
              onClick={() => setExcelFeedback(null)}
              className="text-current opacity-60 hover:opacity-100 cursor-pointer"
              aria-label="إغلاق"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {filteredCustomers.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            {branchCustomers.length === 0
              ? 'لا يوجد عملاء مسجلون في هذا الفرع بعد.'
              : 'لا توجد نتائج مطابقة لبحثك.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-semibold">اسم العميل</th>
                  <th className="px-4 py-3 font-semibold">رقم الهاتف</th>
                  <th className="px-4 py-3 font-semibold">الرقم الضريبي</th>
                  <th className="px-4 py-3 font-semibold">فواتير البيع</th>
                  <th className="px-4 py-3 font-semibold">إجمالي المشتريات</th>
                  <th className="px-4 py-3 font-semibold">المكافآت المتاحة</th>
                  <th className="px-4 py-3 font-semibold">بطاقات الإهداء</th>
                  <th className="px-4 py-3 font-semibold">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredCustomers.map((cust) => {
                  const custInvoices = getCustomerInvoices(cust, branchInvoices, snapshot.parties);
                  const summary = getCustomerSalesSummary(custInvoices);
                  const custRewards = rewardsByCustomer.get(cust.id) ?? [];
                  const availRewards = custRewards.filter((r) => r.status === 'available');
                  const availTotalOMR = sumOMR(availRewards.map((r) => r.amountOMR));
                  const usedCount = custRewards.filter((r) => r.status === 'redeemed').length;
                  const custGiftCards = findCustomerGiftCards(snapshot.giftCards ?? [], cust);
                  const activeGiftCards = custGiftCards.filter((gc) => isGiftCardRedeemable(gc));
                  const giftCardsBalanceOMR = sumOMR(activeGiftCards.map((gc) => gc.balanceOMR));

                  return (
                    <tr key={cust.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 font-semibold text-slate-900">{cust.name}</td>
                      <td className="px-4 py-3 font-mono-num text-slate-700" dir="ltr">
                        {cust.phone || '—'}
                      </td>
                      <td className="px-4 py-3 font-mono-num text-slate-500">{cust.taxNumber || '—'}</td>
                      <td className="px-4 py-3 font-mono-num text-slate-800">{summary.salesCount}</td>
                      <td className="px-4 py-3 font-mono-num font-semibold text-slate-900">{summary.totalSalesOMR} <OmrSymbol /></td>
                      <td className="px-4 py-3">
                        {availRewards.length > 0 ? (
                          <button
                            type="button"
                            onClick={() => setRewardsModalCustomer(cust)}
                            className="inline-flex items-center gap-1 text-emerald-700 hover:text-emerald-900 font-semibold cursor-pointer"
                          >
                            <Gift className="w-3.5 h-3.5" />
                            <span className="font-mono-num">{availTotalOMR} <OmrSymbol /></span>
                            <span className="text-[11px] font-normal text-slate-500">({availRewards.length} متاحة)</span>
                          </button>
                        ) : usedCount > 0 ? (
                          <button
                            type="button"
                            onClick={() => setRewardsModalCustomer(cust)}
                            className="text-slate-500 hover:text-slate-800 text-[11px] underline cursor-pointer"
                          >
                            مستخدمة ({usedCount})
                          </button>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {custGiftCards.length > 0 ? (
                          <button
                            type="button"
                            onClick={() => onViewCustomerGiftCards?.(cust.phone || cust.name)}
                            className="inline-flex items-center gap-1 text-emerald-800 hover:text-emerald-950 font-semibold cursor-pointer"
                          >
                            <CreditCard className="w-3.5 h-3.5 text-amber-600" />
                            {activeGiftCards.length > 0 ? (
                              <>
                                <span className="font-mono-num">{giftCardsBalanceOMR} <OmrSymbol /></span>
                                <span className="text-[11px] font-normal text-slate-500">({activeGiftCards.length} نشطة)</span>
                              </>
                            ) : (
                              <span className="text-[11px] font-normal text-slate-500 underline">({custGiftCards.length} بطاقة)</span>
                            )}
                          </button>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-3">
                          <button
                            type="button"
                            onClick={() => handleStartEdit(cust)}
                            className="inline-flex items-center gap-1 text-slate-700 hover:text-slate-950 font-medium cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            تعديل
                          </button>
                          <button
                            type="button"
                            onClick={() => onViewCustomerInvoices(cust.phone || cust.name)}
                            className="inline-flex items-center gap-1 text-emerald-700 hover:text-emerald-900 font-medium cursor-pointer"
                          >
                            <Receipt className="w-3.5 h-3.5" />
                            الفواتير
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Customer Rewards History Modal */}
      {rewardsModalCustomer && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-2 sm:p-4"
          onClick={() => setRewardsModalCustomer(null)}
        >
          <div
            className="w-full max-w-2xl max-h-[92dvh] flex flex-col rounded-xl border border-slate-200 bg-white shadow-xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 px-4 sm:px-5 py-3.5 border-b border-slate-200 bg-slate-50 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <Gift className="w-4 h-4 text-emerald-700 shrink-0" />
                <div className="min-w-0">
                  <h4 className="text-sm font-bold text-slate-900 truncate">
                    سجل مكافآت العميل: {rewardsModalCustomer.name}
                  </h4>
                  <p className="text-[11px] text-slate-500">كل مكافأة تُستخدم لمرة واحدة فقط وتُخصم من فاتورة مبيعات قادمة</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setRewardsModalCustomer(null)}
                className="p-1.5 text-slate-500 hover:text-slate-800 shrink-0 cursor-pointer"
                aria-label="إغلاق"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 sm:p-5 flex-1 min-h-0 overflow-x-auto overflow-y-auto">
              {activeModalRewards.length === 0 ? (
                <div className="text-center text-xs text-slate-500 py-6">لا توجد مكافآت مسجلة لهذا العميل بعد.</div>
              ) : (
                <table className="w-full text-right text-xs">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="px-3 py-2 font-semibold">فاتورة الاكتساب</th>
                      <th className="px-3 py-2 font-semibold">قيمة الشراء</th>
                      <th className="px-3 py-2 font-semibold">النسبة</th>
                      <th className="px-3 py-2 font-semibold">قيمة المكافأة</th>
                      <th className="px-3 py-2 font-semibold">الحالة</th>
                      <th className="px-3 py-2 font-semibold">فاتورة الاستخدام</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {activeModalRewards.map((r) => (
                      <tr key={r.id}>
                        <td className="px-3 py-2 font-mono-num text-slate-800">{r.sourceInvoiceNumber}</td>
                        <td className="px-3 py-2 font-mono-num text-slate-600">{r.qualifyingTotalOMR} <OmrSymbol /></td>
                        <td className="px-3 py-2 font-mono-num text-slate-600">{r.rewardPercent}%</td>
                        <td className="px-3 py-2 font-mono-num font-bold text-emerald-700">{r.amountOMR} <OmrSymbol /></td>
                        <td className="px-3 py-2 font-semibold">
                          {r.status === 'available' ? (
                            <span className="text-emerald-700">متاحة (لمرة واحدة)</span>
                          ) : r.status === 'redeemed' ? (
                            <span className="text-slate-500">تم استخدامها</span>
                          ) : (
                            <span className="text-rose-600">ملغاة</span>
                          )}
                        </td>
                        <td className="px-3 py-2 font-mono-num text-slate-600">
                          {r.redeemedInvoiceNumber ?? '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Import Customers from Excel Modal */}
      {canImportCustomers && importModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-2 sm:p-4"
          onClick={() => !importBusy && setImportModalOpen(false)}
        >
          <div
            className="w-full max-w-2xl max-h-[92dvh] flex flex-col rounded-xl border border-slate-200 bg-white shadow-xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 px-4 sm:px-5 py-3.5 border-b border-slate-200 bg-slate-50 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <FileSpreadsheet className="w-4 h-4 text-emerald-700 shrink-0" />
                <div className="min-w-0">
                  <h4 className="text-sm font-bold text-slate-900 truncate">استيراد العملاء من ملف Excel</h4>
                  <p className="text-[11px] text-slate-500">
                    ارفع ملف Excel (.xlsx أو .xls أو .csv) يحتوي على عمودي «اسم العميل» و«رقم الهاتف» (و«الرقم الضريبي» اختياري)
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={importBusy}
                onClick={() => setImportModalOpen(false)}
                className="p-1.5 text-slate-500 hover:text-slate-800 shrink-0 cursor-pointer disabled:opacity-40"
                aria-label="إغلاق"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 sm:p-5 space-y-4 flex-1 min-h-0 overflow-y-auto">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-slate-300 bg-slate-50/70 p-4">
                <div className="space-y-1">
                  <div className="text-xs font-semibold text-slate-800">
                    {importFileName ? `الملف المحدد: ${importFileName}` : 'اختر ملف Excel لرفع قائمة العملاء'}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    يدعم الأعمدة العربية والإنجليزية، ويمنع تكرار رقم الهاتف تلقائياً.
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={downloadCustomersTemplateExcel}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    تحميل النموذج
                  </button>
                  <button
                    type="button"
                    disabled={importBusy}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    اختيار ملف
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    onChange={handleSelectImportFile}
                    className="hidden"
                  />
                </div>
              </div>

              {importParsed && (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 min-[380px]:grid-cols-3 gap-2 text-center text-xs">
                    <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-2.5">
                      <div className="font-mono-num text-base font-bold text-emerald-800">
                        {importClassification.newRows.length}
                      </div>
                      <div className="text-[11px] text-emerald-700">عميل جديد</div>
                    </div>
                    <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5">
                      <div className="font-mono-num text-base font-bold text-amber-800">
                        {importClassification.existingRows.length}
                      </div>
                      <div className="text-[11px] text-amber-700">موجود مسبقاً</div>
                    </div>
                    <div className="rounded-lg border border-rose-200 bg-rose-50 p-2.5">
                      <div className="font-mono-num text-base font-bold text-rose-800">
                        {importParsed.errors.length}
                      </div>
                      <div className="text-[11px] text-rose-700">صفوف بها أخطاء</div>
                    </div>
                  </div>

                  {importClassification.existingRows.length > 0 && (
                    <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={importUpdateExisting}
                        onChange={(e) => setImportUpdateExisting(e.target.checked)}
                        className="rounded border-slate-300"
                      />
                      تحديث اسم والرقم الضريبي للعملاء الموجودين مسبقاً (دون تعديل الأرصدة)
                    </label>
                  )}

                  {importParsed.validRows.length > 0 && (
                    <div className="border border-slate-200 rounded-lg overflow-hidden">
                      <div className="bg-slate-50 px-3 py-1.5 text-[11px] font-semibold text-slate-600 border-b border-slate-200">
                        معاينة الصفوف الصالحة ({Math.min(importParsed.validRows.length, 50)} من {importParsed.validRows.length})
                      </div>
                      <div className="max-h-48 overflow-x-auto overflow-y-auto">
                        <table className="w-full text-right text-xs">
                          <thead className="bg-slate-50/70 text-slate-600 border-b border-slate-100">
                            <tr>
                              <th className="px-3 py-1.5 font-medium">الصف</th>
                              <th className="px-3 py-1.5 font-medium">اسم العميل</th>
                              <th className="px-3 py-1.5 font-medium">رقم الهاتف</th>
                              <th className="px-3 py-1.5 font-medium">الرقم الضريبي</th>
                              <th className="px-3 py-1.5 font-medium">الحالة</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {importParsed.validRows.slice(0, 50).map((row) => {
                              const isExisting = importClassification.existingRows.some(
                                (er) => er.normalizedPhone === row.normalizedPhone,
                              );
                              return (
                                <tr key={`${row.rowNumber}-${row.normalizedPhone}`}>
                                  <td className="px-3 py-1.5 font-mono-num text-slate-500">{row.rowNumber}</td>
                                  <td className="px-3 py-1.5 font-medium text-slate-900">{row.name}</td>
                                  <td className="px-3 py-1.5 font-mono-num text-slate-700" dir="ltr">
                                    {row.phone}
                                  </td>
                                  <td className="px-3 py-1.5 font-mono-num text-slate-500">
                                    {row.taxNumber || '—'}
                                  </td>
                                  <td className="px-3 py-1.5">
                                    {isExisting ? (
                                      <span className="text-amber-700 font-medium">
                                        {importUpdateExisting ? 'سيُحدّث' : 'سيُتخطى'}
                                      </span>
                                    ) : (
                                      <span className="text-emerald-700 font-medium">جديد</span>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {importParsed.errors.length > 0 && (
                    <div className="rounded-lg border border-rose-200 bg-rose-50/70 p-3 space-y-1">
                      <div className="text-xs font-semibold text-rose-800">
                        ملاحظات وأخطاء في الملف ({importParsed.errors.length}):
                      </div>
                      <ul className="list-disc pr-5 text-[11px] text-rose-700 space-y-0.5 max-h-28 overflow-y-auto">
                        {importParsed.errors.slice(0, 30).map((err, i) => (
                          <li key={`${err.rowNumber}-${i}`}>
                            صف {err.rowNumber}: {err.message}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {importError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-medium text-red-800">
                  {importError}
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-slate-200 bg-slate-50">
              <button
                type="button"
                disabled={importBusy}
                onClick={() => setImportModalOpen(false)}
                className="rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={
                  importBusy ||
                  !importParsed ||
                  (importUpdateExisting
                    ? importParsed.validRows.length === 0
                    : importClassification.newRows.length === 0)
                }
                onClick={handleConfirmImport}
                className="rounded-lg bg-emerald-700 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
              >
                {importBusy
                  ? 'جاري الاستيراد...'
                  : importParsed
                    ? `استيراد (${importUpdateExisting ? importParsed.validRows.length : importClassification.newRows.length})`
                    : 'استيراد'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

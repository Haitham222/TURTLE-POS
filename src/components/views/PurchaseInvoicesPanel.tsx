import React, { useMemo, useRef, useState } from 'react';
import { OmrSymbol } from '../OmrSymbol.tsx';
import {
  CheckCircle2,
  Eye,
  FileText,
  Paperclip,
  Plus,
  Receipt,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { d, subOMR, sumOMR, toOMR, toQty } from '../../core/decimal.ts';
import { calculateLineVAT } from '../../core/vatEngine.ts';
import {
  formatFileSizeLabel,
  isSafeAttachmentSrc,
  readExpenseAttachmentFile,
  type ExpenseAttachmentPayload,
} from '../../lib/imageUtils.ts';
import type {
  Invoice,
  PaymentMethod,
  SplitPaymentBreakdown,
  TaxMode,
} from '../../core/types.ts';
import type { ERPStateSnapshot } from '../../offline/indexedDbStore.ts';
import type { SaleOrPurchaseInput } from '../../offline/syncEngine.ts';

interface PurchaseDraftLine {
  id: string;
  productId: string;
  color: string;
  size: string;
  quantity: string;
  unitCostOMR: string;
  taxRuleId: string;
}

interface PurchaseInvoicesPanelProps {
  snapshot: ERPStateSnapshot;
  activeBranchId: string;
  userId: string;
  currentEmployeeName?: string;
  canManage: boolean;
  onSubmitPurchaseInvoice: (payload: SaleOrPurchaseInput) => Promise<void>;
}

const PAYMENT_LABELS: Record<PaymentMethod, string> = {
  cash: 'نقدي',
  bank: 'بطاقة / تحويل بنكي',
  credit: 'آجل (مستحق للمورد)',
  split: 'دفع متعدد',
};

function getPurchasePaymentStatus(inv: Invoice): {
  label: string;
  className: string;
} {
  if (inv.docType === 'purchase_return') {
    return {
      label: 'مرتجع شراء',
      className: 'border-amber-200 bg-amber-50 text-amber-800',
    };
  }
  const total = d(inv.totalOMR);
  let paid = total;
  if (inv.paymentMethod === 'credit') {
    paid = d(0);
  } else if (inv.paymentMethod === 'split') {
    const creditPart = d(inv.paymentBreakdown?.creditOMR ?? '0');
    paid = total.minus(creditPart);
    if (paid.lt(0)) paid = d(0);
  }
  const due = total.minus(paid);
  if (due.lte(0)) {
    return {
      label: 'مدفوعة بالكامل',
      className: 'border-emerald-200 bg-emerald-50 text-emerald-800',
    };
  }
  if (paid.gt(0)) {
    return {
      label: 'مدفوعة جزئياً',
      className: 'border-sky-200 bg-sky-50 text-sky-800',
    };
  }
  return {
    label: 'غير مدفوعة',
    className: 'border-rose-200 bg-rose-50 text-rose-800',
  };
}

export const PurchaseInvoicesPanel: React.FC<PurchaseInvoicesPanelProps> = ({
  snapshot,
  activeBranchId,
  userId,
  currentEmployeeName,
  canManage,
  onSubmitPurchaseInvoice,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const defaultTaxRuleId = snapshot.taxRules.find((r) => r.isActive)?.id ?? 'tax-std-5';

  const [docType, setDocType] = useState<'purchase' | 'purchase_return'>('purchase');
  const [partyId, setPartyId] = useState<string>('');
  const [supplierName, setSupplierName] = useState<string>('');
  const [supplierPhone, setSupplierPhone] = useState<string>('');
  const [supplierInvoiceRef, setSupplierInvoiceRef] = useState<string>('');
  const [taxMode, setTaxMode] = useState<TaxMode>('exclusive');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [splitCash, setSplitCash] = useState<string>('0.000');
  const [splitBank, setSplitBank] = useState<string>('0.000');
  const [splitCredit, setSplitCredit] = useState<string>('0.000');
  const [treasuryId, setTreasuryId] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [attachment, setAttachment] = useState<ExpenseAttachmentPayload | null>(null);
  const [attachmentBusy, setAttachmentBusy] = useState<boolean>(false);

  const [lines, setLines] = useState<PurchaseDraftLine[]>([]);
  const [pickerProductId, setPickerProductId] = useState<string>(snapshot.products[0]?.id ?? '');
  const [pickerColor, setPickerColor] = useState<string>('');
  const [pickerSize, setPickerSize] = useState<string>('');
  const [pickerQty, setPickerQty] = useState<string>('1');
  const [pickerCost, setPickerCost] = useState<string>(snapshot.products[0]?.purchasePriceOMR ?? '');

  const [submitting, setSubmitting] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // History list filters & attachment modal
  const [listQuery, setListQuery] = useState<string>('');
  const [listFilter, setListFilter] = useState<'all' | 'purchase' | 'purchase_return' | 'with_attachment'>('all');
  const [previewInvoice, setPreviewInvoice] = useState<Invoice | null>(null);

  const suppliers = useMemo(
    () =>
      snapshot.parties
        .filter((p) => p.partyType === 'supplier')
        .sort((a, b) => {
          const aMatch = a.branchId === activeBranchId ? 0 : 1;
          const bMatch = b.branchId === activeBranchId ? 0 : 1;
          if (aMatch !== bMatch) return aMatch - bMatch;
          return a.name.localeCompare(b.name, 'ar');
        }),
    [snapshot.parties, activeBranchId],
  );

  const branchTreasuries = useMemo(
    () => snapshot.treasuries.filter((t) => t.branchId === activeBranchId),
    [snapshot.treasuries, activeBranchId],
  );

  const matchingTreasuries = useMemo(() => {
    if (paymentMethod === 'cash') {
      return branchTreasuries.filter((t) => t.treasuryType === 'cash');
    }
    if (paymentMethod === 'bank') {
      return branchTreasuries.filter((t) => t.treasuryType === 'bank');
    }
    return branchTreasuries;
  }, [branchTreasuries, paymentMethod]);

  const resolvedTreasuryId = useMemo(() => {
    if (paymentMethod === 'credit') return undefined;
    if (treasuryId && matchingTreasuries.some((t) => t.id === treasuryId)) {
      return treasuryId;
    }
    return matchingTreasuries[0]?.id ?? branchTreasuries[0]?.id;
  }, [paymentMethod, treasuryId, matchingTreasuries, branchTreasuries]);

  const selectedPickerProduct = useMemo(
    () => snapshot.products.find((p) => p.id === pickerProductId) ?? null,
    [snapshot.products, pickerProductId],
  );

  const activeTaxRules = useMemo(
    () => snapshot.taxRules.filter((r) => r.isActive),
    [snapshot.taxRules],
  );

  const linePreviews = useMemo(() => {
    return lines.map((ln) => {
      const product = snapshot.products.find((p) => p.id === ln.productId);
      const taxRule =
        snapshot.taxRules.find((r) => r.id === ln.taxRuleId) ??
        snapshot.taxRules.find((r) => r.isActive);
      let netOMR = '0.000';
      let vatOMR = '0.000';
      let totalOMR = '0.000';
      let valid = false;
      try {
        if (taxRule && d(ln.quantity || '0').gt(0) && d(ln.unitCostOMR || '0').gte(0)) {
          const calc = calculateLineVAT(ln.quantity, ln.unitCostOMR || '0', taxRule, taxMode);
          netOMR = calc.netOMR;
          vatOMR = calc.vatOMR;
          totalOMR = calc.totalOMR;
          valid = true;
        }
      } catch {
        valid = false;
      }
      return {
        ...ln,
        productName: product?.name ?? ln.productId,
        sku: product?.sku ?? '',
        netOMR,
        vatOMR,
        totalOMR,
        valid,
      };
    });
  }, [lines, snapshot.products, snapshot.taxRules, taxMode]);

  const totals = useMemo(() => {
    const net = sumOMR(linePreviews.map((l) => l.netOMR));
    const vat = sumOMR(linePreviews.map((l) => l.vatOMR));
    const total = sumOMR(linePreviews.map((l) => l.totalOMR));
    const totalQty = linePreviews.reduce((acc, l) => {
      try {
        const q = d(l.quantity || '0');
        return q.gt(0) ? acc.plus(q) : acc;
      } catch {
        return acc;
      }
    }, d(0));
    return { net, vat, total, totalQty: toQty(totalQty) };
  }, [linePreviews]);

  const branchPurchaseInvoices = useMemo(() => {
    const q = listQuery.trim().toLowerCase();
    return snapshot.invoices
      .filter((inv) => inv.branchId === activeBranchId)
      .filter((inv) => inv.docType === 'purchase' || inv.docType === 'purchase_return')
      .filter((inv) => {
        if (listFilter === 'purchase' && inv.docType !== 'purchase') return false;
        if (listFilter === 'purchase_return' && inv.docType !== 'purchase_return') return false;
        if (listFilter === 'with_attachment' && !inv.attachmentDataUrl) return false;
        if (!q) return true;
        const hay = `${inv.invoiceNumber} ${inv.supplierInvoiceRef ?? ''} ${inv.partyName ?? ''} ${inv.partyPhone ?? ''} ${inv.notes ?? ''}`.toLowerCase();
        return hay.includes(q);
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }, [snapshot.invoices, activeBranchId, listFilter, listQuery]);

  const handleSelectSupplier = (selectedId: string) => {
    setPartyId(selectedId);
    if (!selectedId) return;
    const found = suppliers.find((s) => s.id === selectedId);
    if (found) {
      setSupplierName(found.name);
      setSupplierPhone(found.phone ?? '');
    }
  };

  const handlePickerProductChange = (prodId: string) => {
    setPickerProductId(prodId);
    const prod = snapshot.products.find((p) => p.id === prodId);
    setPickerColor(prod?.colors?.[0] ?? '');
    setPickerSize(prod?.sizes?.[0] ?? '');
    setPickerCost(prod?.purchasePriceOMR ?? '');
  };

  const handleAddLine = () => {
    setFeedback(null);
    const product = snapshot.products.find((p) => p.id === pickerProductId);
    if (!product) {
      setFeedback({ type: 'err', text: 'اختر منتجاً أولاً لإضافته إلى الفاتورة.' });
      return;
    }
    let qtyVal;
    let costVal;
    try {
      qtyVal = d(pickerQty || '0');
      costVal = d(pickerCost || '0');
    } catch {
      setFeedback({ type: 'err', text: 'يرجى إدخال كمية وسعر شراء رقميين صحيحين.' });
      return;
    }
    if (qtyVal.lte(0)) {
      setFeedback({ type: 'err', text: 'يجب أن تكون الكمية أكبر من صفر.' });
      return;
    }
    if (costVal.lt(0)) {
      setFeedback({ type: 'err', text: 'سعر الشراء لا يمكن أن يكون سالباً.' });
      return;
    }

    setLines((prev) => [
      ...prev,
      {
        id: `pln-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        productId: product.id,
        color: pickerColor.trim(),
        size: pickerSize.trim(),
        quantity: toQty(qtyVal),
        unitCostOMR: toOMR(costVal),
        taxRuleId: product.taxRuleId || defaultTaxRuleId,
      },
    ]);
    setPickerQty('1');
  };

  const handleUpdateLine = (id: string, patch: Partial<PurchaseDraftLine>) => {
    setLines((prev) => prev.map((ln) => (ln.id === id ? { ...ln, ...patch } : ln)));
  };

  const handleRemoveLine = (id: string) => {
    setLines((prev) => prev.filter((ln) => ln.id !== id));
  };

  const handleAttachmentChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setFeedback(null);
    setAttachmentBusy(true);
    try {
      const payload = await readExpenseAttachmentFile(file);
      setAttachment(payload);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر قراءة الملف المرفق.',
      });
    } finally {
      setAttachmentBusy(false);
    }
  };

  const resetForm = () => {
    setSupplierInvoiceRef('');
    setNotes('');
    setAttachment(null);
    setLines([]);
    setSplitCash('0.000');
    setSplitBank('0.000');
    setSplitCredit('0.000');
    setPickerQty('1');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (!canManage) {
      setFeedback({ type: 'err', text: 'لا تملك صلاحية تسجيل فواتير المشتريات.' });
      return;
    }
    if (lines.length === 0) {
      setFeedback({ type: 'err', text: 'أضف منتجاً واحداً على الأقل قبل حفظ الفاتورة.' });
      return;
    }
    if (linePreviews.some((l) => !l.valid)) {
      setFeedback({ type: 'err', text: 'تحقق من الكميات وأسعار الشراء لجميع البنود.' });
      return;
    }

    let paymentBreakdown: SplitPaymentBreakdown | undefined;
    if (paymentMethod === 'split') {
      const c = d(splitCash || '0');
      const b = d(splitBank || '0');
      const cr = d(splitCredit || '0');
      if (c.lt(0) || b.lt(0) || cr.lt(0)) {
        setFeedback({ type: 'err', text: 'قيم الدفع المتعدد لا يمكن أن تكون سالبة.' });
        return;
      }
      const sumSplit = c.plus(b).plus(cr);
      const diff = subOMR(totals.total, toOMR(sumSplit));
      if (!d(diff).isZero()) {
        setFeedback({
          type: 'err',
          text: `مجموع الدفع المتعدد (${toOMR(sumSplit)}) لا يطابق إجمالي الفاتورة (${totals.total}).`,
        });
        return;
      }
      paymentBreakdown = {
        cashOMR: toOMR(c),
        bankOMR: toOMR(b),
        creditOMR: toOMR(cr),
      };
    }

    const baseCurrency =
      snapshot.currencies.find((c) => c.isBase)?.code ??
      snapshot.currencies[0]?.code ??
      'OMR';

    const matchedSupplier = partyId ? suppliers.find((s) => s.id === partyId) : undefined;
    const resolvedName = (matchedSupplier?.name ?? supplierName).trim() || undefined;
    const resolvedPhone = (matchedSupplier?.phone ?? supplierPhone).trim() || undefined;

    const payload: SaleOrPurchaseInput = {
      idempotencyKey: `${docType}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      branchId: activeBranchId,
      docType,
      partyId: matchedSupplier?.id,
      partyName: resolvedName,
      partyPhone: resolvedPhone,
      currencyCode: baseCurrency,
      taxMode,
      paymentMethod,
      paymentBreakdown,
      treasuryId: resolvedTreasuryId,
      supplierInvoiceRef: supplierInvoiceRef.trim() || undefined,
      attachmentName: attachment?.attachmentName,
      attachmentMimeType: attachment?.attachmentMimeType,
      attachmentSizeBytes: attachment?.attachmentSizeBytes,
      attachmentDataUrl: attachment?.attachmentDataUrl,
      notes: notes.trim() || undefined,
      items: lines.map((ln) => ({
        productId: ln.productId,
        color: ln.color || undefined,
        size: ln.size || undefined,
        quantity: toQty(ln.quantity),
        unitPriceForeignOrOMR: toOMR(ln.unitCostOMR || '0'),
        taxRuleId: ln.taxRuleId,
      })),
      userId,
      performedByName: currentEmployeeName || undefined,
      timestamp: new Date().toISOString(),
    };

    setSubmitting(true);
    try {
      await onSubmitPurchaseInvoice(payload);
      setFeedback({
        type: 'ok',
        text:
          docType === 'purchase'
            ? 'تم تسجيل فاتورة الشراء وإضافة طبقات التكلفة وتحديث تقارير المشتريات والموردين بنجاح.'
            : 'تم تسجيل مرتجع المشتريات وتحديث المخزون وحساب المورد بنجاح.',
      });
      resetForm();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر حفظ فاتورة الشراء.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Create Purchase Invoice / Return Form */}
      <form
        onSubmit={handleSubmit}
        className="rounded-xl border border-slate-200 bg-white p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <Receipt className="w-4 h-4 text-slate-800" />
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                {docType === 'purchase' ? 'تسجيل فاتورة شراء جديدة' : 'تسجيل مرتجع مشتريات'}
              </h3>
              <p className="text-[11px] text-slate-500">
                تغذّي تلقائياً جميع تقارير المخزن والموردين والضريبة والمالية، مع إمكانية إرفاق صورة أو ملف PDF للفاتورة.
              </p>
            </div>
          </div>
          <div className="inline-flex rounded-lg bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => setDocType('purchase')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                docType === 'purchase'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              فاتورة شراء
            </button>
            <button
              type="button"
              onClick={() => setDocType('purchase_return')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                docType === 'purchase_return'
                  ? 'bg-white text-amber-800 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              مرتجع مشتريات
            </button>
          </div>
        </div>

        {/* Supplier & Reference Row */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block text-xs text-slate-600 mb-1">المورد المسجل</label>
            <select
              disabled={!canManage}
              value={partyId}
              onChange={(e) => handleSelectSupplier(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 disabled:bg-slate-50"
            >
              <option value="">— إدخال يدوي / مورد عام —</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                  {s.phone ? ` (${s.phone})` : ''}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">اسم المورد</label>
            <input
              type="text"
              disabled={!canManage || !!partyId}
              placeholder="مثال: شركة التوريد الحديثة"
              value={supplierName}
              onChange={(e) => setSupplierName(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 disabled:bg-slate-50"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">هاتف المورد (اختياري)</label>
            <input
              type="text"
              disabled={!canManage || !!partyId}
              placeholder="9xxxxxxx"
              value={supplierPhone}
              onChange={(e) => setSupplierPhone(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-mono-num text-slate-900 disabled:bg-slate-50"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">رقم فاتورة المورد (مرجع)</label>
            <input
              type="text"
              disabled={!canManage}
              placeholder="مثال: SUP-2027-042"
              value={supplierInvoiceRef}
              onChange={(e) => setSupplierInvoiceRef(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-mono-num text-slate-900 disabled:bg-slate-50"
            />
          </div>
        </div>

        {/* Add Product Line Builder */}
        <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 items-end">
            <div className="lg:col-span-2">
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">المنتج</label>
              <select
                disabled={!canManage}
                value={pickerProductId}
                onChange={(e) => handlePickerProductChange(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-900"
              >
                {snapshot.products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.sku} — {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-600 mb-1">اللون</label>
              <input
                type="text"
                list="purchase-picker-colors"
                disabled={!canManage}
                placeholder="اختياري"
                value={pickerColor}
                onChange={(e) => setPickerColor(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-900"
              />
              <datalist id="purchase-picker-colors">
                {(selectedPickerProduct?.colors ?? []).map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="block text-[11px] text-slate-600 mb-1">المقاس</label>
              <input
                type="text"
                list="purchase-picker-sizes"
                disabled={!canManage}
                placeholder="اختياري"
                value={pickerSize}
                onChange={(e) => setPickerSize(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-mono-num text-slate-900"
              />
              <datalist id="purchase-picker-sizes">
                {(selectedPickerProduct?.sizes ?? []).map((s) => (
                  <option key={s} value={s} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="block text-[11px] text-slate-600 mb-1">الكمية</label>
              <input
                type="number"
                step="0.001"
                min="0.001"
                disabled={!canManage}
                value={pickerQty}
                onChange={(e) => setPickerQty(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-mono-num text-slate-900"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-600 mb-1">سعر شراء الوحدة</label>
              <input
                type="number"
                step="0.001"
                min="0"
                disabled={!canManage}
                placeholder="0.000"
                value={pickerCost}
                onChange={(e) => setPickerCost(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-mono-num text-slate-900"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-slate-500">
              {selectedPickerProduct?.purchasePriceOMR
                ? `سعر الشراء الافتراضي للصنف: ${selectedPickerProduct.purchasePriceOMR} ⃄`
                : 'يمكنك تحديد سعر شراء الوحدة يدوياً أو ضبطه في بطاقة المنتج.'}
            </span>
            <button
              type="button"
              disabled={!canManage || !pickerProductId}
              onClick={handleAddLine}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              إضافة بند للفاتورة
            </button>
          </div>
        </div>

        {/* Lines Table */}
        {linePreviews.length > 0 && (
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="py-2 px-3 text-right font-semibold">المنتج</th>
                  <th className="py-2 px-2 text-right font-semibold">اللون / المقاس</th>
                  <th className="py-2 px-2 text-center font-semibold">الكمية</th>
                  <th className="py-2 px-2 text-center font-semibold">سعر الوحدة</th>
                  <th className="py-2 px-2 text-center font-semibold">الضريبة</th>
                  <th className="py-2 px-2 text-left font-semibold">الصافي</th>
                  <th className="py-2 px-2 text-left font-semibold">قيمة الضريبة</th>
                  <th className="py-2 px-3 text-left font-semibold">الإجمالي</th>
                  <th className="py-2 px-2 text-center font-semibold">حذف</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {linePreviews.map((ln) => (
                  <tr key={ln.id} className="hover:bg-slate-50/60">
                    <td className="py-2 px-3">
                      <div className="font-medium text-slate-900">{ln.productName}</div>
                      {ln.sku && <div className="text-[10px] font-mono-num text-slate-500">{ln.sku}</div>}
                    </td>
                    <td className="py-2 px-2 text-slate-600">
                      {[ln.color, ln.size ? `مقاس ${ln.size}` : ''].filter(Boolean).join(' / ') || '—'}
                    </td>
                    <td className="py-2 px-2 text-center">
                      <input
                        type="number"
                        step="0.001"
                        min="0.001"
                        value={ln.quantity}
                        onChange={(e) => handleUpdateLine(ln.id, { quantity: e.target.value })}
                        className="w-20 rounded border border-slate-200 px-2 py-1 text-center font-mono-num text-xs"
                      />
                    </td>
                    <td className="py-2 px-2 text-center">
                      <input
                        type="number"
                        step="0.001"
                        min="0"
                        value={ln.unitCostOMR}
                        onChange={(e) => handleUpdateLine(ln.id, { unitCostOMR: e.target.value })}
                        className="w-24 rounded border border-slate-200 px-2 py-1 text-center font-mono-num text-xs"
                      />
                    </td>
                    <td className="py-2 px-2 text-center">
                      <select
                        value={ln.taxRuleId}
                        onChange={(e) => handleUpdateLine(ln.id, { taxRuleId: e.target.value })}
                        className="rounded border border-slate-200 px-1.5 py-1 text-[11px] bg-white"
                      >
                        {activeTaxRules.map((tr) => (
                          <option key={tr.id} value={tr.id}>
                            {tr.name} ({tr.ratePercent}%)
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="py-2 px-2 text-left font-mono-num text-slate-700">{ln.netOMR}</td>
                    <td className="py-2 px-2 text-left font-mono-num text-slate-700">{ln.vatOMR}</td>
                    <td className="py-2 px-3 text-left font-mono-num font-semibold text-slate-900">{ln.totalOMR}</td>
                    <td className="py-2 px-2 text-center">
                      <button
                        type="button"
                        onClick={() => handleRemoveLine(ln.id)}
                        className="text-rose-500 hover:text-rose-700 cursor-pointer"
                        title="حذف البند"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Tax Mode, Payment Method, Treasury */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
          <div>
            <label className="block text-xs text-slate-600 mb-1">نمط الضريبة</label>
            <select
              disabled={!canManage}
              value={taxMode}
              onChange={(e) => setTaxMode(e.target.value as TaxMode)}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
            >
              <option value="exclusive">غير شامل الضريبة (تُضاف)</option>
              <option value="inclusive">شامل الضريبة</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">طريقة السداد للمورد</label>
            <select
              disabled={!canManage}
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
            >
              <option value="cash">{PAYMENT_LABELS.cash}</option>
              <option value="bank">{PAYMENT_LABELS.bank}</option>
              <option value="credit">{PAYMENT_LABELS.credit}</option>
              <option value="split">{PAYMENT_LABELS.split}</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">الخزينة / الحساب البنكي</label>
            <select
              disabled={!canManage || paymentMethod === 'credit'}
              value={resolvedTreasuryId ?? ''}
              onChange={(e) => setTreasuryId(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 disabled:bg-slate-50"
            >
              {paymentMethod === 'credit' ? (
                <option value="">— آجل (لا يُسحب من خزينة) —</option>
              ) : matchingTreasuries.length === 0 ? (
                <option value="">لا توجد خزينة مطابقة</option>
              ) : (
                matchingTreasuries.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))
              )}
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">إرفاق فاتورة المورد (صورة / PDF)</label>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*,.pdf,application/pdf"
              onChange={handleAttachmentChange}
              className="hidden"
            />
            {attachment ? (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs text-emerald-800">
                <span className="truncate flex items-center gap-1.5">
                  <Paperclip className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{attachment.attachmentName}</span>
                  <span className="text-[10px] opacity-80 shrink-0">
                    ({formatFileSizeLabel(attachment.attachmentSizeBytes)})
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => setAttachment(null)}
                  className="text-emerald-700 hover:text-rose-700 cursor-pointer shrink-0"
                  title="إزالة المرفق"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={!canManage || attachmentBusy}
                onClick={() => fileInputRef.current?.click()}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                {attachmentBusy ? 'جارٍ المعالجة...' : 'رفع صورة أو PDF للفاتورة'}
              </button>
            )}
          </div>
        </div>

        {/* Split Payment Inputs */}
        {paymentMethod === 'split' && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
            <div>
              <label className="block text-[11px] text-slate-600 mb-1">مدفوع نقداً</label>
              <input
                type="number"
                step="0.001"
                min="0"
                value={splitCash}
                onChange={(e) => setSplitCash(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-mono-num"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-600 mb-1">مدفوع بنك / تحويل</label>
              <input
                type="number"
                step="0.001"
                min="0"
                value={splitBank}
                onChange={(e) => setSplitBank(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-mono-num"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-600 mb-1">متبقٍ مستحق للمورد (آجل)</label>
              <input
                type="number"
                step="0.001"
                min="0"
                value={splitCredit}
                onChange={(e) => setSplitCredit(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-mono-num"
              />
            </div>
          </div>
        )}

        <div>
          <label className="block text-xs text-slate-600 mb-1">ملاحظات (اختياري)</label>
          <input
            type="text"
            disabled={!canManage}
            placeholder="تفاصيل الشحنة، تاريخ الاستحقاق، رقم الطلب..."
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 disabled:bg-slate-50"
          />
        </div>

        {feedback && (
          <div
            className={`rounded-lg border px-3.5 py-2.5 text-xs font-medium ${
              feedback.type === 'ok'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-rose-200 bg-rose-50 text-rose-800'
            }`}
          >
            {feedback.text}
          </div>
        )}

        {/* Totals & Submit Bar */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-100 pt-3">
          <div className="flex flex-wrap items-center gap-4 text-xs">
            <div>
              <span className="text-slate-500">عدد البنود / الكمية: </span>
              <span className="font-mono-num font-semibold text-slate-900">
                {linePreviews.length} / {totals.totalQty}
              </span>
            </div>
            <div>
              <span className="text-slate-500">الصافي: </span>
              <span className="font-mono-num font-semibold text-slate-900 inline-flex items-center gap-1">
                {totals.net} <OmrSymbol className="w-3 h-3" />
              </span>
            </div>
            <div>
              <span className="text-slate-500">الضريبة: </span>
              <span className="font-mono-num font-semibold text-slate-900 inline-flex items-center gap-1">
                {totals.vat} <OmrSymbol className="w-3 h-3" />
              </span>
            </div>
            <div className="text-sm">
              <span className="text-slate-600 font-medium">الإجمالي: </span>
              <span className="font-mono-num font-bold text-slate-900 inline-flex items-center gap-1">
                {totals.total} <OmrSymbol className="w-3.5 h-3.5" />
              </span>
            </div>
          </div>

          <button
            type="submit"
            disabled={!canManage || submitting || linePreviews.length === 0}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-5 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <CheckCircle2 className="w-4 h-4" />
            {submitting
              ? 'جارٍ الحفظ...'
              : docType === 'purchase'
              ? 'اعتماد وحفظ فاتورة الشراء'
              : 'اعتماد وحفظ مرتجع المشتريات'}
          </button>
        </div>
      </form>

      {/* Recorded Purchase Invoices List */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <FileText className="w-4 h-4 text-slate-700" />
            <h4 className="text-sm font-bold text-slate-900">
              سجل فواتير ومرتجعات المشتريات ({branchPurchaseInvoices.length})
            </h4>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="بحث برقم الفاتورة، المرجع، المورد..."
                value={listQuery}
                onChange={(e) => setListQuery(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white pr-8 pl-3 py-1.5 text-xs text-slate-900 w-56"
              />
            </div>
            <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-[11px]">
              {[
                { id: 'all' as const, label: 'الكل' },
                { id: 'purchase' as const, label: 'شراء' },
                { id: 'purchase_return' as const, label: 'مرتجع' },
                { id: 'with_attachment' as const, label: 'بمرفق' },
              ].map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setListFilter(f.id)}
                  className={`px-2.5 py-1 rounded-md font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                    listFilter === f.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {branchPurchaseInvoices.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-200 py-8 text-center text-xs text-slate-500">
            لا توجد فواتير مشتريات مسجلة مطابقة للبحث في هذا الفرع بعد.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-3 text-right font-semibold">رقم الفاتورة</th>
                  <th className="py-2.5 px-2 text-right font-semibold">مرجع المورد</th>
                  <th className="py-2.5 px-2 text-right font-semibold">التاريخ</th>
                  <th className="py-2.5 px-2 text-right font-semibold">المورد</th>
                  <th className="py-2.5 px-2 text-center font-semibold">النوع</th>
                  <th className="py-2.5 px-2 text-center font-semibold">طريقة السداد</th>
                  <th className="py-2.5 px-2 text-center font-semibold">الحالة</th>
                  <th className="py-2.5 px-3 text-left font-semibold">الإجمالي</th>
                  <th className="py-2.5 px-2 text-center font-semibold">المرفق</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {branchPurchaseInvoices.map((inv) => {
                  const status = getPurchasePaymentStatus(inv);
                  const hasSafeAttachment = isSafeAttachmentSrc(inv.attachmentDataUrl);
                  return (
                    <tr key={inv.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3 font-mono-num font-semibold text-slate-900">
                        {inv.invoiceNumber}
                      </td>
                      <td className="py-2.5 px-2 font-mono-num text-slate-600">
                        {inv.supplierInvoiceRef || '—'}
                      </td>
                      <td className="py-2.5 px-2 font-mono-num text-slate-600">
                        {inv.createdAt.slice(0, 16).replace('T', ' ')}
                      </td>
                      <td className="py-2.5 px-2 text-slate-800">
                        <div>{inv.partyName || 'مورد عام'}</div>
                        {inv.partyPhone && (
                          <div className="text-[10px] font-mono-num text-slate-500">{inv.partyPhone}</div>
                        )}
                      </td>
                      <td className="py-2.5 px-2 text-center text-slate-700">
                        {inv.docType === 'purchase_return' ? 'مرتجع شراء' : 'فاتورة شراء'}
                      </td>
                      <td className="py-2.5 px-2 text-center text-slate-700">
                        {PAYMENT_LABELS[inv.paymentMethod] ?? inv.paymentMethod}
                      </td>
                      <td className="py-2.5 px-2 text-center">
                        <span
                          className={`inline-block rounded border px-2 py-0.5 text-[10px] font-semibold whitespace-nowrap ${status.className}`}
                        >
                          {status.label}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-left font-mono-num font-semibold text-slate-900">
                        <span className="inline-flex items-center gap-1">
                          {inv.totalOMR} <OmrSymbol className="w-3 h-3" />
                        </span>
                      </td>
                      <td className="py-2.5 px-2 text-center">
                        {hasSafeAttachment ? (
                          <button
                            type="button"
                            onClick={() => setPreviewInvoice(inv)}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap cursor-pointer"
                          >
                            <Eye className="w-3 h-3" />
                            معاينة
                          </button>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Safe Attachment Preview Modal */}
      {previewInvoice && isSafeAttachmentSrc(previewInvoice.attachmentDataUrl) && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-2 sm:p-4"
          onClick={() => setPreviewInvoice(null)}
        >
          <div
            className="w-full max-w-3xl rounded-xl bg-white shadow-xl overflow-hidden flex flex-col max-h-[92dvh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-3.5 sm:px-4 py-3 shrink-0">
              <div className="min-w-0">
                <h5 className="text-sm font-bold text-slate-900 truncate">
                  مرفق فاتورة {previewInvoice.invoiceNumber}
                </h5>
                <p className="text-[11px] text-slate-500">
                  {previewInvoice.attachmentName || 'مستند مرفق'}{' '}
                  {previewInvoice.attachmentSizeBytes
                    ? `(${formatFileSizeLabel(previewInvoice.attachmentSizeBytes)})`
                    : ''}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={previewInvoice.attachmentDataUrl}
                  download={previewInvoice.attachmentName || `${previewInvoice.invoiceNumber}.file`}
                  className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  تنزيل الملف
                </a>
                <button
                  type="button"
                  onClick={() => setPreviewInvoice(null)}
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="p-4 bg-slate-100 overflow-auto flex-1 flex items-center justify-center">
              {previewInvoice.attachmentMimeType === 'application/pdf' ||
              previewInvoice.attachmentDataUrl?.startsWith('data:application/pdf') ? (
                <iframe
                  title={previewInvoice.attachmentName || 'مرفق PDF'}
                  src={previewInvoice.attachmentDataUrl}
                  className="w-full h-[70vh] rounded border border-slate-300 bg-white"
                />
              ) : (
                <img
                  src={previewInvoice.attachmentDataUrl}
                  alt={previewInvoice.attachmentName || 'صورة فاتورة المورد'}
                  className="max-h-[70vh] max-w-full rounded border border-slate-200 object-contain bg-white"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

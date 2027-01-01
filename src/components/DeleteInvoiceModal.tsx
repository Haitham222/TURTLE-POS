import React, { useEffect, useMemo, useState } from 'react';
import { OmrSymbol } from './OmrSymbol.tsx';
import { AlertTriangle, Trash2, X } from 'lucide-react';
import { d, toQty } from '../core/decimal.ts';
import type { InventoryLayer, Invoice } from '../core/types.ts';

interface DeleteInvoiceModalProps {
  invoice: Invoice | null;
  inventoryLayers: InventoryLayer[];
  onConfirm: (options: {
    invoiceId: string;
    applyFinancialImpact: boolean;
    applyInventoryImpact: boolean;
    reason: string;
  }) => Promise<void>;
  onClose: () => void;
}

const DOC_TYPE_LABELS: Record<Invoice['docType'], string> = {
  sale: 'فاتورة بيع',
  purchase: 'فاتورة مشتريات',
  sale_return: 'مرتجع مبيعات',
  purchase_return: 'مرتجع مشتريات',
};

const PAYMENT_LABELS: Record<Invoice['paymentMethod'], string> = {
  cash: 'نقداً (الخزينة)',
  bank: 'تحويل / بطاقة (البنك)',
  credit: 'سابق',
  split: 'دفع متعدد',
};

export const DeleteInvoiceModal: React.FC<DeleteInvoiceModalProps> = ({
  invoice,
  inventoryLayers,
  onConfirm,
  onClose,
}) => {
  const [applyFinancialImpact, setApplyFinancialImpact] = useState(true);
  const [applyInventoryImpact, setApplyInventoryImpact] = useState(true);
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (invoice) {
      setApplyFinancialImpact(true);
      setApplyInventoryImpact(true);
      setReason('');
      setError(null);
      setSubmitting(false);
    }
  }, [invoice]);

  const inventoryInfo = useMemo(() => {
    if (!invoice) return { totalQty: '0.000', isRestore: true, hasConsumedLayers: false };
    const totalQty = toQty(invoice.lines.reduce((acc, l) => acc.plus(d(l.quantity)), d(0)));
    const isRestore = invoice.docType === 'sale' || invoice.docType === 'purchase_return';
    const hasConsumedLayers = isRestore
      ? false
      : inventoryLayers
          .filter((l) => l.sourceDocId === invoice.id || l.sourceDocId.startsWith(`${invoice.id}-`))
          .some((l) => d(l.remainingQty).lt(d(l.initialQty)));
    return { totalQty, isRestore, hasConsumedLayers };
  }, [invoice, inventoryLayers]);

  if (!invoice) return null;

  const financialTitle =
    invoice.docType === 'purchase'
      ? 'احتساب الأثر المالي وحذف قيمة الفاتورة من المشتريات'
      : invoice.docType === 'sale'
      ? 'احتساب الأثر المالي وحذف قيمة الفاتورة من المبيعات'
      : invoice.docType === 'sale_return'
      ? 'احتساب الأثر المالي وعكس قيمة مرتجع المبيعات'
      : 'احتساب الأثر المالي وعكس قيمة مرتجع المشتريات';

  const inventoryTitle =
    invoice.docType === 'sale'
      ? 'إعادة الكميات المباعة إلى المخزون (إضافة للمخزون)'
      : invoice.docType === 'purchase_return'
      ? 'إعادة الكميات المرتجعة إلى المخزون (إضافة للمخزون)'
      : 'خصم الكميات المضافة من المخزون (إزالة دفعات FIFO الخاصة بالفاتورة)';

  const handleConfirm = async () => {
    setError(null);
    setSubmitting(true);
    try {
      await onConfirm({
        invoiceId: invoice.id,
        applyFinancialImpact,
        applyInventoryImpact,
        reason: reason.trim(),
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حذف الفاتورة');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-2 sm:p-4"
    >
      <div className="w-full max-w-lg max-h-[92dvh] flex flex-col rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 sm:px-5 py-3.5 bg-rose-50/70 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-rose-100 text-rose-700 flex items-center justify-center shrink-0">
              <Trash2 className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-slate-900 truncate">
                حذف {DOC_TYPE_LABELS[invoice.docType]} — {invoice.invoiceNumber}
              </h3>
              <p className="text-[11px] text-slate-600">
                متاح لمدير النظام فقط · حدد الآثار المطلوب تطبيقها عند الحذف
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-white hover:text-slate-700 shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-4 overflow-y-auto min-h-0 flex-1">
          {/* Summary */}
          <div className="grid grid-cols-1 min-[380px]:grid-cols-3 gap-2 sm:gap-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3 text-center text-xs">
            <div>
              <div className="text-[10px] text-slate-500">الصافي قبل الضريبة</div>
              <div className="mt-0.5 font-mono-num font-bold text-slate-900">{invoice.subtotalOMR} <OmrSymbol /></div>
            </div>
            <div>
              <div className="text-[10px] text-slate-500">الضريبة (VAT)</div>
              <div className="mt-0.5 font-mono-num font-bold text-slate-900">{invoice.vatAmountOMR} <OmrSymbol /></div>
            </div>
            <div>
              <div className="text-[10px] text-slate-500">الإجمالي</div>
              <div className="mt-0.5 font-mono-num font-bold text-rose-700">{invoice.totalOMR} <OmrSymbol /></div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 px-1">
            <span>طريقة الدفع: <strong className="text-slate-800">{PAYMENT_LABELS[invoice.paymentMethod]}</strong></span>
            <span>عدد البنود: <strong className="font-mono-num text-slate-800">{invoice.lines.length}</strong> ({inventoryInfo.totalQty} قطعة)</span>
          </div>

          {/* Selectable Options */}
          <div className="space-y-2.5">
            <label className="flex items-start gap-3 rounded-xl border border-slate-200 p-3 cursor-pointer hover:bg-slate-50 transition-colors">
              <input
                type="checkbox"
                checked={applyFinancialImpact}
                onChange={(e) => setApplyFinancialImpact(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-rose-700 accent-rose-700"
              />
              <div className="space-y-0.5">
                <div className="text-xs font-bold text-slate-900">{financialTitle}</div>
                <div className="text-[11px] text-slate-500 leading-relaxed">
                  يُنشئ قيداً عكسياً موثقاً لإلغاء أثر الفاتورة ({invoice.totalOMR} <OmrSymbol />) من تقارير{' '}
                  {invoice.docType === 'purchase' || invoice.docType === 'purchase_return' ? 'المشتريات' : 'المبيعات'}{' '}
                  والضريبة ويُحدّث أرصدة الخزينة/العميل/المورد والوردية المفتوحة تلقائياً.
                </div>
              </div>
            </label>

            <label className="flex items-start gap-3 rounded-xl border border-slate-200 p-3 cursor-pointer hover:bg-slate-50 transition-colors">
              <input
                type="checkbox"
                checked={applyInventoryImpact}
                onChange={(e) => setApplyInventoryImpact(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-rose-700 accent-rose-700"
              />
              <div className="space-y-0.5">
                <div className="text-xs font-bold text-slate-900">{inventoryTitle}</div>
                <div className="text-[11px] text-slate-500 leading-relaxed">
                  {inventoryInfo.isRestore
                    ? `سيتم إضافة/استعادة كمية ${inventoryInfo.totalQty} إلى رصيد الفرع بنفس تكلفة طبقات FIFO الأصلية.`
                    : `سيتم خصم/إزالة كمية ${inventoryInfo.totalQty} التي أُضيفت عند تسجيل هذه الفاتورة.`}
                </div>
              </div>
            </label>
          </div>

          {applyInventoryImpact && inventoryInfo.hasConsumedLayers && (
            <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-[11px] text-amber-900">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                تنبيه: تم بيع أو استهلاك جزء من المخزون المرتبط بهذه الفاتورة مسبقاً. يرجى إلغاء خيار تعديل المخزون أو مراجعة المبيعات المرتبطة أولاً قبل الحذف.
              </span>
            </div>
          )}

          {!applyFinancialImpact && !applyInventoryImpact && (
            <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50/70 p-2.5 text-[11px] text-amber-900">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                سيُحذف سجل الفاتورة فقط دون تغيير أرصدة الخزائن أو القيود المحاسبية أو كميات المخزون.
              </span>
            </div>
          )}

          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">
              سبب الحذف (اختياري — يُحفظ في القيد العكسي)
            </label>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="مثال: تكرار تسجيل الفاتورة أو خطأ في الإدخال"
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-slate-400 focus:outline-none"
            />
          </div>

          {error && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={handleConfirm}
              className="inline-flex items-center gap-1.5 rounded-lg bg-rose-700 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-800 disabled:opacity-50 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              {submitting ? 'جارٍ الحذف...' : 'تأكيد حذف الفاتورة'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

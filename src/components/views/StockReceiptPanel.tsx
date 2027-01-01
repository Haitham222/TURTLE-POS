import React, { useMemo, useRef, useState } from 'react';
import { OmrSymbol, OmrText } from '../OmrSymbol.tsx';
import {
  Barcode,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  FilePlus2,
  FileSpreadsheet,
  Minus,
  PackageCheck,
  Plus,
  Printer,
  Save,
  Trash2,
} from 'lucide-react';
import { d, mulOMR, sumOMR, toOMR, toQty } from '../../core/decimal.ts';
import { getBranchProductStock } from '../../core/fifoEngine.ts';
import { findProductOrVariantByCode, getVariantBarcode } from '../../core/productCodes.ts';
import {
  buildStockReceiptVoucherReport,
  buildStockReceiptsLogReport,
} from '../../core/reportsEngine.ts';
import {
  exportReportToExcel,
  printOrganizedPdfReport,
  type ReportExportMeta,
} from '../../lib/reportExporter.ts';
import type { Product, StockReceiptLine, StockReceiptVoucher } from '../../core/types.ts';
import type { ERPStateSnapshot } from '../../offline/indexedDbStore.ts';
import type { StockReceiptInput } from '../../offline/syncEngine.ts';

interface DraftLineState {
  id: string;
  productId: string;
  scannedBarcode?: string;
  color: string;
  size: string;
  quantity: string;
  unitCostOMR: string;
}

interface StockReceiptPanelProps {
  snapshot: ERPStateSnapshot;
  activeBranchId: string;
  userId: string;
  canManage: boolean;
  onSaveDraft: (voucher: StockReceiptVoucher) => Promise<void>;
  onDeleteDraft: (voucherId: string) => Promise<void>;
  onDeliverVoucher: (payload: StockReceiptInput) => Promise<void>;
}

function nextVoucherNumber(existing: StockReceiptVoucher[]): string {
  let maxNum = 1000;
  for (const v of existing) {
    const m = v.voucherNumber.match(/(\d+)$/);
    if (m) {
      const parsed = Number(m[1]);
      if (Number.isFinite(parsed) && parsed > maxNum) {
        maxNum = parsed;
      }
    }
  }
  return `RCV-${maxNum + 1}`;
}

export const StockReceiptPanel: React.FC<StockReceiptPanelProps> = ({
  snapshot,
  activeBranchId,
  userId,
  canManage,
  onSaveDraft,
  onDeleteDraft,
  onDeliverVoucher,
}) => {
  const allReceipts = snapshot.stockReceipts ?? [];
  const branchReceipts = useMemo(
    () =>
      allReceipts
        .filter((r) => r.branchId === activeBranchId)
        .sort((a, b) => (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt)),
    [allReceipts, activeBranchId],
  );

  const [editingVoucherId, setEditingVoucherId] = useState<string | null>(null);
  const [voucherNumber, setVoucherNumber] = useState<string>(() => nextVoucherNumber(allReceipts));
  const [supplierName, setSupplierName] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [lines, setLines] = useState<DraftLineState[]>([]);
  const [editingCreatedAt, setEditingCreatedAt] = useState<string | null>(null);
  const [editingCreatedBy, setEditingCreatedBy] = useState<string | null>(null);

  const [scanCode, setScanCode] = useState<string>('');
  const [lastHighlightedLineId, setLastHighlightedLineId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [savingDraft, setSavingDraft] = useState<boolean>(false);
  const [delivering, setDelivering] = useState<boolean>(false);

  // Manual fallback picker
  const [manualProductId, setManualProductId] = useState<string>(snapshot.products[0]?.id ?? '');
  const [manualColor, setManualColor] = useState<string>(snapshot.products[0]?.colors?.[0] ?? '');
  const [manualSize, setManualSize] = useState<string>(snapshot.products[0]?.sizes?.[0] ?? '');

  // Voucher history filter & expandable details
  const [listFilter, setListFilter] = useState<'all' | 'draft' | 'delivered'>('all');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [expandedVoucherId, setExpandedVoucherId] = useState<string | null>(null);

  const scanInputRef = useRef<HTMLInputElement | null>(null);

  const suggestUnitCostOMR = (product: Product, color?: string, size?: string): string => {
    const exactLayers = snapshot.inventoryLayers.filter(
      (l) =>
        l.branchId === activeBranchId &&
        l.productId === product.id &&
        (!color || l.color === color) &&
        (!size || l.size === size),
    );
    if (exactLayers.length > 0) {
      return exactLayers[exactLayers.length - 1].unitCostOMR;
    }
    const prodLayers = snapshot.inventoryLayers.filter((l) => l.productId === product.id);
    if (prodLayers.length > 0) {
      return prodLayers[prodLayers.length - 1].unitCostOMR;
    }
    if (product.purchasePriceOMR && d(product.purchasePriceOMR).gt(0)) {
      return toOMR(product.purchasePriceOMR);
    }
    return toOMR(d(product.sellPriceOMR).times('0.60'));
  };

  const incrementOrAddLine = (
    product: Product,
    color: string,
    size: string,
    scannedBarcode?: string,
  ) => {
    const existingIdx = lines.findIndex(
      (l) => l.productId === product.id && l.color === color && l.size === size,
    );

    let targetLineId: string;
    let newQtyDisplay: string;

    if (existingIdx >= 0) {
      const existing = lines[existingIdx];
      targetLineId = existing.id;
      const bumped = d(existing.quantity || '0').plus(1);
      newQtyDisplay = bumped.isInteger() ? bumped.toFixed(0) : toQty(bumped);
      setLines((prev) =>
        prev.map((row) =>
          row.id === existing.id
            ? {
                ...row,
                quantity: newQtyDisplay,
                ...(scannedBarcode && !row.scannedBarcode ? { scannedBarcode } : {}),
              }
            : row,
        ),
      );
    } else {
      targetLineId = `rln-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      newQtyDisplay = '1';
      const defaultCost = suggestUnitCostOMR(product, color || undefined, size || undefined);
      const created: DraftLineState = {
        id: targetLineId,
        productId: product.id,
        scannedBarcode: scannedBarcode || getVariantBarcode(product, color, size) || product.barcode,
        color,
        size,
        quantity: '1',
        unitCostOMR: defaultCost,
      };
      setLines((prev) => [created, ...prev]);
    }

    setLastHighlightedLineId(targetLineId);
    const variantDesc = [color, size ? `مقاس ${size}` : ''].filter(Boolean).join(' / ');
    setNotice({
      type: 'ok',
      text: `تم عد وإضافة "${product.name}"${variantDesc ? ` (${variantDesc})` : ''} — العدد في السند: ${newQtyDisplay}`,
    });
  };

  const handleBarcodeScanSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage) return;
    const q = scanCode.trim();
    if (!q) return;

    const match = findProductOrVariantByCode(snapshot.products, q);
    if (!match) {
      setNotice({
        type: 'err',
        text: `لم يتم العثور على منتج أو باركود مقاس مطابق للرمز "${q}".`,
      });
      return;
    }

    const resolvedColor = match.color ?? match.product.colors?.[0] ?? '';
    const resolvedSize = match.size ?? match.product.sizes?.[0] ?? '';
    incrementOrAddLine(
      match.product,
      resolvedColor,
      resolvedSize,
      match.matchedBarcode ?? q,
    );
    setScanCode('');
    scanInputRef.current?.focus();
  };

  const handleManualAdd = () => {
    if (!canManage) return;
    const product = snapshot.products.find((p) => p.id === manualProductId);
    if (!product) return;
    const color = manualColor || product.colors?.[0] || '';
    const size = manualSize || product.sizes?.[0] || '';
    incrementOrAddLine(product, color, size, getVariantBarcode(product, color, size) ?? product.barcode);
    scanInputRef.current?.focus();
  };

  const handleAdjustQty = (lineId: string, delta: number) => {
    setLines((prev) =>
      prev.map((l) => {
        if (l.id !== lineId) return l;
        const nextVal = d(l.quantity || '0').plus(delta);
        if (nextVal.lte(0)) return { ...l, quantity: '1' };
        return { ...l, quantity: nextVal.isInteger() ? nextVal.toFixed(0) : toQty(nextVal) };
      }),
    );
  };

  const handleResetToNewVoucher = (preserveNotice = false) => {
    setEditingVoucherId(null);
    setVoucherNumber(nextVoucherNumber(allReceipts));
    setSupplierName('');
    setNotes('');
    setLines([]);
    setEditingCreatedAt(null);
    setEditingCreatedBy(null);
    setLastHighlightedLineId(null);
    if (!preserveNotice) setNotice(null);
    scanInputRef.current?.focus();
  };

  const handleResumeDraft = (voucher: StockReceiptVoucher) => {
    setEditingVoucherId(voucher.id);
    setVoucherNumber(voucher.voucherNumber);
    setSupplierName(voucher.supplierName ?? '');
    setNotes(voucher.notes ?? '');
    setEditingCreatedAt(voucher.createdAt);
    setEditingCreatedBy(voucher.createdBy);
    setLines(
      voucher.lines.map((l) => ({
        id: l.id,
        productId: l.productId,
        scannedBarcode: l.scannedBarcode,
        color: l.color ?? '',
        size: l.size ?? '',
        quantity: d(l.quantity).isInteger() ? d(l.quantity).toFixed(0) : toQty(l.quantity),
        unitCostOMR: l.unitCostOMR,
      })),
    );
    setLastHighlightedLineId(null);
    setNotice({
      type: 'ok',
      text: `تم استكمال المسودة ${voucher.voucherNumber} — يمكنك مسح باركودات إضافية أو التسليم النهائي.`,
    });
    scanInputRef.current?.focus();
  };

  const summary = useMemo(() => {
    let totalQtyDec = d(0);
    const lineCosts: string[] = [];
    for (const l of lines) {
      const q = d(l.quantity || '0');
      const c = d(l.unitCostOMR || '0');
      if (q.gt(0)) totalQtyDec = totalQtyDec.plus(q);
      if (q.gt(0) && c.gte(0)) {
        lineCosts.push(mulOMR(q, c));
      }
    }
    return {
      totalQty: toQty(totalQtyDec),
      totalCostOMR: sumOMR(lineCosts),
    };
  }, [lines]);

  const validateLines = (): StockReceiptLine[] => {
    if (lines.length === 0) {
      throw new Error('السند فارغ — امسح باركود منتج واحد على الأقل قبل الحفظ أو التسليم');
    }
    return lines.map((l, idx) => {
      const prod = snapshot.products.find((p) => p.id === l.productId);
      if (!prod) {
        throw new Error(`المنتج في السطر ${idx + 1} غير موجود في دليل المنتجات`);
      }
      if (!l.quantity.trim() || d(l.quantity).lte(0)) {
        throw new Error(`الكمية للمنتج "${prod.name}" يجب أن تكون أكبر من صفر`);
      }
      if (l.unitCostOMR.trim() === '' || d(l.unitCostOMR).lt(0)) {
        throw new Error(`تكلفة الوحدة للمنتج "${prod.name}" غير صالحة`);
      }
      const qtyStr = toQty(l.quantity);
      const costStr = toOMR(l.unitCostOMR);
      return {
        id: l.id,
        productId: prod.id,
        productName: prod.name,
        sku: prod.sku,
        ...(l.scannedBarcode ? { scannedBarcode: l.scannedBarcode } : {}),
        ...(l.color ? { color: l.color } : {}),
        ...(l.size ? { size: l.size } : {}),
        quantity: qtyStr,
        unitCostOMR: costStr,
        lineCostOMR: mulOMR(qtyStr, costStr),
      };
    });
  };

  const handleSaveAsDraft = async () => {
    if (!canManage) return;
    setNotice(null);
    setSavingDraft(true);
    try {
      const validatedLines = validateLines();
      const now = new Date().toISOString();
      const vId = editingVoucherId ?? `rcv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const draftVoucher: StockReceiptVoucher = {
        id: vId,
        idempotencyKey: `draft-${vId}`,
        voucherNumber: voucherNumber.trim() || nextVoucherNumber(allReceipts),
        branchId: activeBranchId,
        status: 'draft',
        ...(supplierName.trim() ? { supplierName: supplierName.trim() } : {}),
        ...(notes.trim() ? { notes: notes.trim() } : {}),
        lines: validatedLines,
        totalQty: summary.totalQty,
        totalCostOMR: summary.totalCostOMR,
        createdBy: editingCreatedBy ?? userId,
        createdAt: editingCreatedAt ?? now,
        updatedAt: now,
      };
      await onSaveDraft(draftVoucher);
      setEditingVoucherId(draftVoucher.id);
      setEditingCreatedAt(draftVoucher.createdAt);
      setEditingCreatedBy(draftVoucher.createdBy);
      setNotice({
        type: 'ok',
        text: `تم حفظ السند ${draftVoucher.voucherNumber} كمسودة (${validatedLines.length} أصناف · ${draftVoucher.totalQty} قطعة). يمكنك استكمال العمل عليه لاحقاً دون التأثير على المخزون حالياً.`,
      });
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر حفظ المسودة',
      });
    } finally {
      setSavingDraft(false);
    }
  };

  const handleDeliverStockReceipt = async () => {
    if (!canManage) return;
    setNotice(null);
    setDelivering(true);
    try {
      const validatedLines = validateLines();
      const now = new Date().toISOString();
      const vId = editingVoucherId ?? `rcv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const vNum = voucherNumber.trim() || nextVoucherNumber(allReceipts);
      const idempotencyKey = `rcv-${vId}-${Date.now()}`;

      await onDeliverVoucher({
        idempotencyKey,
        voucherId: vId,
        voucherNumber: vNum,
        branchId: activeBranchId,
        ...(supplierName.trim() ? { supplierName: supplierName.trim() } : {}),
        ...(notes.trim() ? { notes: notes.trim() } : {}),
        items: validatedLines.map((l) => ({
          id: l.id,
          productId: l.productId,
          ...(l.scannedBarcode ? { scannedBarcode: l.scannedBarcode } : {}),
          ...(l.color ? { color: l.color } : {}),
          ...(l.size ? { size: l.size } : {}),
          quantity: l.quantity,
          unitCostOMR: l.unitCostOMR,
        })),
        userId,
        timestamp: now,
      });

      handleResetToNewVoucher(true);
      setNotice({
        type: 'ok',
        text: `تم تسليم واعتماد السند ${vNum} وإضافة ${summary.totalQty} إلى طبقات المخزون FIFO بتكلفة إجمالية ${summary.totalCostOMR} ⃄.`,
      });
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر تسليم السند واعتماده',
      });
    } finally {
      setDelivering(false);
    }
  };

  const handleConfirmDeleteDraft = async (voucherId: string) => {
    setDeletingId(voucherId);
    try {
      await onDeleteDraft(voucherId);
      setConfirmDeleteId(null);
      if (editingVoucherId === voucherId) {
        handleResetToNewVoucher(true);
      }
      setNotice({
        type: 'ok',
        text: 'تم حذف المسودة بنجاح.',
      });
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر حذف المسودة',
      });
    } finally {
      setDeletingId(null);
    }
  };

  const manualProduct = snapshot.products.find((p) => p.id === manualProductId);
  const activeBranch = snapshot.branches.find((b) => b.id === activeBranchId);
  const draftsCount = branchReceipts.filter((r) => r.status === 'draft').length;
  const deliveredCount = branchReceipts.filter((r) => r.status === 'delivered').length;
  const filteredReceipts = branchReceipts.filter((r) =>
    listFilter === 'all' ? true : r.status === listFilter,
  );

  const buildExportMeta = (label: string): ReportExportMeta => ({
    companyProfile: snapshot.companyProfile,
    branchScopeLabel: activeBranch?.name ?? activeBranchId,
    dateRangeLabel: label,
  });

  const buildActiveDraftVoucherSnapshot = (): Pick<
    StockReceiptVoucher,
    'voucherNumber' | 'branchId' | 'status' | 'supplierName' | 'notes' | 'createdAt' | 'lines' | 'totalQty' | 'totalCostOMR'
  > => ({
    voucherNumber,
    branchId: activeBranchId,
    status: 'draft',
    supplierName: supplierName.trim() || undefined,
    notes: notes.trim() || undefined,
    createdAt: editingCreatedAt || new Date().toISOString(),
    lines: lines.map((l) => {
      const prod = snapshot.products.find((p) => p.id === l.productId);
      const q = d(l.quantity || '0');
      const c = d(l.unitCostOMR || '0');
      return {
        id: l.id,
        productId: l.productId,
        productName: prod?.name ?? l.productId,
        sku: prod?.sku ?? '',
        scannedBarcode: l.scannedBarcode,
        color: l.color || undefined,
        size: l.size || undefined,
        quantity: q.gte(0) ? toQty(q) : '0.000',
        unitCostOMR: c.gte(0) ? toOMR(c) : '0.000',
        lineCostOMR: q.gte(0) && c.gte(0) ? mulOMR(q, c) : '0.000',
      };
    }),
    totalQty: summary.totalQty,
    totalCostOMR: summary.totalCostOMR,
  });

  const handleExportActiveVoucher = (format: 'excel' | 'pdf') => {
    if (lines.length === 0) return;
    const ds = buildStockReceiptVoucherReport({
      voucher: buildActiveDraftVoucherSnapshot(),
      branches: snapshot.branches,
    });
    const meta = buildExportMeta(`سند ${voucherNumber}`);
    if (format === 'excel') {
      exportReportToExcel(ds, meta);
      setNotice({ type: 'ok', text: `تم تصدير سند الإضافة ${voucherNumber} إلى ملف Excel بنجاح.` });
    } else {
      printOrganizedPdfReport(ds, meta);
    }
  };

  const handleExportSavedVoucher = (voucher: StockReceiptVoucher, format: 'excel' | 'pdf') => {
    const ds = buildStockReceiptVoucherReport({
      voucher,
      branches: snapshot.branches,
    });
    const meta = buildExportMeta((voucher.deliveredAt || voucher.createdAt).slice(0, 10));
    if (format === 'excel') {
      exportReportToExcel(ds, meta);
    } else {
      printOrganizedPdfReport(ds, meta);
    }
  };

  const handleExportReceiptsLog = (format: 'excel' | 'pdf') => {
    const ds = buildStockReceiptsLogReport({
      receipts: branchReceipts,
      branches: snapshot.branches,
      statusFilter: listFilter,
    });
    const label =
      listFilter === 'draft' ? 'المسودات فقط' : listFilter === 'delivered' ? 'المسلّمة فقط' : 'جميع السندات';
    const meta = buildExportMeta(label);
    if (format === 'excel') {
      exportReportToExcel(ds, meta);
    } else {
      printOrganizedPdfReport(ds, meta);
    }
  };

  return (
    <div className="space-y-5">
      {/* Main Voucher Editor */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2.5">
            <ClipboardList className="w-4 h-4 text-emerald-700 shrink-0" />
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                سند إضافة للمخزون بالباركود —{' '}
                <span className="font-mono-num text-emerald-700">{voucherNumber}</span>
              </h3>
              <p className="text-xs text-slate-500">
                {editingVoucherId
                  ? 'أنت تستكمل العمل على مسودة محفوظة — امسح الباركود لإضافة الكمية بالعدد أو عدّل التكلفة ثم احفظ أو سلّم السند.'
                  : 'امسح باركود الحذاء أو المقاس لإضافته والعد تلقائياً، مع إمكانية الحفظ كمسودة لاستكمال العمل لاحقاً.'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span
              className={`px-2.5 py-1 text-[11px] font-semibold rounded border whitespace-nowrap shrink-0 ${
                editingVoucherId
                  ? 'border-amber-200 bg-amber-50 text-amber-800'
                  : 'border-slate-200 bg-slate-50 text-slate-700'
              }`}
            >
              {editingVoucherId ? 'مسودة قيد الاستكمال' : 'سند جديد'}
            </span>
            <button
              type="button"
              onClick={() => handleResetToNewVoucher(false)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FilePlus2 className="w-3.5 h-3.5" />
              سند جديد
            </button>
          </div>
        </div>

        {/* Voucher Metadata Row */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs text-slate-600 mb-1">رقم السند</label>
            <input
              type="text"
              disabled={!canManage || !!editingVoucherId}
              value={voucherNumber}
              onChange={(e) => setVoucherNumber(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-mono-num text-slate-900 disabled:bg-slate-50"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">المورد / المرجع (اختياري)</label>
            <input
              type="text"
              list="stock-receipt-registered-suppliers"
              disabled={!canManage}
              placeholder="اختر من الموردين المسجلين أو اكتب الاسم..."
              value={supplierName}
              onChange={(e) => setSupplierName(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 disabled:bg-slate-50"
            />
            <datalist id="stock-receipt-registered-suppliers">
              {snapshot.parties
                .filter((p) => p.partyType === 'supplier')
                .map((s) => (
                  <option key={s.id} value={s.name}>
                    {s.phone ? `${s.phone}` : ''}
                  </option>
                ))}
            </datalist>
            {snapshot.parties.some((p) => p.partyType === 'supplier') && (
              <p className="mt-1 text-[10px] text-slate-500">
                اختر مورداً مسجلاً لربط السند مباشرةً بتقارير الموردين والمخزن.
              </p>
            )}
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">ملاحظات السند (اختياري)</label>
            <input
              type="text"
              disabled={!canManage}
              placeholder="ملاحظات الجرد أو الاستلام..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 disabled:bg-slate-50"
            />
          </div>
        </div>

        {/* Barcode Scanner Input Bar */}
        <form onSubmit={handleBarcodeScanSubmit} className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-3.5 space-y-3">
          <div className="flex flex-wrap items-end gap-2.5">
            <div className="flex-1 min-w-0 w-full sm:w-auto sm:min-w-[220px]">
              <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 mb-1">
                <Barcode className="w-3.5 h-3.5 text-emerald-700" />
                مسح الباركود بالماسح الضوئي أو الإدخال (يزيد العدد +1 مع كل مسح)
              </label>
              <input
                ref={scanInputRef}
                type="text"
                autoFocus
                disabled={!canManage}
                placeholder="امسح باركود المقاس واللون أو رمز SKU أو اسم الموديل ثم Enter..."
                value={scanCode}
                onChange={(e) => setScanCode(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-xs font-mono-num text-slate-900 focus:border-emerald-600 focus:outline-none disabled:bg-slate-100"
              />
            </div>
            <button
              type="submit"
              disabled={!canManage || !scanCode.trim()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              إضافة / عد (+1)
            </button>
          </div>

          {/* Fallback manual product picker */}
          <div className="pt-2 border-t border-emerald-200/70 flex flex-wrap items-end gap-2 text-xs">
            <span className="text-[11px] font-medium text-slate-600 self-center ml-1">إضافة يدوية:</span>
            <div className="flex-1 min-w-[170px]">
              <select
                disabled={!canManage}
                value={manualProductId}
                onChange={(e) => {
                  const pId = e.target.value;
                  setManualProductId(pId);
                  const prod = snapshot.products.find((p) => p.id === pId);
                  setManualColor(prod?.colors?.[0] ?? '');
                  setManualSize(prod?.sizes?.[0] ?? '');
                }}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900"
              >
                {snapshot.products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.sku})
                  </option>
                ))}
              </select>
            </div>
            <div className="w-28">
              <select
                disabled={!canManage}
                value={manualColor}
                onChange={(e) => setManualColor(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-900"
              >
                <option value="">بدون لون</option>
                {(manualProduct?.colors ?? []).map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div className="w-24">
              <select
                disabled={!canManage}
                value={manualSize}
                onChange={(e) => setManualSize(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-mono-num text-slate-900"
              >
                <option value="">بدون مقاس</option>
                {(manualProduct?.sizes ?? []).map((sz) => (
                  <option key={sz} value={sz}>
                    مقاس {sz}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              disabled={!canManage || !manualProduct}
              onClick={handleManualAdd}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              إدراج للسند
            </button>
          </div>
        </form>

        {notice && (
          <div
            className={`rounded-lg border px-3 py-2 text-xs ${
              notice.type === 'ok'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : 'border-red-200 bg-red-50 text-red-800'
            }`}
          >
            <OmrText text={notice.text} />
          </div>
        )}

        {/* Voucher Items Table */}
        <div className="rounded-lg border border-slate-200 overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="px-3 py-2.5 font-semibold w-10">#</th>
                <th className="px-3 py-2.5 font-semibold">المنتج والباركود</th>
                <th className="px-3 py-2.5 font-semibold">اللون</th>
                <th className="px-3 py-2.5 font-semibold">المقاس</th>
                <th className="px-3 py-2.5 font-semibold">المتاح بالفرع</th>
                <th className="px-3 py-2.5 font-semibold">العدد المضاف</th>
                <th className="px-3 py-2.5 font-semibold">تكلفة الزوج (<OmrSymbol />)</th>
                <th className="px-3 py-2.5 font-semibold">إجمالي التكلفة</th>
                <th className="px-3 py-2.5 font-semibold text-center w-14">حذف</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {lines.map((line, idx) => {
                const prod = snapshot.products.find((p) => p.id === line.productId);
                const stock = getBranchProductStock(
                  snapshot.inventoryLayers,
                  activeBranchId,
                  line.productId,
                  line.color || undefined,
                  line.size || undefined,
                );
                const lineTotal =
                  line.quantity && line.unitCostOMR && d(line.quantity).gt(0) && d(line.unitCostOMR).gte(0)
                    ? mulOMR(line.quantity, line.unitCostOMR)
                    : '0.000';
                const isHighlighted = lastHighlightedLineId === line.id;

                return (
                  <tr
                    key={line.id}
                    className={isHighlighted ? 'bg-emerald-50/60' : 'hover:bg-slate-50/60'}
                  >
                    <td className="px-3 py-2.5 font-mono-num text-slate-500">{idx + 1}</td>
                    <td className="px-3 py-2.5">
                      <div className="font-semibold text-slate-900">{prod?.name ?? line.productId}</div>
                      <div className="text-[11px] font-mono-num text-slate-500">
                        {prod?.sku}
                        {line.scannedBarcode ? ` · ${line.scannedBarcode}` : ''}
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <select
                        disabled={!canManage}
                        value={line.color}
                        onChange={(e) => {
                          const nextColor = e.target.value;
                          setLines((prev) =>
                            prev.map((row) =>
                              row.id === line.id
                                ? {
                                    ...row,
                                    color: nextColor,
                                    scannedBarcode: prod
                                      ? getVariantBarcode(prod, nextColor, row.size) ?? prod.barcode
                                      : row.scannedBarcode,
                                  }
                                : row,
                            ),
                          );
                        }}
                        className="rounded border border-slate-200 bg-white px-2 py-1 text-xs text-slate-900"
                      >
                        <option value="">—</option>
                        {(prod?.colors ?? []).map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-3 py-2.5">
                      <select
                        disabled={!canManage}
                        value={line.size}
                        onChange={(e) => {
                          const nextSize = e.target.value;
                          setLines((prev) =>
                            prev.map((row) =>
                              row.id === line.id
                                ? {
                                    ...row,
                                    size: nextSize,
                                    scannedBarcode: prod
                                      ? getVariantBarcode(prod, row.color, nextSize) ?? prod.barcode
                                      : row.scannedBarcode,
                                  }
                                : row,
                            ),
                          );
                        }}
                        className="rounded border border-slate-200 bg-white px-2 py-1 text-xs font-mono-num text-slate-900"
                      >
                        <option value="">—</option>
                        {(prod?.sizes ?? []).map((sz) => (
                          <option key={sz} value={sz}>
                            {sz}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-3 py-2.5 font-mono-num text-slate-600">{stock.totalQty}</td>
                    <td className="px-3 py-2.5">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          disabled={!canManage}
                          onClick={() => handleAdjustQty(line.id, -1)}
                          className="p-1 rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
                          title="إنقاص 1"
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <input
                          type="text"
                          inputMode="decimal"
                          disabled={!canManage}
                          value={line.quantity}
                          onChange={(e) =>
                            setLines((prev) =>
                              prev.map((row) => (row.id === line.id ? { ...row, quantity: e.target.value } : row)),
                            )
                          }
                          className="w-16 rounded border border-slate-300 bg-white px-2 py-1 text-center text-xs font-mono-num font-semibold text-slate-900"
                        />
                        <button
                          type="button"
                          disabled={!canManage}
                          onClick={() => handleAdjustQty(line.id, 1)}
                          className="p-1 rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
                          title="زيادة 1"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <input
                        type="text"
                        inputMode="decimal"
                        disabled={!canManage}
                        value={line.unitCostOMR}
                        onChange={(e) =>
                          setLines((prev) =>
                            prev.map((row) => (row.id === line.id ? { ...row, unitCostOMR: e.target.value } : row)),
                          )
                        }
                        className="w-24 rounded border border-slate-200 bg-white px-2 py-1 text-xs font-mono-num text-slate-900"
                      />
                    </td>
                    <td className="px-3 py-2.5 font-mono-num font-semibold text-slate-900">
                      {lineTotal} <OmrSymbol />
                    </td>
                    <td className="px-3 py-2.5 text-center">
                      <button
                        type="button"
                        disabled={!canManage}
                        onClick={() => setLines((prev) => prev.filter((row) => row.id !== line.id))}
                        className="p-1 text-slate-400 hover:text-red-600 disabled:opacity-40 cursor-pointer"
                        title="إزالة السطر"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                );
              })}

              {lines.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center text-slate-500">
                    لا توجد أصناف في السند بعد — امسح الباركود في الأعلى ليبدأ العد التلقائي لكل منتج ومقاس.
                  </td>
                </tr>
              )}
            </tbody>

            {lines.length > 0 && (
              <tfoot className="bg-slate-50 border-t border-slate-200 text-xs font-semibold text-slate-900">
                <tr>
                  <td colSpan={5} className="px-3 py-2.5">
                    إجمالي السند ({lines.length} أصناف)
                  </td>
                  <td className="px-3 py-2.5 font-mono-num text-emerald-700">{summary.totalQty}</td>
                  <td className="px-3 py-2.5 text-slate-500">—</td>
                  <td colSpan={2} className="px-3 py-2.5 font-mono-num text-slate-900">
                    {summary.totalCostOMR} <OmrSymbol />
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>

        {/* Save Draft / Deliver Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="text-[11px] text-slate-500">
            حفظ المسودة يحفظ عملك محلياً وسحابياً دون زيادة المخزون حتى تضغط «تسليم واعتماد السند».
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={lines.length === 0}
              onClick={() => handleExportActiveVoucher('excel')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Excel
            </button>
            <button
              type="button"
              disabled={lines.length === 0}
              onClick={() => handleExportActiveVoucher('pdf')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              PDF / طباعة
            </button>
            <button
              type="button"
              disabled={!canManage || lines.length === 0 || savingDraft || delivering}
              onClick={() => void handleSaveAsDraft()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              {savingDraft ? 'جاري الحفظ...' : 'حفظ كمسودة'}
            </button>
            <button
              type="button"
              disabled={!canManage || lines.length === 0 || delivering || savingDraft}
              onClick={() => void handleDeliverStockReceipt()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <PackageCheck className="w-3.5 h-3.5" />
              {delivering ? 'جاري التسليم...' : 'تسليم واعتماد السند بالمخزون'}
            </button>
          </div>
        </div>
      </div>

      {/* Saved Drafts & Delivered Vouchers Archive */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900">سجل سندات الإضافة والمسودات المحفوظة</h3>
            <p className="text-xs text-slate-500">
              استكمل العمل على أي مسودة متوقفة أو راجع تفاصيل السندات المسلّمة.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg text-xs">
              {[
                { id: 'all' as const, label: `الكل (${branchReceipts.length})` },
                { id: 'draft' as const, label: `مسودات (${draftsCount})` },
                { id: 'delivered' as const, label: `مسلّمة (${deliveredCount})` },
              ].map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setListFilter(f.id)}
                  className={`px-2.5 py-1 rounded-md font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                    listFilter === f.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              disabled={filteredReceipts.length === 0}
              onClick={() => handleExportReceiptsLog('excel')}
              className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              تصدير السجل Excel
            </button>
            <button
              type="button"
              disabled={filteredReceipts.length === 0}
              onClick={() => handleExportReceiptsLog('pdf')}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              طباعة السجل PDF
            </button>
          </div>
        </div>

        <div className="divide-y divide-slate-100">
          {filteredReceipts.map((v) => {
            const isDraft = v.status === 'draft';
            const isExpanded = expandedVoucherId === v.id;
            const isActiveDraft = editingVoucherId === v.id;

            return (
              <div key={v.id} className={`px-5 py-3.5 ${isActiveDraft ? 'bg-amber-50/40' : ''}`}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-mono-num font-bold text-slate-900">{v.voucherNumber}</span>
                      <span
                        className={`px-2 py-0.5 text-[11px] font-semibold rounded border ${
                          isDraft
                            ? 'border-amber-200 bg-amber-50 text-amber-800'
                            : 'border-emerald-200 bg-emerald-50 text-emerald-800'
                        }`}
                      >
                        {isDraft ? 'مسودة' : 'مسلّم بالمخزون'}
                      </span>
                      {v.supplierName && <span className="text-slate-700">· {v.supplierName}</span>}
                    </div>
                    <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-3">
                      <span className="font-mono-num">
                        آخر تحديث: {(v.updatedAt || v.createdAt).slice(0, 16).replace('T', ' ')}
                      </span>
                      <span>
                        الأصناف: <strong className="font-mono-num text-slate-700">{v.lines.length}</strong>
                      </span>
                      <span>
                        العدد الإجمالي: <strong className="font-mono-num text-slate-700">{v.totalQty}</strong>
                      </span>
                      <span>
                        القيمة: <strong className="font-mono-num text-slate-900">{v.totalCostOMR} <OmrSymbol /></strong>
                      </span>
                    </div>
                    {v.notes && <div className="text-[11px] text-slate-600">{v.notes}</div>}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setExpandedVoucherId(isExpanded ? null : v.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                      التفاصيل
                    </button>
                    <button
                      type="button"
                      onClick={() => handleExportSavedVoucher(v, 'excel')}
                      className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-100 whitespace-nowrap shrink-0 cursor-pointer"
                      title="تصدير السند إلى Excel"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                      Excel
                    </button>
                    <button
                      type="button"
                      onClick={() => handleExportSavedVoucher(v, 'pdf')}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
                      title="معاينة PDF أو طباعة السند"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      PDF / طباعة
                    </button>

                    {isDraft ? (
                      <>
                        <button
                          type="button"
                          disabled={!canManage}
                          onClick={() => handleResumeDraft(v)}
                          className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          استكمال العمل
                        </button>

                        {confirmDeleteId === v.id ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              disabled={deletingId === v.id}
                              onClick={() => void handleConfirmDeleteDraft(v.id)}
                              className="rounded-lg bg-red-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-red-700 whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              {deletingId === v.id ? '...' : 'تأكيد الحذف'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-600 hover:bg-slate-50 cursor-pointer"
                            >
                              إلغاء
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={!canManage}
                            onClick={() => setConfirmDeleteId(v.id)}
                            className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            حذف
                          </button>
                        )}
                      </>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700 font-medium">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        مؤرشف بطبقات FIFO
                      </span>
                    )}
                  </div>
                </div>

                {isExpanded && (
                  <div className="mt-3 rounded-lg border border-slate-200 overflow-x-auto bg-slate-50/40">
                    <table className="w-full text-right text-[11px]">
                      <thead className="bg-slate-100/70 text-slate-600 border-b border-slate-200">
                        <tr>
                          <th className="px-3 py-2 font-semibold">المنتج</th>
                          <th className="px-3 py-2 font-semibold">الباركود الممسوح</th>
                          <th className="px-3 py-2 font-semibold">اللون / المقاس</th>
                          <th className="px-3 py-2 font-semibold">العدد</th>
                          <th className="px-3 py-2 font-semibold">تكلفة الزوج</th>
                          <th className="px-3 py-2 font-semibold">الإجمالي</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 bg-white">
                        {v.lines.map((ln) => (
                          <tr key={ln.id}>
                            <td className="px-3 py-2 font-medium text-slate-900">
                              {ln.productName} <span className="font-mono-num text-slate-500">({ln.sku})</span>
                            </td>
                            <td className="px-3 py-2 font-mono-num text-slate-600">{ln.scannedBarcode ?? '—'}</td>
                            <td className="px-3 py-2 text-slate-700">
                              {[ln.color ?? '—', ln.size ? `مقاس ${ln.size}` : '—'].join(' / ')}
                            </td>
                            <td className="px-3 py-2 font-mono-num font-semibold text-slate-900">{ln.quantity}</td>
                            <td className="px-3 py-2 font-mono-num text-slate-700">{ln.unitCostOMR} <OmrSymbol /></td>
                            <td className="px-3 py-2 font-mono-num font-semibold text-slate-900">{ln.lineCostOMR} <OmrSymbol /></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            );
          })}

          {filteredReceipts.length === 0 && (
            <div className="px-5 py-8 text-center text-xs text-slate-500">
              لا توجد سندات إضافة مخزون مطابقة لهذا التصنيف في الفرع الحالي.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

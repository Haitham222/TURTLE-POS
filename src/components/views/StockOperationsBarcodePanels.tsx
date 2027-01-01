import React, { useMemo, useRef, useState } from 'react';
import { OmrSymbol } from '../OmrSymbol.tsx';
import {
  ArrowLeftRight,
  Barcode,
  ClipboardCheck,
  FileSpreadsheet,
  Minus,
  Plus,
  Printer,
  Trash2,
} from 'lucide-react';
import { d, toQty } from '../../core/decimal.ts';
import { getBranchProductStock } from '../../core/fifoEngine.ts';
import { findProductOrVariantByCode, getVariantBarcode } from '../../core/productCodes.ts';
import {
  buildStocktakeSheetReport,
  buildStocktakesLogReport,
  buildTransferVoucherReport,
  buildTransfersLogReport,
} from '../../core/reportsEngine.ts';
import {
  exportReportToExcel,
  printOrganizedPdfReport,
  type ReportExportMeta,
} from '../../lib/reportExporter.ts';
import type { BranchTransfer, Product, StocktakeRecord } from '../../core/types.ts';
import type { ERPStateSnapshot } from '../../offline/indexedDbStore.ts';
import type { StocktakeInput, TransferInput } from '../../offline/syncEngine.ts';

interface BarcodeLineState {
  id: string;
  productId: string;
  scannedBarcode?: string;
  color: string;
  size: string;
  quantity: string;
}

interface StocktakeBarcodePanelProps {
  snapshot: ERPStateSnapshot;
  activeBranchId: string;
  userId: string;
  onStocktakeBatch: (payloads: StocktakeInput[]) => Promise<void>;
}

export const StocktakeBarcodePanel: React.FC<StocktakeBarcodePanelProps> = ({
  snapshot,
  activeBranchId,
  userId,
  onStocktakeBatch,
}) => {
  const [lines, setLines] = useState<BarcodeLineState[]>([]);
  const [scanCode, setScanCode] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [lastHighlightedLineId, setLastHighlightedLineId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Manual fallback picker
  const [manualProductId, setManualProductId] = useState<string>(snapshot.products[0]?.id ?? '');
  const [manualColor, setManualColor] = useState<string>(snapshot.products[0]?.colors?.[0] ?? '');
  const [manualSize, setManualSize] = useState<string>(snapshot.products[0]?.sizes?.[0] ?? '');

  const scanInputRef = useRef<HTMLInputElement | null>(null);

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
      targetLineId = `stl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      newQtyDisplay = '1';
      const created: BarcodeLineState = {
        id: targetLineId,
        productId: product.id,
        scannedBarcode: scannedBarcode || getVariantBarcode(product, color, size) || product.barcode,
        color,
        size,
        quantity: '1',
      };
      setLines((prev) => [created, ...prev]);
    }

    setLastHighlightedLineId(targetLineId);
    const variantDesc = [color, size ? `مقاس ${size}` : ''].filter(Boolean).join(' / ');
    setNotice({
      type: 'ok',
      text: `تم عد وإضافة "${product.name}"${variantDesc ? ` (${variantDesc})` : ''} — الفعلي المعدود: ${newQtyDisplay}`,
    });
  };

  const handleBarcodeScanSubmit = (e: React.FormEvent) => {
    e.preventDefault();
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
    incrementOrAddLine(match.product, resolvedColor, resolvedSize, match.matchedBarcode ?? q);
    setScanCode('');
    scanInputRef.current?.focus();
  };

  const handleManualAdd = () => {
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
        if (nextVal.lt(0)) return { ...l, quantity: '0' };
        return { ...l, quantity: nextVal.isInteger() ? nextVal.toFixed(0) : toQty(nextVal) };
      }),
    );
  };

  const summary = useMemo(() => {
    let totalBook = d(0);
    let totalCounted = d(0);
    for (const l of lines) {
      const book = getBranchProductStock(
        snapshot.inventoryLayers,
        activeBranchId,
        l.productId,
        l.color || undefined,
        l.size || undefined,
      );
      totalBook = totalBook.plus(d(book.totalQty));
      const counted = l.quantity.trim() !== '' ? d(l.quantity) : d(0);
      if (counted.gte(0)) totalCounted = totalCounted.plus(counted);
    }
    return {
      totalBookQty: toQty(totalBook),
      totalCountedQty: toQty(totalCounted),
      netVarianceQty: toQty(totalCounted.minus(totalBook)),
    };
  }, [lines, snapshot.inventoryLayers, activeBranchId]);

  const handleCommitStocktake = async () => {
    setNotice(null);
    if (lines.length === 0) {
      setNotice({
        type: 'err',
        text: 'قائمة الجرد فارغة — امسح باركود منتج واحد على الأقل قبل الاعتماد.',
      });
      return;
    }

    const seenKeys = new Set<string>();
    const payloads: StocktakeInput[] = [];
    const now = new Date().toISOString();
    const baseStamp = Date.now();

    try {
      lines.forEach((l, idx) => {
        const prod = snapshot.products.find((p) => p.id === l.productId);
        if (!prod) {
          throw new Error(`المنتج في السطر ${idx + 1} غير موجود في دليل المنتجات`);
        }
        const pairKey = `${l.productId}::${l.color}::${l.size}`;
        if (seenKeys.has(pairKey)) {
          throw new Error(
            `الصنف "${prod.name}" (${[l.color, l.size ? `مقاس ${l.size}` : ''].filter(Boolean).join(' / ') || 'عام'}) مكرر في القائمة — يرجى دمجه في سطر واحد.`,
          );
        }
        seenKeys.add(pairKey);
        if (l.quantity.trim() === '' || d(l.quantity).lt(0)) {
          throw new Error(`الكمية المعدودة للمنتج "${prod.name}" غير صالحة`);
        }

        payloads.push({
          idempotencyKey: `st-${baseStamp}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
          branchId: activeBranchId,
          productId: l.productId,
          color: l.color || undefined,
          size: l.size || undefined,
          countedQty: toQty(l.quantity),
          notes: notes.trim() || undefined,
          userId,
          timestamp: now,
        });
      });
    } catch (err) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'تحقق من البيانات المدخلة' });
      return;
    }

    setSubmitting(true);
    try {
      await onStocktakeBatch(payloads);
      setLines([]);
      setNotes('');
      setLastHighlightedLineId(null);
      setNotice({
        type: 'ok',
        text: `تم اعتماد الجرد الفعلي لـ ${payloads.length} صنف/مقاس وتسوية طبقات FIFO وإنشاء قيود الفروقات المتوازنة آلياً.`,
      });
      scanInputRef.current?.focus();
    } catch (err) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'فشل تسجيل الجرد' });
    } finally {
      setSubmitting(false);
    }
  };

  const manualProduct = snapshot.products.find((p) => p.id === manualProductId);
  const activeBranch = snapshot.branches.find((b) => b.id === activeBranchId);
  const branchStocktakes = useMemo(
    () =>
      (snapshot.stocktakes ?? [])
        .filter((s) => s.branchId === activeBranchId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [snapshot.stocktakes, activeBranchId],
  );

  const buildStocktakeMeta = (dateLabel: string): ReportExportMeta => ({
    companyProfile: snapshot.companyProfile,
    branchScopeLabel: activeBranch?.name ?? activeBranchId,
    dateRangeLabel: dateLabel,
  });

  const handleExportCurrentStocktake = (format: 'excel' | 'pdf') => {
    if (lines.length === 0) return;
    const rows = lines.map((l) => {
      const prod = snapshot.products.find((p) => p.id === l.productId);
      const book = getBranchProductStock(
        snapshot.inventoryLayers,
        activeBranchId,
        l.productId,
        l.color || undefined,
        l.size || undefined,
      );
      const counted = l.quantity.trim() !== '' ? d(l.quantity) : d(0);
      const diff = counted.minus(d(book.totalQty));
      return {
        productName: prod?.name ?? l.productId,
        sku: prod?.sku,
        barcode: l.scannedBarcode,
        color: l.color || undefined,
        size: l.size || undefined,
        bookQty: book.totalQty,
        countedQty: toQty(counted),
        varianceQty: toQty(diff),
      };
    });
    const ds = buildStocktakeSheetReport({
      rows,
      branchName: activeBranch?.name ?? activeBranchId,
      title: 'كشف الجرد الفعلي للمخزون (مسودة حالية)',
      notes: notes.trim() || undefined,
      dateIso: new Date().toISOString(),
    });
    const meta = buildStocktakeMeta(new Date().toISOString().slice(0, 10));
    if (format === 'excel') {
      exportReportToExcel(ds, meta);
      setNotice({ type: 'ok', text: 'تم تصدير كشف الجرد الحالي إلى ملف Excel بنجاح.' });
    } else {
      printOrganizedPdfReport(ds, meta);
    }
  };

  const handleExportStocktakesLog = (format: 'excel' | 'pdf') => {
    const ds = buildStocktakesLogReport({
      stocktakes: snapshot.stocktakes ?? [],
      branches: snapshot.branches,
      branchId: activeBranchId,
    });
    const meta = buildStocktakeMeta('سجل الجرد المعتمد');
    if (format === 'excel') {
      exportReportToExcel(ds, meta);
    } else {
      printOrganizedPdfReport(ds, meta);
    }
  };

  const handlePrintSingleStocktake = (rec: StocktakeRecord) => {
    const ds = buildStocktakeSheetReport({
      rows: [
        {
          productName: rec.productName,
          color: rec.color,
          size: rec.size,
          bookQty: rec.bookQty,
          countedQty: rec.countedQty,
          varianceQty: rec.varianceQty,
          varianceCostOMR: rec.varianceCostOMR,
        },
      ],
      branchName: activeBranch?.name ?? activeBranchId,
      title: `محضر تسوية جرد — ${rec.productName}`,
      notes: rec.notes,
      dateIso: rec.createdAt,
    });
    printOrganizedPdfReport(ds, buildStocktakeMeta(rec.createdAt.slice(0, 10)));
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
        <div className="flex items-center gap-2.5">
          <ClipboardCheck className="w-4 h-4 text-emerald-700 shrink-0" />
          <div>
            <h3 className="text-sm font-bold text-slate-900">جرد المخزون بالباركود</h3>
            <p className="text-xs text-slate-500">
              امسح باركود الحذاء أو المقاس لعد الكمية الفعلية (+1 مع كل مسح) ثم اعتمد الجرد لتسوية جميع الأصناف دفعة واحدة.
            </p>
          </div>
        </div>
        {lines.length > 0 && (
          <button
            type="button"
            onClick={() => {
              setLines([]);
              setLastHighlightedLineId(null);
              setNotice(null);
            }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            تفريغ القائمة
          </button>
        )}
      </div>

      {/* Barcode Scanner Input Bar (matching StockReceiptPanel) */}
      <form
        onSubmit={handleBarcodeScanSubmit}
        className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-3.5 space-y-3"
      >
        <div className="flex flex-wrap items-end gap-2.5">
          <div className="flex-1 min-w-0 w-full sm:w-auto sm:min-w-[220px]">
            <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 mb-1">
              <Barcode className="w-3.5 h-3.5 text-emerald-700" />
              مسح الباركود بالماسح الضوئي أو الإدخال (يزيد المعدود +1 مع كل مسح)
            </label>
            <input
              ref={scanInputRef}
              type="text"
              placeholder="امسح باركود المقاس واللون أو رمز SKU أو اسم الموديل ثم Enter..."
              value={scanCode}
              onChange={(e) => setScanCode(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-xs font-mono-num text-slate-900 focus:border-emerald-600 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={!scanCode.trim()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            إضافة / عد (+1)
          </button>
        </div>

        {/* Manual Fallback Picker */}
        <div className="pt-2 border-t border-emerald-200/70 flex flex-wrap items-end gap-2 text-xs">
          <span className="text-[11px] font-medium text-slate-600 self-center ml-1">إضافة يدوية:</span>
          <div className="flex-1 min-w-[170px]">
            <select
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
              value={manualColor}
              onChange={(e) => setManualColor(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-900"
            >
              <option value="">كل الألوان</option>
              {(manualProduct?.colors ?? []).map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div className="w-24">
            <select
              value={manualSize}
              onChange={(e) => setManualSize(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-mono-num text-slate-900"
            >
              <option value="">كل المقاسات</option>
              {(manualProduct?.sizes ?? []).map((sz) => (
                <option key={sz} value={sz}>
                  مقاس {sz}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            disabled={!manualProduct}
            onClick={handleManualAdd}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            إدراج للجرد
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
          {notice.text}
        </div>
      )}

      {/* Stocktake Items Table */}
      <div className="rounded-lg border border-slate-200 overflow-x-auto">
        <table className="w-full text-right text-xs">
          <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
            <tr>
              <th className="px-3 py-2.5 font-semibold w-10">#</th>
              <th className="px-3 py-2.5 font-semibold">المنتج والباركود</th>
              <th className="px-3 py-2.5 font-semibold">اللون</th>
              <th className="px-3 py-2.5 font-semibold">المقاس</th>
              <th className="px-3 py-2.5 font-semibold">الرصيد الدفتري</th>
              <th className="px-3 py-2.5 font-semibold">الفعلي المعدود</th>
              <th className="px-3 py-2.5 font-semibold">الفرق</th>
              <th className="px-3 py-2.5 font-semibold text-center w-14">حذف</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {lines.map((line, idx) => {
              const prod = snapshot.products.find((p) => p.id === line.productId);
              const book = getBranchProductStock(
                snapshot.inventoryLayers,
                activeBranchId,
                line.productId,
                line.color || undefined,
                line.size || undefined,
              );
              const diffDec = d(line.quantity || '0').minus(d(book.totalQty));
              const diffStr = toQty(diffDec);
              const isHighlighted = lastHighlightedLineId === line.id;

              return (
                <tr key={line.id} className={isHighlighted ? 'bg-emerald-50/60' : 'hover:bg-slate-50/60'}>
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
                      <option value="">كل الألوان</option>
                      {(prod?.colors ?? []).map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-3 py-2.5">
                    <select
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
                      <option value="">الكل</option>
                      {(prod?.sizes ?? []).map((sz) => (
                        <option key={sz} value={sz}>
                          {sz}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-3 py-2.5 font-mono-num text-slate-600">{book.totalQty}</td>
                  <td className="px-3 py-2.5">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleAdjustQty(line.id, -1)}
                        className="p-1 rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 cursor-pointer"
                        title="إنقاص 1"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <input
                        type="text"
                        inputMode="decimal"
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
                        onClick={() => handleAdjustQty(line.id, 1)}
                        className="p-1 rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 cursor-pointer"
                        title="زيادة 1"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>
                  </td>
                  <td
                    className={`px-3 py-2.5 font-mono-num font-semibold ${
                      diffDec.gt(0)
                        ? 'text-emerald-700'
                        : diffDec.lt(0)
                        ? 'text-red-700'
                        : 'text-slate-500'
                    }`}
                  >
                    {diffDec.gt(0) ? `+${diffStr}` : diffStr}
                  </td>
                  <td className="px-3 py-2.5 text-center">
                    <button
                      type="button"
                      onClick={() => setLines((prev) => prev.filter((row) => row.id !== line.id))}
                      className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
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
                <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                  لا توجد أصناف في قائمة الجرد بعد — امسح الباركود في الأعلى ليبدأ العد الفعلي تلقائياً.
                </td>
              </tr>
            )}
          </tbody>

          {lines.length > 0 && (
            <tfoot className="bg-slate-50 border-t border-slate-200 text-xs font-semibold text-slate-900">
              <tr>
                <td colSpan={4} className="px-3 py-2.5">
                  إجمالي قائمة الجرد ({lines.length} أصناف)
                </td>
                <td className="px-3 py-2.5 font-mono-num text-slate-700">{summary.totalBookQty}</td>
                <td className="px-3 py-2.5 font-mono-num text-emerald-700">{summary.totalCountedQty}</td>
                <td
                  colSpan={2}
                  className={`px-3 py-2.5 font-mono-num ${
                    d(summary.netVarianceQty).gt(0)
                      ? 'text-emerald-700'
                      : d(summary.netVarianceQty).lt(0)
                      ? 'text-red-700'
                      : 'text-slate-600'
                  }`}
                >
                  {d(summary.netVarianceQty).gt(0) ? `+${summary.netVarianceQty}` : summary.netVarianceQty}
                </td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      {/* Notes & Submit */}
      <div className="flex flex-wrap items-center gap-2.5">
        <input
          type="text"
          placeholder="ملاحظات الجرد (مثال: جرد مقاسات الموسم / تالف)..."
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          className="flex-1 min-w-0 w-full sm:w-auto sm:min-w-[200px] rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
        />
        <button
          type="button"
          disabled={lines.length === 0}
          onClick={() => handleExportCurrentStocktake('excel')}
          className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <FileSpreadsheet className="w-3.5 h-3.5" />
          Excel
        </button>
        <button
          type="button"
          disabled={lines.length === 0}
          onClick={() => handleExportCurrentStocktake('pdf')}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Printer className="w-3.5 h-3.5" />
          PDF / طباعة
        </button>
        <button
          type="button"
          disabled={submitting || lines.length === 0}
          onClick={() => void handleCommitStocktake()}
          className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
        >
          {submitting
            ? 'جاري اعتماد الجرد...'
            : `اعتماد الجرد وترحيل التسويات${lines.length > 0 ? ` (${lines.length})` : ''}`}
        </button>
      </div>

      {/* Committed Stocktakes Archive */}
      <div className="pt-3 border-t border-slate-100 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-xs font-bold text-slate-900">
              سجل الجرد والتسويات المعتمدة ({branchStocktakes.length})
            </h4>
            <p className="text-[11px] text-slate-500">يمكنك طباعة أو تصدير جميع عمليات الجرد المسجلة للفرع.</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={branchStocktakes.length === 0}
              onClick={() => handleExportStocktakesLog('excel')}
              className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              تصدير السجل Excel
            </button>
            <button
              type="button"
              disabled={branchStocktakes.length === 0}
              onClick={() => handleExportStocktakesLog('pdf')}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              طباعة السجل PDF
            </button>
          </div>
        </div>

        {branchStocktakes.length > 0 ? (
          <div className="rounded-lg border border-slate-200 overflow-x-auto max-h-64 overflow-y-auto">
            <table className="w-full text-right text-[11px]">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 sticky top-0">
                <tr>
                  <th className="px-3 py-2 font-semibold">التاريخ</th>
                  <th className="px-3 py-2 font-semibold">المنتج</th>
                  <th className="px-3 py-2 font-semibold">اللون / المقاس</th>
                  <th className="px-3 py-2 font-semibold">الدفتري</th>
                  <th className="px-3 py-2 font-semibold">الفعلي</th>
                  <th className="px-3 py-2 font-semibold">الفرق</th>
                  <th className="px-3 py-2 font-semibold">أثر التكلفة</th>
                  <th className="px-3 py-2 font-semibold text-center">طباعة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {branchStocktakes.slice(0, 25).map((rec) => {
                  const vDec = d(rec.varianceQty);
                  return (
                    <tr key={rec.id} className="hover:bg-slate-50/60">
                      <td className="px-3 py-2 font-mono-num text-slate-600">
                        {rec.createdAt.slice(0, 16).replace('T', ' ')}
                      </td>
                      <td className="px-3 py-2 font-medium text-slate-900">{rec.productName}</td>
                      <td className="px-3 py-2 text-slate-600">
                        {[rec.color ?? '—', rec.size ? `مقاس ${rec.size}` : '—'].join(' / ')}
                      </td>
                      <td className="px-3 py-2 font-mono-num text-slate-600">{rec.bookQty}</td>
                      <td className="px-3 py-2 font-mono-num font-semibold text-slate-900">{rec.countedQty}</td>
                      <td
                        className={`px-3 py-2 font-mono-num font-semibold ${
                          vDec.gt(0) ? 'text-emerald-700' : vDec.lt(0) ? 'text-red-700' : 'text-slate-500'
                        }`}
                      >
                        {vDec.gt(0) ? `+${rec.varianceQty}` : rec.varianceQty}
                      </td>
                      <td className="px-3 py-2 font-mono-num text-slate-700">{rec.varianceCostOMR} <OmrSymbol /></td>
                      <td className="px-3 py-2 text-center">
                        <button
                          type="button"
                          onClick={() => handlePrintSingleStocktake(rec)}
                          className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-700 hover:bg-slate-50 cursor-pointer"
                          title="طباعة أو تحميل PDF لمحضر الجرد"
                        >
                          <Printer className="w-3 h-3" />
                          PDF
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="text-[11px] text-slate-500 py-2">لا توجد عمليات جرد معتمدة في هذا الفرع بعد.</div>
        )}
      </div>
    </div>
  );
};

interface BranchTransferBarcodePanelProps {
  snapshot: ERPStateSnapshot;
  activeBranchId: string;
  userId: string;
  isOnline: boolean;
  onTransferBatch: (payloads: TransferInput[]) => Promise<void>;
}

export const BranchTransferBarcodePanel: React.FC<BranchTransferBarcodePanelProps> = ({
  snapshot,
  activeBranchId,
  userId,
  isOnline,
  onTransferBatch,
}) => {
  const otherBranches = useMemo(
    () => snapshot.branches.filter((b) => b.id !== activeBranchId),
    [snapshot.branches, activeBranchId],
  );
  const [toBranchId, setToBranchId] = useState<string>(otherBranches[0]?.id ?? '');
  const [lines, setLines] = useState<BarcodeLineState[]>([]);
  const [scanCode, setScanCode] = useState<string>('');
  const [lastHighlightedLineId, setLastHighlightedLineId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Manual fallback picker
  const [manualProductId, setManualProductId] = useState<string>(snapshot.products[0]?.id ?? '');
  const [manualColor, setManualColor] = useState<string>(snapshot.products[0]?.colors?.[0] ?? '');
  const [manualSize, setManualSize] = useState<string>(snapshot.products[0]?.sizes?.[0] ?? '');

  const scanInputRef = useRef<HTMLInputElement | null>(null);

  const resolvedToBranchId =
    otherBranches.some((b) => b.id === toBranchId) ? toBranchId : otherBranches[0]?.id ?? '';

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
      targetLineId = `trl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      newQtyDisplay = '1';
      const created: BarcodeLineState = {
        id: targetLineId,
        productId: product.id,
        scannedBarcode: scannedBarcode || getVariantBarcode(product, color, size) || product.barcode,
        color,
        size,
        quantity: '1',
      };
      setLines((prev) => [created, ...prev]);
    }

    setLastHighlightedLineId(targetLineId);
    const variantDesc = [color, size ? `مقاس ${size}` : ''].filter(Boolean).join(' / ');
    setNotice({
      type: 'ok',
      text: `تمت إضافة "${product.name}"${variantDesc ? ` (${variantDesc})` : ''} لقائمة التحويل — الكمية: ${newQtyDisplay}`,
    });
  };

  const handleBarcodeScanSubmit = (e: React.FormEvent) => {
    e.preventDefault();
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
    incrementOrAddLine(match.product, resolvedColor, resolvedSize, match.matchedBarcode ?? q);
    setScanCode('');
    scanInputRef.current?.focus();
  };

  const handleManualAdd = () => {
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

  const totalTransferQty = useMemo(() => {
    let total = d(0);
    for (const l of lines) {
      const q = d(l.quantity || '0');
      if (q.gt(0)) total = total.plus(q);
    }
    return toQty(total);
  }, [lines]);

  const handleCommitTransfer = async () => {
    setNotice(null);
    if (!isOnline) {
      setNotice({
        type: 'err',
        text: 'التحويل بين الفروع يتطلب اتصالاً بالخادم المركزي ولا يُسمح بالاعتماد على أرصدة الفروع الأخرى أثناء انقطاع الاتصال.',
      });
      return;
    }
    if (!resolvedToBranchId) {
      setNotice({ type: 'err', text: 'يرجى اختيار الفرع المستلم للتحويل.' });
      return;
    }
    if (lines.length === 0) {
      setNotice({
        type: 'err',
        text: 'قائمة التحويل فارغة — امسح باركود منتج واحد على الأقل قبل التنفيذ.',
      });
      return;
    }

    const payloads: TransferInput[] = [];
    const now = new Date().toISOString();
    const baseStamp = Date.now();
    const seenRequestedByKey = new Map<string, ReturnType<typeof d>>();

    try {
      lines.forEach((l, idx) => {
        const prod = snapshot.products.find((p) => p.id === l.productId);
        if (!prod) {
          throw new Error(`المنتج في السطر ${idx + 1} غير موجود في دليل المنتجات`);
        }
        if (!l.quantity.trim() || d(l.quantity).lte(0)) {
          throw new Error(`الكمية المحولة للمنتج "${prod.name}" يجب أن تكون أكبر من صفر`);
        }
        const avail = getBranchProductStock(
          snapshot.inventoryLayers,
          activeBranchId,
          l.productId,
          l.color || undefined,
          l.size || undefined,
        );
        const key = `${l.productId}::${l.color}::${l.size}`;
        const prevReq = seenRequestedByKey.get(key) ?? d(0);
        const nextReq = prevReq.plus(d(l.quantity));
        seenRequestedByKey.set(key, nextReq);

        if (nextReq.gt(d(avail.totalQty))) {
          const variantDesc = [l.color, l.size ? `مقاس ${l.size}` : ''].filter(Boolean).join(' / ');
          throw new Error(
            `الكمية المطلوبة من "${prod.name}"${variantDesc ? ` (${variantDesc})` : ''} تتجاوز المتاح بالفرع (${avail.totalQty}).`,
          );
        }

        payloads.push({
          idempotencyKey: `tr-${baseStamp}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
          fromBranchId: activeBranchId,
          toBranchId: resolvedToBranchId,
          productId: l.productId,
          color: l.color || undefined,
          size: l.size || undefined,
          quantity: toQty(l.quantity),
          userId,
          timestamp: now,
        });
      });
    } catch (err) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'تحقق من الكميات المدخلة' });
      return;
    }

    setSubmitting(true);
    try {
      await onTransferBatch(payloads);
      const targetName = otherBranches.find((b) => b.id === resolvedToBranchId)?.name ?? '';
      setLines([]);
      setLastHighlightedLineId(null);
      setNotice({
        type: 'ok',
        text: `تم تحويل ${payloads.length} صنف/مقاس (إجمالي ${totalTransferQty}) إلى ${targetName} وفق FIFO مع حفظ اللون والمقاس والتكلفة الأصلية.`,
      });
      scanInputRef.current?.focus();
    } catch (err) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'فشل التحويل' });
    } finally {
      setSubmitting(false);
    }
  };

  const manualProduct = snapshot.products.find((p) => p.id === manualProductId);
  const fromBranch = snapshot.branches.find((b) => b.id === activeBranchId);
  const toBranch = otherBranches.find((b) => b.id === resolvedToBranchId);
  const branchTransfers = useMemo(
    () =>
      (snapshot.branchTransfers ?? [])
        .filter((t) => t.fromBranchId === activeBranchId || t.toBranchId === activeBranchId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [snapshot.branchTransfers, activeBranchId],
  );

  const buildTransferMeta = (dateLabel: string): ReportExportMeta => ({
    companyProfile: snapshot.companyProfile,
    branchScopeLabel: fromBranch?.name ?? activeBranchId,
    dateRangeLabel: dateLabel,
  });

  const handleExportCurrentTransfer = (format: 'excel' | 'pdf') => {
    if (lines.length === 0) return;
    const ds = buildTransferVoucherReport({
      transferNumber: 'مسودة تحويل',
      fromBranchName: fromBranch?.name ?? activeBranchId,
      toBranchName: toBranch?.name ?? 'غير محدد',
      statusLabel: 'مسودة قبل الاعتماد',
      dateIso: new Date().toISOString(),
      rows: lines.map((l) => {
        const prod = snapshot.products.find((p) => p.id === l.productId);
        return {
          productName: prod?.name ?? l.productId,
          sku: prod?.sku,
          barcode: l.scannedBarcode,
          color: l.color || undefined,
          size: l.size || undefined,
          quantity: l.quantity.trim() ? toQty(l.quantity) : '0.000',
        };
      }),
    });
    const meta = buildTransferMeta(new Date().toISOString().slice(0, 10));
    if (format === 'excel') {
      exportReportToExcel(ds, meta);
      setNotice({ type: 'ok', text: 'تم تصدير قائمة التحويل إلى ملف Excel بنجاح.' });
    } else {
      printOrganizedPdfReport(ds, meta);
    }
  };

  const handleExportSingleTransfer = (tr: BranchTransfer, format: 'excel' | 'pdf') => {
    const prod = snapshot.products.find((p) => p.id === tr.productId);
    const fName = snapshot.branches.find((b) => b.id === tr.fromBranchId)?.name ?? tr.fromBranchId;
    const tName = snapshot.branches.find((b) => b.id === tr.toBranchId)?.name ?? tr.toBranchId;
    const ds = buildTransferVoucherReport({
      transferNumber: tr.transferNumber,
      fromBranchName: fName,
      toBranchName: tName,
      statusLabel: 'مكتمل (FIFO)',
      dateIso: tr.createdAt,
      rows: [
        {
          productName: prod?.name ?? tr.productId,
          sku: prod?.sku,
          color: tr.color,
          size: tr.size,
          quantity: tr.quantity,
          totalCostOMR: tr.totalCostOMR,
        },
      ],
    });
    const meta = buildTransferMeta(tr.createdAt.slice(0, 10));
    if (format === 'excel') {
      exportReportToExcel(ds, meta);
    } else {
      printOrganizedPdfReport(ds, meta);
    }
  };

  const handleExportTransfersLog = (format: 'excel' | 'pdf') => {
    const ds = buildTransfersLogReport({
      transfers: snapshot.branchTransfers ?? [],
      branches: snapshot.branches,
      products: snapshot.products,
      branchId: activeBranchId,
    });
    const meta = buildTransferMeta('سجل التحويلات');
    if (format === 'excel') {
      exportReportToExcel(ds, meta);
    } else {
      printOrganizedPdfReport(ds, meta);
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
        <div className="flex items-center gap-2.5">
          <ArrowLeftRight className="w-4 h-4 text-emerald-700 shrink-0" />
          <div>
            <h3 className="text-sm font-bold text-slate-900">تحويل بين الفروع بالباركود</h3>
            <p className="text-xs text-slate-500">
              اختر الفرع المستلم ثم امسح باركود المنتجات لعد الكميات المحولة مع الحفاظ على التكلفة الأصلية لكل دفعة.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2">
            <label className="text-xs font-medium text-slate-600 whitespace-nowrap">إلى فرع:</label>
            <select
              value={resolvedToBranchId}
              onChange={(e) => setToBranchId(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900"
            >
              {otherBranches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>
          {lines.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setLines([]);
                setLastHighlightedLineId(null);
                setNotice(null);
              }}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              تفريغ القائمة
            </button>
          )}
        </div>
      </div>

      {/* Barcode Scanner Input Bar (matching StockReceiptPanel) */}
      <form
        onSubmit={handleBarcodeScanSubmit}
        className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-3.5 space-y-3"
      >
        <div className="flex flex-wrap items-end gap-2.5">
          <div className="flex-1 min-w-0 w-full sm:w-auto sm:min-w-[220px]">
            <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 mb-1">
              <Barcode className="w-3.5 h-3.5 text-emerald-700" />
              مسح الباركود بالماسح الضوئي أو الإدخال (يزيد الكمية المحولة +1 مع كل مسح)
            </label>
            <input
              ref={scanInputRef}
              type="text"
              placeholder="امسح باركود المقاس واللون أو رمز SKU أو اسم الموديل ثم Enter..."
              value={scanCode}
              onChange={(e) => setScanCode(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-xs font-mono-num text-slate-900 focus:border-emerald-600 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={!scanCode.trim()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            إضافة / عد (+1)
          </button>
        </div>

        {/* Manual Fallback Picker */}
        <div className="pt-2 border-t border-emerald-200/70 flex flex-wrap items-end gap-2 text-xs">
          <span className="text-[11px] font-medium text-slate-600 self-center ml-1">إضافة يدوية:</span>
          <div className="flex-1 min-w-[170px]">
            <select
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
              value={manualColor}
              onChange={(e) => setManualColor(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-900"
            >
              <option value="">أي لون</option>
              {(manualProduct?.colors ?? []).map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div className="w-24">
            <select
              value={manualSize}
              onChange={(e) => setManualSize(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-mono-num text-slate-900"
            >
              <option value="">الكل</option>
              {(manualProduct?.sizes ?? []).map((sz) => (
                <option key={sz} value={sz}>
                  مقاس {sz}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            disabled={!manualProduct}
            onClick={handleManualAdd}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            إدراج للتحويل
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
          {notice.text}
        </div>
      )}

      {/* Transfer Items Table */}
      <div className="rounded-lg border border-slate-200 overflow-x-auto">
        <table className="w-full text-right text-xs">
          <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
            <tr>
              <th className="px-3 py-2.5 font-semibold w-10">#</th>
              <th className="px-3 py-2.5 font-semibold">المنتج والباركود</th>
              <th className="px-3 py-2.5 font-semibold">اللون</th>
              <th className="px-3 py-2.5 font-semibold">المقاس</th>
              <th className="px-3 py-2.5 font-semibold">المتاح بالفرع</th>
              <th className="px-3 py-2.5 font-semibold">الكمية المحولة</th>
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
              const overStock = d(line.quantity || '0').gt(d(stock.totalQty));
              const isHighlighted = lastHighlightedLineId === line.id;

              return (
                <tr key={line.id} className={isHighlighted ? 'bg-emerald-50/60' : 'hover:bg-slate-50/60'}>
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
                      <option value="">أي لون</option>
                      {(prod?.colors ?? []).map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-3 py-2.5">
                    <select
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
                      <option value="">الكل</option>
                      {(prod?.sizes ?? []).map((sz) => (
                        <option key={sz} value={sz}>
                          {sz}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-3 py-2.5 font-mono-num text-slate-600">{stock.totalQty}</td>
                  <td className="px-3 py-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleAdjustQty(line.id, -1)}
                          className="p-1 rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 cursor-pointer"
                          title="إنقاص 1"
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <input
                          type="text"
                          inputMode="decimal"
                          value={line.quantity}
                          onChange={(e) =>
                            setLines((prev) =>
                              prev.map((row) => (row.id === line.id ? { ...row, quantity: e.target.value } : row)),
                            )
                          }
                          className={`w-16 rounded border bg-white px-2 py-1 text-center text-xs font-mono-num font-semibold ${
                            overStock ? 'border-red-400 text-red-700' : 'border-slate-300 text-slate-900'
                          }`}
                        />
                        <button
                          type="button"
                          onClick={() => handleAdjustQty(line.id, 1)}
                          className="p-1 rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 cursor-pointer"
                          title="زيادة 1"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      </div>
                      {overStock && (
                        <span className="text-[11px] font-medium text-red-700">تجاوز المتاح</span>
                      )}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-center">
                    <button
                      type="button"
                      onClick={() => setLines((prev) => prev.filter((row) => row.id !== line.id))}
                      className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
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
                <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                  لا توجد أصناف في قائمة التحويل بعد — امسح الباركود في الأعلى ليبدأ العد التلقائي لكل منتج ومقاس.
                </td>
              </tr>
            )}
          </tbody>

          {lines.length > 0 && (
            <tfoot className="bg-slate-50 border-t border-slate-200 text-xs font-semibold text-slate-900">
              <tr>
                <td colSpan={5} className="px-3 py-2.5">
                  إجمالي التحويل ({lines.length} أصناف)
                </td>
                <td colSpan={2} className="px-3 py-2.5 font-mono-num text-emerald-700">
                  {totalTransferQty}
                </td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-xs text-slate-500">
          يُحفظ ترتيب FIFO والتكلفة الأصلية لكل دفعة محوّلة بين الفروع تلقائياً.
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={lines.length === 0}
            onClick={() => handleExportCurrentTransfer('excel')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Excel
          </button>
          <button
            type="button"
            disabled={lines.length === 0}
            onClick={() => handleExportCurrentTransfer('pdf')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            PDF / طباعة
          </button>
          <button
            type="button"
            disabled={submitting || lines.length === 0 || !resolvedToBranchId}
            onClick={() => void handleCommitTransfer()}
            className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {submitting
              ? 'جاري تنفيذ التحويل...'
              : `تنفيذ التحويل وحفظ طبقات FIFO${lines.length > 0 ? ` (${lines.length})` : ''}`}
          </button>
        </div>
      </div>

      {/* Committed Transfers Archive */}
      <div className="pt-3 border-t border-slate-100 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-xs font-bold text-slate-900">
              سجل التحويلات المخزنية بين الفروع ({branchTransfers.length})
            </h4>
            <p className="text-[11px] text-slate-500">يمكنك طباعة أو تصدير أي سند تحويل أو كامل السجل بصيغة Excel أو PDF.</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={branchTransfers.length === 0}
              onClick={() => handleExportTransfersLog('excel')}
              className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              تصدير السجل Excel
            </button>
            <button
              type="button"
              disabled={branchTransfers.length === 0}
              onClick={() => handleExportTransfersLog('pdf')}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              طباعة السجل PDF
            </button>
          </div>
        </div>

        {branchTransfers.length > 0 ? (
          <div className="rounded-lg border border-slate-200 overflow-x-auto max-h-64 overflow-y-auto">
            <table className="w-full text-right text-[11px]">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 sticky top-0">
                <tr>
                  <th className="px-3 py-2 font-semibold">رقم التحويل</th>
                  <th className="px-3 py-2 font-semibold">التاريخ</th>
                  <th className="px-3 py-2 font-semibold">من / إلى</th>
                  <th className="px-3 py-2 font-semibold">المنتج</th>
                  <th className="px-3 py-2 font-semibold">اللون / المقاس</th>
                  <th className="px-3 py-2 font-semibold">الكمية</th>
                  <th className="px-3 py-2 font-semibold">التكلفة</th>
                  <th className="px-3 py-2 font-semibold text-center">إخراج</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {branchTransfers.slice(0, 25).map((tr) => {
                  const prod = snapshot.products.find((p) => p.id === tr.productId);
                  const fName = snapshot.branches.find((b) => b.id === tr.fromBranchId)?.code ?? tr.fromBranchId;
                  const tName = snapshot.branches.find((b) => b.id === tr.toBranchId)?.code ?? tr.toBranchId;
                  return (
                    <tr key={tr.id} className="hover:bg-slate-50/60">
                      <td className="px-3 py-2 font-mono-num font-semibold text-slate-900">{tr.transferNumber}</td>
                      <td className="px-3 py-2 font-mono-num text-slate-600">
                        {tr.createdAt.slice(0, 16).replace('T', ' ')}
                      </td>
                      <td className="px-3 py-2 text-slate-700 font-mono-num">
                        {fName} → {tName}
                      </td>
                      <td className="px-3 py-2 font-medium text-slate-900">{prod?.name ?? tr.productId}</td>
                      <td className="px-3 py-2 text-slate-600">
                        {[tr.color ?? '—', tr.size ? `مقاس ${tr.size}` : '—'].join(' / ')}
                      </td>
                      <td className="px-3 py-2 font-mono-num font-semibold text-slate-900">{tr.quantity}</td>
                      <td className="px-3 py-2 font-mono-num text-slate-700">{tr.totalCostOMR} <OmrSymbol /></td>
                      <td className="px-3 py-2">
                        <div className="inline-flex items-center justify-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleExportSingleTransfer(tr, 'excel')}
                            className="inline-flex items-center gap-0.5 rounded border border-emerald-200 bg-emerald-50 px-1.5 py-1 text-[10px] text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                            title="تصدير Excel"
                          >
                            <FileSpreadsheet className="w-3 h-3" />
                            Excel
                          </button>
                          <button
                            type="button"
                            onClick={() => handleExportSingleTransfer(tr, 'pdf')}
                            className="inline-flex items-center gap-0.5 rounded border border-slate-200 bg-white px-1.5 py-1 text-[10px] text-slate-700 hover:bg-slate-50 cursor-pointer"
                            title="طباعة أو تحميل PDF"
                          >
                            <Printer className="w-3 h-3" />
                            PDF
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="text-[11px] text-slate-500 py-2">لا توجد تحويلات مسجلة لهذا الفرع بعد.</div>
        )}
      </div>
    </div>
  );
};

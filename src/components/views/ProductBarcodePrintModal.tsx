import React, { useEffect, useMemo, useState } from 'react';
import { OmrSymbol, OmrText } from '../OmrSymbol.tsx';
import { Barcode, Minus, Plus, Printer, X } from 'lucide-react';
import { resolveCompanyLogoUrl } from '../../core/branding.ts';
import type { Product, VariantBarcodeEntry } from '../../core/types.ts';
import { buildBarcodeSvgSpec, getSuggestedEan13Fix } from '../../lib/barcodeSvg.ts';
import {
  A4_GRID_PRESETS,
  getGridPreset,
  printBarcodeSheetA4,
  type BarcodePrintOptions,
} from '../../lib/barcodePrint.ts';
import { isSafeImageSrc } from '../../lib/imageUtils.ts';

interface PrintableRow {
  rowKey: string;
  isBaseModel: boolean;
  label: string;
  color?: string;
  size?: string;
  sku?: string;
  barcode: string;
  selected: boolean;
  copies: number;
}

const BarcodeSvgPreview: React.FC<{ code: string; barHeight?: number }> = ({
  code,
  barHeight = 34,
}) => {
  const spec = useMemo(() => buildBarcodeSvgSpec(code, { barHeight, showText: true }), [code, barHeight]);

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 ${spec.viewBoxWidth} ${spec.viewBoxHeight}`}
      className="w-full h-full block"
      preserveAspectRatio="xMidYMid meet"
      shapeRendering="geometricPrecision"
      role="img"
      aria-label={`باركود ${spec.humanText}`}
    >
      <rect x={0} y={0} width={spec.viewBoxWidth} height={spec.viewBoxHeight} fill="#ffffff" />
      {spec.rects.map((r, idx) => (
        <rect key={idx} x={r.x} y={r.y} width={r.width} height={r.height} fill="#000000" />
      ))}
      {spec.texts.map((t, idx) => (
        <text
          key={idx}
          x={t.x}
          y={t.y}
          textAnchor="middle"
          fill="#000000"
          fontFamily="ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"
          fontSize={t.fontSize}
          fontWeight="600"
          letterSpacing={t.letterSpacing}
        >
          {t.text}
        </text>
      ))}
    </svg>
  );
};

interface ProductBarcodePrintModalProps {
  product: Product;
  variantDrafts: VariantBarcodeEntry[];
  onChangeVariantDrafts: React.Dispatch<React.SetStateAction<VariantBarcodeEntry[]>>;
  isCentralAdmin: boolean;
  companyName?: string;
  companyLogoUrl?: string;
  onClose: () => void;
  onSaveBarcodes: () => Promise<void>;
}

export const ProductBarcodePrintModal: React.FC<ProductBarcodePrintModalProps> = ({
  product,
  variantDrafts,
  onChangeVariantDrafts,
  isCentralAdmin,
  companyName,
  companyLogoUrl,
  onClose,
  onSaveBarcodes,
}) => {
  const [activeTab, setActiveTab] = useState<'table' | 'print'>('table');
  const [bulkCopies, setBulkCopies] = useState<string>('1');
  const [printNotice, setPrintNotice] = useState<string | null>(null);

  const hasProductImage = Boolean(product.images?.[0] && isSafeImageSrc(product.images[0]));
  const safeImageSrc = hasProductImage ? product.images![0] : '';

  const effectiveCompanyLogoUrl = resolveCompanyLogoUrl(companyLogoUrl);
  const hasCompanyLogo = Boolean(effectiveCompanyLogoUrl && isSafeImageSrc(effectiveCompanyLogoUrl));

  const [options, setOptions] = useState<BarcodePrintOptions>({
    showName: true,
    showImage: hasProductImage,
    showColor: true,
    showSize: true,
    showPrice: true,
    showSku: false,
    labelBorder: true,
    gridPresetId: 'auto',
    companyName,
    showCompanyName: false,
    companyLogoUrl: effectiveCompanyLogoUrl,
    showCompanyLogo: false,
  });

  // Track selection & copies independently per row key so edits to variantDrafts preserve counts
  const [rowSelection, setRowSelection] = useState<Record<string, { selected: boolean; copies: number }>>(() => {
    const initial: Record<string, { selected: boolean; copies: number }> = {};
    if (product.barcode?.trim()) {
      initial['__base__'] = { selected: variantDrafts.length === 0, copies: 1 };
    }
    variantDrafts.forEach((vb) => {
      initial[`v::${vb.color}::${vb.size}`] = { selected: true, copies: 1 };
    });
    return initial;
  });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const printableRows: PrintableRow[] = useMemo(() => {
    const rows: PrintableRow[] = [];
    if (product.barcode?.trim()) {
      const st = rowSelection['__base__'] ?? { selected: variantDrafts.length === 0, copies: 1 };
      rows.push({
        rowKey: '__base__',
        isBaseModel: true,
        label: 'الباركود العام للموديل',
        sku: product.sku,
        barcode: product.barcode.trim(),
        selected: st.selected,
        copies: st.copies,
      });
    }
    variantDrafts.forEach((vb) => {
      const key = `v::${vb.color}::${vb.size}`;
      const st = rowSelection[key] ?? { selected: true, copies: 1 };
      rows.push({
        rowKey: key,
        isBaseModel: false,
        label: `${vb.color} / مقاس ${vb.size}`,
        color: vb.color,
        size: vb.size,
        sku: vb.sku || product.sku,
        barcode: vb.barcode.trim(),
        selected: st.selected,
        copies: st.copies,
      });
    });
    return rows;
  }, [product.barcode, product.sku, variantDrafts, rowSelection]);

  const preset = getGridPreset(options.gridPresetId);

  const selectedItems = useMemo(
    () =>
      printableRows
        .filter((r) => r.selected && r.copies > 0 && r.barcode.length > 0)
        .map((r) => ({
          barcode: r.barcode,
          color: r.color,
          size: r.size,
          sku: r.sku,
          copies: r.copies,
        })),
    [printableRows],
  );

  const totalLabels = useMemo(
    () => selectedItems.reduce((sum, item) => sum + item.copies, 0),
    [selectedItems],
  );
  const totalPages = totalLabels > 0 ? Math.ceil(totalLabels / preset.perPage) : 0;

  const previewRow = useMemo(() => {
    return (
      printableRows.find((r) => r.selected && r.barcode.length > 0) ??
      printableRows.find((r) => r.barcode.length > 0) ??
      null
    );
  }, [printableRows]);

  const previewSpec = useMemo(() => {
    if (!previewRow?.barcode) return null;
    return buildBarcodeSvgSpec(previewRow.barcode, {
      barHeight: preset.barcodeHeightPx,
      showText: true,
    });
  }, [previewRow, preset.barcodeHeightPx]);

  const previewEanFix = useMemo(() => {
    if (!previewRow?.barcode) return null;
    return getSuggestedEan13Fix(previewRow.barcode);
  }, [previewRow]);

  const updateRowState = (rowKey: string, patch: Partial<{ selected: boolean; copies: number }>) => {
    setRowSelection((prev) => {
      const current = prev[rowKey] ?? { selected: false, copies: 1 };
      const nextCopies =
        patch.copies !== undefined
          ? Math.max(0, Math.min(500, Math.floor(patch.copies)))
          : current.copies;
      return {
        ...prev,
        [rowKey]: {
          selected: patch.selected !== undefined ? patch.selected : current.selected,
          copies: nextCopies,
        },
      };
    });
  };

  const handleSelectAll = (checked: boolean) => {
    setRowSelection((prev) => {
      const next = { ...prev };
      for (const r of printableRows) {
        const cur = next[r.rowKey] ?? { selected: checked, copies: 1 };
        next[r.rowKey] = {
          selected: checked,
          copies: checked && cur.copies === 0 ? 1 : cur.copies,
        };
      }
      return next;
    });
  };

  const handleApplyBulkCopies = () => {
    const parsed = Math.max(1, Math.min(500, Math.floor(Number(bulkCopies) || 1)));
    setBulkCopies(String(parsed));
    setRowSelection((prev) => {
      const next = { ...prev };
      let anySelected = false;
      for (const r of printableRows) {
        if (next[r.rowKey]?.selected) {
          anySelected = true;
          next[r.rowKey] = { selected: true, copies: parsed };
        }
      }
      if (!anySelected) {
        for (const r of printableRows) {
          next[r.rowKey] = { selected: true, copies: parsed };
        }
      }
      return next;
    });
  };

  const handleQuickPrintSingle = (vb: VariantBarcodeEntry) => {
    const targetKey = `v::${vb.color}::${vb.size}`;
    setRowSelection((prev) => {
      const next: Record<string, { selected: boolean; copies: number }> = {};
      for (const r of printableRows) {
        next[r.rowKey] = {
          selected: r.rowKey === targetKey,
          copies: r.rowKey === targetKey ? Math.max(1, prev[r.rowKey]?.copies || 1) : prev[r.rowKey]?.copies || 1,
        };
      }
      return next;
    });
    setActiveTab('print');
  };

  const handlePrintA4 = () => {
    setPrintNotice(null);
    if (selectedItems.length === 0 || totalLabels === 0) {
      setPrintNotice('يرجى تحديد باركود واحد على الأقل مع عدد نسخ أكبر من صفر.');
      return;
    }
    const ok = printBarcodeSheetA4({
      product,
      items: selectedItems,
      options: {
        ...options,
        companyName,
      },
    });
    if (ok) {
      setPrintNotice(
        `تم فتح معاينة ${totalLabels} ملصق باركود في ${totalPages} صفحة A4 (${preset.columns} × ${preset.rows}) — يمكنك التحميل كملف PDF أو الطباعة مباشرة.`,
      );
    } else {
      setPrintNotice('تعذر تجهيز صفحة الطباعة.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-3 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="الباركود والطباعة على ورق A4"
    >
      <div
        className="w-full max-w-4xl max-h-[92dvh] flex flex-col rounded-xl border border-slate-200 bg-white overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-slate-200 bg-slate-50">
          <div className="min-w-0">
            <h4 className="text-sm font-bold text-slate-900 truncate">
              باركود المنتج والطباعة — {product.name}
            </h4>
            <div className="text-[11px] font-mono-num text-slate-500">
              SKU: {product.sku} · الباركود العام: {product.barcode ?? '—'} · السعر: {product.sellPriceOMR} <OmrSymbol />
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="flex items-center gap-1 p-0.5 bg-slate-200/80 rounded-lg">
              <button
                type="button"
                onClick={() => setActiveTab('table')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap cursor-pointer transition-colors ${
                  activeTab === 'table' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Barcode className="w-3.5 h-3.5" />
                جدول الباركودات
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('print')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap cursor-pointer transition-colors ${
                  activeTab === 'print' ? 'bg-white text-emerald-800 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Printer className="w-3.5 h-3.5" />
                طباعة ملصقات A4
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 cursor-pointer"
              aria-label="إغلاق"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        {activeTab === 'table' ? (
          <div className="flex-1 min-h-0 overflow-x-auto overflow-y-auto">
            <table className="w-full text-right text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 sticky top-0">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">اللون</th>
                  <th className="px-4 py-2.5 font-semibold">المقاس</th>
                  <th className="px-4 py-2.5 font-semibold">SKU الفرعي</th>
                  <th className="px-4 py-2.5 font-semibold">باركود المقاس واللون</th>
                  <th className="px-4 py-2.5 font-semibold text-center whitespace-nowrap">طباعة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {variantDrafts.map((vb, idx) => (
                  <tr key={`${vb.color}-${vb.size}`} className="hover:bg-slate-50/70">
                    <td className="px-4 py-2 font-medium text-slate-900">{vb.color}</td>
                    <td className="px-4 py-2 font-mono-num text-slate-800">{vb.size}</td>
                    <td className="px-4 py-2 font-mono-num text-slate-500">{vb.sku ?? '—'}</td>
                    <td className="px-4 py-2">
                      {(() => {
                        const suggestedFix = getSuggestedEan13Fix(vb.barcode);
                        return (
                          <div className="space-y-1">
                            <input
                              type="text"
                              disabled={!isCentralAdmin}
                              value={vb.barcode}
                              onChange={(e) =>
                                onChangeVariantDrafts((prev) =>
                                  prev.map((row, i) => (i === idx ? { ...row, barcode: e.target.value } : row)),
                                )
                              }
                              className="w-44 rounded border border-slate-200 bg-white px-2.5 py-1 text-xs font-mono-num text-slate-900 disabled:bg-slate-50"
                              dir="ltr"
                            />
                            {suggestedFix && (
                              <div className="flex items-center gap-1.5 text-[10px] text-amber-700">
                                <span>
                                  رقم تحقق EAN-13 غير صحيح (المقترح:{' '}
                                  <span className="font-mono-num font-bold" dir="ltr">
                                    {suggestedFix}
                                  </span>
                                  )
                                </span>
                                {isCentralAdmin && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onChangeVariantDrafts((prev) =>
                                        prev.map((row, i) =>
                                          i === idx ? { ...row, barcode: suggestedFix } : row,
                                        ),
                                      )
                                    }
                                    className="underline font-bold text-amber-800 hover:text-amber-950 cursor-pointer"
                                  >
                                    تصحيح
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })()}
                    </td>
                    <td className="px-4 py-2 text-center">
                      <button
                        type="button"
                        onClick={() => handleQuickPrintSingle(vb)}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-emerald-700 hover:bg-emerald-50 whitespace-nowrap cursor-pointer"
                      >
                        <Printer className="w-3 h-3" />
                        طباعة A4
                      </button>
                    </td>
                  </tr>
                ))}
                {variantDrafts.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-4 py-6 text-center text-slate-500">
                      {product.barcode
                        ? 'لا توجد ألوان ومقاسات لهذا الموديل — يمكنك طباعة الباركود العام للمنتج من تبويب «طباعة ملصقات A4».'
                        : 'يرجى إضافة ألوان ومقاسات أو باركود عام للموديل أولاً.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {/* Options & Live Preview */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
              <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
                <div className="text-xs font-bold text-slate-900">خيارات العناصر الظاهرة على الملصق</div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  {(
                    [
                      { key: 'showName', label: 'اسم المنتج', disabled: false },
                      {
                        key: 'showImage',
                        label: hasProductImage ? 'صورة المنتج' : 'صورة المنتج (لا توجد)',
                        disabled: !hasProductImage,
                      },
                      { key: 'showSize', label: 'المقاس', disabled: false },
                      { key: 'showColor', label: 'اللون', disabled: false },
                      { key: 'showPrice', label: 'السعر (⃄)', disabled: false },
                      { key: 'showSku', label: 'رمز SKU', disabled: false },
                      ...(companyName?.trim()
                        ? [{ key: 'showCompanyName' as const, label: 'اسم المنشأة', disabled: false }]
                        : []),
                      { key: 'showCompanyLogo' as const, label: 'شعار الشركة', disabled: !hasCompanyLogo },
                      { key: 'labelBorder', label: 'إطار حدود القص', disabled: false },
                    ] as Array<{ key: keyof BarcodePrintOptions; label: string; disabled: boolean }>
                  ).map((opt) => (
                    <label
                      key={opt.key}
                      className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 bg-white select-none ${
                        opt.disabled
                          ? 'opacity-50 border-slate-200 cursor-not-allowed'
                          : options[opt.key]
                          ? 'border-emerald-300 bg-emerald-50/50 text-slate-900 cursor-pointer'
                          : 'border-slate-200 text-slate-700 hover:bg-slate-50 cursor-pointer'
                      }`}
                    >
                      <input
                        type="checkbox"
                        disabled={opt.disabled}
                        checked={Boolean(options[opt.key])}
                        onChange={(e) =>
                          setOptions((prev) => ({ ...prev, [opt.key]: e.target.checked }))
                        }
                        className="accent-emerald-600 cursor-pointer disabled:cursor-not-allowed"
                      />
                      <span className="text-[11px] font-medium leading-tight"><OmrText text={opt.label} /></span>
                    </label>
                  ))}
                </div>

                <div className="pt-1 flex flex-wrap items-end gap-3">
                  <div className="flex-1 min-w-0 w-full sm:w-auto sm:min-w-[220px]">
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      تخطيط صفحة A4 (عدد الملصقات في الورقة الواحدة)
                    </label>
                    <select
                      value={options.gridPresetId}
                      onChange={(e) => setOptions((prev) => ({ ...prev, gridPresetId: e.target.value }))}
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                    >
                      {A4_GRID_PRESETS.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              {/* Live Label Preview */}
              <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-slate-100/80 p-3.5 flex flex-col justify-between gap-2">
                <div className="flex items-center justify-between text-[11px] text-slate-600">
                  <span className="font-bold text-slate-800">معاينة مباشرة للملصق</span>
                  <span className="font-mono-num">
                    {options.gridPresetId === 'auto'
                      ? `توزيع تلقائي (حتى ${preset.perPage}/صفحة)`
                      : `${preset.columns}×${preset.rows} (${preset.perPage}/صفحة)`}
                  </span>
                </div>

                <div className="flex-1 flex items-center justify-center py-2">
                  {previewRow ? (
                    <div
                      className={`w-full max-w-[260px] bg-white rounded-lg px-3 py-2.5 flex flex-col justify-between gap-1.5 shadow-xs ${
                        options.labelBorder ? 'border border-dashed border-slate-400' : 'border border-slate-200'
                      }`}
                    >
                      {(options.showName ||
                        (options.showImage && safeImageSrc) ||
                        (options.showCompanyLogo && hasCompanyLogo) ||
                        (options.showCompanyName && companyName) ||
                        options.showPrice) && (
                        <div className="flex items-center gap-2 min-w-0">
                          {options.showImage && safeImageSrc && (
                            <img
                              src={safeImageSrc}
                              alt={product.name}
                              className="w-11 h-11 rounded object-cover border border-slate-200 shrink-0"
                            />
                          )}
                          <div className="min-w-0 flex-1 text-right">
                            {options.showCompanyLogo && hasCompanyLogo && (
                              <img
                                src={effectiveCompanyLogoUrl}
                                alt={companyName || 'شعار الشركة'}
                                className="max-h-6 max-w-[70px] object-contain mb-0.5"
                              />
                            )}
                            {options.showCompanyName && companyName && (
                              <div className="text-[10px] text-slate-500 truncate">{companyName}</div>
                            )}
                            {options.showName && (
                              <div className="text-xs font-extrabold text-slate-900 leading-tight line-clamp-2">
                                {product.name}
                              </div>
                            )}
                            {options.showPrice && (
                              <div className="text-[11px] font-bold font-mono-num text-emerald-700 mt-0.5" dir="ltr">
                                {product.sellPriceOMR} <OmrSymbol />
                              </div>
                            )}
                          </div>
                        </div>
                      )}

                      {((options.showColor && previewRow.color) ||
                        (options.showSize && previewRow.size) ||
                        options.showSku) && (
                        <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] font-bold text-slate-800 border-t border-slate-200 pt-1">
                          <div className="flex items-center gap-2">
                            {options.showColor && previewRow.color && (
                              <span>اللون: {previewRow.color}</span>
                            )}
                            {options.showSize && previewRow.size && (
                              <span>مقاس: {previewRow.size}</span>
                            )}
                          </div>
                          {options.showSku && (
                            <span className="font-mono-num text-slate-500" dir="ltr">
                              {previewRow.sku || product.sku}
                            </span>
                          )}
                        </div>
                      )}

                      <div
                        className={`w-full bg-white flex items-center justify-center ${
                          options.showName ||
                          (options.showImage && safeImageSrc) ||
                          (options.showCompanyLogo && hasCompanyLogo) ||
                          (options.showCompanyName && companyName) ||
                          options.showPrice ||
                          (options.showColor && previewRow.color) ||
                          (options.showSize && previewRow.size) ||
                          options.showSku
                            ? 'border-t border-slate-100 pt-1.5'
                            : 'py-1'
                        }`}
                      >
                        <div className="w-full h-[76px] max-w-[230px]">
                          <BarcodeSvgPreview
                            code={previewRow.barcode}
                            barHeight={preset.barcodeHeightPx}
                          />
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="text-xs text-slate-500">لا يوجد باركود متاح للمعاينة</div>
                  )}
                </div>

                {previewSpec && (
                  <div className="space-y-1 text-[10px]">
                    <div className="flex items-center justify-between text-slate-500">
                      <span>نوع الباركود المعتمد</span>
                      <span className="font-mono-num font-semibold text-slate-700" dir="ltr">
                        {previewSpec.symbology === 'EAN-13' ? 'EAN-13 (GS1)' : 'Code 128'}
                      </span>
                    </div>
                    {previewEanFix && (
                      <div className="rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-amber-800 leading-relaxed">
                        تنبيه: هذا الرمز مكون من 13 رقماً ولكن رقم التحقق الأخير غير مطابق لمعيار EAN-13 (يُطبع كـ Code 128).
                        الرقم الصحيح المقترح:{' '}
                        <span className="font-mono-num font-bold" dir="ltr">
                          {previewEanFix}
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Bulk Actions & Variants Quantities Table */}
            <div className="rounded-xl border border-slate-200 overflow-hidden bg-white">
              <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-slate-800">اختيار الباركودات وعدد النسخ</span>
                  <button
                    type="button"
                    onClick={() => handleSelectAll(true)}
                    className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    تحديد الكل
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectAll(false)}
                    className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    إلغاء الكل
                  </button>
                </div>

                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] text-slate-600">تطبيق عدد على المحدد:</span>
                  <input
                    type="number"
                    min={1}
                    max={500}
                    value={bulkCopies}
                    onChange={(e) => setBulkCopies(e.target.value)}
                    className="w-16 rounded border border-slate-200 bg-white px-2 py-1 text-xs font-mono-num text-center"
                  />
                  <button
                    type="button"
                    onClick={handleApplyBulkCopies}
                    className="rounded bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-800 cursor-pointer"
                  >
                    تطبيق
                  </button>
                </div>
              </div>

              <div className="max-h-60 overflow-x-auto overflow-y-auto">
                <table className="w-full text-right text-xs">
                  <thead className="bg-slate-50/80 text-slate-600 border-b border-slate-200 sticky top-0">
                    <tr>
                      <th className="px-3 py-2 w-10 text-center">تحديد</th>
                      <th className="px-3 py-2 font-semibold">الوصف / اللون والمقاس</th>
                      <th className="px-3 py-2 font-semibold">الباركود</th>
                      <th className="px-3 py-2 font-semibold text-center w-36">عدد النسخ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {printableRows.map((row) => (
                      <tr
                        key={row.rowKey}
                        className={row.selected ? 'bg-emerald-50/30' : 'hover:bg-slate-50/60'}
                      >
                        <td className="px-3 py-2 text-center">
                          <input
                            type="checkbox"
                            checked={row.selected}
                            onChange={(e) => updateRowState(row.rowKey, { selected: e.target.checked })}
                            className="accent-emerald-600 cursor-pointer"
                          />
                        </td>
                        <td className="px-3 py-2">
                          <div className="font-medium text-slate-900">{row.label}</div>
                          {row.sku && (
                            <div className="text-[10px] font-mono-num text-slate-500" dir="ltr">
                              {row.sku}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2 font-mono-num text-slate-700" dir="ltr">
                          {row.barcode}
                        </td>
                        <td className="px-3 py-2">
                          <div className="flex items-center justify-center gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                updateRowState(row.rowKey, {
                                  copies: Math.max(0, row.copies - 1),
                                  selected: row.copies - 1 > 0,
                                })
                              }
                              className="w-6 h-6 rounded border border-slate-200 bg-white flex items-center justify-center text-slate-600 hover:bg-slate-100 cursor-pointer"
                              aria-label="إنقاص النسخ"
                            >
                              <Minus className="w-3 h-3" />
                            </button>
                            <input
                              type="number"
                              min={0}
                              max={500}
                              value={row.copies}
                              onChange={(e) => {
                                const val = Math.max(0, Math.min(500, Math.floor(Number(e.target.value) || 0)));
                                updateRowState(row.rowKey, { copies: val, selected: val > 0 });
                              }}
                              className="w-14 rounded border border-slate-200 bg-white px-1.5 py-1 text-xs font-mono-num text-center text-slate-900"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                updateRowState(row.rowKey, {
                                  copies: Math.min(500, row.copies + 1),
                                  selected: true,
                                })
                              }
                              className="w-6 h-6 rounded border border-slate-200 bg-white flex items-center justify-center text-slate-600 hover:bg-slate-100 cursor-pointer"
                              aria-label="زيادة النسخ"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                    {printableRows.length === 0 && (
                      <tr>
                        <td colSpan={4} className="px-4 py-6 text-center text-slate-500">
                          لا توجد باركودات متاحة للطباعة لهذا المنتج.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {printNotice && (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                {printNotice}
              </div>
            )}
          </div>
        )}

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-t border-slate-200 bg-slate-50 text-xs">
          <div className="text-slate-600">
            {activeTab === 'table' ? (
              <span>كل باركود مخصص يطابق اللون والمقاس تلقائياً عند المسح في نقطة البيع.</span>
            ) : (
              <span className="font-medium">
                إجمالي الملصقات: <strong className="font-mono-num text-slate-900">{totalLabels}</strong> · صفحات A4:{' '}
                <strong className="font-mono-num text-slate-900">{totalPages}</strong>{' '}
                <span className="text-slate-500">
                  ({preset.columns} أعمدة × {preset.rows} صفوف)
                </span>
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              إغلاق
            </button>

            {activeTab === 'table' ? (
              <>
                <button
                  type="button"
                  onClick={() => setActiveTab('print')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 font-semibold text-emerald-800 hover:bg-emerald-100 whitespace-nowrap cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  طباعة الباركود (A4)
                </button>
                {isCentralAdmin && (
                  <button
                    type="button"
                    onClick={onSaveBarcodes}
                    className="rounded-lg bg-slate-900 px-3.5 py-1.5 font-semibold text-white hover:bg-slate-800 whitespace-nowrap cursor-pointer"
                  >
                    حفظ تعديلات الباركود
                  </button>
                )}
              </>
            ) : (
              <button
                type="button"
                onClick={handlePrintA4}
                disabled={totalLabels === 0}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-1.5 font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                معاينة PDF / طباعة A4 ({totalLabels})
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

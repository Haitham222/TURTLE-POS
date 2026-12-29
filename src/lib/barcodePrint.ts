import { resolveAbsoluteAssetUrl, resolveCompanyLogoUrl } from '../core/branding.ts';
import type { Product } from '../core/types.ts';
import { renderBarcodeSvgMarkup } from './barcodeSvg.ts';
import { isSafeImageSrc } from './imageUtils.ts';
import { OMR_SYMBOL_CSS, omrSymbolSvgHtml } from './omrSymbol.ts';
import { localizeHtmlForActiveLang, translateArToEn } from '../i18n/domTranslator.ts';
import { requestPrintPreview, sanitizePdfFilename } from './pdfEngine.ts';

export interface BarcodePrintItem {
  barcode: string;
  color?: string;
  size?: string;
  sku?: string;
  copies: number;
}

export interface A4GridPreset {
  id: string;
  label: string;
  columns: number;
  rows: number;
  perPage: number;
  barcodeHeightPx: number;
  barcodeMaxHeightMm: number;
  labelPadYmm: number;
  labelPadXmm: number;
  imageSizeMm: number;
  fontSizePx: number;
}

export const A4_GRID_PRESETS: A4GridPreset[] = [
  {
    id: '2x5',
    label: '2 × 5 (10 ملصقات / صفحة A4 — كبيرة)',
    columns: 2,
    rows: 5,
    perPage: 10,
    barcodeHeightPx: 38,
    barcodeMaxHeightMm: 22,
    labelPadYmm: 2.2,
    labelPadXmm: 2.8,
    imageSizeMm: 16,
    fontSizePx: 11,
  },
  {
    id: '3x8',
    label: '3 × 8 (24 ملصقاً / صفحة A4 — قياسية)',
    columns: 3,
    rows: 8,
    perPage: 24,
    barcodeHeightPx: 34,
    barcodeMaxHeightMm: 17,
    labelPadYmm: 1.8,
    labelPadXmm: 2.2,
    imageSizeMm: 12,
    fontSizePx: 9.5,
  },
  {
    id: '3x10',
    label: '3 × 10 (30 ملصقاً / صفحة A4 — متوسطة)',
    columns: 3,
    rows: 10,
    perPage: 30,
    barcodeHeightPx: 30,
    barcodeMaxHeightMm: 14.5,
    labelPadYmm: 1.4,
    labelPadXmm: 1.9,
    imageSizeMm: 9.5,
    fontSizePx: 8.5,
  },
  {
    id: '4x10',
    label: '4 × 10 (40 ملصقاً / صفحة A4 — مدمجة)',
    columns: 4,
    rows: 10,
    perPage: 40,
    barcodeHeightPx: 28,
    barcodeMaxHeightMm: 13,
    labelPadYmm: 1.3,
    labelPadXmm: 1.6,
    imageSizeMm: 8,
    fontSizePx: 7.8,
  },
  {
    id: '5x12',
    label: '5 × 12 (60 ملصقاً / صفحة A4 — صغيرة)',
    columns: 5,
    rows: 12,
    perPage: 60,
    barcodeHeightPx: 24,
    barcodeMaxHeightMm: 11.5,
    labelPadYmm: 1.1,
    labelPadXmm: 1.4,
    imageSizeMm: 6.2,
    fontSizePx: 6.8,
  },
];

export interface BarcodePrintOptions {
  showName: boolean;
  showImage: boolean;
  showColor: boolean;
  showSize: boolean;
  showPrice: boolean;
  showSku: boolean;
  labelBorder: boolean;
  gridPresetId: string;
  companyName?: string;
  showCompanyName?: boolean;
  companyLogoUrl?: string;
  showCompanyLogo?: boolean;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function getGridPreset(presetId: string): A4GridPreset {
  return A4_GRID_PRESETS.find((p) => p.id === presetId) ?? A4_GRID_PRESETS[1];
}

export function expandBarcodePrintQueue(items: BarcodePrintItem[]): Array<Omit<BarcodePrintItem, 'copies'>> {
  const expanded: Array<Omit<BarcodePrintItem, 'copies'>> = [];
  for (const item of items) {
    const code = item.barcode.trim();
    const count = Math.max(0, Math.min(500, Math.floor(item.copies || 0)));
    if (!code || count === 0) continue;
    for (let i = 0; i < count; i++) {
      expanded.push({
        barcode: code,
        color: item.color,
        size: item.size,
        sku: item.sku,
      });
    }
  }
  return expanded;
}

export function paginateLabels<T>(labels: T[], perPage: number): T[][] {
  if (labels.length === 0) return [];
  const safePerPage = Math.max(1, perPage);
  const pages: T[][] = [];
  for (let i = 0; i < labels.length; i += safePerPage) {
    pages.push(labels.slice(i, i + safePerPage));
  }
  return pages;
}

export function buildBarcodeSheetHtml(params: {
  product: Product;
  items: BarcodePrintItem[];
  options: BarcodePrintOptions;
}): string {
  const { product, items, options } = params;
  const preset = getGridPreset(options.gridPresetId);
  const expanded = expandBarcodePrintQueue(items);
  const pages = paginateLabels(expanded, preset.perPage);

  const safeImageSrc =
    options.showImage && product.images?.[0] && isSafeImageSrc(product.images[0])
      ? resolveAbsoluteAssetUrl(product.images[0])
      : '';
  const resolvedBrandLogo = options.showCompanyLogo
    ? resolveCompanyLogoUrl(options.companyLogoUrl)
    : '';
  const safeCompanyLogoSrc =
    resolvedBrandLogo && isSafeImageSrc(resolvedBrandLogo)
      ? resolveAbsoluteAssetUrl(resolvedBrandLogo)
      : '';

  const pageWidthMm = 210;
  const pageHeightMm = 297;
  const marginMm = 7;
  const gapMm = 2;
  const usableWidthMm = pageWidthMm - marginMm * 2;
  const usableHeightMm = pageHeightMm - marginMm * 2;
  const cellHeightMm = Number(
    ((usableHeightMm - gapMm * (preset.rows - 1)) / preset.rows).toFixed(2),
  );
  const cellWidthMm = Number(
    ((usableWidthMm - gapMm * (preset.columns - 1)) / preset.columns).toFixed(2),
  );

  // Cache SVG per unique barcode string to keep multi-copy HTML super fast & compact
  const svgCache = new Map<string, string>();
  const getSvg = (code: string) => {
    let cached = svgCache.get(code);
    if (!cached) {
      cached = renderBarcodeSvgMarkup(code, {
        barHeight: preset.barcodeHeightPx,
        showText: true,
      });
      svgCache.set(code, cached);
    }
    return cached;
  };

  const renderLabelCard = (lbl: Omit<BarcodePrintItem, 'copies'>) => {
    const variantBits: string[] = [];
    if (options.showColor && lbl.color) variantBits.push(`اللون: ${escapeHtml(lbl.color)}`);
    if (options.showSize && lbl.size) variantBits.push(`مقاس: ${escapeHtml(lbl.size)}`);
    const skuText = options.showSku ? escapeHtml(lbl.sku || product.sku) : '';
    const companyText =
      options.showCompanyName && options.companyName?.trim()
        ? escapeHtml(options.companyName.trim())
        : '';

    const hasTopMeta = Boolean(
      options.showName || safeImageSrc || companyText || safeCompanyLogoSrc || options.showPrice,
    );

    return `
      <div class="label${options.labelBorder ? ' bordered' : ''}">
        ${
          hasTopMeta
            ? `<div class="top">
                ${safeImageSrc ? `<img class="thumb" src="${escapeHtml(safeImageSrc)}" alt="" />` : ''}
                <div class="info">
                  ${safeCompanyLogoSrc ? `<img class="brand-logo" src="${escapeHtml(safeCompanyLogoSrc)}" alt="" />` : ''}
                  ${companyText ? `<div class="company">${companyText}</div>` : ''}
                  ${options.showName ? `<div class="pname">${escapeHtml(product.name)}</div>` : ''}
                  ${options.showPrice ? `<div class="price" dir="ltr">${escapeHtml(product.sellPriceOMR)} ${omrSymbolSvgHtml()}</div>` : ''}
                </div>
              </div>`
            : ''
        }
        ${
          variantBits.length > 0 || skuText
            ? `<div class="attrs">
                ${variantBits.map((b) => `<span>${b}</span>`).join('')}
                ${skuText ? `<span class="sku" dir="ltr">${skuText}</span>` : ''}
              </div>`
            : ''
        }
        <div class="bc">${getSvg(lbl.barcode)}</div>
      </div>
    `;
  };

  const pagesHtml = pages
    .map(
      (pageLabels, pIdx) => `
      <section class="sheet${pIdx < pages.length - 1 ? ' page-break' : ''}">
        ${pageLabels.map(renderLabelCard).join('')}
      </section>`,
    )
    .join('');

  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <title>طباعة باركود — ${escapeHtml(product.name)}</title>
  <style>
    @page {
      size: A4 portrait;
      margin: ${marginMm}mm;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    html, body {
      margin: 0;
      padding: 0;
      background: #ffffff;
      color: #0f172a;
      font-family: 'Segoe UI', Tahoma, Arial, sans-serif;
    }
    .sheet {
      width: ${usableWidthMm}mm;
      display: grid;
      grid-template-columns: repeat(${preset.columns}, ${cellWidthMm}mm);
      grid-auto-rows: ${cellHeightMm}mm;
      gap: ${gapMm}mm;
      align-content: start;
      justify-content: start;
    }
    .page-break {
      page-break-after: always;
      break-after: page;
    }
    .label {
      width: ${cellWidthMm}mm;
      height: ${cellHeightMm}mm;
      padding: ${preset.labelPadYmm}mm ${preset.labelPadXmm}mm;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      align-items: stretch;
      gap: 0.6mm;
      overflow: hidden;
      background: #ffffff;
      page-break-inside: avoid;
      break-inside: avoid;
      font-size: ${preset.fontSizePx}px;
      line-height: 1.22;
    }
    .label.bordered {
      border: 0.25mm dashed #94a3b8;
      border-radius: 1.4mm;
    }
    .top {
      display: flex;
      align-items: center;
      gap: 1.6mm;
      min-height: 0;
    }
    .thumb {
      width: ${preset.imageSizeMm}mm;
      height: ${preset.imageSizeMm}mm;
      object-fit: cover;
      border-radius: 0.8mm;
      border: 0.2mm solid #e2e8f0;
      flex-shrink: 0;
    }
    .info {
      min-width: 0;
      flex: 1;
      text-align: right;
    }
    .company {
      font-size: ${Math.max(6, preset.fontSizePx - 1.5)}px;
      color: #475569;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .pname {
      font-weight: 800;
      color: #0f172a;
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
      word-break: break-word;
    }
    .price {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-weight: 800;
      color: #065f46;
      text-align: right;
      margin-top: 0.4mm;
      white-space: nowrap;
    }
    .attrs {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 0.6mm 1.8mm;
      font-size: ${Math.max(6, preset.fontSizePx - 1)}px;
      color: #1e293b;
      font-weight: 700;
      border-top: 0.15mm solid #e2e8f0;
      padding-top: 0.5mm;
    }
    .sku {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      color: #475569;
      font-weight: 600;
    }
    .bc {
      flex: 1 1 auto;
      min-height: 0;
      width: 100%;
      display: flex;
      align-items: center;
      justify-content: center;
      background: #ffffff;
      padding: 0.5mm 0.4mm 0.2mm;
      border-top: 0.15mm solid #f1f5f9;
    }
    .label > .bc:first-child {
      border-top: none;
      padding-top: 0.2mm;
    }
    .brand-logo {
      max-height: ${Math.max(4.5, preset.imageSizeMm * 0.55).toFixed(1)}mm;
      max-width: ${Math.max(12, preset.imageSizeMm * 1.4).toFixed(1)}mm;
      object-fit: contain;
      display: block;
      margin-bottom: 0.4mm;
    }
    .bc svg {
      display: block;
      width: 100%;
      height: 100%;
      max-width: 100%;
      max-height: ${preset.barcodeMaxHeightMm}mm;
    }
    ${OMR_SYMBOL_CSS}
  </style>
</head>
<body>
  ${pagesHtml}
</body>
</html>`;
}

/**
 * Opens an organized A4 preview of barcode labels with both real multi-page A4 PDF
 * download and safe iframe printing (no 0x0 iframe bugs or window.open usage).
 */
export function printBarcodeSheetA4(params: {
  product: Product;
  items: BarcodePrintItem[];
  options: BarcodePrintOptions;
}): boolean {
  const expanded = expandBarcodePrintQueue(params.items);
  if (expanded.length === 0) return false;

  const preset = getGridPreset(params.options.gridPresetId);
  const totalPages = Math.ceil(expanded.length / Math.max(1, preset.perPage));
  const isEn = typeof window !== 'undefined' && window.localStorage?.getItem('turtle_erp_lang') === 'en';
  const html = localizeHtmlForActiveLang(buildBarcodeSheetHtml(params));
  const dateTag = new Date().toISOString().slice(0, 10);
  const rawTitle = `ملصقات باركود — ${params.product.name}`;
  const rawSubtitle = `${expanded.length} ملصق · ${totalPages} صفحة A4 (${preset.columns} × ${preset.rows})`;

  requestPrintPreview({
    title: isEn ? translateArToEn(rawTitle) : rawTitle,
    subtitle: isEn ? translateArToEn(rawSubtitle) : rawSubtitle,
    html,
    filename: sanitizePdfFilename(`barcodes-${params.product.sku || params.product.id}-${dateTag}.pdf`),
    orientation: 'portrait',
    pageSelector: '.sheet',
    marginMm: 7,
  });

  return true;
}

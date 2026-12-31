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

export const BARCODE_SHEET_MARGIN_MM = 2;
export const BARCODE_SHEET_GAP_MM = 1.2;
export const A4_PAGE_WIDTH_MM = 210;
export const A4_PAGE_HEIGHT_MM = 297;

export const A4_GRID_PRESETS: A4GridPreset[] = [
  {
    id: 'auto',
    label: 'توزيع تلقائي ذكي (يكبّر ويوزع بالتساوي على الصفحة A4)',
    columns: 3,
    rows: 8,
    perPage: 24,
    barcodeHeightPx: 42,
    barcodeMaxHeightMm: 28,
    labelPadYmm: 2,
    labelPadXmm: 2.4,
    imageSizeMm: 14,
    fontSizePx: 10.5,
  },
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
  return A4_GRID_PRESETS.find((p) => p.id === presetId) ?? A4_GRID_PRESETS[0];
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

export function paginateBalancedLabels<T>(labels: T[], maxPerPage: number): T[][] {
  if (labels.length === 0) return [];
  const safeMax = Math.max(1, maxPerPage);
  const pageCount = Math.ceil(labels.length / safeMax);
  const baseSize = Math.floor(labels.length / pageCount);
  const remainder = labels.length % pageCount;
  const pages: T[][] = [];
  let offset = 0;
  for (let i = 0; i < pageCount; i++) {
    const size = baseSize + (i < remainder ? 1 : 0);
    pages.push(labels.slice(offset, offset + size));
    offset += size;
  }
  return pages;
}

export interface AutoFitGridMetrics {
  columns: number;
  rows: number;
  cellWidthMm: number;
  cellHeightMm: number;
  labelPadYmm: number;
  labelPadXmm: number;
  imageSizeMm: number;
  fontSizePx: number;
  barcodeHeightPx: number;
  barcodeMaxHeightMm: number;
}

function clampNum(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

/**
 * Picks the optimal (columns x rows) grid for `count` labels so they are distributed evenly
 * across the entire usable A4 sheet with narrow margins and scaled cleanly to fill the space.
 */
export function computeAutoFitGrid(
  count: number,
  usableWidthMm = A4_PAGE_WIDTH_MM - BARCODE_SHEET_MARGIN_MM * 2,
  usableHeightMm = A4_PAGE_HEIGHT_MM - BARCODE_SHEET_MARGIN_MM * 2,
  gapMm = BARCODE_SHEET_GAP_MM,
): AutoFitGridMetrics {
  const safeCount = Math.max(1, Math.floor(count));
  const maxCols = safeCount === 1 ? 1 : Math.min(5, safeCount);
  const idealAspect = 1.55; // Ideal width/height ratio for a crisp barcode label card

  let bestCols = 1;
  let bestRows = safeCount;
  let bestScore = Number.POSITIVE_INFINITY;

  for (let cols = 1; cols <= maxCols; cols++) {
    const rows = Math.ceil(safeCount / cols);
    if (rows > 12 && safeCount <= 60) continue;
    const cellW = (usableWidthMm - gapMm * (cols - 1)) / cols;
    const cellH = (usableHeightMm - gapMm * (rows - 1)) / rows;
    if (cellW <= 0 || cellH <= 0) continue;

    const aspect = cellW / cellH;
    // Log-ratio penalty keeps labels nicely proportioned (neither razor-thin nor overly tall)
    const aspectPenalty = Math.abs(Math.log(aspect / idealAspect));
    // Slight penalty for empty slots so labels distribute as evenly as possible
    const emptySlots = cols * rows - safeCount;
    const wastePenalty = (emptySlots / safeCount) * 0.65;
    // Reward larger printable barcode cell area when aspect ratios are comparable
    const score = aspectPenalty + wastePenalty;

    if (score < bestScore) {
      bestScore = score;
      bestCols = cols;
      bestRows = rows;
    }
  }

  const cellWidthMm = Number(
    ((usableWidthMm - gapMm * (bestCols - 1)) / bestCols).toFixed(2),
  );
  const cellHeightMm = Number(
    ((usableHeightMm - gapMm * (bestRows - 1)) / bestRows).toFixed(2),
  );
  const minDim = Math.min(cellWidthMm, cellHeightMm);

  return {
    columns: bestCols,
    rows: bestRows,
    cellWidthMm,
    cellHeightMm,
    labelPadYmm: Number(clampNum(cellHeightMm * 0.055, 1.0, 5.5).toFixed(2)),
    labelPadXmm: Number(clampNum(cellWidthMm * 0.045, 1.2, 6.5).toFixed(2)),
    imageSizeMm: Number(clampNum(minDim * 0.32, 6.2, 34).toFixed(1)),
    fontSizePx: Number(clampNum(minDim * 0.24, 6.8, 22).toFixed(1)),
    barcodeHeightPx: Math.round(clampNum(cellHeightMm * 1.1, 24, 96)),
    barcodeMaxHeightMm: Number(clampNum(cellHeightMm * 0.44, 11.5, 90).toFixed(1)),
  };
}

export function buildBarcodeSheetHtml(params: {
  product: Product;
  items: BarcodePrintItem[];
  options: BarcodePrintOptions;
}): string {
  const { product, items, options } = params;
  const preset = getGridPreset(options.gridPresetId);
  const expanded = expandBarcodePrintQueue(items);
  // Split large counts evenly across pages so every page is balanced and nicely scaled
  const pages = paginateBalancedLabels(expanded, preset.perPage);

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

  const marginMm = BARCODE_SHEET_MARGIN_MM;
  const gapMm = BARCODE_SHEET_GAP_MM;
  const usableWidthMm = A4_PAGE_WIDTH_MM - marginMm * 2;
  const usableHeightMm = A4_PAGE_HEIGHT_MM - marginMm * 2;

  // Cache SVG per unique (code, barHeight) so multi-copy HTML stays fast & crisp
  const svgCache = new Map<string, string>();
  const getSvg = (code: string, barHeight: number) => {
    const key = `${code}::${barHeight}`;
    let cached = svgCache.get(key);
    if (!cached) {
      cached = renderBarcodeSvgMarkup(code, {
        barHeight,
        showText: true,
      });
      svgCache.set(key, cached);
    }
    return cached;
  };

  const renderLabelCard = (
    lbl: Omit<BarcodePrintItem, 'copies'>,
    metrics: AutoFitGridMetrics,
  ) => {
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
        <div class="bc">${getSvg(lbl.barcode, metrics.barcodeHeightPx)}</div>
      </div>
    `;
  };

  const pagesHtml = pages
    .map((pageLabels, pIdx) => {
      const m = computeAutoFitGrid(pageLabels.length, usableWidthMm, usableHeightMm, gapMm);
      const sheetStyle = [
        `grid-template-columns:repeat(${m.columns},minmax(0,1fr))`,
        `grid-template-rows:repeat(${m.rows},minmax(0,1fr))`,
        `--lbl-pad-y:${m.labelPadYmm}mm`,
        `--lbl-pad-x:${m.labelPadXmm}mm`,
        `--lbl-img:${m.imageSizeMm}mm`,
        `--lbl-font:${m.fontSizePx}px`,
        `--lbl-meta-font:${Math.max(6.2, m.fontSizePx - 1.2).toFixed(1)}px`,
        `--lbl-bc-max:${m.barcodeMaxHeightMm}mm`,
        `--lbl-logo-h:${Math.max(4.5, m.imageSizeMm * 0.55).toFixed(1)}mm`,
        `--lbl-logo-w:${Math.max(12, m.imageSizeMm * 1.45).toFixed(1)}mm`,
      ].join(';');

      return `
      <section class="sheet${pIdx < pages.length - 1 ? ' page-break' : ''}" style="${sheetStyle}">
        ${pageLabels.map((lbl) => renderLabelCard(lbl, m)).join('')}
      </section>`;
    })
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
      height: ${usableHeightMm}mm;
      display: grid;
      gap: ${gapMm}mm;
      align-items: stretch;
      justify-items: stretch;
      overflow: hidden;
    }
    .page-break {
      page-break-after: always;
      break-after: page;
    }
    .label {
      width: 100%;
      height: 100%;
      min-width: 0;
      min-height: 0;
      padding: var(--lbl-pad-y, 2mm) var(--lbl-pad-x, 2.4mm);
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      align-items: stretch;
      gap: 0.8mm;
      overflow: hidden;
      background: #ffffff;
      color: #000000;
      page-break-inside: avoid;
      break-inside: avoid;
      font-size: var(--lbl-font, 10px);
      line-height: 1.2;
    }
    .label.bordered {
      border: 0.25mm dashed #000000;
      border-radius: 1.2mm;
    }
    .top {
      display: flex;
      align-items: center;
      gap: 1.8mm;
      min-height: 0;
    }
    .thumb {
      width: var(--lbl-img, 12mm);
      height: var(--lbl-img, 12mm);
      object-fit: cover;
      border-radius: 0.8mm;
      border: 0.2mm solid #000000;
      flex-shrink: 0;
    }
    .info {
      min-width: 0;
      flex: 1;
      text-align: right;
    }
    .company {
      font-size: var(--lbl-meta-font, 8px);
      color: #000000;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .pname {
      font-weight: 800;
      color: #000000;
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
      word-break: break-word;
    }
    .price {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-weight: 800;
      color: #000000;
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
      font-size: var(--lbl-meta-font, 8.5px);
      color: #000000;
      font-weight: 700;
      border-top: 0.15mm solid #000000;
      padding-top: 0.5mm;
    }
    .sku {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      color: #000000;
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
      border-top: 0.15mm solid #000000;
    }
    .label > .bc:first-child {
      border-top: none;
      padding-top: 0.2mm;
    }
    .brand-logo {
      max-height: var(--lbl-logo-h, 7mm);
      max-width: var(--lbl-logo-w, 18mm);
      object-fit: contain;
      display: block;
      margin-bottom: 0.4mm;
    }
    .bc svg {
      display: block;
      width: 100%;
      height: 100%;
      max-width: 100%;
      max-height: var(--lbl-bc-max, 22mm);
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
  const pages = paginateBalancedLabels(expanded, preset.perPage);
  const totalPages = pages.length;
  const firstPageGrid = computeAutoFitGrid(pages[0]?.length ?? expanded.length);
  const isEn = typeof window !== 'undefined' && window.localStorage?.getItem('turtle_erp_lang') === 'en';
  const html = localizeHtmlForActiveLang(buildBarcodeSheetHtml(params));
  const dateTag = new Date().toISOString().slice(0, 10);
  const rawTitle = `ملصقات باركود — ${params.product.name}`;
  const rawSubtitle =
    totalPages > 1
      ? `${expanded.length} ملصق · ${totalPages} صفحات متوازنة (${firstPageGrid.columns} × ${firstPageGrid.rows} بأقرب هامش)`
      : `${expanded.length} ملصق · صفحة A4 واحدة موزعة بالتساوي (${firstPageGrid.columns} × ${firstPageGrid.rows})`;

  requestPrintPreview({
    title: isEn ? translateArToEn(rawTitle) : rawTitle,
    subtitle: isEn ? translateArToEn(rawSubtitle) : rawSubtitle,
    html,
    filename: sanitizePdfFilename(`barcodes-${params.product.sku || params.product.id}-${dateTag}.pdf`),
    orientation: 'portrait',
    pageSelector: '.sheet',
    marginMm: BARCODE_SHEET_MARGIN_MM,
  });

  return true;
}

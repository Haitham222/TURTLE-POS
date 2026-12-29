import * as XLSX from 'xlsx';
import { resolveAbsoluteAssetUrl, resolveCompanyLogoUrl } from '../core/branding.ts';
import type { ReportDataset } from '../core/reportsEngine.ts';
import type { CompanyProfile } from '../core/types.ts';
import {
  downloadHtmlDocumentAsPdf,
  requestPrintPreview,
  sanitizePdfFilename,
} from './pdfEngine.ts';
import { isSafeImageSrc } from './imageUtils.ts';
import { localizeHtmlForActiveLang } from '../i18n/domTranslator.ts';
import { currencySymbolHtml, OMR_SYMBOL_CSS, replaceOmrInEscapedHtml } from './omrSymbol.ts';

export interface ReportBranchCurrencyMeta {
  countryNameAr: string;
  currencyCode: string;
  shortSymbol: string;
  rateToOMR: string;
  decimals: number;
  isBaseOMR: boolean;
}

export interface ReportExportMeta {
  companyProfile?: CompanyProfile;
  branchScopeLabel: string;
  dateRangeLabel: string;
  generatedAt?: string;
  branchCurrency?: ReportBranchCurrencyMeta;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function toExcelCellValue(val: string | number | undefined, colType?: string): string | number {
  if (val === undefined || val === null) return '';
  if (typeof val === 'number') return val;
  if (colType === 'omr' || colType === 'number') {
    const num = Number(val);
    if (Number.isFinite(num) && val.trim() !== '') return num;
  }
  // Prevent spreadsheet formula injection when exported files are opened in Excel/Sheets
  if (/^[=+\-@\t\r]/.test(val)) {
    return `'${val}`;
  }
  return val;
}

function buildWorksheetForDataset(dataset: ReportDataset, meta: ReportExportMeta): XLSX.WorkSheet {
  const generatedStr = (meta.generatedAt ?? new Date().toISOString()).slice(0, 16).replace('T', ' ');
  const companyTitle = meta.companyProfile?.companyName || 'TURTLE ERP للأحذية';
  const metaParts: string[] = [
    `النطاق / الفرع: ${meta.branchScopeLabel}`,
    `الفترة: ${meta.dateRangeLabel}`,
    `تاريخ الإصدار: ${generatedStr}`,
  ];
  if (meta.companyProfile?.vatNumber) {
    metaParts.push(`الرقم الضريبي: ${meta.companyProfile.vatNumber}`);
  }
  if (meta.companyProfile?.phone) {
    metaParts.push(`هاتف: ${meta.companyProfile.phone}`);
  }
  if (meta.branchCurrency && !meta.branchCurrency.isBaseOMR) {
    metaParts.push(
      `عملة الفرع: ${meta.branchCurrency.countryNameAr} (${meta.branchCurrency.currencyCode} ${meta.branchCurrency.shortSymbol}) — 1 ${meta.branchCurrency.currencyCode} = ${meta.branchCurrency.rateToOMR} OMR`,
    );
  }

  const aoa: Array<Array<string | number>> = [
    [companyTitle],
    [dataset.title],
    metaParts,
    [],
    dataset.columns.map((c) => c.label),
  ];

  for (const row of dataset.rows) {
    aoa.push(dataset.columns.map((c) => toExcelCellValue(row[c.key], c.type)));
  }

  if (dataset.totalsRow) {
    aoa.push(dataset.columns.map((c) => toExcelCellValue(dataset.totalsRow?.[c.key], c.type)));
  }

  const ws = XLSX.utils.aoa_to_sheet(aoa);

  // Merge top title & subtitle rows cleanly across all columns
  const lastColIdx = Math.max(0, dataset.columns.length - 1);
  ws['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: lastColIdx } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: lastColIdx } },
  ];

  // Auto-size columns to prevent truncation in Excel
  ws['!cols'] = dataset.columns.map((col) => {
    let maxLen = col.label.length + 4;
    for (const row of dataset.rows) {
      const s = String(row[col.key] ?? '');
      if (s.length + 3 > maxLen) maxLen = s.length + 3;
    }
    if (dataset.totalsRow) {
      const ts = String(dataset.totalsRow[col.key] ?? '');
      if (ts.length + 3 > maxLen) maxLen = ts.length + 3;
    }
    return { wch: Math.min(42, Math.max(12, maxLen)) };
  });

  // Format numeric cells with 3 decimals for OMR / quantities
  const startDataRow = 5;
  const endDataRow = 5 + dataset.rows.length + (dataset.totalsRow ? 1 : 0);
  dataset.columns.forEach((col, cIdx) => {
    if (col.type !== 'omr' && col.type !== 'number') return;
    const fmt = col.type === 'omr' ? '0.000' : '0.###';
    for (let r = startDataRow; r < endDataRow; r++) {
      const addr = XLSX.utils.encode_cell({ r, c: cIdx });
      const cell = ws[addr];
      if (cell && cell.t === 'n') {
        cell.z = fmt;
      }
    }
  });

  // Right-to-left worksheet view for Arabic readability
  ws['!views'] = [{ RTL: true }];
  return ws;
}

export function exportReportToExcel(dataset: ReportDataset, meta: ReportExportMeta): void {
  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };
  const ws = buildWorksheetForDataset(dataset, meta);
  const safeSheet = dataset.sheetName.slice(0, 31);
  XLSX.utils.book_append_sheet(wb, ws, safeSheet);

  const dateTag = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `report-${dataset.type}-${dateTag}.xlsx`);
}

export function exportAllReportsToExcel(
  datasets: ReportDataset[],
  meta: ReportExportMeta,
  filePrefix = 'sales-expenses-full-report',
): void {
  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };
  for (const ds of datasets) {
    const ws = buildWorksheetForDataset(ds, meta);
    XLSX.utils.book_append_sheet(wb, ws, ds.sheetName.slice(0, 31));
  }
  const dateTag = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `${filePrefix}-${dateTag}.xlsx`);
}

/**
 * Builds a print-ready RTL Arabic A4 HTML document with embedded company logo,
 * summary cards, and properly formatted tables.
 */
export function buildOrganizedPdfReportHtml(dataset: ReportDataset, meta: ReportExportMeta): string {
  const companyName = escapeHtml(meta.companyProfile?.companyName || 'TURTLE ERP للأحذية');
  const vatNumber = meta.companyProfile?.vatNumber ? escapeHtml(meta.companyProfile.vatNumber) : '';
  const phone = meta.companyProfile?.phone ? escapeHtml(meta.companyProfile.phone) : '';
  const effectiveLogo = resolveCompanyLogoUrl(meta.companyProfile?.logoDataUrl);
  const logoSrc =
    meta.companyProfile?.showLogoOnReceipt !== false &&
    effectiveLogo &&
    isSafeImageSrc(effectiveLogo)
      ? resolveAbsoluteAssetUrl(effectiveLogo)
      : '';
  const generatedStr = (meta.generatedAt ?? new Date().toISOString()).slice(0, 16).replace('T', ' ');

  const summaryHtml = dataset.summaryMetrics
    .map(
      (m) => `
      <div class="metric">
        <div class="metric-label">${replaceOmrInEscapedHtml(escapeHtml(m.label))}</div>
        <div class="metric-val ${m.tone === 'emerald' ? 'pos' : m.tone === 'red' ? 'neg' : ''}">${replaceOmrInEscapedHtml(escapeHtml(m.value))}</div>
      </div>`,
    )
    .join('');

  const headerCells = dataset.columns.map((c) => `<th>${replaceOmrInEscapedHtml(escapeHtml(c.label))}</th>`).join('');
  const bodyRows = dataset.rows
    .map((row) => {
      const tds = dataset.columns
        .map((c) => {
          const val = replaceOmrInEscapedHtml(escapeHtml(String(row[c.key] ?? '')));
          const cls =
            c.type === 'omr' || c.type === 'number' || c.type === 'percent'
              ? 'num'
              : c.align === 'left'
              ? 'ltr'
              : '';
          return `<td class="${cls}">${val}</td>`;
        })
        .join('');
      return `<tr>${tds}</tr>`;
    })
    .join('');

  const totalsHtml = dataset.totalsRow
    ? `<tfoot><tr>${dataset.columns
        .map((c) => {
          const val = replaceOmrInEscapedHtml(escapeHtml(String(dataset.totalsRow?.[c.key] ?? '')));
          const cls = c.type === 'omr' || c.type === 'number' || c.type === 'percent' ? 'num' : '';
          return `<td class="${cls}">${val}</td>`;
        })
        .join('')}</tr></tfoot>`
    : '';

  const html = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(dataset.title)}</title>
  <style>
    @page { size: A4 landscape; margin: 12mm; }
    * { box-sizing: border-box; }
    body {
      font-family: 'Segoe UI', Tahoma, Arial, sans-serif;
      color: #0f172a;
      background: #fff;
      margin: 0;
      padding: 12mm;
      font-size: 11px;
      line-height: 1.45;
      text-rendering: geometricPrecision;
      -webkit-font-smoothing: antialiased;
    }
    @media print {
      body { padding: 0; }
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      border-bottom: 2px solid #0f172a;
      padding-bottom: 10px;
      margin-bottom: 12px;
      gap: 16px;
    }
    .brand { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; }
    .brand img { max-height: 54px; max-width: 120px; object-fit: contain; }
    .company { font-size: 15px; font-weight: 800; color: #0f172a; }
    .report-title { font-size: 13px; font-weight: 700; color: #065f46; margin-top: 2px; }
    .report-sub { font-size: 10px; color: #475569; margin-top: 2px; }
    .meta { text-align: left; font-size: 10px; color: #334155; }
    .meta div { margin-bottom: 2px; }
    .metrics {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
      gap: 8px;
      margin-bottom: 12px;
    }
    .metric {
      border: 1px solid #e2e8f0;
      background: #f8fafc;
      border-radius: 6px;
      padding: 6px 10px;
    }
    .metric-label { font-size: 9.5px; color: #64748b; }
    .metric-val { font-size: 12px; font-weight: 700; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; margin-top: 2px; }
    .metric-val.pos { color: #047857; }
    .metric-val.neg { color: #b91c1c; }
    table { width: 100%; border-collapse: collapse; font-size: 10px; }
    thead { display: table-header-group; }
    tr { break-inside: avoid; page-break-inside: avoid; }
    th {
      background: #f1f5f9;
      color: #1e293b;
      font-weight: 700;
      text-align: right;
      border: 1px solid #cbd5e1;
      padding: 6px 7px;
      white-space: nowrap;
    }
    td {
      border: 1px solid #e2e8f0;
      padding: 5px 7px;
      vertical-align: top;
      word-break: break-word;
      overflow-wrap: anywhere;
    }
    tbody tr:nth-child(even) { background: #fafafa; }
    td.num {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      direction: ltr;
      text-align: left;
      white-space: nowrap;
    }
    td.ltr { direction: ltr; text-align: left; }
    tfoot td {
      background: #f1f5f9;
      border-top: 2px solid #0f172a;
      font-weight: 800;
      padding: 6px 7px;
    }
    .footer {
      margin-top: 12px;
      padding-top: 6px;
      border-top: 1px solid #e2e8f0;
      font-size: 9.5px;
      color: #64748b;
      display: flex;
      justify-content: space-between;
    }
    ${OMR_SYMBOL_CSS}
  </style>
</head>
<body>
  <div class="header">
    <div class="brand">
      ${logoSrc ? `<img src="${escapeHtml(logoSrc)}" alt="${companyName}" />` : ''}
      <div>
        <div class="company">${companyName}</div>
        <div class="report-title">${replaceOmrInEscapedHtml(escapeHtml(dataset.title))}</div>
        <div class="report-sub">${replaceOmrInEscapedHtml(escapeHtml(dataset.subtitle))}</div>
      </div>
    </div>
    <div class="meta">
      <div><strong>النطاق:</strong> ${escapeHtml(meta.branchScopeLabel)}</div>
      <div><strong>الفترة:</strong> ${escapeHtml(meta.dateRangeLabel)}</div>
      ${vatNumber ? `<div><strong>الرقم الضريبي:</strong> ${vatNumber}</div>` : ''}
      ${phone ? `<div><strong>الهاتف:</strong> <span dir="ltr">${phone}</span></div>` : ''}
      ${
        meta.branchCurrency && !meta.branchCurrency.isBaseOMR
          ? `<div><strong>عملة الفرع:</strong> ${escapeHtml(meta.branchCurrency.currencyCode)} (${currencySymbolHtml(meta.branchCurrency.currencyCode)}) · 1 = ${escapeHtml(meta.branchCurrency.rateToOMR)} ${currencySymbolHtml('OMR')}</div>`
          : ''
      }
      <div><strong>تاريخ الإصدار:</strong> <span dir="ltr">${escapeHtml(generatedStr)}</span></div>
    </div>
  </div>

  <div class="metrics">${summaryHtml}</div>

  <table>
    <thead><tr>${headerCells}</tr></thead>
    <tbody>
      ${bodyRows || `<tr><td colspan="${dataset.columns.length}" style="text-align:center;padding:18px;color:#64748b;">لا توجد بيانات ضمن معايير البحث والفترة المحددة.</td></tr>`}
    </tbody>
    ${totalsHtml}
  </table>

  <div class="footer">
    <span>عدد السجلات: ${dataset.rows.length}</span>
    <span>تقرير مُستخرج آلياً من ${companyName}</span>
  </div>
</body>
</html>`;

  return localizeHtmlForActiveLang(html);
}

export async function downloadReportPdf(
  dataset: ReportDataset,
  meta: ReportExportMeta,
): Promise<void> {
  const html = buildOrganizedPdfReportHtml(dataset, meta);
  const dateTag = new Date().toISOString().slice(0, 10);
  await downloadHtmlDocumentAsPdf({
    html,
    filename: sanitizePdfFilename(`report-${dataset.type}-${dateTag}.pdf`),
    orientation: 'landscape',
    marginMm: 12,
  });
}

/**
 * Opens the unified in-app PDF & Print Preview modal with both real PDF download
 * and properly sized iframe printing.
 */
export function printOrganizedPdfReport(dataset: ReportDataset, meta: ReportExportMeta): void {
  const html = buildOrganizedPdfReportHtml(dataset, meta);
  const dateTag = new Date().toISOString().slice(0, 10);
  requestPrintPreview({
    title: dataset.title,
    subtitle: `${meta.branchScopeLabel} · ${meta.dateRangeLabel}`,
    html,
    filename: sanitizePdfFilename(`report-${dataset.type}-${dateTag}.pdf`),
    orientation: 'landscape',
    marginMm: 12,
  });
}

function renderDatasetSectionBodyHtml(dataset: ReportDataset): string {
  const summaryHtml = dataset.summaryMetrics
    .map(
      (m) => `
      <div class="metric">
        <div class="metric-label">${replaceOmrInEscapedHtml(escapeHtml(m.label))}</div>
        <div class="metric-val ${m.tone === 'emerald' ? 'pos' : m.tone === 'red' ? 'neg' : ''}">${replaceOmrInEscapedHtml(escapeHtml(m.value))}</div>
      </div>`,
    )
    .join('');

  const headerCells = dataset.columns
    .map((c) => `<th>${replaceOmrInEscapedHtml(escapeHtml(c.label))}</th>`)
    .join('');

  const bodyRows = dataset.rows
    .map((row) => {
      const tds = dataset.columns
        .map((c) => {
          const val = replaceOmrInEscapedHtml(escapeHtml(String(row[c.key] ?? '')));
          const cls =
            c.type === 'omr' || c.type === 'number' || c.type === 'percent'
              ? 'num'
              : c.align === 'left'
              ? 'ltr'
              : '';
          return `<td class="${cls}">${val}</td>`;
        })
        .join('');
      return `<tr>${tds}</tr>`;
    })
    .join('');

  const totalsHtml = dataset.totalsRow
    ? `<tfoot><tr>${dataset.columns
        .map((c) => {
          const val = replaceOmrInEscapedHtml(escapeHtml(String(dataset.totalsRow?.[c.key] ?? '')));
          const cls = c.type === 'omr' || c.type === 'number' || c.type === 'percent' ? 'num' : '';
          return `<td class="${cls}">${val}</td>`;
        })
        .join('')}</tr></tfoot>`
    : '';

  return `
    <div class="metrics">${summaryHtml}</div>
    <table>
      <thead><tr>${headerCells}</tr></thead>
      <tbody>
        ${bodyRows || `<tr><td colspan="${dataset.columns.length}" style="text-align:center;padding:14px;color:#64748b;">لا توجد بيانات مسجلة في هذا القسم.</td></tr>`}
      </tbody>
      ${totalsHtml}
    </table>
    <div class="section-foot">عدد السجلات: ${dataset.rows.length}</div>
  `;
}

/**
 * Builds a single cohesive print-ready RTL Arabic A4 landscape HTML document containing
 * multiple report datasets (e.g. all Accounting statements, ledgers, journals, and Fixed Assets).
 */
export function buildOrganizedMultiSectionPdfReportHtml(params: {
  title: string;
  subtitle: string;
  datasets: ReportDataset[];
  meta: ReportExportMeta;
}): string {
  const { title, subtitle, datasets, meta } = params;
  const companyName = escapeHtml(meta.companyProfile?.companyName || 'TURTLE ERP للأحذية');
  const vatNumber = meta.companyProfile?.vatNumber ? escapeHtml(meta.companyProfile.vatNumber) : '';
  const phone = meta.companyProfile?.phone ? escapeHtml(meta.companyProfile.phone) : '';
  const effectiveLogo = resolveCompanyLogoUrl(meta.companyProfile?.logoDataUrl);
  const logoSrc =
    meta.companyProfile?.showLogoOnReceipt !== false &&
    effectiveLogo &&
    isSafeImageSrc(effectiveLogo)
      ? resolveAbsoluteAssetUrl(effectiveLogo)
      : '';
  const generatedStr = (meta.generatedAt ?? new Date().toISOString()).slice(0, 16).replace('T', ' ');

  const tocHtml = datasets
    .map(
      (ds, idx) =>
        `<span class="toc-item">${idx + 1}. ${replaceOmrInEscapedHtml(escapeHtml(ds.sheetName))} (${ds.rows.length})</span>`,
    )
    .join('');

  const sectionsHtml = datasets
    .map(
      (ds, idx) => `
      <section class="report-section ${idx > 0 ? 'page-break' : ''}">
        <div class="section-head">
          <div class="section-title">${idx + 1}. ${replaceOmrInEscapedHtml(escapeHtml(ds.title))}</div>
          <div class="section-sub">${replaceOmrInEscapedHtml(escapeHtml(ds.subtitle))}</div>
        </div>
        ${renderDatasetSectionBodyHtml(ds)}
      </section>`,
    )
    .join('');

  return localizeHtmlForActiveLang(`<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
  <style>
    @page { size: A4 landscape; margin: 12mm; }
    * { box-sizing: border-box; }
    body {
      font-family: 'Segoe UI', Tahoma, Arial, sans-serif;
      color: #0f172a;
      background: #fff;
      margin: 0;
      padding: 12mm;
      font-size: 10.5px;
      line-height: 1.4;
      text-rendering: geometricPrecision;
      -webkit-font-smoothing: antialiased;
    }
    @media print {
      body { padding: 0; }
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      border-bottom: 2px solid #0f172a;
      padding-bottom: 10px;
      margin-bottom: 10px;
      gap: 16px;
    }
    .brand { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; }
    .brand img { max-height: 50px; max-width: 120px; object-fit: contain; }
    .company { font-size: 15px; font-weight: 800; color: #0f172a; }
    .report-title { font-size: 13px; font-weight: 700; color: #065f46; margin-top: 2px; }
    .report-sub { font-size: 10px; color: #475569; margin-top: 2px; }
    .meta { text-align: left; font-size: 10px; color: #334155; }
    .meta div { margin-bottom: 2px; }
    .toc {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin-bottom: 14px;
      padding: 8px 10px;
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 6px;
      font-size: 9.5px;
      color: #334155;
    }
    .toc-item {
      padding: 2px 7px;
      background: #fff;
      border: 1px solid #cbd5e1;
      border-radius: 4px;
      font-weight: 600;
    }
    .report-section { margin-bottom: 22px; }
    .section-head {
      border-right: 4px solid #0f172a;
      padding-right: 8px;
      margin-bottom: 8px;
      margin-top: 6px;
    }
    .section-title { font-size: 12.5px; font-weight: 800; color: #0f172a; }
    .section-sub { font-size: 9.5px; color: #64748b; margin-top: 1px; }
    .metrics {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
      gap: 7px;
      margin-bottom: 10px;
    }
    .metric {
      border: 1px solid #e2e8f0;
      background: #f8fafc;
      border-radius: 6px;
      padding: 5px 9px;
    }
    .metric-label { font-size: 9px; color: #64748b; }
    .metric-val { font-size: 11.5px; font-weight: 700; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; margin-top: 1px; }
    .metric-val.pos { color: #047857; }
    .metric-val.neg { color: #b91c1c; }
    table { width: 100%; border-collapse: collapse; font-size: 9.5px; }
    thead { display: table-header-group; }
    tr { break-inside: avoid; page-break-inside: avoid; }
    th {
      background: #f1f5f9;
      color: #1e293b;
      font-weight: 700;
      text-align: right;
      border: 1px solid #cbd5e1;
      padding: 5px 6px;
      white-space: nowrap;
    }
    td {
      border: 1px solid #e2e8f0;
      padding: 4px 6px;
      vertical-align: top;
      word-break: break-word;
      overflow-wrap: anywhere;
    }
    tbody tr:nth-child(even) { background: #fafafa; }
    td.num {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      direction: ltr;
      text-align: left;
      white-space: nowrap;
    }
    td.ltr { direction: ltr; text-align: left; }
    tfoot td {
      background: #f1f5f9;
      border-top: 2px solid #0f172a;
      font-weight: 800;
      padding: 5px 6px;
    }
    .section-foot {
      margin-top: 4px;
      font-size: 9px;
      color: #64748b;
      text-align: left;
    }
    .footer {
      margin-top: 14px;
      padding-top: 6px;
      border-top: 1px solid #e2e8f0;
      font-size: 9px;
      color: #64748b;
      display: flex;
      justify-content: space-between;
    }
    @media print {
      .page-break { page-break-before: always; break-before: page; }
    }
    ${OMR_SYMBOL_CSS}
  </style>
</head>
<body>
  <div class="header">
    <div class="brand">
      ${logoSrc ? `<img src="${escapeHtml(logoSrc)}" alt="${companyName}" />` : ''}
      <div>
        <div class="company">${companyName}</div>
        <div class="report-title">${replaceOmrInEscapedHtml(escapeHtml(title))}</div>
        <div class="report-sub">${replaceOmrInEscapedHtml(escapeHtml(subtitle))}</div>
      </div>
    </div>
    <div class="meta">
      <div><strong>النطاق:</strong> ${escapeHtml(meta.branchScopeLabel)}</div>
      <div><strong>الفترة:</strong> ${escapeHtml(meta.dateRangeLabel)}</div>
      ${vatNumber ? `<div><strong>الرقم الضريبي:</strong> ${vatNumber}</div>` : ''}
      ${phone ? `<div><strong>الهاتف:</strong> <span dir="ltr">${phone}</span></div>` : ''}
      ${
        meta.branchCurrency && !meta.branchCurrency.isBaseOMR
          ? `<div><strong>عملة الفرع:</strong> ${escapeHtml(meta.branchCurrency.currencyCode)} (${currencySymbolHtml(meta.branchCurrency.currencyCode)}) · 1 = ${escapeHtml(meta.branchCurrency.rateToOMR)} ${currencySymbolHtml('OMR')}</div>`
          : ''
      }
      <div><strong>تاريخ الإصدار:</strong> <span dir="ltr">${escapeHtml(generatedStr)}</span></div>
    </div>
  </div>

  <div class="toc">
    <strong>الأقسام المضمنة (${datasets.length}):</strong>
    ${tocHtml}
  </div>

  ${sectionsHtml}

  <div class="footer">
    <span>إجمالي الأقسام: ${datasets.length}</span>
    <span>تقرير مُستخرج آلياً من ${companyName}</span>
  </div>
</body>
</html>`);
}

export function printOrganizedMultiSectionPdfReport(params: {
  title: string;
  subtitle: string;
  datasets: ReportDataset[];
  meta: ReportExportMeta;
  filePrefix?: string;
}): void {
  const { title, subtitle, datasets, meta, filePrefix = 'accounting-assets-full-report' } = params;
  const html = buildOrganizedMultiSectionPdfReportHtml({ title, subtitle, datasets, meta });
  const dateTag = new Date().toISOString().slice(0, 10);
  requestPrintPreview({
    title,
    subtitle: `${meta.branchScopeLabel} · ${meta.dateRangeLabel}`,
    html,
    filename: sanitizePdfFilename(`${filePrefix}-${dateTag}.pdf`),
    orientation: 'landscape',
    marginMm: 12,
  });
}


import * as XLSX from 'xlsx';
import { resolveAbsoluteAssetUrl, resolveCompanyLogoUrl } from '../core/branding.ts';
import { addOMR, d, subOMR, sumOMR, toOMR } from '../core/decimal.ts';
import type { CompanyProfile, Invoice, RegisterShift, ShiftCashWithdrawal } from '../core/types.ts';
import { isSafeImageSrc } from './imageUtils.ts';
import { requestPrintPreview, sanitizePdfFilename } from './pdfEngine.ts';

export type ShiftVarianceStatus = 'open' | 'match' | 'shortage' | 'surplus';

export interface PosShiftReportRow {
  shift: RegisterShift;
  branchName: string;
  openingCashOMR: string;
  cashSalesOMR: string;
  bankSalesOMR: string;
  totalSalesOMR: string;
  salesCount: number;
  cashReturnsOMR: string;
  bankReturnsOMR: string;
  totalReturnsOMR: string;
  returnsCount: number;
  totalWithdrawnOMR: string;
  cashWithdrawals: ShiftCashWithdrawal[];
  expectedCashOMR: string;
  countedCashOMR?: string;
  varianceOMR: string;
  varianceStatus: ShiftVarianceStatus;
}

export interface PosShiftsReportSummary {
  totalShifts: number;
  openShifts: number;
  closedShifts: number;
  totalOpeningOMR: string;
  totalCashSalesOMR: string;
  totalBankSalesOMR: string;
  totalSalesOMR: string;
  totalSalesCount: number;
  totalCashReturnsOMR: string;
  totalBankReturnsOMR: string;
  totalReturnsOMR: string;
  totalWithdrawnOMR: string;
  totalExpectedCashOMR: string;
  totalCountedCashOMR: string;
  totalVarianceOMR: string;
  shiftsWithVarianceCount: number;
}

export interface PosShiftsReportMeta {
  companyName: string;
  companyProfile?: CompanyProfile;
  branchName: string;
  fromDate: string;
  toDate: string;
  generatedAt?: string;
}

function escapeHtml(raw: string): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmtDateTime(iso?: string): string {
  if (!iso) return '—';
  return iso.slice(0, 16).replace('T', ' ');
}

export function getVarianceStatus(shift: RegisterShift, varianceOMR: string): ShiftVarianceStatus {
  if (shift.status === 'open') return 'open';
  const v = d(varianceOMR || '0');
  if (v.isZero()) return 'match';
  return v.lt(0) ? 'shortage' : 'surplus';
}

export function getVarianceLabelAr(status: ShiftVarianceStatus): string {
  switch (status) {
    case 'match':
      return 'متطابق';
    case 'shortage':
      return 'عجز مالي';
    case 'surplus':
      return 'زيادة مالية';
    default:
      return 'مفتوحة';
  }
}

export function computeShiftReportRow(
  shift: RegisterShift,
  invoices: Invoice[],
  branchName: string,
): PosShiftReportRow {
  const closedBound = shift.closedAt ?? '9999-12-31T23:59:59.999Z';
  const shiftInvoices = invoices.filter((inv) => {
    if (inv.branchId !== shift.branchId) return false;
    if (inv.docType !== 'sale' && inv.docType !== 'sale_return') return false;
    if (inv.shiftId) return inv.shiftId === shift.id;
    return inv.createdAt >= shift.openedAt && inv.createdAt <= closedBound;
  });

  let cashSales = '0.000';
  let bankSales = '0.000';
  let totalSales = '0.000';
  let salesCount = 0;

  let cashReturns = '0.000';
  let bankReturns = '0.000';
  let totalReturns = '0.000';
  let returnsCount = 0;

  for (const inv of shiftInvoices) {
    const isSale = inv.docType === 'sale';
    const invTotal = toOMR(inv.totalOMR || '0');
    let cashPart = '0.000';
    let bankPart = '0.000';

    if (inv.paymentMethod === 'cash') {
      cashPart = invTotal;
    } else if (inv.paymentMethod === 'bank') {
      bankPart = invTotal;
    } else if (inv.paymentMethod === 'split' && inv.paymentBreakdown) {
      cashPart = toOMR(inv.paymentBreakdown.cashOMR || '0');
      bankPart = toOMR(inv.paymentBreakdown.bankOMR || '0');
    }

    if (isSale) {
      cashSales = addOMR(cashSales, cashPart);
      bankSales = addOMR(bankSales, bankPart);
      totalSales = addOMR(totalSales, invTotal);
      salesCount += 1;
    } else {
      cashReturns = addOMR(cashReturns, cashPart);
      bankReturns = addOMR(bankReturns, bankPart);
      totalReturns = addOMR(totalReturns, invTotal);
      returnsCount += 1;
    }
  }

  const withdrawals = [...(shift.cashWithdrawals ?? [])].sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt),
  );
  const totalWithdrawnOMR =
    withdrawals.length > 0
      ? sumOMR(withdrawals.map((w) => w.amountOMR))
      : toOMR(shift.totalWithdrawnOMR || '0');

  const openingCashOMR = toOMR(shift.openingCashOMR || '0');
  const computedExpected = subOMR(
    subOMR(addOMR(openingCashOMR, cashSales), cashReturns),
    totalWithdrawnOMR,
  );
  const expectedCashOMR = toOMR(shift.expectedCashOMR || computedExpected);
  const countedCashOMR =
    shift.status === 'closed' && shift.countedCashOMR !== undefined
      ? toOMR(shift.countedCashOMR)
      : undefined;
  const varianceOMR =
    shift.status === 'closed'
      ? toOMR(
          shift.varianceOMR !== undefined
            ? shift.varianceOMR
            : subOMR(countedCashOMR ?? expectedCashOMR, expectedCashOMR),
        )
      : '0.000';
  const varianceStatus = getVarianceStatus(shift, varianceOMR);

  return {
    shift,
    branchName,
    openingCashOMR,
    cashSalesOMR: cashSales,
    bankSalesOMR: bankSales,
    totalSalesOMR: shiftInvoices.length > 0 ? totalSales : toOMR(shift.totalSalesOMR || '0'),
    salesCount: shiftInvoices.length > 0 ? salesCount : shift.salesCount,
    cashReturnsOMR: cashReturns,
    bankReturnsOMR: bankReturns,
    totalReturnsOMR: shiftInvoices.length > 0 ? totalReturns : toOMR(shift.totalReturnsOMR || '0'),
    returnsCount,
    totalWithdrawnOMR,
    cashWithdrawals: withdrawals,
    expectedCashOMR,
    countedCashOMR,
    varianceOMR,
    varianceStatus,
  };
}

export function buildPosShiftsReportRows(
  shifts: RegisterShift[],
  invoices: Invoice[],
  branchNames: Record<string, string>,
  filters: { branchId?: string; fromDate?: string; toDate?: string },
): PosShiftReportRow[] {
  const fromIso = filters.fromDate ? `${filters.fromDate}T00:00:00.000Z` : '';
  const toIso = filters.toDate ? `${filters.toDate}T23:59:59.999Z` : '';

  return shifts
    .filter((s) => {
      if (filters.branchId && s.branchId !== filters.branchId) return false;
      if (fromIso && s.openedAt < fromIso) return false;
      if (toIso && s.openedAt > toIso) return false;
      return true;
    })
    .sort((a, b) => b.openedAt.localeCompare(a.openedAt))
    .map((s) => computeShiftReportRow(s, invoices, branchNames[s.branchId] ?? s.branchId));
}

export function summarizePosShiftsReport(rows: PosShiftReportRow[]): PosShiftsReportSummary {
  const closedRows = rows.filter((r) => r.shift.status === 'closed');
  return {
    totalShifts: rows.length,
    openShifts: rows.length - closedRows.length,
    closedShifts: closedRows.length,
    totalOpeningOMR: sumOMR(rows.map((r) => r.openingCashOMR)),
    totalCashSalesOMR: sumOMR(rows.map((r) => r.cashSalesOMR)),
    totalBankSalesOMR: sumOMR(rows.map((r) => r.bankSalesOMR)),
    totalSalesOMR: sumOMR(rows.map((r) => r.totalSalesOMR)),
    totalSalesCount: rows.reduce((acc, r) => acc + r.salesCount, 0),
    totalCashReturnsOMR: sumOMR(rows.map((r) => r.cashReturnsOMR)),
    totalBankReturnsOMR: sumOMR(rows.map((r) => r.bankReturnsOMR)),
    totalReturnsOMR: sumOMR(rows.map((r) => r.totalReturnsOMR)),
    totalWithdrawnOMR: sumOMR(rows.map((r) => r.totalWithdrawnOMR)),
    totalExpectedCashOMR: sumOMR(rows.map((r) => r.expectedCashOMR)),
    totalCountedCashOMR: sumOMR(closedRows.map((r) => r.countedCashOMR ?? '0.000')),
    totalVarianceOMR: sumOMR(closedRows.map((r) => r.varianceOMR)),
    shiftsWithVarianceCount: closedRows.filter(
      (r) => r.varianceStatus === 'shortage' || r.varianceStatus === 'surplus',
    ).length,
  };
}

export function exportPosShiftsReportToExcel(
  rows: PosShiftReportRow[],
  meta: PosShiftsReportMeta,
): void {
  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };

  const shiftHeaders = [
    'نقطة البيع',
    'الفرع',
    'الموظف',
    'وقت الفتح',
    'وقت الإغلاق',
    'الحالة',
    'الرصيد الافتتاحي',
    'مبيعات نقدية',
    'مبيعات بطاقة/بنك',
    'عدد الفواتير',
    'إجمالي المبيعات',
    'مرتجعات نقدية',
    'إجمالي المرتجعات',
    'المسحوبات النقدية',
    'المتوقع بالصندوق',
    'الفعلي عند الإغلاق',
    'الفارق المالي',
    'حالة الفارق',
  ];

  const shiftData = [
    [`تقرير نقاط البيع — ${meta.companyName}`],
    [
      `الفرع: ${meta.branchName} | الفترة: ${meta.fromDate || 'البداية'} إلى ${meta.toDate || 'اليوم'}`,
    ],
    [],
    shiftHeaders,
    ...rows.map((r) => [
      r.shift.registerName,
      r.branchName,
      r.shift.cashierName,
      fmtDateTime(r.shift.openedAt),
      fmtDateTime(r.shift.closedAt),
      r.shift.status === 'open' ? 'مفتوحة' : 'مغلقة',
      Number(r.openingCashOMR),
      Number(r.cashSalesOMR),
      Number(r.bankSalesOMR),
      r.salesCount,
      Number(r.totalSalesOMR),
      Number(r.cashReturnsOMR),
      Number(r.totalReturnsOMR),
      Number(r.totalWithdrawnOMR),
      Number(r.expectedCashOMR),
      r.countedCashOMR !== undefined ? Number(r.countedCashOMR) : '',
      r.shift.status === 'closed' ? Number(r.varianceOMR) : '',
      getVarianceLabelAr(r.varianceStatus),
    ]),
  ];

  const wsShifts = XLSX.utils.aoa_to_sheet(shiftData);
  wsShifts['!cols'] = [
    { wch: 20 },
    { wch: 16 },
    { wch: 18 },
    { wch: 17 },
    { wch: 17 },
    { wch: 10 },
    { wch: 14 },
    { wch: 14 },
    { wch: 15 },
    { wch: 11 },
    { wch: 15 },
    { wch: 14 },
    { wch: 15 },
    { wch: 16 },
    { wch: 15 },
    { wch: 16 },
    { wch: 14 },
    { wch: 14 },
  ];
  XLSX.utils.book_append_sheet(wb, wsShifts, 'تقرير نقاط البيع');

  const withdrawalRows: (string | number)[][] = [
    ['نقطة البيع', 'الفرع', 'التاريخ والوقت', 'المبلغ المسحوب', 'السبب', 'اسم الموظف', 'معرف الموظف'],
  ];
  for (const r of rows) {
    for (const w of r.cashWithdrawals) {
      withdrawalRows.push([
        r.shift.registerName,
        r.branchName,
        fmtDateTime(w.createdAt),
        Number(w.amountOMR),
        w.reason,
        w.withdrawnByName,
        w.withdrawnBy,
      ]);
    }
  }
  const wsWithdrawals = XLSX.utils.aoa_to_sheet(withdrawalRows);
  wsWithdrawals['!cols'] = [
    { wch: 20 },
    { wch: 16 },
    { wch: 18 },
    { wch: 14 },
    { wch: 36 },
    { wch: 20 },
    { wch: 18 },
  ];
  XLSX.utils.book_append_sheet(wb, wsWithdrawals, 'المسحوبات النقدية');

  const dateTag = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `pos-shifts-report-${dateTag}.xlsx`);
}

export function buildPosShiftsReportPrintHtml(
  rows: PosShiftReportRow[],
  meta: PosShiftsReportMeta,
): string {
  const summary = summarizePosShiftsReport(rows);
  const allWithdrawals = rows.flatMap((r) =>
    r.cashWithdrawals.map((w) => ({
      registerName: r.shift.registerName,
      branchName: r.branchName,
      ...w,
    })),
  );

  const companyNameRaw = meta.companyProfile?.companyName || meta.companyName || 'TURTLE ERP للأحذية';
  const companyNameHtml = escapeHtml(companyNameRaw);
  const vatNumber = meta.companyProfile?.vatNumber ? escapeHtml(meta.companyProfile.vatNumber) : '';
  const phone = meta.companyProfile?.phone ? escapeHtml(meta.companyProfile.phone) : '';
  const effectiveLogo = resolveCompanyLogoUrl(meta.companyProfile?.logoDataUrl);
  const logoSrc =
    meta.companyProfile?.showLogoOnReceipt !== false &&
    effectiveLogo &&
    isSafeImageSrc(effectiveLogo)
      ? resolveAbsoluteAssetUrl(effectiveLogo)
      : '';

  const periodText = `${meta.fromDate || 'البداية'} — ${meta.toDate || 'اليوم'}`;
  const generatedText = fmtDateTime(meta.generatedAt ?? new Date().toISOString());

  const rowsHtml = rows
    .map((r) => {
      const varianceText =
        r.shift.status === 'open'
          ? 'مفتوحة'
          : `${r.varianceOMR} (${getVarianceLabelAr(r.varianceStatus)})`;
      const varianceStyle =
        r.varianceStatus === 'shortage'
          ? 'font-weight:700;border:1px solid #000;'
          : r.varianceStatus === 'surplus'
            ? 'font-weight:700;text-decoration:underline;'
            : '';
      return `
        <tr>
          <td>${escapeHtml(r.shift.registerName)}</td>
          <td>${escapeHtml(r.shift.cashierName)}</td>
          <td>${escapeHtml(fmtDateTime(r.shift.openedAt))}</td>
          <td>${escapeHtml(fmtDateTime(r.shift.closedAt))}</td>
          <td class="num">${escapeHtml(r.openingCashOMR)}</td>
          <td class="num">${escapeHtml(r.cashSalesOMR)}</td>
          <td class="num">${escapeHtml(r.bankSalesOMR)}</td>
          <td class="num">${escapeHtml(r.totalReturnsOMR)}</td>
          <td class="num">${escapeHtml(r.totalWithdrawnOMR)}</td>
          <td class="num">${escapeHtml(r.expectedCashOMR)}</td>
          <td class="num">${escapeHtml(r.countedCashOMR ?? '—')}</td>
          <td class="num" style="${varianceStyle}">${escapeHtml(varianceText)}</td>
        </tr>`;
    })
    .join('');

  const withdrawalsHtml =
    allWithdrawals.length === 0
      ? '<p style="font-size:11px;margin:6px 0;">لا توجد عمليات سحب نقدي خلال هذه الفترة.</p>'
      : `
        <table>
          <thead>
            <tr>
              <th>نقطة البيع</th>
              <th>الوقت</th>
              <th>المبلغ</th>
              <th>السبب</th>
              <th>اسم الموظف</th>
            </tr>
          </thead>
          <tbody>
            ${allWithdrawals
              .map(
                (w) => `
              <tr>
                <td>${escapeHtml(w.registerName)}</td>
                <td>${escapeHtml(fmtDateTime(w.createdAt))}</td>
                <td class="num">${escapeHtml(toOMR(w.amountOMR))}</td>
                <td>${escapeHtml(w.reason)}</td>
                <td>${escapeHtml(w.withdrawnByName)}</td>
              </tr>`,
              )
              .join('')}
          </tbody>
        </table>`;

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <title>تقرير نقاط البيع</title>
  <style>
    @page { size: A4 landscape; margin: 10mm; }
    * { box-sizing: border-box; color: #000 !important; }
    body { font-family: 'Segoe UI', Tahoma, Arial, sans-serif; direction: rtl; margin: 0; padding: 10mm; font-size: 11px; line-height: 1.4; background: #fff; }
    @media print { body { padding: 0; } }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #000; padding-bottom: 10px; margin-bottom: 12px; gap: 16px; }
    .brand { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; }
    .brand img { max-height: 54px; max-width: 120px; object-fit: contain; }
    .title { font-size: 16px; font-weight: 700; margin: 0 0 2px 0; }
    .meta { font-size: 10.5px; line-height: 1.5; }
    .kpis { display: grid; grid-template-columns: repeat(6, 1fr); gap: 6px; margin-bottom: 12px; }
    .kpi { border: 1px solid #000; padding: 6px 8px; background: #fff; }
    .kpi-label { font-size: 10px; }
    .kpi-val { font-size: 13px; font-weight: 700; font-family: monospace; margin-top: 2px; }
    h3 { font-size: 12px; margin: 14px 0 6px 0; border-bottom: 1px solid #000; padding-bottom: 3px; }
    table { width: 100%; border-collapse: collapse; font-size: 10px; page-break-inside: auto; }
    thead { display: table-header-group; }
    tr { page-break-inside: avoid; }
    th, td { border: 1px solid #000; padding: 4px 6px; text-align: right; }
    th { font-weight: 700; background: #f3f4f6; }
    .num { font-family: monospace; direction: ltr; text-align: center; }
    .note { margin-top: 10px; border: 1px solid #000; padding: 6px 8px; font-size: 10px; font-weight: 700; }
  </style>
</head>
<body>
  <div class="header">
    <div class="brand">
      ${logoSrc ? `<img src="${escapeHtml(logoSrc)}" alt="${companyNameHtml}" />` : ''}
      <div>
        <div class="title">تقرير نقاط البيع — ${companyNameHtml}</div>
        <div class="meta">الفرع: ${escapeHtml(meta.branchName)} | الفترة: ${escapeHtml(periodText)}</div>
      </div>
    </div>
    <div class="meta" style="text-align:left;">
      ${vatNumber ? `<div><strong>الرقم الضريبي:</strong> ${vatNumber}</div>` : ''}
      ${phone ? `<div><strong>الهاتف:</strong> <span dir="ltr">${phone}</span></div>` : ''}
      <div><strong>تاريخ الطباعة:</strong> <span dir="ltr">${escapeHtml(generatedText)}</span></div>
    </div>
  </div>

  <div class="kpis">
    <div class="kpi"><div class="kpi-label">عدد النقاط</div><div class="kpi-val">${summary.totalShifts}</div></div>
    <div class="kpi"><div class="kpi-label">مبيعات نقدية</div><div class="kpi-val">${escapeHtml(summary.totalCashSalesOMR)}</div></div>
    <div class="kpi"><div class="kpi-label">مبيعات بطاقة/بنك</div><div class="kpi-val">${escapeHtml(summary.totalBankSalesOMR)}</div></div>
    <div class="kpi"><div class="kpi-label">إجمالي المبيعات</div><div class="kpi-val">${escapeHtml(summary.totalSalesOMR)}</div></div>
    <div class="kpi"><div class="kpi-label">المسحوبات النقدية</div><div class="kpi-val">${escapeHtml(summary.totalWithdrawnOMR)}</div></div>
    <div class="kpi"><div class="kpi-label">صافي الفارق المالي</div><div class="kpi-val">${escapeHtml(summary.totalVarianceOMR)}</div></div>
  </div>

  ${
    summary.shiftsWithVarianceCount > 0
      ? `<div class="note">تنبيه: يوجد ${summary.shiftsWithVarianceCount} نقطة بيع مغلقة بها فارق مالي (عجز أو زيادة) خلال الفترة المحددة.</div>`
      : ''
  }

  <h3>تفاصيل نقاط البيع من الفتح حتى الإغلاق</h3>
  <table>
    <thead>
      <tr>
        <th>نقطة البيع</th>
        <th>الموظف</th>
        <th>وقت الفتح</th>
        <th>وقت الإغلاق</th>
        <th>الافتتاحي</th>
        <th>نقدي</th>
        <th>بطاقة/بنك</th>
        <th>المرتجعات</th>
        <th>المسحوبات</th>
        <th>المتوقع</th>
        <th>الفعلي</th>
        <th>الفارق المالي</th>
      </tr>
    </thead>
    <tbody>
      ${rowsHtml || '<tr><td colspan="12" style="text-align:center;">لا توجد نقاط بيع في الفترة المحددة.</td></tr>'}
    </tbody>
  </table>

  <h3>سجل المسحوبات النقدية من صندوق الكاش</h3>
  ${withdrawalsHtml}
</body>
</html>`;
}

/**
 * Opens the unified in-app PDF & Print Preview modal for the POS Shifts Report,
 * ensuring reliable printing, PDF download, and fallback when window.print() is blocked.
 */
export function printPosShiftsReport(
  rows: PosShiftReportRow[],
  meta: PosShiftsReportMeta,
): void {
  const html = buildPosShiftsReportPrintHtml(rows, meta);
  const dateTag = new Date().toISOString().slice(0, 10);
  const periodText = `${meta.fromDate || 'البداية'} — ${meta.toDate || 'اليوم'}`;
  requestPrintPreview({
    title: 'تقرير نقاط البيع',
    subtitle: `${meta.branchName} · ${periodText}`,
    html,
    filename: sanitizePdfFilename(`pos-shifts-report-${dateTag}.pdf`),
    orientation: 'landscape',
    marginMm: 10,
  });
}

import { resolveInvoiceCustomerPhone } from './customerUtils.ts';
import { d, toOMR, toQty } from './decimal.ts';
import type { ReportDataset, ReportFilterOptions } from './reportsEngine.ts';
import type {
  Branch,
  BranchTransfer,
  Expense,
  Invoice,
  JournalEntry,
  Party,
  Product,
  RegisterShift,
  UserProfile,
} from './types.ts';

const PAYMENT_METHOD_LABELS: Record<string, string> = {
  cash: 'نقدي',
  bank: 'بطاقة / تحويل',
  credit: '—',
  split: 'دفع متعدد',
};

function matchesDateRange(isoDate: string, dateFrom?: string, dateTo?: string): boolean {
  const day = isoDate.slice(0, 10);
  if (dateFrom && day < dateFrom) return false;
  if (dateTo && day > dateTo) return false;
  return true;
}

function getBranchName(branches: Branch[], id: string): string {
  return branches.find((b) => b.id === id)?.name ?? id;
}

function getUserDisplayName(users: UserProfile[], uid: string): string {
  if (!uid) return '—';
  const match = users.find((u) => u.uid === uid);
  return match?.displayName || match?.username || match?.email || uid;
}

function normalizeSearch(q?: string): string {
  return (q ?? '').trim().toLowerCase();
}

function calcSharePct(part: ReturnType<typeof d>, total: ReturnType<typeof d>): string {
  if (total.lte(0) || part.lte(0)) return '0.0%';
  return `${part.dividedBy(total).times(100).toFixed(1)}%`;
}

function getInvoicePaidAmount(inv: Invoice): ReturnType<typeof d> {
  const total = d(inv.totalOMR);
  if (inv.docType === 'sale_return') {
    return total.negated();
  }
  if (inv.paymentMethod === 'credit') {
    return d(0);
  }
  if (inv.paymentMethod === 'split') {
    const creditPortion = d(inv.paymentBreakdown?.creditOMR ?? '0');
    const paid = total.minus(creditPortion);
    return paid.lt(0) ? d(0) : paid;
  }
  return total;
}

function getInvoiceDueAmount(inv: Invoice): ReturnType<typeof d> {
  if (inv.docType === 'sale_return') return d(0);
  const due = d(inv.totalOMR).minus(getInvoicePaidAmount(inv));
  return due.lt(0) ? d(0) : due;
}

export function getInvoicePaymentStatusLabel(inv: Invoice): 'مدفوعة بالكامل' | 'مدفوعة جزئياً' | 'غير مدفوعة' | 'مرتجع' {
  if (inv.docType === 'sale_return') return 'مرتجع';
  const due = getInvoiceDueAmount(inv);
  const paid = getInvoicePaidAmount(inv);
  if (due.lte(0)) return 'مدفوعة بالكامل';
  if (paid.gt(0)) return 'مدفوعة جزئياً';
  return 'غير مدفوعة';
}

const SALES_CHANNEL_LABELS: Record<string, string> = {
  pos: 'نقطة البيع (POS)',
  direct: 'مبيعات مباشرة',
  delivery: 'شحن وتوصيل',
  online: 'المتجر الإلكتروني',
  wholesale: 'مبيعات جملة',
  social: 'وسائل التواصل',
};

export function getInvoiceChannelLabel(inv: Invoice): string {
  if (inv.salesChannel && SALES_CHANNEL_LABELS[inv.salesChannel]) {
    return SALES_CHANNEL_LABELS[inv.salesChannel];
  }
  if (inv.shiftId) return 'نقطة البيع (POS)';
  if (d(inv.shippingFeeOMR ?? '0').gt(0)) return 'مبيعات بشحن وتوصيل';
  return 'مبيعات مباشرة';
}

function filterSalesInvoices(invoices: Invoice[], filters: ReportFilterOptions): Invoice[] {
  return invoices.filter((inv) => {
    if (inv.docType !== 'sale' && inv.docType !== 'sale_return') return false;
    if (filters.branchId !== 'all' && inv.branchId !== filters.branchId) return false;
    if (filters.salesDocType && filters.salesDocType !== 'all' && inv.docType !== filters.salesDocType) return false;
    if (filters.paymentMethod && filters.paymentMethod !== 'all' && inv.paymentMethod !== filters.paymentMethod) {
      return false;
    }
    if (!matchesDateRange(inv.createdAt, filters.dateFrom, filters.dateTo)) return false;
    return true;
  });
}

function matchCustomerKeyAndName(inv: Invoice): { key: string; name: string } {
  const cleanName = (inv.partyName ?? '').trim();
  if (inv.partyId) {
    return { key: `id:${inv.partyId}`, name: cleanName || inv.partyId };
  }
  if (cleanName) {
    return { key: `name:${cleanName.toLowerCase()}`, name: cleanName };
  }
  return { key: 'walk_in', name: 'نقدي / عام' };
}

function isCustomerSettlementEntry(entry: JournalEntry, customerParties: Party[]): boolean {
  if (entry.sourceType !== 'payment' || entry.status !== 'posted') return false;
  const matchesPartyId = customerParties.some((p) => p.id === entry.sourceDocId);
  const matchesReceivableLine = entry.lines.some((l) => l.accountCode === '1100' && d(l.creditOMR).gt(0));
  return matchesPartyId || matchesReceivableLine;
}

// 1. تقرير مدفوعات العملاء
export function buildCustomerPaymentsReport(params: {
  invoices: Invoice[];
  journalEntries: JournalEntry[];
  branches: Branch[];
  parties: Party[];
  filters: ReportFilterOptions;
}): ReportDataset {
  const { invoices, journalEntries, branches, parties, filters } = params;
  const q = normalizeSearch(filters.searchQuery);
  const customerParties = parties.filter((p) => p.partyType === 'customer');

  const records: Array<{
    sortKey: string;
    date: string;
    reference: string;
    customer: string;
    phone: string;
    branch: string;
    operation: string;
    billedOMR: ReturnType<typeof d>;
    paidOMR: ReturnType<typeof d>;
    dueOMR: ReturnType<typeof d>;
    paymentMethod: string;
    status: string;
  }> = [];

  const filteredInv = filterSalesInvoices(invoices, filters);
  for (const inv of filteredInv) {
    const { name } = matchCustomerKeyAndName(inv);
    const phone = resolveInvoiceCustomerPhone(inv, parties) || '—';
    const hay = `${inv.invoiceNumber} ${name} ${phone}`.toLowerCase();
    if (q && !hay.includes(q)) continue;

    const isReturn = inv.docType === 'sale_return';
    const billed = isReturn ? d(inv.totalOMR).negated() : d(inv.totalOMR);
    const paid = getInvoicePaidAmount(inv);
    const due = getInvoiceDueAmount(inv);

    records.push({
      sortKey: inv.createdAt,
      date: inv.createdAt.slice(0, 16).replace('T', ' '),
      reference: inv.invoiceNumber,
      customer: name,
      phone,
      branch: getBranchName(branches, inv.branchId),
      operation: isReturn ? 'مرتجع مبيعات' : 'فاتورة مبيعات',
      billedOMR: billed,
      paidOMR: paid,
      dueOMR: due,
      paymentMethod: PAYMENT_METHOD_LABELS[inv.paymentMethod] ?? inv.paymentMethod,
      status: getInvoicePaymentStatusLabel(inv),
    });
  }

  for (const je of journalEntries) {
    if (filters.branchId !== 'all' && je.branchId !== filters.branchId) continue;
    if (!matchesDateRange(je.entryDate || je.createdAt, filters.dateFrom, filters.dateTo)) continue;
    if (!isCustomerSettlementEntry(je, customerParties)) continue;

    const party = customerParties.find((p) => p.id === je.sourceDocId);
    const customerName = party?.name || je.description || 'سداد عميل';
    const phone = party?.phone || '—';
    const hay = `${je.entryNumber} ${customerName} ${phone} ${je.description}`.toLowerCase();
    if (q && !hay.includes(q)) continue;

    const creditLine = je.lines.find((l) => l.accountCode === '1100' && d(l.creditOMR).gt(0));
    const settledAmt = creditLine ? d(creditLine.creditOMR) : d(je.totalCreditOMR);
    const hasBank = je.lines.some((l) => l.accountCode === '1020' && d(l.debitOMR).gt(0));

    records.push({
      sortKey: je.createdAt || je.entryDate,
      date: (je.createdAt || je.entryDate).slice(0, 16).replace('T', ' '),
      reference: je.entryNumber,
      customer: customerName,
      phone,
      branch: getBranchName(branches, je.branchId),
      operation: 'سند تحصيل / دفعة',
      billedOMR: d(0),
      paidOMR: settledAmt,
      dueOMR: settledAmt.negated(),
      paymentMethod: hasBank ? 'بطاقة / تحويل' : 'نقدي',
      status: 'مدفوعة بالكامل',
    });
  }

  records.sort((a, b) => b.sortKey.localeCompare(a.sortKey));

  let totalBilled = d(0);
  let totalPaid = d(0);
  let totalDue = d(0);
  const customerSet = new Set<string>();

  const rows = records.map((r) => {
    totalBilled = totalBilled.plus(r.billedOMR);
    totalPaid = totalPaid.plus(r.paidOMR);
    totalDue = totalDue.plus(r.dueOMR);
    customerSet.add(r.customer);
    return {
      date: r.date,
      reference: r.reference,
      customer: r.customer,
      phone: r.phone,
      branch: r.branch,
      operation: r.operation,
      billedOMR: toOMR(r.billedOMR),
      paidOMR: toOMR(r.paidOMR),
      dueOMR: toOMR(r.dueOMR),
      paymentMethod: r.paymentMethod,
      status: r.status,
    };
  });

  const netDue = totalDue.lt(0) ? d(0) : totalDue;

  return {
    type: 'customer_payments',
    title: 'تقرير مدفوعات العملاء',
    subtitle: 'كشف حساب متكامل لجميع فواتير ومدفوعات العملاء وتواريخ السداد والمبالغ المستحقة لكل فترة',
    sheetName: 'مدفوعات العملاء',
    columns: [
      { key: 'date', label: 'التاريخ والوقت', type: 'text' },
      { key: 'reference', label: 'المرجع / الفاتورة', type: 'text' },
      { key: 'customer', label: 'العميل', type: 'text' },
      { key: 'phone', label: 'الهاتف', type: 'text', align: 'left' },
      { key: 'branch', label: 'الفرع', type: 'text' },
      { key: 'operation', label: 'نوع العملية', type: 'text' },
      { key: 'billedOMR', label: 'قيمة الفاتورة (⃄)', type: 'omr' },
      { key: 'paidOMR', label: 'المدفوع (⃄)', type: 'omr' },
      { key: 'dueOMR', label: 'المستحق (⃄)', type: 'omr' },
      { key: 'paymentMethod', label: 'طريقة السداد', type: 'text' },
      { key: 'status', label: 'الحالة', type: 'text', align: 'center' },
    ],
    rows,
    totalsRow:
      rows.length > 0
        ? {
            date: 'الإجمالي',
            reference: `${rows.length} حركة`,
            customer: `${customerSet.size} عميل`,
            phone: '',
            branch: '',
            operation: '',
            billedOMR: toOMR(totalBilled),
            paidOMR: toOMR(totalPaid),
            dueOMR: toOMR(netDue),
            paymentMethod: '',
            status: '',
          }
        : undefined,
    summaryMetrics: [
      { label: 'عدد الحركات', value: String(rows.length) },
      { label: 'إجمالي الفواتير الصافي', value: `${toOMR(totalBilled)} ⃄` },
      { label: 'إجمالي المدفوعات', value: `${toOMR(totalPaid)} ⃄`, tone: 'emerald' },
      { label: 'المبالغ المستحقة', value: `${toOMR(netDue)} ⃄`, tone: netDue.gt(0) ? 'red' : 'default' },
    ],
  };
}

// 2. تقرير المبيعات لكل موقع
export function buildSalesByBranchReport(params: {
  invoices: Invoice[];
  branches: Branch[];
  filters: ReportFilterOptions;
}): ReportDataset {
  const { invoices, branches, filters } = params;
  const filtered = filterSalesInvoices(invoices, filters);

  const map = new Map<
    string,
    {
      branch: string;
      salesCount: number;
      returnsCount: number;
      units: ReturnType<typeof d>;
      grossSales: ReturnType<typeof d>;
      returns: ReturnType<typeof d>;
      netSales: ReturnType<typeof d>;
      vat: ReturnType<typeof d>;
      cogs: ReturnType<typeof d>;
    }
  >();

  for (const inv of filtered) {
    const sign = inv.docType === 'sale' ? 1 : -1;
    const cur = map.get(inv.branchId) ?? {
      branch: getBranchName(branches, inv.branchId),
      salesCount: 0,
      returnsCount: 0,
      units: d(0),
      grossSales: d(0),
      returns: d(0),
      netSales: d(0),
      vat: d(0),
      cogs: d(0),
    };
    if (inv.docType === 'sale') {
      cur.salesCount += 1;
      cur.grossSales = cur.grossSales.plus(d(inv.totalOMR));
    } else {
      cur.returnsCount += 1;
      cur.returns = cur.returns.plus(d(inv.totalOMR));
    }
    const qty = inv.lines.reduce((acc, l) => acc.plus(d(l.quantity)), d(0));
    cur.units = cur.units.plus(qty.times(sign));
    cur.netSales = cur.netSales.plus(d(inv.subtotalOMR).times(sign));
    cur.vat = cur.vat.plus(d(inv.vatAmountOMR).times(sign));
    cur.cogs = cur.cogs.plus(d(inv.cogsOMR).times(sign));
    map.set(inv.branchId, cur);
  }

  let totSalesCount = 0;
  let totReturnsCount = 0;
  let totUnits = d(0);
  let totGross = d(0);
  let totReturns = d(0);
  let totNet = d(0);
  let totVat = d(0);
  let totCogs = d(0);

  for (const item of map.values()) {
    totNet = totNet.plus(item.netSales);
  }

  const rows = Array.from(map.values())
    .sort((a, b) => b.netSales.comparedTo(a.netSales))
    .map((item) => {
      const profit = item.netSales.minus(item.cogs);
      totSalesCount += item.salesCount;
      totReturnsCount += item.returnsCount;
      totUnits = totUnits.plus(item.units);
      totGross = totGross.plus(item.grossSales);
      totReturns = totReturns.plus(item.returns);
      totVat = totVat.plus(item.vat);
      totCogs = totCogs.plus(item.cogs);

      return {
        branch: item.branch,
        salesCount: item.salesCount,
        returnsCount: item.returnsCount,
        units: toQty(item.units),
        grossSalesOMR: toOMR(item.grossSales),
        returnsOMR: toOMR(item.returns),
        netSalesOMR: toOMR(item.netSales),
        vatOMR: toOMR(item.vat),
        totalOMR: toOMR(item.netSales.plus(item.vat)),
        profitOMR: toOMR(profit),
        sharePct: calcSharePct(item.netSales, totNet),
      };
    });

  const totProfit = totNet.minus(totCogs);

  return {
    type: 'sales_by_branch',
    title: 'تقرير المبيعات لكل موقع',
    subtitle: 'مقارنة أداء الفروع والمواقع من حيث الدخل والكميات المباعة والمرتجعات وصافي الربح',
    sheetName: 'المبيعات لكل موقع',
    columns: [
      { key: 'branch', label: 'الموقع / الفرع', type: 'text' },
      { key: 'salesCount', label: 'فواتير البيع', type: 'number', align: 'center' },
      { key: 'returnsCount', label: 'المرتجعات', type: 'number', align: 'center' },
      { key: 'units', label: 'الكمية المباعة', type: 'number', align: 'center' },
      { key: 'grossSalesOMR', label: 'إجمالي المبيعات (⃄)', type: 'omr' },
      { key: 'returnsOMR', label: 'المرتجعات (⃄)', type: 'omr' },
      { key: 'netSalesOMR', label: 'الصافي بدون ضريبة (⃄)', type: 'omr' },
      { key: 'vatOMR', label: 'الضريبة (⃄)', type: 'omr' },
      { key: 'totalOMR', label: 'الصافي شامل الضريبة (⃄)', type: 'omr' },
      { key: 'profitOMR', label: 'الربح (⃄)', type: 'omr' },
      { key: 'sharePct', label: 'الحصة', type: 'percent', align: 'center' },
    ],
    rows,
    totalsRow:
      rows.length > 0
        ? {
            branch: 'الإجمالي',
            salesCount: totSalesCount,
            returnsCount: totReturnsCount,
            units: toQty(totUnits),
            grossSalesOMR: toOMR(totGross),
            returnsOMR: toOMR(totReturns),
            netSalesOMR: toOMR(totNet),
            vatOMR: toOMR(totVat),
            totalOMR: toOMR(totNet.plus(totVat)),
            profitOMR: toOMR(totProfit),
            sharePct: totNet.gt(0) ? '100.0%' : '0.0%',
          }
        : undefined,
    summaryMetrics: [
      { label: 'عدد المواقع', value: String(rows.length) },
      { label: 'صافي الكميات', value: toQty(totUnits) },
      { label: 'صافي المبيعات', value: `${toOMR(totNet)} ⃄` },
      { label: 'الإجمالي شامل الضريبة', value: `${toOMR(totNet.plus(totVat))} ⃄`, tone: 'emerald' },
      { label: 'مجمل الربح', value: `${toOMR(totProfit)} ⃄`, tone: totProfit.lt(0) ? 'red' : 'emerald' },
    ],
  };
}

// 3. المبيعات حسب الفئات
export function buildSalesByCategoryReport(params: {
  invoices: Invoice[];
  products: Product[];
  filters: ReportFilterOptions;
}): ReportDataset {
  const { invoices, products, filters } = params;
  const q = normalizeSearch(filters.searchQuery);
  const filtered = filterSalesInvoices(invoices, filters);

  const map = new Map<
    string,
    {
      category: string;
      productIds: Set<string>;
      units: ReturnType<typeof d>;
      gross: ReturnType<typeof d>;
      returns: ReturnType<typeof d>;
      netRev: ReturnType<typeof d>;
      vat: ReturnType<typeof d>;
      cogs: ReturnType<typeof d>;
    }
  >();

  for (const inv of filtered) {
    const sign = inv.docType === 'sale' ? 1 : -1;
    for (const line of inv.lines) {
      const prod = products.find((p) => p.id === line.productId);
      const category = prod?.category?.trim() || 'غير مصنف';
      if (q && !category.toLowerCase().includes(q)) continue;

      const cur = map.get(category) ?? {
        category,
        productIds: new Set<string>(),
        units: d(0),
        gross: d(0),
        returns: d(0),
        netRev: d(0),
        vat: d(0),
        cogs: d(0),
      };
      cur.productIds.add(line.productId);
      cur.units = cur.units.plus(d(line.quantity).times(sign));
      if (sign > 0) {
        cur.gross = cur.gross.plus(d(line.totalOMR));
      } else {
        cur.returns = cur.returns.plus(d(line.totalOMR));
      }
      cur.netRev = cur.netRev.plus(d(line.netOMR).times(sign));
      cur.vat = cur.vat.plus(d(line.vatOMR).times(sign));
      cur.cogs = cur.cogs.plus(d(line.fifoCostOMR).times(sign));
      map.set(category, cur);
    }
  }

  let totNet = d(0);
  for (const item of map.values()) {
    totNet = totNet.plus(item.netRev);
  }

  let totUnits = d(0);
  let totGross = d(0);
  let totReturns = d(0);
  let totVat = d(0);
  let totCogs = d(0);

  const rows = Array.from(map.values())
    .sort((a, b) => b.netRev.comparedTo(a.netRev))
    .map((item) => {
      const profit = item.netRev.minus(item.cogs);
      const margin = item.netRev.gt(0) ? `${profit.dividedBy(item.netRev).times(100).toFixed(1)}%` : '0.0%';
      totUnits = totUnits.plus(item.units);
      totGross = totGross.plus(item.gross);
      totReturns = totReturns.plus(item.returns);
      totVat = totVat.plus(item.vat);
      totCogs = totCogs.plus(item.cogs);

      return {
        category: item.category,
        productsCount: item.productIds.size,
        units: toQty(item.units),
        grossSalesOMR: toOMR(item.gross),
        returnsOMR: toOMR(item.returns),
        netOMR: toOMR(item.netRev),
        vatOMR: toOMR(item.vat),
        cogsOMR: toOMR(item.cogs),
        profitOMR: toOMR(profit),
        marginPct: margin,
        sharePct: calcSharePct(item.netRev, totNet),
      };
    });

  const totProfit = totNet.minus(totCogs);
  const totMargin = totNet.gt(0) ? `${totProfit.dividedBy(totNet).times(100).toFixed(1)}%` : '0.0%';

  return {
    type: 'sales_by_category',
    title: 'المبيعات حسب الفئات',
    subtitle: 'تصنيف المبيعات والكميات والأرباح بناءً على فئات المنتجات في المخزون',
    sheetName: 'المبيعات حسب الفئات',
    columns: [
      { key: 'category', label: 'الفئة', type: 'text' },
      { key: 'productsCount', label: 'عدد الأصناف', type: 'number', align: 'center' },
      { key: 'units', label: 'صافي الكمية', type: 'number', align: 'center' },
      { key: 'grossSalesOMR', label: 'إجمالي المبيعات (⃄)', type: 'omr' },
      { key: 'returnsOMR', label: 'المرتجعات (⃄)', type: 'omr' },
      { key: 'netOMR', label: 'صافي المبيعات (⃄)', type: 'omr' },
      { key: 'vatOMR', label: 'الضريبة (⃄)', type: 'omr' },
      { key: 'cogsOMR', label: 'التكلفة (⃄)', type: 'omr' },
      { key: 'profitOMR', label: 'الربح (⃄)', type: 'omr' },
      { key: 'marginPct', label: 'هامش الربح', type: 'percent', align: 'center' },
      { key: 'sharePct', label: 'الحصة', type: 'percent', align: 'center' },
    ],
    rows,
    totalsRow:
      rows.length > 0
        ? {
            category: 'الإجمالي',
            productsCount: '',
            units: toQty(totUnits),
            grossSalesOMR: toOMR(totGross),
            returnsOMR: toOMR(totReturns),
            netOMR: toOMR(totNet),
            vatOMR: toOMR(totVat),
            cogsOMR: toOMR(totCogs),
            profitOMR: toOMR(totProfit),
            marginPct: totMargin,
            sharePct: totNet.gt(0) ? '100.0%' : '0.0%',
          }
        : undefined,
    summaryMetrics: [
      { label: 'عدد الفئات', value: String(rows.length) },
      { label: 'صافي الكميات', value: toQty(totUnits) },
      { label: 'صافي المبيعات', value: `${toOMR(totNet)} ⃄` },
      { label: 'مجمل الربح', value: `${toOMR(totProfit)} ⃄ (${totMargin})`, tone: totProfit.lt(0) ? 'red' : 'emerald' },
    ],
  };
}

// 4. تقرير المبيعات من كل فاتورة
export function buildSalesByInvoiceReport(params: {
  invoices: Invoice[];
  branches: Branch[];
  parties: Party[];
  users: UserProfile[];
  filters: ReportFilterOptions;
}): ReportDataset {
  const { invoices, branches, parties, users, filters } = params;
  const q = normalizeSearch(filters.searchQuery);

  const filtered = filterSalesInvoices(invoices, filters)
    .filter((inv) => {
      if (!q) return true;
      const phone = resolveInvoiceCustomerPhone(inv, parties);
      const emp = getUserDisplayName(users, inv.createdBy);
      const hay = `${inv.invoiceNumber} ${inv.partyName ?? ''} ${phone} ${emp}`.toLowerCase();
      return hay.includes(q);
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  let totSub = d(0);
  let totVat = d(0);
  let totTotal = d(0);
  let totPaid = d(0);
  let totDue = d(0);

  const rows = filtered.map((inv) => {
    const sign = inv.docType === 'sale' ? 1 : -1;
    const sub = d(inv.subtotalOMR).times(sign);
    const vat = d(inv.vatAmountOMR).times(sign);
    const total = d(inv.totalOMR).times(sign);
    const paid = getInvoicePaidAmount(inv);
    const due = getInvoiceDueAmount(inv);

    totSub = totSub.plus(sub);
    totVat = totVat.plus(vat);
    totTotal = totTotal.plus(total);
    totPaid = totPaid.plus(paid);
    totDue = totDue.plus(due);

    return {
      invoiceNumber: inv.invoiceNumber,
      date: inv.createdAt.slice(0, 16).replace('T', ' '),
      docType: inv.docType === 'sale_return' ? 'مرتجع بيع' : 'مبيعات',
      branch: getBranchName(branches, inv.branchId),
      customer: inv.partyName || 'نقدي / عام',
      employee: getUserDisplayName(users, inv.createdBy),
      channel: getInvoiceChannelLabel(inv),
      subtotalOMR: toOMR(sub),
      vatOMR: toOMR(vat),
      totalOMR: toOMR(total),
      paidOMR: toOMR(paid),
      dueOMR: toOMR(due),
      payment: PAYMENT_METHOD_LABELS[inv.paymentMethod] ?? inv.paymentMethod,
      status: getInvoicePaymentStatusLabel(inv),
    };
  });

  return {
    type: 'sales_by_invoice',
    title: 'تقرير المبيعات من كل فاتورة',
    subtitle: 'متابعة تفصيلية لكل فاتورة على حدة مع المبالغ والضرائب وحالة الدفع والموظف وقناة البيع',
    sheetName: 'المبيعات لكل فاتورة',
    columns: [
      { key: 'invoiceNumber', label: 'رقم الفاتورة', type: 'text' },
      { key: 'date', label: 'التاريخ والوقت', type: 'text' },
      { key: 'docType', label: 'النوع', type: 'text' },
      { key: 'branch', label: 'الموقع', type: 'text' },
      { key: 'customer', label: 'العميل', type: 'text' },
      { key: 'employee', label: 'الموظف', type: 'text' },
      { key: 'channel', label: 'قناة البيع', type: 'text' },
      { key: 'subtotalOMR', label: 'المبلغ قبل الضريبة (⃄)', type: 'omr' },
      { key: 'vatOMR', label: 'الضريبة (⃄)', type: 'omr' },
      { key: 'totalOMR', label: 'الإجمالي (⃄)', type: 'omr' },
      { key: 'paidOMR', label: 'المدفوع (⃄)', type: 'omr' },
      { key: 'dueOMR', label: 'المتبقي (⃄)', type: 'omr' },
      { key: 'payment', label: 'طريقة الدفع', type: 'text' },
      { key: 'status', label: 'حالة الدفع', type: 'text', align: 'center' },
    ],
    rows,
    totalsRow:
      rows.length > 0
        ? {
            invoiceNumber: 'الإجمالي',
            date: `${rows.length} فاتورة`,
            docType: '',
            branch: '',
            customer: '',
            employee: '',
            channel: '',
            subtotalOMR: toOMR(totSub),
            vatOMR: toOMR(totVat),
            totalOMR: toOMR(totTotal),
            paidOMR: toOMR(totPaid),
            dueOMR: toOMR(totDue),
            payment: '',
            status: '',
          }
        : undefined,
    summaryMetrics: [
      { label: 'عدد الفواتير', value: String(rows.length) },
      { label: 'الصافي قبل الضريبة', value: `${toOMR(totSub)} ⃄` },
      { label: 'إجمالي الضرائب', value: `${toOMR(totVat)} ⃄` },
      { label: 'الإجمالي النهائي', value: `${toOMR(totTotal)} ⃄`, tone: 'emerald' },
      { label: 'المتبقي غير المدفوع', value: `${toOMR(totDue)} ⃄`, tone: totDue.gt(0) ? 'red' : 'default' },
    ],
  };
}

// 5. تقرير المبيعات من كل موظف
export function buildSalesByEmployeeReport(params: {
  invoices: Invoice[];
  branches: Branch[];
  users: UserProfile[];
  filters: ReportFilterOptions;
}): ReportDataset {
  const { invoices, branches, users, filters } = params;
  const q = normalizeSearch(filters.searchQuery);
  const filtered = filterSalesInvoices(invoices, filters);

  const map = new Map<
    string,
    {
      employee: string;
      branchSet: Set<string>;
      salesCount: number;
      returnsCount: number;
      units: ReturnType<typeof d>;
      grossSales: ReturnType<typeof d>;
      returns: ReturnType<typeof d>;
      netSales: ReturnType<typeof d>;
      cogs: ReturnType<typeof d>;
    }
  >();

  for (const inv of filtered) {
    const empId = inv.createdBy || 'unknown';
    const empName = getUserDisplayName(users, empId);
    if (q && !empName.toLowerCase().includes(q)) continue;

    const sign = inv.docType === 'sale' ? 1 : -1;
    const cur = map.get(empId) ?? {
      employee: empName,
      branchSet: new Set<string>(),
      salesCount: 0,
      returnsCount: 0,
      units: d(0),
      grossSales: d(0),
      returns: d(0),
      netSales: d(0),
      cogs: d(0),
    };
    cur.branchSet.add(getBranchName(branches, inv.branchId));
    if (inv.docType === 'sale') {
      cur.salesCount += 1;
      cur.grossSales = cur.grossSales.plus(d(inv.totalOMR));
    } else {
      cur.returnsCount += 1;
      cur.returns = cur.returns.plus(d(inv.totalOMR));
    }
    const qty = inv.lines.reduce((acc, l) => acc.plus(d(l.quantity)), d(0));
    cur.units = cur.units.plus(qty.times(sign));
    cur.netSales = cur.netSales.plus(d(inv.subtotalOMR).times(sign));
    cur.cogs = cur.cogs.plus(d(inv.cogsOMR).times(sign));
    map.set(empId, cur);
  }

  let totNet = d(0);
  for (const item of map.values()) {
    totNet = totNet.plus(item.netSales);
  }

  let totSalesCount = 0;
  let totReturnsCount = 0;
  let totUnits = d(0);
  let totGross = d(0);
  let totReturns = d(0);
  let totCogs = d(0);

  const rows = Array.from(map.values())
    .sort((a, b) => b.netSales.comparedTo(a.netSales))
    .map((item) => {
      const profit = item.netSales.minus(item.cogs);
      const avg = item.salesCount > 0 ? item.grossSales.dividedBy(item.salesCount) : d(0);
      totSalesCount += item.salesCount;
      totReturnsCount += item.returnsCount;
      totUnits = totUnits.plus(item.units);
      totGross = totGross.plus(item.grossSales);
      totReturns = totReturns.plus(item.returns);
      totCogs = totCogs.plus(item.cogs);

      return {
        employee: item.employee,
        branch: Array.from(item.branchSet).join('، '),
        salesCount: item.salesCount,
        returnsCount: item.returnsCount,
        units: toQty(item.units),
        grossSalesOMR: toOMR(item.grossSales),
        returnsOMR: toOMR(item.returns),
        netSalesOMR: toOMR(item.netSales),
        avgInvoiceOMR: toOMR(avg),
        profitOMR: toOMR(profit),
        sharePct: calcSharePct(item.netSales, totNet),
      };
    });

  const totProfit = totNet.minus(totCogs);
  const totAvg = totSalesCount > 0 ? totGross.dividedBy(totSalesCount) : d(0);

  return {
    type: 'sales_by_employee',
    title: 'تقرير المبيعات من كل موظف',
    subtitle: 'تقييم أداء الموظفين ومشاركتهم في إجمالي المبيعات ومتوسط قيمة الفاتورة والأرباح',
    sheetName: 'المبيعات لكل موظف',
    columns: [
      { key: 'employee', label: 'الموظف', type: 'text' },
      { key: 'branch', label: 'الفرع / المواقع', type: 'text' },
      { key: 'salesCount', label: 'فواتير البيع', type: 'number', align: 'center' },
      { key: 'returnsCount', label: 'المرتجعات', type: 'number', align: 'center' },
      { key: 'units', label: 'الكمية المباعة', type: 'number', align: 'center' },
      { key: 'grossSalesOMR', label: 'إجمالي المبيعات (⃄)', type: 'omr' },
      { key: 'returnsOMR', label: 'المرتجعات (⃄)', type: 'omr' },
      { key: 'netSalesOMR', label: 'صافي المبيعات (⃄)', type: 'omr' },
      { key: 'avgInvoiceOMR', label: 'متوسط الفاتورة (⃄)', type: 'omr' },
      { key: 'profitOMR', label: 'الربح (⃄)', type: 'omr' },
      { key: 'sharePct', label: 'المساهمة', type: 'percent', align: 'center' },
    ],
    rows,
    totalsRow:
      rows.length > 0
        ? {
            employee: 'الإجمالي',
            branch: `${rows.length} موظف`,
            salesCount: totSalesCount,
            returnsCount: totReturnsCount,
            units: toQty(totUnits),
            grossSalesOMR: toOMR(totGross),
            returnsOMR: toOMR(totReturns),
            netSalesOMR: toOMR(totNet),
            avgInvoiceOMR: toOMR(totAvg),
            profitOMR: toOMR(totProfit),
            sharePct: totNet.gt(0) ? '100.0%' : '0.0%',
          }
        : undefined,
    summaryMetrics: [
      { label: 'عدد الموظفين', value: String(rows.length) },
      { label: 'عدد فواتير البيع', value: String(totSalesCount) },
      { label: 'صافي المبيعات', value: `${toOMR(totNet)} ⃄`, tone: 'emerald' },
      { label: 'متوسط الفاتورة', value: `${toOMR(totAvg)} ⃄` },
      { label: 'مجمل الربح', value: `${toOMR(totProfit)} ⃄`, tone: totProfit.lt(0) ? 'red' : 'emerald' },
    ],
  };
}

// 6. تقرير المبيعات لكل حالة دفع
export function buildSalesByPaymentStatusReport(params: {
  invoices: Invoice[];
  filters: ReportFilterOptions;
}): ReportDataset {
  const { invoices, filters } = params;
  const filtered = filterSalesInvoices(invoices, filters);

  const order = ['مدفوعة بالكامل', 'مدفوعة جزئياً', 'غير مدفوعة', 'مرتجع'];
  const map = new Map<
    string,
    {
      status: string;
      count: number;
      subtotal: ReturnType<typeof d>;
      vat: ReturnType<typeof d>;
      total: ReturnType<typeof d>;
      paid: ReturnType<typeof d>;
      due: ReturnType<typeof d>;
    }
  >();

  for (const label of order) {
    if (label === 'مرتجع') continue;
    map.set(label, {
      status: label,
      count: 0,
      subtotal: d(0),
      vat: d(0),
      total: d(0),
      paid: d(0),
      due: d(0),
    });
  }

  for (const inv of filtered) {
    const status = getInvoicePaymentStatusLabel(inv);
    const cur = map.get(status) ?? {
      status,
      count: 0,
      subtotal: d(0),
      vat: d(0),
      total: d(0),
      paid: d(0),
      due: d(0),
    };
    cur.count += 1;
    cur.subtotal = cur.subtotal.plus(d(inv.subtotalOMR));
    cur.vat = cur.vat.plus(d(inv.vatAmountOMR));
    cur.total = cur.total.plus(d(inv.totalOMR));
    cur.paid = cur.paid.plus(inv.docType === 'sale_return' ? d(inv.totalOMR) : getInvoicePaidAmount(inv));
    cur.due = cur.due.plus(getInvoiceDueAmount(inv));
    map.set(status, cur);
  }

  const salesTotal = order
    .filter((k) => k !== 'مرتجع')
    .reduce((acc, k) => acc.plus(map.get(k)?.total ?? d(0)), d(0));

  let totCount = 0;
  let totSub = d(0);
  let totVat = d(0);
  let totTotal = d(0);
  let totPaid = d(0);
  let totDue = d(0);

  const rows = order
    .map((k) => map.get(k))
    .filter((x): x is NonNullable<typeof x> => Boolean(x))
    .map((item) => {
      const sign = item.status === 'مرتجع' ? -1 : 1;
      totCount += item.count;
      totSub = totSub.plus(item.subtotal.times(sign));
      totVat = totVat.plus(item.vat.times(sign));
      totTotal = totTotal.plus(item.total.times(sign));
      totPaid = totPaid.plus(item.paid.times(sign));
      totDue = totDue.plus(item.due);

      return {
        status: item.status,
        invoiceCount: item.count,
        subtotalOMR: toOMR(item.subtotal.times(sign)),
        vatOMR: toOMR(item.vat.times(sign)),
        totalOMR: toOMR(item.total.times(sign)),
        paidOMR: toOMR(item.paid.times(sign)),
        dueOMR: toOMR(item.due),
        sharePct: item.status === 'مرتجع' ? '—' : calcSharePct(item.total, salesTotal),
      };
    });

  return {
    type: 'sales_by_payment_status',
    title: 'تقرير المبيعات لكل حالة دفع',
    subtitle: 'تصنيف الفواتير حسب المدفوعة بالكامل أو المدفوعة جزئياً أو غير المدفوعة لمتابعة المستحقات المالية',
    sheetName: 'المبيعات حسب حالة الدفع',
    columns: [
      { key: 'status', label: 'حالة الدفع', type: 'text' },
      { key: 'invoiceCount', label: 'عدد الفواتير', type: 'number', align: 'center' },
      { key: 'subtotalOMR', label: 'الصافي قبل الضريبة (⃄)', type: 'omr' },
      { key: 'vatOMR', label: 'الضريبة (⃄)', type: 'omr' },
      { key: 'totalOMR', label: 'إجمالي الفواتير (⃄)', type: 'omr' },
      { key: 'paidOMR', label: 'المدفوع (⃄)', type: 'omr' },
      { key: 'dueOMR', label: 'المستحق (⃄)', type: 'omr' },
      { key: 'sharePct', label: 'النسبة من المبيعات', type: 'percent', align: 'center' },
    ],
    rows,
    totalsRow: {
      status: 'الإجمالي الصافي',
      invoiceCount: totCount,
      subtotalOMR: toOMR(totSub),
      vatOMR: toOMR(totVat),
      totalOMR: toOMR(totTotal),
      paidOMR: toOMR(totPaid),
      dueOMR: toOMR(totDue),
      sharePct: salesTotal.gt(0) ? '100.0%' : '0.0%',
    },
    summaryMetrics: [
      { label: 'إجمالي الفواتير', value: String(totCount) },
      { label: 'إجمالي المحصّل', value: `${toOMR(totPaid)} ⃄`, tone: 'emerald' },
      { label: 'المستحقات المتبقية', value: `${toOMR(totDue)} ⃄`, tone: totDue.gt(0) ? 'red' : 'default' },
      { label: 'الصافي الكلي', value: `${toOMR(totTotal)} ⃄` },
    ],
  };
}

// 7. تقرير المبيعات من كل عميل
export function buildSalesByCustomerReport(params: {
  invoices: Invoice[];
  parties: Party[];
  filters: ReportFilterOptions;
}): ReportDataset {
  const { invoices, parties, filters } = params;
  const q = normalizeSearch(filters.searchQuery);
  const filtered = filterSalesInvoices(invoices, filters);

  const map = new Map<
    string,
    {
      customer: string;
      phone: string;
      salesCount: number;
      returnsCount: number;
      units: ReturnType<typeof d>;
      netSales: ReturnType<typeof d>;
      vat: ReturnType<typeof d>;
      total: ReturnType<typeof d>;
      cogs: ReturnType<typeof d>;
    }
  >();

  for (const inv of filtered) {
    const { key, name } = matchCustomerKeyAndName(inv);
    const phone = resolveInvoiceCustomerPhone(inv, parties) || '—';
    if (q && !`${name} ${phone}`.toLowerCase().includes(q)) continue;

    const sign = inv.docType === 'sale' ? 1 : -1;
    const cur = map.get(key) ?? {
      customer: name,
      phone,
      salesCount: 0,
      returnsCount: 0,
      units: d(0),
      netSales: d(0),
      vat: d(0),
      total: d(0),
      cogs: d(0),
    };
    if (cur.phone === '—' && phone !== '—') cur.phone = phone;
    if (inv.docType === 'sale') cur.salesCount += 1;
    else cur.returnsCount += 1;

    const qty = inv.lines.reduce((acc, l) => acc.plus(d(l.quantity)), d(0));
    cur.units = cur.units.plus(qty.times(sign));
    cur.netSales = cur.netSales.plus(d(inv.subtotalOMR).times(sign));
    cur.vat = cur.vat.plus(d(inv.vatAmountOMR).times(sign));
    cur.total = cur.total.plus(d(inv.totalOMR).times(sign));
    cur.cogs = cur.cogs.plus(d(inv.cogsOMR).times(sign));
    map.set(key, cur);
  }

  let totNet = d(0);
  for (const item of map.values()) {
    totNet = totNet.plus(item.netSales);
  }

  let totSalesCount = 0;
  let totReturnsCount = 0;
  let totUnits = d(0);
  let totVat = d(0);
  let totTotal = d(0);
  let totCogs = d(0);

  const rows = Array.from(map.values())
    .sort((a, b) => b.netSales.comparedTo(a.netSales))
    .map((item) => {
      const profit = item.netSales.minus(item.cogs);
      const avg = item.salesCount > 0 ? item.total.dividedBy(item.salesCount) : d(0);
      totSalesCount += item.salesCount;
      totReturnsCount += item.returnsCount;
      totUnits = totUnits.plus(item.units);
      totVat = totVat.plus(item.vat);
      totTotal = totTotal.plus(item.total);
      totCogs = totCogs.plus(item.cogs);

      return {
        customer: item.customer,
        phone: item.phone,
        salesCount: item.salesCount,
        returnsCount: item.returnsCount,
        units: toQty(item.units),
        netSalesOMR: toOMR(item.netSales),
        vatOMR: toOMR(item.vat),
        totalOMR: toOMR(item.total),
        cogsOMR: toOMR(item.cogs),
        profitOMR: toOMR(profit),
        avgInvoiceOMR: toOMR(avg),
        sharePct: calcSharePct(item.netSales, totNet),
      };
    });

  const totProfit = totNet.minus(totCogs);

  return {
    type: 'sales_by_customer',
    title: 'تقرير المبيعات من كل عميل',
    subtitle: 'تفصيل شامل لمبيعات TURTLE ERP بحسب كل عميل لمعرفة الأكثر ولاءً وإجمالي الربح المحقق من كل عميل',
    sheetName: 'المبيعات لكل عميل',
    columns: [
      { key: 'customer', label: 'العميل', type: 'text' },
      { key: 'phone', label: 'الهاتف', type: 'text', align: 'left' },
      { key: 'salesCount', label: 'فواتير البيع', type: 'number', align: 'center' },
      { key: 'returnsCount', label: 'المرتجعات', type: 'number', align: 'center' },
      { key: 'units', label: 'صافي الكمية', type: 'number', align: 'center' },
      { key: 'netSalesOMR', label: 'صافي المبيعات (⃄)', type: 'omr' },
      { key: 'vatOMR', label: 'الضريبة (⃄)', type: 'omr' },
      { key: 'totalOMR', label: 'الإجمالي (⃄)', type: 'omr' },
      { key: 'cogsOMR', label: 'التكلفة (⃄)', type: 'omr' },
      { key: 'profitOMR', label: 'إجمالي الربح (⃄)', type: 'omr' },
      { key: 'avgInvoiceOMR', label: 'متوسط الفاتورة (⃄)', type: 'omr' },
      { key: 'sharePct', label: 'الحصة', type: 'percent', align: 'center' },
    ],
    rows,
    totalsRow:
      rows.length > 0
        ? {
            customer: 'الإجمالي',
            phone: `${rows.length} عميل`,
            salesCount: totSalesCount,
            returnsCount: totReturnsCount,
            units: toQty(totUnits),
            netSalesOMR: toOMR(totNet),
            vatOMR: toOMR(totVat),
            totalOMR: toOMR(totTotal),
            cogsOMR: toOMR(totCogs),
            profitOMR: toOMR(totProfit),
            avgInvoiceOMR: '',
            sharePct: totNet.gt(0) ? '100.0%' : '0.0%',
          }
        : undefined,
    summaryMetrics: [
      { label: 'عدد العملاء', value: String(rows.length) },
      { label: 'صافي المبيعات', value: `${toOMR(totNet)} ⃄` },
      { label: 'الإجمالي شامل الضريبة', value: `${toOMR(totTotal)} ⃄` },
      { label: 'إجمالي الأرباح', value: `${toOMR(totProfit)} ⃄`, tone: totProfit.lt(0) ? 'red' : 'emerald' },
    ],
  };
}

// 8. تقرير المبيعات من كل قناة بيع
export function buildSalesByChannelReport(params: {
  invoices: Invoice[];
  filters: ReportFilterOptions;
}): ReportDataset {
  const { invoices, filters } = params;
  const filtered = filterSalesInvoices(invoices, filters);

  const map = new Map<
    string,
    {
      channel: string;
      salesCount: number;
      returnsCount: number;
      units: ReturnType<typeof d>;
      gross: ReturnType<typeof d>;
      returns: ReturnType<typeof d>;
      netSales: ReturnType<typeof d>;
      vat: ReturnType<typeof d>;
      cogs: ReturnType<typeof d>;
    }
  >();

  for (const inv of filtered) {
    const channel = getInvoiceChannelLabel(inv);
    const sign = inv.docType === 'sale' ? 1 : -1;
    const cur = map.get(channel) ?? {
      channel,
      salesCount: 0,
      returnsCount: 0,
      units: d(0),
      gross: d(0),
      returns: d(0),
      netSales: d(0),
      vat: d(0),
      cogs: d(0),
    };
    if (inv.docType === 'sale') {
      cur.salesCount += 1;
      cur.gross = cur.gross.plus(d(inv.totalOMR));
    } else {
      cur.returnsCount += 1;
      cur.returns = cur.returns.plus(d(inv.totalOMR));
    }
    const qty = inv.lines.reduce((acc, l) => acc.plus(d(l.quantity)), d(0));
    cur.units = cur.units.plus(qty.times(sign));
    cur.netSales = cur.netSales.plus(d(inv.subtotalOMR).times(sign));
    cur.vat = cur.vat.plus(d(inv.vatAmountOMR).times(sign));
    cur.cogs = cur.cogs.plus(d(inv.cogsOMR).times(sign));
    map.set(channel, cur);
  }

  let totNet = d(0);
  for (const item of map.values()) {
    totNet = totNet.plus(item.netSales);
  }

  let totSalesCount = 0;
  let totReturnsCount = 0;
  let totUnits = d(0);
  let totGross = d(0);
  let totReturns = d(0);
  let totVat = d(0);
  let totCogs = d(0);

  const rows = Array.from(map.values())
    .sort((a, b) => b.netSales.comparedTo(a.netSales))
    .map((item) => {
      const profit = item.netSales.minus(item.cogs);
      totSalesCount += item.salesCount;
      totReturnsCount += item.returnsCount;
      totUnits = totUnits.plus(item.units);
      totGross = totGross.plus(item.gross);
      totReturns = totReturns.plus(item.returns);
      totVat = totVat.plus(item.vat);
      totCogs = totCogs.plus(item.cogs);

      return {
        channel: item.channel,
        salesCount: item.salesCount,
        returnsCount: item.returnsCount,
        units: toQty(item.units),
        grossSalesOMR: toOMR(item.gross),
        returnsOMR: toOMR(item.returns),
        netSalesOMR: toOMR(item.netSales),
        vatOMR: toOMR(item.vat),
        totalOMR: toOMR(item.netSales.plus(item.vat)),
        profitOMR: toOMR(profit),
        sharePct: calcSharePct(item.netSales, totNet),
      };
    });

  const totProfit = totNet.minus(totCogs);

  return {
    type: 'sales_by_channel',
    title: 'تقرير المبيعات من كل قناة بيع',
    subtitle: 'تحليل فعالية قنوات البيع المسجلة في النظام (نقطة البيع POS، الشحن والتوصيل، المبيعات المباشرة)',
    sheetName: 'المبيعات لكل قناة',
    columns: [
      { key: 'channel', label: 'قناة البيع', type: 'text' },
      { key: 'salesCount', label: 'فواتير البيع', type: 'number', align: 'center' },
      { key: 'returnsCount', label: 'المرتجعات', type: 'number', align: 'center' },
      { key: 'units', label: 'الكمية المباعة', type: 'number', align: 'center' },
      { key: 'grossSalesOMR', label: 'إجمالي المبيعات (⃄)', type: 'omr' },
      { key: 'returnsOMR', label: 'المرتجعات (⃄)', type: 'omr' },
      { key: 'netSalesOMR', label: 'صافي المبيعات (⃄)', type: 'omr' },
      { key: 'vatOMR', label: 'الضريبة (⃄)', type: 'omr' },
      { key: 'totalOMR', label: 'الإجمالي شامل الضريبة (⃄)', type: 'omr' },
      { key: 'profitOMR', label: 'الربح (⃄)', type: 'omr' },
      { key: 'sharePct', label: 'الحصة', type: 'percent', align: 'center' },
    ],
    rows,
    totalsRow:
      rows.length > 0
        ? {
            channel: 'الإجمالي',
            salesCount: totSalesCount,
            returnsCount: totReturnsCount,
            units: toQty(totUnits),
            grossSalesOMR: toOMR(totGross),
            returnsOMR: toOMR(totReturns),
            netSalesOMR: toOMR(totNet),
            vatOMR: toOMR(totVat),
            totalOMR: toOMR(totNet.plus(totVat)),
            profitOMR: toOMR(totProfit),
            sharePct: totNet.gt(0) ? '100.0%' : '0.0%',
          }
        : undefined,
    summaryMetrics: [
      { label: 'عدد القنوات النشطة', value: String(rows.length) },
      { label: 'صافي المبيعات', value: `${toOMR(totNet)} ⃄`, tone: 'emerald' },
      { label: 'مجمل الربح', value: `${toOMR(totProfit)} ⃄`, tone: totProfit.lt(0) ? 'red' : 'emerald' },
    ],
  };
}

// 9. تقرير معاملات العملاء
export function buildCustomerTransactionsReport(params: {
  invoices: Invoice[];
  journalEntries: JournalEntry[];
  branches: Branch[];
  parties: Party[];
  users: UserProfile[];
  filters: ReportFilterOptions;
}): ReportDataset {
  const { invoices, journalEntries, branches, parties, users, filters } = params;
  const q = normalizeSearch(filters.searchQuery);
  const customerParties = parties.filter((p) => p.partyType === 'customer');

  const records: Array<{
    sortKey: string;
    date: string;
    customer: string;
    phone: string;
    branch: string;
    operationType: string;
    reference: string;
    qty: string;
    totalOMR: ReturnType<typeof d>;
    paymentMethod: string;
    employee: string;
    notes: string;
  }> = [];

  for (const inv of filterSalesInvoices(invoices, filters)) {
    const { name } = matchCustomerKeyAndName(inv);
    const phone = resolveInvoiceCustomerPhone(inv, parties) || '—';
    const hay = `${name} ${phone} ${inv.invoiceNumber} ${inv.notes ?? ''}`.toLowerCase();
    if (q && !hay.includes(q)) continue;

    const sign = inv.docType === 'sale' ? 1 : -1;
    const qty = inv.lines.reduce((acc, l) => acc.plus(d(l.quantity)), d(0)).times(sign);

    records.push({
      sortKey: inv.createdAt,
      date: inv.createdAt.slice(0, 16).replace('T', ' '),
      customer: name,
      phone,
      branch: getBranchName(branches, inv.branchId),
      operationType: inv.docType === 'sale_return' ? 'مرتجع بيع' : 'عملية بيع',
      reference: inv.invoiceNumber,
      qty: toQty(qty),
      totalOMR: d(inv.totalOMR).times(sign),
      paymentMethod: PAYMENT_METHOD_LABELS[inv.paymentMethod] ?? inv.paymentMethod,
      employee: getUserDisplayName(users, inv.createdBy),
      notes: inv.notes || '—',
    });
  }

  for (const je of journalEntries) {
    if (filters.branchId !== 'all' && je.branchId !== filters.branchId) continue;
    if (!matchesDateRange(je.entryDate || je.createdAt, filters.dateFrom, filters.dateTo)) continue;
    if (!isCustomerSettlementEntry(je, customerParties)) continue;

    const party = customerParties.find((p) => p.id === je.sourceDocId);
    const customerName = party?.name || je.description || 'سداد عميل';
    const phone = party?.phone || '—';
    const hay = `${customerName} ${phone} ${je.entryNumber} ${je.description}`.toLowerCase();
    if (q && !hay.includes(q)) continue;

    const creditLine = je.lines.find((l) => l.accountCode === '1100' && d(l.creditOMR).gt(0));
    const settledAmt = creditLine ? d(creditLine.creditOMR) : d(je.totalCreditOMR);
    const hasBank = je.lines.some((l) => l.accountCode === '1020' && d(l.debitOMR).gt(0));

    records.push({
      sortKey: je.createdAt || je.entryDate,
      date: (je.createdAt || je.entryDate).slice(0, 16).replace('T', ' '),
      customer: customerName,
      phone,
      branch: getBranchName(branches, je.branchId),
      operationType: 'سند تحصيل',
      reference: je.entryNumber,
      qty: '—',
      totalOMR: settledAmt,
      paymentMethod: hasBank ? 'بطاقة / تحويل' : 'نقدي',
      employee: getUserDisplayName(users, je.createdBy),
      notes: je.description || '—',
    });
  }

  records.sort((a, b) => b.sortKey.localeCompare(a.sortKey));

  let totalValue = d(0);
  let salesOps = 0;
  let returnOps = 0;
  let settleOps = 0;

  const rows = records.map((r) => {
    if (r.operationType === 'عملية بيع') salesOps += 1;
    else if (r.operationType === 'مرتجع بيع') returnOps += 1;
    else settleOps += 1;
    if (r.operationType !== 'سند تحصيل') {
      totalValue = totalValue.plus(r.totalOMR);
    }
    return {
      date: r.date,
      customer: r.customer,
      phone: r.phone,
      branch: r.branch,
      operationType: r.operationType,
      reference: r.reference,
      qty: r.qty,
      totalOMR: toOMR(r.totalOMR),
      paymentMethod: r.paymentMethod,
      employee: r.employee,
      notes: r.notes,
    };
  });

  return {
    type: 'customer_transactions',
    title: 'تقرير معاملات العملاء',
    subtitle: 'تتبع كافة العمليات التي قام بها العملاء في المتجر من مبيعات ومرتجعات وسندات تحصيل',
    sheetName: 'معاملات العملاء',
    columns: [
      { key: 'date', label: 'التاريخ والوقت', type: 'text' },
      { key: 'customer', label: 'العميل', type: 'text' },
      { key: 'phone', label: 'الهاتف', type: 'text', align: 'left' },
      { key: 'branch', label: 'الموقع', type: 'text' },
      { key: 'operationType', label: 'العملية', type: 'text' },
      { key: 'reference', label: 'المرجع', type: 'text' },
      { key: 'qty', label: 'الكمية', type: 'number', align: 'center' },
      { key: 'totalOMR', label: 'المبلغ (⃄)', type: 'omr' },
      { key: 'paymentMethod', label: 'طريقة الدفع', type: 'text' },
      { key: 'employee', label: 'الموظف', type: 'text' },
      { key: 'notes', label: 'ملاحظات', type: 'text' },
    ],
    rows,
    totalsRow:
      rows.length > 0
        ? {
            date: 'الإجمالي',
            customer: `${rows.length} معاملة`,
            phone: '',
            branch: '',
            operationType: `${salesOps} بيع / ${returnOps} مرتجع / ${settleOps} تحصيل`,
            reference: '',
            qty: '',
            totalOMR: toOMR(totalValue),
            paymentMethod: '',
            employee: '',
            notes: '',
          }
        : undefined,
    summaryMetrics: [
      { label: 'إجمالي المعاملات', value: String(rows.length) },
      { label: 'عمليات البيع', value: String(salesOps) },
      { label: 'المرتجعات', value: String(returnOps), tone: returnOps > 0 ? 'red' : 'default' },
      { label: 'صافي قيمة المبيعات', value: `${toOMR(totalValue)} ⃄`, tone: 'emerald' },
    ],
  };
}

// 10. تقرير المعاملات في كل موقع
export function buildTransactionsByBranchReport(params: {
  invoices: Invoice[];
  expenses: Expense[];
  branchTransfers: BranchTransfer[];
  registerShifts: RegisterShift[];
  branches: Branch[];
  filters: ReportFilterOptions;
}): ReportDataset {
  const { invoices, expenses, branchTransfers, registerShifts, branches, filters } = params;

  type BranchAgg = {
    branch: string;
    salesCount: number;
    salesOMR: ReturnType<typeof d>;
    returnsCount: number;
    returnsOMR: ReturnType<typeof d>;
    purchasesCount: number;
    purchasesOMR: ReturnType<typeof d>;
    expensesCount: number;
    expensesOMR: ReturnType<typeof d>;
    transfersCount: number;
    withdrawalsOMR: ReturnType<typeof d>;
  };

  const map = new Map<string, BranchAgg>();
  const ensure = (branchId: string): BranchAgg => {
    let cur = map.get(branchId);
    if (!cur) {
      cur = {
        branch: getBranchName(branches, branchId),
        salesCount: 0,
        salesOMR: d(0),
        returnsCount: 0,
        returnsOMR: d(0),
        purchasesCount: 0,
        purchasesOMR: d(0),
        expensesCount: 0,
        expensesOMR: d(0),
        transfersCount: 0,
        withdrawalsOMR: d(0),
      };
      map.set(branchId, cur);
    }
    return cur;
  };

  for (const inv of invoices) {
    if (filters.branchId !== 'all' && inv.branchId !== filters.branchId) continue;
    if (!matchesDateRange(inv.createdAt, filters.dateFrom, filters.dateTo)) continue;
    const agg = ensure(inv.branchId);
    if (inv.docType === 'sale') {
      agg.salesCount += 1;
      agg.salesOMR = agg.salesOMR.plus(d(inv.totalOMR));
    } else if (inv.docType === 'sale_return') {
      agg.returnsCount += 1;
      agg.returnsOMR = agg.returnsOMR.plus(d(inv.totalOMR));
    } else if (inv.docType === 'purchase') {
      agg.purchasesCount += 1;
      agg.purchasesOMR = agg.purchasesOMR.plus(d(inv.totalOMR));
    }
  }

  for (const exp of expenses) {
    if (filters.branchId !== 'all' && exp.branchId !== filters.branchId) continue;
    if (!matchesDateRange(exp.createdAt, filters.dateFrom, filters.dateTo)) continue;
    const agg = ensure(exp.branchId);
    agg.expensesCount += 1;
    agg.expensesOMR = agg.expensesOMR.plus(d(exp.totalOMR));
  }

  for (const tr of branchTransfers) {
    if (!matchesDateRange(tr.createdAt, filters.dateFrom, filters.dateTo)) continue;
    if (filters.branchId === 'all' || tr.fromBranchId === filters.branchId) {
      ensure(tr.fromBranchId).transfersCount += 1;
    }
    if (tr.toBranchId !== tr.fromBranchId && (filters.branchId === 'all' || tr.toBranchId === filters.branchId)) {
      ensure(tr.toBranchId).transfersCount += 1;
    }
  }

  for (const shift of registerShifts) {
    if (filters.branchId !== 'all' && shift.branchId !== filters.branchId) continue;
    const withdrawals = shift.cashWithdrawals ?? [];
    for (const w of withdrawals) {
      if (!matchesDateRange(w.createdAt, filters.dateFrom, filters.dateTo)) continue;
      const agg = ensure(shift.branchId);
      agg.withdrawalsOMR = agg.withdrawalsOMR.plus(d(w.amountOMR));
    }
  }

  let totSalesCount = 0;
  let totSalesOMR = d(0);
  let totReturnsCount = 0;
  let totReturnsOMR = d(0);
  let totPurchasesCount = 0;
  let totPurchasesOMR = d(0);
  let totExpensesCount = 0;
  let totExpensesOMR = d(0);
  let totTransfersCount = 0;
  let totWithdrawalsOMR = d(0);

  const rows = Array.from(map.values())
    .sort((a, b) => b.salesOMR.comparedTo(a.salesOMR))
    .map((item) => {
      const netFlow = item.salesOMR
        .minus(item.returnsOMR)
        .minus(item.purchasesOMR)
        .minus(item.expensesOMR)
        .minus(item.withdrawalsOMR);

      totSalesCount += item.salesCount;
      totSalesOMR = totSalesOMR.plus(item.salesOMR);
      totReturnsCount += item.returnsCount;
      totReturnsOMR = totReturnsOMR.plus(item.returnsOMR);
      totPurchasesCount += item.purchasesCount;
      totPurchasesOMR = totPurchasesOMR.plus(item.purchasesOMR);
      totExpensesCount += item.expensesCount;
      totExpensesOMR = totExpensesOMR.plus(item.expensesOMR);
      totTransfersCount += item.transfersCount;
      totWithdrawalsOMR = totWithdrawalsOMR.plus(item.withdrawalsOMR);

      return {
        branch: item.branch,
        salesCount: item.salesCount,
        salesOMR: toOMR(item.salesOMR),
        returnsCount: item.returnsCount,
        returnsOMR: toOMR(item.returnsOMR),
        purchasesCount: item.purchasesCount,
        purchasesOMR: toOMR(item.purchasesOMR),
        expensesCount: item.expensesCount,
        expensesOMR: toOMR(item.expensesOMR),
        transfersCount: item.transfersCount,
        withdrawalsOMR: toOMR(item.withdrawalsOMR),
        netCashFlowOMR: toOMR(netFlow),
      };
    });

  const totNetFlow = totSalesOMR
    .minus(totReturnsOMR)
    .minus(totPurchasesOMR)
    .minus(totExpensesOMR)
    .minus(totWithdrawalsOMR);

  return {
    type: 'transactions_by_branch',
    title: 'تقرير المعاملات في كل موقع',
    subtitle: 'ملخص جميع عمليات المتجر في كل فرع: المبيعات، المرتجعات، المشتريات، المصاريف، التحويلات المخزنية، والسحوبات النقدية',
    sheetName: 'المعاملات لكل موقع',
    columns: [
      { key: 'branch', label: 'الموقع / الفرع', type: 'text' },
      { key: 'salesCount', label: 'عدد المبيعات', type: 'number', align: 'center' },
      { key: 'salesOMR', label: 'المبيعات (⃄)', type: 'omr' },
      { key: 'returnsCount', label: 'عدد المرتجعات', type: 'number', align: 'center' },
      { key: 'returnsOMR', label: 'المرتجعات (⃄)', type: 'omr' },
      { key: 'purchasesCount', label: 'عدد المشتريات', type: 'number', align: 'center' },
      { key: 'purchasesOMR', label: 'المشتريات (⃄)', type: 'omr' },
      { key: 'expensesCount', label: 'عدد المصاريف', type: 'number', align: 'center' },
      { key: 'expensesOMR', label: 'المصاريف (⃄)', type: 'omr' },
      { key: 'transfersCount', label: 'التحويلات', type: 'number', align: 'center' },
      { key: 'withdrawalsOMR', label: 'سحوبات الصندوق (⃄)', type: 'omr' },
      { key: 'netCashFlowOMR', label: 'صافي التدفق (⃄)', type: 'omr' },
    ],
    rows,
    totalsRow:
      rows.length > 0
        ? {
            branch: 'الإجمالي',
            salesCount: totSalesCount,
            salesOMR: toOMR(totSalesOMR),
            returnsCount: totReturnsCount,
            returnsOMR: toOMR(totReturnsOMR),
            purchasesCount: totPurchasesCount,
            purchasesOMR: toOMR(totPurchasesOMR),
            expensesCount: totExpensesCount,
            expensesOMR: toOMR(totExpensesOMR),
            transfersCount: totTransfersCount,
            withdrawalsOMR: toOMR(totWithdrawalsOMR),
            netCashFlowOMR: toOMR(totNetFlow),
          }
        : undefined,
    summaryMetrics: [
      { label: 'إجمالي المبيعات', value: `${toOMR(totSalesOMR)} ⃄`, tone: 'emerald' },
      { label: 'المشتريات + المصاريف', value: `${toOMR(totPurchasesOMR.plus(totExpensesOMR))} ⃄`, tone: 'red' },
      { label: 'التحويلات المخزنية', value: String(totTransfersCount) },
      { label: 'صافي التدفق النقدي', value: `${toOMR(totNetFlow)} ⃄`, tone: totNetFlow.lt(0) ? 'red' : 'emerald' },
    ],
  };
}

// 11. تقرير المنتجات المباعة للعميل
export function buildProductsSoldToCustomerReport(params: {
  invoices: Invoice[];
  products: Product[];
  parties: Party[];
  filters: ReportFilterOptions;
}): ReportDataset {
  const { invoices, products, parties, filters } = params;
  const q = normalizeSearch(filters.searchQuery);
  const filtered = filterSalesInvoices(invoices, filters);

  const map = new Map<
    string,
    {
      productName: string;
      sku: string;
      category: string;
      customer: string;
      phone: string;
      invoiceIds: Set<string>;
      units: ReturnType<typeof d>;
      netSales: ReturnType<typeof d>;
      cogs: ReturnType<typeof d>;
    }
  >();

  for (const inv of filtered) {
    const sign = inv.docType === 'sale' ? 1 : -1;
    const { key: custKey, name: custName } = matchCustomerKeyAndName(inv);
    const phone = resolveInvoiceCustomerPhone(inv, parties) || '—';

    for (const line of inv.lines) {
      const prod = products.find((p) => p.id === line.productId);
      const sku = prod?.sku ?? line.productId;
      const category = prod?.category?.trim() || 'غير مصنف';
      const hay = `${line.productName} ${sku} ${category} ${custName} ${phone}`.toLowerCase();
      if (q && !hay.includes(q)) continue;

      const pairKey = `${line.productId}::${custKey}`;
      const cur = map.get(pairKey) ?? {
        productName: line.productName,
        sku,
        category,
        customer: custName,
        phone,
        invoiceIds: new Set<string>(),
        units: d(0),
        netSales: d(0),
        cogs: d(0),
      };
      cur.invoiceIds.add(inv.id);
      cur.units = cur.units.plus(d(line.quantity).times(sign));
      cur.netSales = cur.netSales.plus(d(line.netOMR).times(sign));
      cur.cogs = cur.cogs.plus(d(line.fifoCostOMR).times(sign));
      map.set(pairKey, cur);
    }
  }

  let totUnits = d(0);
  let totNet = d(0);
  let totCogs = d(0);

  const rows = Array.from(map.values())
    .sort((a, b) => {
      const nameCmp = a.productName.localeCompare(b.productName, 'ar');
      if (nameCmp !== 0) return nameCmp;
      return b.units.comparedTo(a.units);
    })
    .map((item) => {
      const profit = item.netSales.minus(item.cogs);
      totUnits = totUnits.plus(item.units);
      totNet = totNet.plus(item.netSales);
      totCogs = totCogs.plus(item.cogs);

      return {
        productName: item.productName,
        sku: item.sku,
        category: item.category,
        customer: item.customer,
        phone: item.phone,
        invoiceCount: item.invoiceIds.size,
        units: toQty(item.units),
        netSalesOMR: toOMR(item.netSales),
        profitOMR: toOMR(profit),
      };
    });

  const totProfit = totNet.minus(totCogs);

  return {
    type: 'products_sold_to_customer',
    title: 'تقرير المنتجات المباعة للعميل',
    subtitle: 'تعرف على العملاء الأكثر شراءً لكل منتج والكميات المشتراة وصافي المبيعات والربح',
    sheetName: 'المنتجات المباعة للعميل',
    columns: [
      { key: 'productName', label: 'المنتج', type: 'text' },
      { key: 'sku', label: 'SKU', type: 'text' },
      { key: 'category', label: 'الفئة', type: 'text' },
      { key: 'customer', label: 'العميل', type: 'text' },
      { key: 'phone', label: 'الهاتف', type: 'text', align: 'left' },
      { key: 'invoiceCount', label: 'عدد الفواتير', type: 'number', align: 'center' },
      { key: 'units', label: 'الكمية المشتراة', type: 'number', align: 'center' },
      { key: 'netSalesOMR', label: 'صافي المبيعات (⃄)', type: 'omr' },
      { key: 'profitOMR', label: 'الربح (⃄)', type: 'omr' },
    ],
    rows,
    totalsRow:
      rows.length > 0
        ? {
            productName: 'الإجمالي',
            sku: `${rows.length} سجل`,
            category: '',
            customer: '',
            phone: '',
            invoiceCount: '',
            units: toQty(totUnits),
            netSalesOMR: toOMR(totNet),
            profitOMR: toOMR(totProfit),
          }
        : undefined,
    summaryMetrics: [
      { label: 'عدد السجلات', value: String(rows.length) },
      { label: 'إجمالي الكميات', value: toQty(totUnits) },
      { label: 'صافي المبيعات', value: `${toOMR(totNet)} ⃄` },
      { label: 'مجمل الربح', value: `${toOMR(totProfit)} ⃄`, tone: totProfit.lt(0) ? 'red' : 'emerald' },
    ],
  };
}

// 12. تقرير المبيعات حسب الفترة الزمنية (+ بيانات الرسوم البيانية)
export interface SalesPeriodChartPoint {
  period: string;
  netSales: number;
  profit: number;
  totalSales: number;
  salesCount: number;
}

export interface SalesTopProductChartPoint {
  productName: string;
  units: number;
  netSales: number;
}

export function buildSalesByPeriodChartData(params: {
  invoices: Invoice[];
  filters: ReportFilterOptions;
}): {
  periodSeries: SalesPeriodChartPoint[];
  topProducts: SalesTopProductChartPoint[];
} {
  const { invoices, filters } = params;
  const filtered = filterSalesInvoices(invoices, filters);
  const byMonth = filters.groupByPeriod === 'month';

  const periodMap = new Map<
    string,
    { netSales: ReturnType<typeof d>; cogs: ReturnType<typeof d>; total: ReturnType<typeof d>; salesCount: number }
  >();
  const productMap = new Map<
    string,
    { productName: string; units: ReturnType<typeof d>; netSales: ReturnType<typeof d> }
  >();

  for (const inv of filtered) {
    const sign = inv.docType === 'sale' ? 1 : -1;
    const key = byMonth ? inv.createdAt.slice(0, 7) : inv.createdAt.slice(0, 10);
    const curP = periodMap.get(key) ?? { netSales: d(0), cogs: d(0), total: d(0), salesCount: 0 };
    if (inv.docType === 'sale') curP.salesCount += 1;
    curP.netSales = curP.netSales.plus(d(inv.subtotalOMR).times(sign));
    curP.cogs = curP.cogs.plus(d(inv.cogsOMR).times(sign));
    curP.total = curP.total.plus(d(inv.totalOMR).times(sign));
    periodMap.set(key, curP);

    for (const line of inv.lines) {
      const curProd = productMap.get(line.productId) ?? {
        productName: line.productName,
        units: d(0),
        netSales: d(0),
      };
      curProd.units = curProd.units.plus(d(line.quantity).times(sign));
      curProd.netSales = curProd.netSales.plus(d(line.netOMR).times(sign));
      productMap.set(line.productId, curProd);
    }
  }

  const periodSeries = Array.from(periodMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([period, v]) => ({
      period,
      netSales: Number(v.netSales.toFixed(3)),
      profit: Number(v.netSales.minus(v.cogs).toFixed(3)),
      totalSales: Number(v.total.toFixed(3)),
      salesCount: v.salesCount,
    }));

  const topProducts = Array.from(productMap.values())
    .filter((p) => p.units.gt(0) || p.netSales.gt(0))
    .sort((a, b) => b.netSales.comparedTo(a.netSales))
    .slice(0, 8)
    .map((p) => ({
      productName: p.productName,
      units: Number(p.units.toFixed(3)),
      netSales: Number(p.netSales.toFixed(3)),
    }));

  return { periodSeries, topProducts };
}

export function buildSalesByPeriodReport(params: {
  invoices: Invoice[];
  filters: ReportFilterOptions;
}): ReportDataset {
  const { invoices, filters } = params;
  const filtered = filterSalesInvoices(invoices, filters);
  const byMonth = filters.groupByPeriod === 'month';

  const map = new Map<
    string,
    {
      period: string;
      salesCount: number;
      returnsCount: number;
      units: ReturnType<typeof d>;
      gross: ReturnType<typeof d>;
      returns: ReturnType<typeof d>;
      netSales: ReturnType<typeof d>;
      vat: ReturnType<typeof d>;
      total: ReturnType<typeof d>;
      cogs: ReturnType<typeof d>;
    }
  >();

  for (const inv of filtered) {
    const sign = inv.docType === 'sale' ? 1 : -1;
    const key = byMonth ? inv.createdAt.slice(0, 7) : inv.createdAt.slice(0, 10);
    const cur = map.get(key) ?? {
      period: key,
      salesCount: 0,
      returnsCount: 0,
      units: d(0),
      gross: d(0),
      returns: d(0),
      netSales: d(0),
      vat: d(0),
      total: d(0),
      cogs: d(0),
    };
    if (inv.docType === 'sale') {
      cur.salesCount += 1;
      cur.gross = cur.gross.plus(d(inv.totalOMR));
    } else {
      cur.returnsCount += 1;
      cur.returns = cur.returns.plus(d(inv.totalOMR));
    }
    const qty = inv.lines.reduce((acc, l) => acc.plus(d(l.quantity)), d(0));
    cur.units = cur.units.plus(qty.times(sign));
    cur.netSales = cur.netSales.plus(d(inv.subtotalOMR).times(sign));
    cur.vat = cur.vat.plus(d(inv.vatAmountOMR).times(sign));
    cur.total = cur.total.plus(d(inv.totalOMR).times(sign));
    cur.cogs = cur.cogs.plus(d(inv.cogsOMR).times(sign));
    map.set(key, cur);
  }

  let totSalesCount = 0;
  let totReturnsCount = 0;
  let totUnits = d(0);
  let totGross = d(0);
  let totReturns = d(0);
  let totNet = d(0);
  let totVat = d(0);
  let totTotal = d(0);
  let totCogs = d(0);

  const rows = Array.from(map.values())
    .sort((a, b) => b.period.localeCompare(a.period))
    .map((item) => {
      const profit = item.netSales.minus(item.cogs);
      const avg = item.salesCount > 0 ? item.gross.dividedBy(item.salesCount) : d(0);

      totSalesCount += item.salesCount;
      totReturnsCount += item.returnsCount;
      totUnits = totUnits.plus(item.units);
      totGross = totGross.plus(item.gross);
      totReturns = totReturns.plus(item.returns);
      totNet = totNet.plus(item.netSales);
      totVat = totVat.plus(item.vat);
      totTotal = totTotal.plus(item.total);
      totCogs = totCogs.plus(item.cogs);

      return {
        period: item.period,
        salesCount: item.salesCount,
        returnsCount: item.returnsCount,
        units: toQty(item.units),
        grossSalesOMR: toOMR(item.gross),
        returnsOMR: toOMR(item.returns),
        netSalesOMR: toOMR(item.netSales),
        vatOMR: toOMR(item.vat),
        totalOMR: toOMR(item.total),
        cogsOMR: toOMR(item.cogs),
        profitOMR: toOMR(profit),
        avgInvoiceOMR: toOMR(avg),
      };
    });

  const totProfit = totNet.minus(totCogs);
  const totAvg = totSalesCount > 0 ? totGross.dividedBy(totSalesCount) : d(0);

  return {
    type: 'sales_by_period',
    title: 'تقرير المبيعات حسب الفترة الزمنية',
    subtitle: 'تقرير شامل مع رسوم بيانية لحجم المبيعات والمنتجات الأكثر مبيعاً وجدول تفصيلي لكل يوم أو شهر',
    sheetName: 'المبيعات حسب الفترة',
    columns: [
      { key: 'period', label: byMonth ? 'الشهر' : 'التاريخ', type: 'text', align: 'left' },
      { key: 'salesCount', label: 'فواتير البيع', type: 'number', align: 'center' },
      { key: 'returnsCount', label: 'المرتجعات', type: 'number', align: 'center' },
      { key: 'units', label: 'الكمية المباعة', type: 'number', align: 'center' },
      { key: 'grossSalesOMR', label: 'إجمالي المبيعات (⃄)', type: 'omr' },
      { key: 'returnsOMR', label: 'المرتجعات (⃄)', type: 'omr' },
      { key: 'netSalesOMR', label: 'صافي المبيعات (⃄)', type: 'omr' },
      { key: 'vatOMR', label: 'الضريبة (⃄)', type: 'omr' },
      { key: 'totalOMR', label: 'الإجمالي شامل الضريبة (⃄)', type: 'omr' },
      { key: 'cogsOMR', label: 'التكلفة (⃄)', type: 'omr' },
      { key: 'profitOMR', label: 'الربح (⃄)', type: 'omr' },
      { key: 'avgInvoiceOMR', label: 'متوسط الفاتورة (⃄)', type: 'omr' },
    ],
    rows,
    totalsRow:
      rows.length > 0
        ? {
            period: 'الإجمالي',
            salesCount: totSalesCount,
            returnsCount: totReturnsCount,
            units: toQty(totUnits),
            grossSalesOMR: toOMR(totGross),
            returnsOMR: toOMR(totReturns),
            netSalesOMR: toOMR(totNet),
            vatOMR: toOMR(totVat),
            totalOMR: toOMR(totTotal),
            cogsOMR: toOMR(totCogs),
            profitOMR: toOMR(totProfit),
            avgInvoiceOMR: toOMR(totAvg),
          }
        : undefined,
    summaryMetrics: [
      { label: byMonth ? 'عدد الأشهر' : 'عدد الأيام', value: String(rows.length) },
      { label: 'فواتير البيع', value: String(totSalesCount) },
      { label: 'صافي المبيعات', value: `${toOMR(totNet)} ⃄` },
      { label: 'الإجمالي شامل الضريبة', value: `${toOMR(totTotal)} ⃄`, tone: 'emerald' },
      { label: 'مجمل الربح', value: `${toOMR(totProfit)} ⃄`, tone: totProfit.lt(0) ? 'red' : 'emerald' },
    ],
  };
}

// 13. المبيعات من طرق الدفع
export function buildSalesByPaymentMethodReport(params: {
  invoices: Invoice[];
  filters: ReportFilterOptions;
}): ReportDataset {
  const { invoices, filters } = params;
  const filtered = filterSalesInvoices(invoices, filters);

  type MethodAgg = {
    method: string;
    txCount: number;
    collected: ReturnType<typeof d>;
    refunded: ReturnType<typeof d>;
  };

  const map = new Map<string, MethodAgg>();
  const addAmount = (key: string, label: string, amount: ReturnType<typeof d>, isReturn: boolean) => {
    if (amount.lte(0)) return;
    const cur = map.get(key) ?? {
      method: label,
      txCount: 0,
      collected: d(0),
      refunded: d(0),
    };
    cur.txCount += 1;
    if (isReturn) cur.refunded = cur.refunded.plus(amount);
    else cur.collected = cur.collected.plus(amount);
    map.set(key, cur);
  };

  for (const inv of filtered) {
    const isReturn = inv.docType === 'sale_return';
    const total = d(inv.totalOMR);

    if (inv.paymentMethod === 'split' && inv.paymentBreakdown) {
      const cashPart = d(inv.paymentBreakdown.cashOMR || '0');
      const bankPart = d(inv.paymentBreakdown.bankOMR || '0');
      const creditPart = d(inv.paymentBreakdown.creditOMR || '0');
      addAmount('cash', 'نقدي', cashPart, isReturn);
      addAmount('bank', 'بطاقة / تحويل بنكي', bankPart, isReturn);
      if (creditPart.gt(0)) {
        addAmount('uncollected', 'غير محصّل (متبقي)', creditPart, isReturn);
      }
    } else if (inv.paymentMethod === 'cash') {
      addAmount('cash', 'نقدي', total, isReturn);
    } else if (inv.paymentMethod === 'bank') {
      addAmount('bank', 'بطاقة / تحويل بنكي', total, isReturn);
    } else {
      addAmount('uncollected', 'غير محصّل (متبقي)', total, isReturn);
    }
  }

  let totCollected = d(0);
  let totRefunded = d(0);
  let totNet = d(0);
  let totCount = 0;

  for (const item of map.values()) {
    totNet = totNet.plus(item.collected.minus(item.refunded));
  }

  const rows = Array.from(map.values())
    .sort((a, b) => b.collected.minus(b.refunded).comparedTo(a.collected.minus(a.refunded)))
    .map((item) => {
      const net = item.collected.minus(item.refunded);
      totCount += item.txCount;
      totCollected = totCollected.plus(item.collected);
      totRefunded = totRefunded.plus(item.refunded);

      return {
        method: item.method,
        txCount: item.txCount,
        collectedOMR: toOMR(item.collected),
        refundedOMR: toOMR(item.refunded),
        netCollectedOMR: toOMR(net),
        sharePct: calcSharePct(net, totNet),
      };
    });

  return {
    type: 'sales_by_payment_method',
    title: 'المبيعات من طرق الدفع',
    subtitle: 'بيان المبالغ المحصّلة والمرتجعة لكل طريقة دفع (نقدي، بطاقة / تحويل بنكي) بما يشمل تفكيك الدفع المتعدد',
    sheetName: 'المبيعات من طرق الدفع',
    columns: [
      { key: 'method', label: 'طريقة الدفع', type: 'text' },
      { key: 'txCount', label: 'عدد العمليات', type: 'number', align: 'center' },
      { key: 'collectedOMR', label: 'المحصّل (⃄)', type: 'omr' },
      { key: 'refundedOMR', label: 'المرتجع (⃄)', type: 'omr' },
      { key: 'netCollectedOMR', label: 'الصافي المحصّل (⃄)', type: 'omr' },
      { key: 'sharePct', label: 'النسبة', type: 'percent', align: 'center' },
    ],
    rows,
    totalsRow:
      rows.length > 0
        ? {
            method: 'الإجمالي',
            txCount: totCount,
            collectedOMR: toOMR(totCollected),
            refundedOMR: toOMR(totRefunded),
            netCollectedOMR: toOMR(totNet),
            sharePct: totNet.gt(0) ? '100.0%' : '0.0%',
          }
        : undefined,
    summaryMetrics: [
      { label: 'طرق الدفع المستخدمة', value: String(rows.length) },
      { label: 'إجمالي المحصّل', value: `${toOMR(totCollected)} ⃄` },
      { label: 'إجمالي المرتجعات', value: `${toOMR(totRefunded)} ⃄`, tone: totRefunded.gt(0) ? 'red' : 'default' },
      { label: 'الصافي المحصّل', value: `${toOMR(totNet)} ⃄`, tone: 'emerald' },
    ],
  };
}

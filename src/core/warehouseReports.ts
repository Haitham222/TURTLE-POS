import { d, toOMR, toQty } from './decimal.ts';
import type { ReportDataset, ReportFilterOptions } from './reportsEngine.ts';
import type {
  Branch,
  InventoryLayer,
  Invoice,
  JournalEntry,
  Party,
  Product,
  StockReceiptVoucher,
  StocktakeRecord,
  UserProfile,
} from './types.ts';

const PAYMENT_LABELS: Record<string, string> = {
  cash: 'نقدي',
  bank: 'بطاقة / تحويل',
  credit: 'غير مدفوعة',
  split: 'دفع متعدد',
};

const LAYER_SOURCE_LABELS: Record<InventoryLayer['sourceType'], string> = {
  purchase: 'فاتورة شراء',
  transfer_in: 'تحويل وارد',
  return: 'مرتجع',
  opening: 'رصيد افتتاحي',
  stocktake_gain: 'زيادة جرد',
  stock_receipt: 'سند توريد مخزون',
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

function getPurchasePaidAmount(inv: Invoice): ReturnType<typeof d> {
  const total = d(inv.totalOMR);
  if (inv.docType === 'purchase_return') return d(0);
  if (inv.paymentMethod === 'credit') return d(0);
  if (inv.paymentMethod === 'split') {
    const creditPart = d(inv.paymentBreakdown?.creditOMR ?? '0');
    const paid = total.minus(creditPart);
    return paid.lt(0) ? d(0) : paid;
  }
  return total;
}

function getPurchaseDueAmount(inv: Invoice): ReturnType<typeof d> {
  if (inv.docType === 'purchase_return') return d(0);
  const due = d(inv.totalOMR).minus(getPurchasePaidAmount(inv));
  return due.lt(0) ? d(0) : due;
}

function getPurchasePaymentStatus(inv: Invoice): string {
  if (inv.docType === 'purchase_return') return 'مرتجع شراء';
  const due = getPurchaseDueAmount(inv);
  const paid = getPurchasePaidAmount(inv);
  if (due.lte(0)) return 'مدفوعة بالكامل';
  if (paid.gt(0)) return 'مدفوعة جزئياً';
  return 'غير مدفوعة';
}

function isSupplierSettlementEntry(entry: JournalEntry, suppliers: Party[]): boolean {
  if (entry.sourceType !== 'payment' || entry.status !== 'posted') return false;
  const matchesSupplierId = suppliers.some((p) => p.id === entry.sourceDocId);
  const hasApDebit = entry.lines.some((l) => l.accountCode === '2100' && d(l.debitOMR).gt(0));
  return matchesSupplierId || hasApDebit;
}

function resolveSupplierInfo(inv: Invoice, suppliers: Party[]): { key: string; name: string; phone: string } {
  const matched = inv.partyId ? suppliers.find((p) => p.id === inv.partyId) : undefined;
  const name = (inv.partyName || matched?.name || '').trim() || 'مورد عام';
  const phone = inv.partyPhone || matched?.phone || '—';
  const key = inv.partyId ? `id:${inv.partyId}` : `name:${name.toLowerCase()}`;
  return { key, name, phone };
}

function filterPurchaseInvoices(invoices: Invoice[], filters: ReportFilterOptions): Invoice[] {
  return invoices.filter((inv) => {
    if (inv.docType !== 'purchase' && inv.docType !== 'purchase_return') return false;
    if (filters.branchId !== 'all' && inv.branchId !== filters.branchId) return false;
    if (filters.paymentMethod && filters.paymentMethod !== 'all' && inv.paymentMethod !== filters.paymentMethod) {
      return false;
    }
    if (!matchesDateRange(inv.createdAt, filters.dateFrom, filters.dateTo)) return false;
    return true;
  });
}

// 1. تقرير معاملات الموردين
export function buildSupplierTransactionsReport(params: {
  invoices: Invoice[];
  journalEntries: JournalEntry[];
  stockReceipts?: StockReceiptVoucher[];
  branches: Branch[];
  parties: Party[];
  users: UserProfile[];
  filters: ReportFilterOptions;
}): ReportDataset {
  const { invoices, journalEntries, stockReceipts = [], branches, parties, users, filters } = params;
  const q = normalizeSearch(filters.searchQuery);
  const suppliers = parties.filter((p) => p.partyType === 'supplier');

  const records: Array<{
    sortKey: string;
    date: string;
    supplier: string;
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

  for (const inv of filterPurchaseInvoices(invoices, filters)) {
    const info = resolveSupplierInfo(inv, suppliers);
    const hay = `${info.name} ${info.phone} ${inv.invoiceNumber} ${inv.supplierInvoiceRef ?? ''} ${inv.notes ?? ''}`.toLowerCase();
    if (q && !hay.includes(q)) continue;

    const isReturn = inv.docType === 'purchase_return';
    const qty = inv.lines.reduce((acc, l) => acc.plus(d(l.quantity)), d(0));
    const refLabel = inv.supplierInvoiceRef ? `${inv.invoiceNumber} / مورد: ${inv.supplierInvoiceRef}` : inv.invoiceNumber;
    const noteParts = [inv.notes?.trim(), inv.attachmentDataUrl ? 'مرفق صورة/PDF' : ''].filter(Boolean);

    records.push({
      sortKey: inv.createdAt,
      date: inv.createdAt.slice(0, 16).replace('T', ' '),
      supplier: info.name,
      phone: info.phone,
      branch: getBranchName(branches, inv.branchId),
      operationType: isReturn ? 'مرتجع شراء' : 'فاتورة شراء',
      reference: refLabel,
      qty: toQty(isReturn ? qty.negated() : qty),
      totalOMR: isReturn ? d(inv.totalOMR).negated() : d(inv.totalOMR),
      paymentMethod: PAYMENT_LABELS[inv.paymentMethod] ?? inv.paymentMethod,
      employee: getUserDisplayName(users, inv.createdBy),
      notes: noteParts.length > 0 ? noteParts.join(' · ') : '—',
    });
  }

  for (const receipt of stockReceipts) {
    if (receipt.status !== 'delivered') continue;
    if (filters.branchId !== 'all' && receipt.branchId !== filters.branchId) continue;
    const dateIso = receipt.deliveredAt || receipt.createdAt;
    if (!matchesDateRange(dateIso, filters.dateFrom, filters.dateTo)) continue;
    const supplierName = (receipt.supplierName ?? '').trim() || 'مورد عام';
    const matched = suppliers.find((p) => p.name.trim().toLowerCase() === supplierName.toLowerCase());
    const phone = matched?.phone || '—';
    const hay = `${supplierName} ${phone} ${receipt.voucherNumber} ${receipt.notes ?? ''}`.toLowerCase();
    if (q && !hay.includes(q)) continue;

    records.push({
      sortKey: dateIso,
      date: dateIso.slice(0, 16).replace('T', ' '),
      supplier: supplierName,
      phone,
      branch: getBranchName(branches, receipt.branchId),
      operationType: 'سند توريد مخزون',
      reference: receipt.voucherNumber,
      qty: toQty(receipt.totalQty),
      totalOMR: d(receipt.totalCostOMR),
      paymentMethod: '—',
      employee: getUserDisplayName(users, receipt.createdBy),
      notes: receipt.notes || '—',
    });
  }

  for (const je of journalEntries) {
    if (filters.branchId !== 'all' && je.branchId !== filters.branchId) continue;
    if (!matchesDateRange(je.entryDate || je.createdAt, filters.dateFrom, filters.dateTo)) continue;
    if (!isSupplierSettlementEntry(je, suppliers)) continue;

    const party = suppliers.find((p) => p.id === je.sourceDocId);
    const supplierName = party?.name || je.description || 'سداد مورد';
    const phone = party?.phone || '—';
    const hay = `${supplierName} ${phone} ${je.entryNumber} ${je.description}`.toLowerCase();
    if (q && !hay.includes(q)) continue;

    const debitLine = je.lines.find((l) => l.accountCode === '2100' && d(l.debitOMR).gt(0));
    const amt = debitLine ? d(debitLine.debitOMR) : d(je.totalDebitOMR);
    const isBank = je.lines.some((l) => l.accountCode === '1020' && d(l.creditOMR).gt(0));

    records.push({
      sortKey: je.createdAt || je.entryDate,
      date: (je.createdAt || je.entryDate).slice(0, 16).replace('T', ' '),
      supplier: supplierName,
      phone,
      branch: getBranchName(branches, je.branchId),
      operationType: 'سند صرف مورد',
      reference: je.entryNumber,
      qty: '—',
      totalOMR: amt,
      paymentMethod: isBank ? 'بطاقة / تحويل' : 'نقدي',
      employee: getUserDisplayName(users, je.createdBy),
      notes: je.description || '—',
    });
  }

  records.sort((a, b) => b.sortKey.localeCompare(a.sortKey));

  let purchasesOps = 0;
  let returnsOps = 0;
  let receiptOps = 0;
  let payOps = 0;
  let totalNetPurchases = d(0);

  const rows = records.map((r) => {
    if (r.operationType === 'فاتورة شراء') {
      purchasesOps += 1;
      totalNetPurchases = totalNetPurchases.plus(r.totalOMR);
    } else if (r.operationType === 'مرتجع شراء') {
      returnsOps += 1;
      totalNetPurchases = totalNetPurchases.plus(r.totalOMR);
    } else if (r.operationType === 'سند توريد مخزون') {
      receiptOps += 1;
      totalNetPurchases = totalNetPurchases.plus(r.totalOMR);
    } else {
      payOps += 1;
    }

    return {
      date: r.date,
      supplier: r.supplier,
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
    type: 'supplier_transactions',
    title: 'تقرير معاملات الموردين',
    subtitle: 'تتبع كافة العمليات المرتبطة بالموردين: فواتير الشراء، المرتجعات، سندات التوريد، وسندات الصرف',
    sheetName: 'معاملات الموردين',
    columns: [
      { key: 'date', label: 'التاريخ والوقت', type: 'text' },
      { key: 'supplier', label: 'المورد', type: 'text' },
      { key: 'phone', label: 'الهاتف', type: 'text', align: 'left' },
      { key: 'branch', label: 'الفرع', type: 'text' },
      { key: 'operationType', label: 'نوع العملية', type: 'text' },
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
            supplier: `${rows.length} عملية`,
            phone: '',
            branch: '',
            operationType: `${purchasesOps} شراء / ${returnsOps} مرتجع / ${receiptOps} توريد / ${payOps} صرف`,
            reference: '',
            qty: '',
            totalOMR: toOMR(totalNetPurchases),
            paymentMethod: '',
            employee: '',
            notes: '',
          }
        : undefined,
    summaryMetrics: [
      { label: 'عدد العمليات', value: String(rows.length) },
      { label: 'فواتير شراء / توريد', value: `${purchasesOps + receiptOps}` },
      { label: 'مرتجعات الشراء', value: String(returnsOps), tone: returnsOps > 0 ? 'red' : 'default' },
      { label: 'صافي قيمة المشتريات', value: `${toOMR(totalNetPurchases)} ⃄`, tone: 'emerald' },
    ],
  };
}

// 2. ملخص فواتير المشتريات
export function buildPurchaseInvoicesSummaryReport(params: {
  invoices: Invoice[];
  filters: ReportFilterOptions;
}): ReportDataset {
  const { invoices, filters } = params;
  const filtered = filterPurchaseInvoices(invoices, filters);
  const byMonth = filters.groupByPeriod === 'month';

  const map = new Map<
    string,
    {
      period: string;
      purchasesCount: number;
      returnsCount: number;
      qty: ReturnType<typeof d>;
      subtotal: ReturnType<typeof d>;
      vat: ReturnType<typeof d>;
      gross: ReturnType<typeof d>;
      returns: ReturnType<typeof d>;
    }
  >();

  for (const inv of filtered) {
    const key = byMonth ? inv.createdAt.slice(0, 7) : inv.createdAt.slice(0, 10);
    const sign = inv.docType === 'purchase' ? 1 : -1;
    const cur = map.get(key) ?? {
      period: key,
      purchasesCount: 0,
      returnsCount: 0,
      qty: d(0),
      subtotal: d(0),
      vat: d(0),
      gross: d(0),
      returns: d(0),
    };
    if (inv.docType === 'purchase') {
      cur.purchasesCount += 1;
      cur.gross = cur.gross.plus(d(inv.totalOMR));
    } else {
      cur.returnsCount += 1;
      cur.returns = cur.returns.plus(d(inv.totalOMR));
    }
    const invQty = inv.lines.reduce((acc, l) => acc.plus(d(l.quantity)), d(0));
    cur.qty = cur.qty.plus(invQty.times(sign));
    cur.subtotal = cur.subtotal.plus(d(inv.subtotalOMR).times(sign));
    cur.vat = cur.vat.plus(d(inv.vatAmountOMR).times(sign));
    map.set(key, cur);
  }

  let totPurchasesCount = 0;
  let totReturnsCount = 0;
  let totQty = d(0);
  let totSub = d(0);
  let totVat = d(0);
  let totGross = d(0);
  let totReturns = d(0);

  const rows = Array.from(map.values())
    .sort((a, b) => b.period.localeCompare(a.period))
    .map((item) => {
      const net = item.gross.minus(item.returns);
      const avg = item.purchasesCount > 0 ? item.gross.dividedBy(item.purchasesCount) : d(0);

      totPurchasesCount += item.purchasesCount;
      totReturnsCount += item.returnsCount;
      totQty = totQty.plus(item.qty);
      totSub = totSub.plus(item.subtotal);
      totVat = totVat.plus(item.vat);
      totGross = totGross.plus(item.gross);
      totReturns = totReturns.plus(item.returns);

      return {
        period: item.period,
        purchasesCount: item.purchasesCount,
        returnsCount: item.returnsCount,
        qtyPurchased: toQty(item.qty),
        subtotalOMR: toOMR(item.subtotal),
        vatOMR: toOMR(item.vat),
        grossPurchasesOMR: toOMR(item.gross),
        returnsOMR: toOMR(item.returns),
        netPurchasesOMR: toOMR(net),
        avgInvoiceOMR: toOMR(avg),
      };
    });

  const totNet = totGross.minus(totReturns);
  const totAvg = totPurchasesCount > 0 ? totGross.dividedBy(totPurchasesCount) : d(0);

  return {
    type: 'purchase_invoices_summary',
    title: 'ملخص فواتير المشتريات',
    subtitle: 'نظرة تجميعية لقيمة المشتريات والكميات والضرائب والمرتجعات لمساعدتك في إدارة عمليات الشراء المستقبلية',
    sheetName: 'ملخص فواتير المشتريات',
    columns: [
      { key: 'period', label: byMonth ? 'الشهر' : 'التاريخ', type: 'text', align: 'left' },
      { key: 'purchasesCount', label: 'فواتير الشراء', type: 'number', align: 'center' },
      { key: 'returnsCount', label: 'المرتجعات', type: 'number', align: 'center' },
      { key: 'qtyPurchased', label: 'صافي الكمية', type: 'number', align: 'center' },
      { key: 'subtotalOMR', label: 'الصافي قبل الضريبة (⃄)', type: 'omr' },
      { key: 'vatOMR', label: 'الضريبة (⃄)', type: 'omr' },
      { key: 'grossPurchasesOMR', label: 'إجمالي الشراء (⃄)', type: 'omr' },
      { key: 'returnsOMR', label: 'المرتجعات (⃄)', type: 'omr' },
      { key: 'netPurchasesOMR', label: 'الصافي شامل الضريبة (⃄)', type: 'omr' },
      { key: 'avgInvoiceOMR', label: 'متوسط الفاتورة (⃄)', type: 'omr' },
    ],
    rows,
    totalsRow:
      rows.length > 0
        ? {
            period: 'الإجمالي',
            purchasesCount: totPurchasesCount,
            returnsCount: totReturnsCount,
            qtyPurchased: toQty(totQty),
            subtotalOMR: toOMR(totSub),
            vatOMR: toOMR(totVat),
            grossPurchasesOMR: toOMR(totGross),
            returnsOMR: toOMR(totReturns),
            netPurchasesOMR: toOMR(totNet),
            avgInvoiceOMR: toOMR(totAvg),
          }
        : undefined,
    summaryMetrics: [
      { label: 'فواتير الشراء', value: String(totPurchasesCount) },
      { label: 'صافي الكميات', value: toQty(totQty) },
      { label: 'إجمالي الضريبة', value: `${toOMR(totVat)} ⃄` },
      { label: 'صافي المشتريات', value: `${toOMR(totNet)} ⃄`, tone: 'emerald' },
    ],
  };
}

// 3. مستحقات من الموردين (كشف حساب مدين)
export function buildReceivablesFromSuppliersReport(params: {
  invoices: Invoice[];
  journalEntries: JournalEntry[];
  branches: Branch[];
  parties: Party[];
  filters: ReportFilterOptions;
}): ReportDataset {
  const { invoices, journalEntries, branches, parties, filters } = params;
  const q = normalizeSearch(filters.searchQuery);
  const suppliers = parties.filter((p) => p.partyType === 'supplier');

  const records: Array<{
    sortKey: string;
    date: string;
    reference: string;
    supplier: string;
    phone: string;
    branch: string;
    operationType: string;
    debitOMR: ReturnType<typeof d>;
    creditOMR: ReturnType<typeof d>;
    notes: string;
  }> = [];

  for (const inv of filterPurchaseInvoices(invoices, filters)) {
    const info = resolveSupplierInfo(inv, suppliers);
    const hay = `${info.name} ${info.phone} ${inv.invoiceNumber}`.toLowerCase();
    if (q && !hay.includes(q)) continue;

    if (inv.docType === 'purchase_return') {
      records.push({
        sortKey: inv.createdAt,
        date: inv.createdAt.slice(0, 16).replace('T', ' '),
        reference: inv.invoiceNumber,
        supplier: info.name,
        phone: info.phone,
        branch: getBranchName(branches, inv.branchId),
        operationType: 'مرتجع شراء (مدين)',
        debitOMR: d(inv.totalOMR),
        creditOMR: d(0),
        notes: inv.notes || 'مستحق للمتجر مقابل مرتجع',
      });
    } else {
      const due = getPurchaseDueAmount(inv);
      if (due.gt(0)) {
        records.push({
          sortKey: inv.createdAt,
          date: inv.createdAt.slice(0, 16).replace('T', ' '),
          reference: inv.invoiceNumber,
          supplier: info.name,
          phone: info.phone,
          branch: getBranchName(branches, inv.branchId),
          operationType: 'فاتورة شراء (مقابل)',
          debitOMR: d(0),
          creditOMR: due,
          notes: inv.notes || '—',
        });
      }
    }
  }

  for (const je of journalEntries) {
    if (filters.branchId !== 'all' && je.branchId !== filters.branchId) continue;
    if (!matchesDateRange(je.entryDate || je.createdAt, filters.dateFrom, filters.dateTo)) continue;
    if (!isSupplierSettlementEntry(je, suppliers)) continue;

    const party = suppliers.find((p) => p.id === je.sourceDocId);
    const supplierName = party?.name || je.description || 'سداد مورد';
    const phone = party?.phone || '—';
    const hay = `${supplierName} ${phone} ${je.entryNumber} ${je.description}`.toLowerCase();
    if (q && !hay.includes(q)) continue;

    const debitLine = je.lines.find((l) => l.accountCode === '2100' && d(l.debitOMR).gt(0));
    const amt = debitLine ? d(debitLine.debitOMR) : d(je.totalDebitOMR);

    records.push({
      sortKey: je.createdAt || je.entryDate,
      date: (je.createdAt || je.entryDate).slice(0, 16).replace('T', ' '),
      reference: je.entryNumber,
      supplier: supplierName,
      phone,
      branch: getBranchName(branches, je.branchId),
      operationType: 'دفعة / سداد للمورد (مدين)',
      debitOMR: amt,
      creditOMR: d(0),
      notes: je.description || '—',
    });
  }

  records.sort((a, b) => a.sortKey.localeCompare(b.sortKey));

  const runningBySupplier = new Map<string, ReturnType<typeof d>>();
  let totalDebit = d(0);
  let totalCredit = d(0);

  const rows = records.map((r) => {
    totalDebit = totalDebit.plus(r.debitOMR);
    totalCredit = totalCredit.plus(r.creditOMR);
    const prev = runningBySupplier.get(r.supplier) ?? d(0);
    const next = prev.plus(r.debitOMR).minus(r.creditOMR);
    runningBySupplier.set(r.supplier, next);

    return {
      date: r.date,
      reference: r.reference,
      supplier: r.supplier,
      phone: r.phone,
      branch: r.branch,
      operationType: r.operationType,
      debitOMR: toOMR(r.debitOMR),
      creditOMR: toOMR(r.creditOMR),
      dueFromSupplierOMR: toOMR(next.gt(0) ? next : d(0)),
      notes: r.notes,
    };
  });

  const netDueFromSuppliers = totalDebit.minus(totalCredit);
  const clampedDue = netDueFromSuppliers.gt(0) ? netDueFromSuppliers : d(0);

  return {
    type: 'receivables_from_suppliers',
    title: 'مستحقات من الموردين',
    subtitle: 'كشف حساب مدين شامل لكل الموردين يوضح المرتجعات والدفعات والمبالغ المستحقة للمتجر من كل مورد',
    sheetName: 'مستحقات من الموردين',
    columns: [
      { key: 'date', label: 'التاريخ والوقت', type: 'text' },
      { key: 'reference', label: 'المرجع', type: 'text' },
      { key: 'supplier', label: 'المورد', type: 'text' },
      { key: 'phone', label: 'الهاتف', type: 'text', align: 'left' },
      { key: 'branch', label: 'الفرع', type: 'text' },
      { key: 'operationType', label: 'نوع العملية', type: 'text' },
      { key: 'debitOMR', label: 'مدين (لنا) (⃄)', type: 'omr' },
      { key: 'creditOMR', label: 'دائن (مقابل) (⃄)', type: 'omr' },
      { key: 'dueFromSupplierOMR', label: 'المستحق من المورد (⃄)', type: 'omr' },
      { key: 'notes', label: 'ملاحظات', type: 'text' },
    ],
    rows,
    totalsRow:
      rows.length > 0
        ? {
            date: 'الإجمالي',
            reference: `${rows.length} حركة`,
            supplier: `${runningBySupplier.size} مورد`,
            phone: '',
            branch: '',
            operationType: '',
            debitOMR: toOMR(totalDebit),
            creditOMR: toOMR(totalCredit),
            dueFromSupplierOMR: toOMR(clampedDue),
            notes: '',
          }
        : undefined,
    summaryMetrics: [
      { label: 'عدد الحركات', value: String(rows.length) },
      { label: 'إجمالي المدين (لنا)', value: `${toOMR(totalDebit)} ⃄`, tone: 'emerald' },
      { label: 'المبالغ المقابلة', value: `${toOMR(totalCredit)} ⃄` },
      { label: 'صافي المستحق من الموردين', value: `${toOMR(clampedDue)} ⃄`, tone: clampedDue.gt(0) ? 'emerald' : 'default' },
    ],
  };
}

// 4. مستحقات للموردين (كشف حساب دائن)
export function buildPayablesToSuppliersReport(params: {
  invoices: Invoice[];
  journalEntries: JournalEntry[];
  branches: Branch[];
  parties: Party[];
  filters: ReportFilterOptions;
}): ReportDataset {
  const { invoices, journalEntries, branches, parties, filters } = params;
  const q = normalizeSearch(filters.searchQuery);
  const suppliers = parties.filter((p) => p.partyType === 'supplier');

  const records: Array<{
    sortKey: string;
    date: string;
    reference: string;
    supplier: string;
    phone: string;
    branch: string;
    operationType: string;
    billedOMR: ReturnType<typeof d>;
    paidOMR: ReturnType<typeof d>;
    dueOMR: ReturnType<typeof d>;
    paymentMethod: string;
    status: string;
  }> = [];

  for (const inv of filterPurchaseInvoices(invoices, filters)) {
    const info = resolveSupplierInfo(inv, suppliers);
    const hay = `${info.name} ${info.phone} ${inv.invoiceNumber}`.toLowerCase();
    if (q && !hay.includes(q)) continue;

    if (inv.docType === 'purchase') {
      const paid = getPurchasePaidAmount(inv);
      const due = getPurchaseDueAmount(inv);
      records.push({
        sortKey: inv.createdAt,
        date: inv.createdAt.slice(0, 16).replace('T', ' '),
        reference: inv.invoiceNumber,
        supplier: info.name,
        phone: info.phone,
        branch: getBranchName(branches, inv.branchId),
        operationType: 'فاتورة شراء',
        billedOMR: d(inv.totalOMR),
        paidOMR: paid,
        dueOMR: due,
        paymentMethod: PAYMENT_LABELS[inv.paymentMethod] ?? inv.paymentMethod,
        status: getPurchasePaymentStatus(inv),
      });
    } else {
      records.push({
        sortKey: inv.createdAt,
        date: inv.createdAt.slice(0, 16).replace('T', ' '),
        reference: inv.invoiceNumber,
        supplier: info.name,
        phone: info.phone,
        branch: getBranchName(branches, inv.branchId),
        operationType: 'مرتجع شراء (يخصم)',
        billedOMR: d(inv.totalOMR).negated(),
        paidOMR: d(0),
        dueOMR: d(inv.totalOMR).negated(),
        paymentMethod: PAYMENT_LABELS[inv.paymentMethod] ?? inv.paymentMethod,
        status: 'مرتجع شراء',
      });
    }
  }

  for (const je of journalEntries) {
    if (filters.branchId !== 'all' && je.branchId !== filters.branchId) continue;
    if (!matchesDateRange(je.entryDate || je.createdAt, filters.dateFrom, filters.dateTo)) continue;
    if (!isSupplierSettlementEntry(je, suppliers)) continue;

    const party = suppliers.find((p) => p.id === je.sourceDocId);
    const supplierName = party?.name || je.description || 'سداد مورد';
    const phone = party?.phone || '—';
    const hay = `${supplierName} ${phone} ${je.entryNumber} ${je.description}`.toLowerCase();
    if (q && !hay.includes(q)) continue;

    const debitLine = je.lines.find((l) => l.accountCode === '2100' && d(l.debitOMR).gt(0));
    const amt = debitLine ? d(debitLine.debitOMR) : d(je.totalDebitOMR);
    const isBank = je.lines.some((l) => l.accountCode === '1020' && d(l.creditOMR).gt(0));

    records.push({
      sortKey: je.createdAt || je.entryDate,
      date: (je.createdAt || je.entryDate).slice(0, 16).replace('T', ' '),
      reference: je.entryNumber,
      supplier: supplierName,
      phone,
      branch: getBranchName(branches, je.branchId),
      operationType: 'سند صرف / سداد',
      billedOMR: d(0),
      paidOMR: amt,
      dueOMR: amt.negated(),
      paymentMethod: isBank ? 'بطاقة / تحويل' : 'نقدي',
      status: 'مدفوعة بالكامل',
    });
  }

  records.sort((a, b) => b.sortKey.localeCompare(a.sortKey));

  let totalBilled = d(0);
  let totalPaid = d(0);
  let totalDue = d(0);
  const supplierSet = new Set<string>();

  const rows = records.map((r) => {
    totalBilled = totalBilled.plus(r.billedOMR);
    totalPaid = totalPaid.plus(r.paidOMR);
    totalDue = totalDue.plus(r.dueOMR);
    supplierSet.add(r.supplier);

    return {
      date: r.date,
      reference: r.reference,
      supplier: r.supplier,
      phone: r.phone,
      branch: r.branch,
      operationType: r.operationType,
      billedOMR: toOMR(r.billedOMR),
      paidOMR: toOMR(r.paidOMR),
      dueToSupplierOMR: toOMR(r.dueOMR),
      paymentMethod: r.paymentMethod,
      status: r.status,
    };
  });

  const netDueToSuppliers = totalDue.gt(0) ? totalDue : d(0);

  return {
    type: 'payables_to_suppliers',
    title: 'مستحقات للموردين',
    subtitle: 'كشف حساب دائن شامل لكل الموردين يوضح الفواتير والدفعات والمبالغ المستحقة للموردين لكل فترة زمنية',
    sheetName: 'مستحقات للموردين',
    columns: [
      { key: 'date', label: 'التاريخ والوقت', type: 'text' },
      { key: 'reference', label: 'المرجع', type: 'text' },
      { key: 'supplier', label: 'المورد', type: 'text' },
      { key: 'phone', label: 'الهاتف', type: 'text', align: 'left' },
      { key: 'branch', label: 'الفرع', type: 'text' },
      { key: 'operationType', label: 'نوع العملية', type: 'text' },
      { key: 'billedOMR', label: 'قيمة الفاتورة (⃄)', type: 'omr' },
      { key: 'paidOMR', label: 'المدفوع (⃄)', type: 'omr' },
      { key: 'dueToSupplierOMR', label: 'المستحق للمورد (⃄)', type: 'omr' },
      { key: 'paymentMethod', label: 'طريقة السداد', type: 'text' },
      { key: 'status', label: 'الحالة', type: 'text', align: 'center' },
    ],
    rows,
    totalsRow:
      rows.length > 0
        ? {
            date: 'الإجمالي',
            reference: `${rows.length} حركة`,
            supplier: `${supplierSet.size} مورد`,
            phone: '',
            branch: '',
            operationType: '',
            billedOMR: toOMR(totalBilled),
            paidOMR: toOMR(totalPaid),
            dueToSupplierOMR: toOMR(netDueToSuppliers),
            paymentMethod: '',
            status: '',
          }
        : undefined,
    summaryMetrics: [
      { label: 'عدد الحركات', value: String(rows.length) },
      { label: 'صافي الفواتير', value: `${toOMR(totalBilled)} ⃄` },
      { label: 'إجمالي المدفوع للموردين', value: `${toOMR(totalPaid)} ⃄`, tone: 'emerald' },
      { label: 'المستحق للموردين', value: `${toOMR(netDueToSuppliers)} ⃄`, tone: netDueToSuppliers.gt(0) ? 'red' : 'default' },
    ],
  };
}

// 5. تفاصيل فاتورة الشراء
export function buildPurchaseInvoiceDetailsReport(params: {
  invoices: Invoice[];
  products: Product[];
  branches: Branch[];
  parties: Party[];
  filters: ReportFilterOptions;
}): ReportDataset {
  const { invoices, products, branches, parties, filters } = params;
  const q = normalizeSearch(filters.searchQuery);
  const suppliers = parties.filter((p) => p.partyType === 'supplier');

  const filtered = filterPurchaseInvoices(invoices, filters).sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt),
  );

  let totQty = d(0);
  let totNet = d(0);
  let totVat = d(0);
  let totTotal = d(0);

  const rows: Array<Record<string, string | number>> = [];

  for (const inv of filtered) {
    const info = resolveSupplierInfo(inv, suppliers);
    const sign = inv.docType === 'purchase' ? 1 : -1;
    const branchName = getBranchName(branches, inv.branchId);
    const dateStr = inv.createdAt.slice(0, 16).replace('T', ' ');

    for (const line of inv.lines) {
      const prod = products.find((p) => p.id === line.productId);
      const sku = prod?.sku ?? line.productId;
      const variant = [line.color, line.size ? `مقاس ${line.size}` : ''].filter(Boolean).join(' / ') || '—';
      const hay = `${inv.invoiceNumber} ${inv.supplierInvoiceRef ?? ''} ${info.name} ${sku} ${line.productName} ${variant}`.toLowerCase();
      if (q && !hay.includes(q)) continue;

      const qty = d(line.quantity).times(sign);
      const net = d(line.netOMR).times(sign);
      const vat = d(line.vatOMR).times(sign);
      const total = d(line.totalOMR).times(sign);
      const unitCost = d(line.unitPriceOMR);
      const sellPrice = prod ? d(prod.sellPriceOMR) : d(0);
      const margin = sellPrice.gt(0)
        ? `${sellPrice.minus(unitCost).dividedBy(sellPrice).times(100).toFixed(1)}%`
        : '—';

      totQty = totQty.plus(qty);
      totNet = totNet.plus(net);
      totVat = totVat.plus(vat);
      totTotal = totTotal.plus(total);

      rows.push({
        invoiceNumber: inv.invoiceNumber,
        supplierInvoiceRef: inv.supplierInvoiceRef || '—',
        date: dateStr,
        docType: inv.docType === 'purchase_return' ? 'مرتجع شراء' : 'فاتورة شراء',
        branch: branchName,
        supplier: info.name,
        sku,
        productName: line.productName,
        variant,
        qty: toQty(qty),
        unitCostOMR: toOMR(unitCost),
        netOMR: toOMR(net),
        vatOMR: toOMR(vat),
        totalOMR: toOMR(total),
        sellPriceOMR: prod ? toOMR(sellPrice) : '—',
        marginPct: margin,
        attachmentStatus: inv.attachmentDataUrl ? 'مرفق' : 'بدون مرفق',
      });
    }
  }

  return {
    type: 'purchase_invoice_details',
    title: 'تفاصيل فاتورة الشراء',
    subtitle: 'تفصيل كل فاتورة شراء على مستوى الصنف والكمية وسعر الشراء والضريبة وهامش الربح المتوقع',
    sheetName: 'تفاصيل فاتورة الشراء',
    columns: [
      { key: 'invoiceNumber', label: 'رقم الفاتورة', type: 'text' },
      { key: 'supplierInvoiceRef', label: 'مرجع المورد', type: 'text' },
      { key: 'date', label: 'تاريخ الشراء', type: 'text' },
      { key: 'docType', label: 'النوع', type: 'text' },
      { key: 'branch', label: 'الفرع', type: 'text' },
      { key: 'supplier', label: 'المورد', type: 'text' },
      { key: 'sku', label: 'SKU', type: 'text' },
      { key: 'productName', label: 'المنتج', type: 'text' },
      { key: 'variant', label: 'اللون / المقاس', type: 'text' },
      { key: 'qty', label: 'الكمية', type: 'number', align: 'center' },
      { key: 'unitCostOMR', label: 'سعر الوحدة (⃄)', type: 'omr' },
      { key: 'netOMR', label: 'الصافي (⃄)', type: 'omr' },
      { key: 'vatOMR', label: 'الضريبة (⃄)', type: 'omr' },
      { key: 'totalOMR', label: 'الإجمالي (⃄)', type: 'omr' },
      { key: 'sellPriceOMR', label: 'سعر البيع (⃄)', type: 'omr' },
      { key: 'marginPct', label: 'الهامش المتوقع', type: 'percent', align: 'center' },
      { key: 'attachmentStatus', label: 'المرفق', type: 'text', align: 'center' },
    ],
    rows,
    totalsRow:
      rows.length > 0
        ? {
            invoiceNumber: 'الإجمالي',
            supplierInvoiceRef: '',
            date: `${rows.length} بند`,
            docType: '',
            branch: '',
            supplier: '',
            sku: '',
            productName: '',
            variant: '',
            qty: toQty(totQty),
            unitCostOMR: '',
            netOMR: toOMR(totNet),
            vatOMR: toOMR(totVat),
            totalOMR: toOMR(totTotal),
            sellPriceOMR: '',
            marginPct: '',
            attachmentStatus: '',
          }
        : undefined,
    summaryMetrics: [
      { label: 'عدد البنود', value: String(rows.length) },
      { label: 'صافي الكميات', value: toQty(totQty) },
      { label: 'إجمالي الضريبة', value: `${toOMR(totVat)} ⃄` },
      { label: 'الإجمالي الصافي', value: `${toOMR(totTotal)} ⃄`, tone: 'emerald' },
    ],
  };
}

// 6. التغير في سعر التكلفة
export function buildCostPriceChangesReport(params: {
  inventoryLayers: InventoryLayer[];
  products: Product[];
  branches: Branch[];
  filters: ReportFilterOptions;
}): ReportDataset {
  const { inventoryLayers, products, branches, filters } = params;
  const q = normalizeSearch(filters.searchQuery);

  // Sort ALL layers chronologically per product so previousCost compares accurately across date bounds
  const byProduct = new Map<string, InventoryLayer[]>();
  for (const layer of inventoryLayers) {
    if (filters.branchId !== 'all' && layer.branchId !== filters.branchId) continue;
    const list = byProduct.get(layer.productId) ?? [];
    list.push(layer);
    byProduct.set(layer.productId, list);
  }

  let increasedCount = 0;
  let decreasedCount = 0;
  const rows: Array<Record<string, string | number>> = [];

  for (const [productId, layers] of byProduct.entries()) {
    const prod = products.find((p) => p.id === productId);
    const sku = prod?.sku ?? productId;
    const productName = prod?.name ?? productId;
    const category = prod?.category?.trim() || 'غير مصنف';
    const sellPrice = prod ? d(prod.sellPriceOMR) : d(0);
    if (q && !`${sku} ${productName} ${category}`.toLowerCase().includes(q)) continue;

    layers.sort((a, b) => (a.receivedAt || a.createdAt).localeCompare(b.receivedAt || b.createdAt));

    let prevCost: ReturnType<typeof d> | null = null;
    for (const layer of layers) {
      const layerCost = d(layer.originalUnitCostOMR || layer.unitCostOMR);
      const dateIso = layer.receivedAt || layer.createdAt;
      const inRange = matchesDateRange(dateIso, filters.dateFrom, filters.dateTo);

      if (inRange) {
        const diff = prevCost !== null ? layerCost.minus(prevCost) : d(0);
        const changePct =
          prevCost !== null && prevCost.gt(0)
            ? `${diff.dividedBy(prevCost).times(100).toFixed(1)}%`
            : 'أول دفعة';
        const unitProfit = sellPrice.gt(0) ? sellPrice.minus(layerCost) : d(0);

        if (prevCost !== null) {
          if (diff.gt(0)) increasedCount += 1;
          else if (diff.lt(0)) decreasedCount += 1;
        }

        const impact =
          prevCost === null
            ? 'تسعير أولي'
            : diff.gt(0)
            ? 'انخفاض في الربح'
            : diff.lt(0)
            ? 'تحسن في الربح'
            : 'ثابت';

        rows.push({
          date: dateIso.slice(0, 16).replace('T', ' '),
          sku,
          productName,
          category,
          branch: getBranchName(branches, layer.branchId),
          batchNumber: layer.batchNumber,
          sourceType: LAYER_SOURCE_LABELS[layer.sourceType] ?? layer.sourceType,
          previousCostOMR: prevCost !== null ? toOMR(prevCost) : '—',
          newCostOMR: toOMR(layerCost),
          changeOMR: prevCost !== null ? toOMR(diff) : '0.000',
          changePct,
          sellPriceOMR: sellPrice.gt(0) ? toOMR(sellPrice) : '—',
          unitProfitOMR: sellPrice.gt(0) ? toOMR(unitProfit) : '—',
          profitImpact: impact,
        });
      }

      prevCost = layerCost;
    }
  }

  rows.sort((a, b) => String(b.date).localeCompare(String(a.date)));

  return {
    type: 'cost_price_changes',
    title: 'التغير في سعر التكلفة',
    subtitle: 'تتبع تغيرات تكلفة كل منتج عبر الدفعات الزمنية وقياس تأثيرها المباشر على ربح الوحدة',
    sheetName: 'التغير في سعر التكلفة',
    columns: [
      { key: 'date', label: 'تاريخ الدفعة', type: 'text' },
      { key: 'sku', label: 'SKU', type: 'text' },
      { key: 'productName', label: 'المنتج', type: 'text' },
      { key: 'category', label: 'الفئة', type: 'text' },
      { key: 'branch', label: 'الفرع', type: 'text' },
      { key: 'batchNumber', label: 'رقم الدفعة', type: 'text' },
      { key: 'sourceType', label: 'المصدر', type: 'text' },
      { key: 'previousCostOMR', label: 'التكلفة السابقة (⃄)', type: 'omr' },
      { key: 'newCostOMR', label: 'التكلفة الجديدة (⃄)', type: 'omr' },
      { key: 'changeOMR', label: 'الفرق (⃄)', type: 'omr' },
      { key: 'changePct', label: 'نسبة التغير', type: 'percent', align: 'center' },
      { key: 'sellPriceOMR', label: 'سعر البيع (⃄)', type: 'omr' },
      { key: 'unitProfitOMR', label: 'ربح الوحدة (⃄)', type: 'omr' },
      { key: 'profitImpact', label: 'الأثر على الربح', type: 'text', align: 'center' },
    ],
    rows,
    summaryMetrics: [
      { label: 'عدد الدفعات المسجلة', value: String(rows.length) },
      { label: 'حالات ارتفاع التكلفة', value: String(increasedCount), tone: increasedCount > 0 ? 'red' : 'default' },
      { label: 'حالات انخفاض التكلفة', value: String(decreasedCount), tone: decreasedCount > 0 ? 'emerald' : 'default' },
    ],
  };
}

// 7. تقرير ملخص جرد المخزون
export function buildStocktakeSummaryReport(params: {
  stocktakes: StocktakeRecord[];
  products: Product[];
  branches: Branch[];
  filters: ReportFilterOptions;
}): ReportDataset {
  const { stocktakes, products, branches, filters } = params;
  const q = normalizeSearch(filters.searchQuery);

  const filtered = stocktakes
    .filter((st) => {
      if (filters.branchId !== 'all' && st.branchId !== filters.branchId) return false;
      if (!matchesDateRange(st.createdAt, filters.dateFrom, filters.dateTo)) return false;
      if (q) {
        const prod = products.find((p) => p.id === st.productId);
        const hay = `${st.productName} ${prod?.sku ?? ''} ${st.notes ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  let totBook = d(0);
  let totCounted = d(0);
  let totVarQty = d(0);
  let totVarCost = d(0);
  let surplusCount = 0;
  let shortageCount = 0;
  let matchedCount = 0;

  const rows = filtered.map((st) => {
    const prod = products.find((p) => p.id === st.productId);
    const variant = [st.color, st.size ? `مقاس ${st.size}` : ''].filter(Boolean).join(' / ') || '—';
    const vQty = d(st.varianceQty);
    const vCost = d(st.varianceCostOMR);
    totBook = totBook.plus(d(st.bookQty));
    totCounted = totCounted.plus(d(st.countedQty));
    totVarQty = totVarQty.plus(vQty);
    totVarCost = totVarCost.plus(vCost);

    let resultType = 'متطابق';
    if (vQty.gt(0)) {
      resultType = 'زيادة جرد';
      surplusCount += 1;
    } else if (vQty.lt(0)) {
      resultType = 'عجز جرد';
      shortageCount += 1;
    } else {
      matchedCount += 1;
    }

    return {
      date: st.createdAt.slice(0, 16).replace('T', ' '),
      branch: getBranchName(branches, st.branchId),
      sku: prod?.sku ?? st.productId,
      productName: st.productName,
      variant,
      bookQty: toQty(st.bookQty),
      countedQty: toQty(st.countedQty),
      varianceQty: toQty(vQty),
      varianceCostOMR: toOMR(vCost),
      resultType,
      notes: st.notes || '—',
    };
  });

  return {
    type: 'stocktake_summary',
    title: 'تقرير ملخص جرد المخزون',
    subtitle: 'إحصائيات عمليات الجرد الفعلي ومقارنة الكمية الدفترية بالمعدودة وتأثير الفروقات على المخزن والتكلفة',
    sheetName: 'ملخص جرد المخزون',
    columns: [
      { key: 'date', label: 'تاريخ الجرد', type: 'text' },
      { key: 'branch', label: 'الفرع', type: 'text' },
      { key: 'sku', label: 'SKU', type: 'text' },
      { key: 'productName', label: 'المنتج', type: 'text' },
      { key: 'variant', label: 'اللون / المقاس', type: 'text' },
      { key: 'bookQty', label: 'الكمية الدفترية', type: 'number', align: 'center' },
      { key: 'countedQty', label: 'الكمية الفعلية', type: 'number', align: 'center' },
      { key: 'varianceQty', label: 'الفرق في الكمية', type: 'number', align: 'center' },
      { key: 'varianceCostOMR', label: 'قيمة الفرق (⃄)', type: 'omr' },
      { key: 'resultType', label: 'نتيجة الجرد', type: 'text', align: 'center' },
      { key: 'notes', label: 'ملاحظات', type: 'text' },
    ],
    rows,
    totalsRow:
      rows.length > 0
        ? {
            date: 'الإجمالي',
            branch: `${rows.length} عملية جرد`,
            sku: '',
            productName: `${surplusCount} زيادة / ${shortageCount} عجز / ${matchedCount} متطابق`,
            variant: '',
            bookQty: toQty(totBook),
            countedQty: toQty(totCounted),
            varianceQty: toQty(totVarQty),
            varianceCostOMR: toOMR(totVarCost),
            resultType: '',
            notes: '',
          }
        : undefined,
    summaryMetrics: [
      { label: 'عمليات الجرد', value: String(rows.length) },
      { label: 'متطابق / زيادة / عجز', value: `${matchedCount} / ${surplusCount} / ${shortageCount}` },
      { label: 'صافي فرق الكمية', value: toQty(totVarQty), tone: totVarQty.lt(0) ? 'red' : totVarQty.gt(0) ? 'emerald' : 'default' },
      { label: 'قيمة الفرق المالية', value: `${toOMR(totVarCost)} ⃄`, tone: totVarCost.lt(0) ? 'red' : totVarCost.gt(0) ? 'emerald' : 'default' },
    ],
  };
}

// 8. تقرير ملخص معاملات الموردين
export function buildSupplierTransactionsSummaryReport(params: {
  invoices: Invoice[];
  journalEntries: JournalEntry[];
  stockReceipts?: StockReceiptVoucher[];
  branches: Branch[];
  parties: Party[];
  filters: ReportFilterOptions;
}): ReportDataset {
  const { invoices, journalEntries, stockReceipts = [], branches, parties, filters } = params;
  const q = normalizeSearch(filters.searchQuery);
  const suppliers = parties.filter((p) => p.partyType === 'supplier');

  type SupAgg = {
    supplier: string;
    phone: string;
    taxNumber: string;
    branch: string;
    purchasesCount: number;
    returnsCount: number;
    paymentsCount: number;
    qtyPurchased: ReturnType<typeof d>;
    purchasesOMR: ReturnType<typeof d>;
    returnsOMR: ReturnType<typeof d>;
    paidOMR: ReturnType<typeof d>;
    balanceOMR: ReturnType<typeof d>;
  };

  const map = new Map<string, SupAgg>();

  for (const s of suppliers) {
    if (filters.branchId !== 'all' && s.branchId !== filters.branchId) continue;
    const key = `id:${s.id}`;
    map.set(key, {
      supplier: s.name,
      phone: s.phone || '—',
      taxNumber: s.taxNumber || '—',
      branch: getBranchName(branches, s.branchId),
      purchasesCount: 0,
      returnsCount: 0,
      paymentsCount: 0,
      qtyPurchased: d(0),
      purchasesOMR: d(0),
      returnsOMR: d(0),
      paidOMR: d(0),
      balanceOMR: d(s.balanceOMR || '0'),
    });
  }

  const ensureAgg = (key: string, name: string, phone: string, branchId: string): SupAgg => {
    let cur = map.get(key);
    if (!cur) {
      cur = {
        supplier: name,
        phone: phone || '—',
        taxNumber: '—',
        branch: getBranchName(branches, branchId),
        purchasesCount: 0,
        returnsCount: 0,
        paymentsCount: 0,
        qtyPurchased: d(0),
        purchasesOMR: d(0),
        returnsOMR: d(0),
        paidOMR: d(0),
        balanceOMR: d(0),
      };
      map.set(key, cur);
    }
    return cur;
  };

  for (const inv of filterPurchaseInvoices(invoices, filters)) {
    const info = resolveSupplierInfo(inv, suppliers);
    const agg = ensureAgg(info.key, info.name, info.phone, inv.branchId);
    const qty = inv.lines.reduce((acc, l) => acc.plus(d(l.quantity)), d(0));
    if (inv.docType === 'purchase') {
      agg.purchasesCount += 1;
      agg.qtyPurchased = agg.qtyPurchased.plus(qty);
      agg.purchasesOMR = agg.purchasesOMR.plus(d(inv.totalOMR));
      agg.paidOMR = agg.paidOMR.plus(getPurchasePaidAmount(inv));
    } else {
      agg.returnsCount += 1;
      agg.qtyPurchased = agg.qtyPurchased.minus(qty);
      agg.returnsOMR = agg.returnsOMR.plus(d(inv.totalOMR));
    }
  }

  for (const receipt of stockReceipts) {
    if (receipt.status !== 'delivered') continue;
    if (filters.branchId !== 'all' && receipt.branchId !== filters.branchId) continue;
    const dateIso = receipt.deliveredAt || receipt.createdAt;
    if (!matchesDateRange(dateIso, filters.dateFrom, filters.dateTo)) continue;
    const supplierName = (receipt.supplierName ?? '').trim();
    if (!supplierName) continue;
    const matched = suppliers.find((p) => p.name.trim().toLowerCase() === supplierName.toLowerCase());
    const key = matched ? `id:${matched.id}` : `name:${supplierName.toLowerCase()}`;
    const agg = ensureAgg(key, matched?.name ?? supplierName, matched?.phone ?? '—', receipt.branchId);
    agg.purchasesCount += 1;
    agg.qtyPurchased = agg.qtyPurchased.plus(d(receipt.totalQty));
    agg.purchasesOMR = agg.purchasesOMR.plus(d(receipt.totalCostOMR));
  }

  for (const je of journalEntries) {
    if (filters.branchId !== 'all' && je.branchId !== filters.branchId) continue;
    if (!matchesDateRange(je.entryDate || je.createdAt, filters.dateFrom, filters.dateTo)) continue;
    if (!isSupplierSettlementEntry(je, suppliers)) continue;

    const party = suppliers.find((p) => p.id === je.sourceDocId);
    const key = party ? `id:${party.id}` : `name:${(je.description || 'مورد').toLowerCase()}`;
    const agg = ensureAgg(key, party?.name || je.description || 'سداد مورد', party?.phone || '—', je.branchId);
    const debitLine = je.lines.find((l) => l.accountCode === '2100' && d(l.debitOMR).gt(0));
    const amt = debitLine ? d(debitLine.debitOMR) : d(je.totalDebitOMR);
    agg.paymentsCount += 1;
    agg.paidOMR = agg.paidOMR.plus(amt);
  }

  let totPurchasesCount = 0;
  let totReturnsCount = 0;
  let totPaymentsCount = 0;
  let totQty = d(0);
  let totPurchases = d(0);
  let totReturns = d(0);
  let totPaid = d(0);
  let totBalance = d(0);

  const rows = Array.from(map.values())
    .filter((s) => !q || `${s.supplier} ${s.phone} ${s.taxNumber}`.toLowerCase().includes(q))
    .sort((a, b) => b.purchasesOMR.minus(b.returnsOMR).comparedTo(a.purchasesOMR.minus(a.returnsOMR)))
    .map((item) => {
      const netPurchases = item.purchasesOMR.minus(item.returnsOMR);
      totPurchasesCount += item.purchasesCount;
      totReturnsCount += item.returnsCount;
      totPaymentsCount += item.paymentsCount;
      totQty = totQty.plus(item.qtyPurchased);
      totPurchases = totPurchases.plus(item.purchasesOMR);
      totReturns = totReturns.plus(item.returnsOMR);
      totPaid = totPaid.plus(item.paidOMR);
      totBalance = totBalance.plus(item.balanceOMR);

      return {
        supplier: item.supplier,
        phone: item.phone,
        taxNumber: item.taxNumber,
        branch: item.branch,
        purchasesCount: item.purchasesCount,
        returnsCount: item.returnsCount,
        paymentsCount: item.paymentsCount,
        qtyPurchased: toQty(item.qtyPurchased),
        purchasesOMR: toOMR(item.purchasesOMR),
        returnsOMR: toOMR(item.returnsOMR),
        netPurchasesOMR: toOMR(netPurchases),
        paidOMR: toOMR(item.paidOMR),
        balanceOMR: toOMR(item.balanceOMR),
      };
    });

  return {
    type: 'supplier_transactions_summary',
    title: 'تقرير ملخص معاملات الموردين',
    subtitle: 'نظرة عامة على الموردين تشمل معلومات التواصل وإجمالي العمليات والكميات المشتراة والمدفوعات والأرصدة',
    sheetName: 'ملخص معاملات الموردين',
    columns: [
      { key: 'supplier', label: 'المورد', type: 'text' },
      { key: 'phone', label: 'رقم التواصل', type: 'text', align: 'left' },
      { key: 'taxNumber', label: 'الرقم الضريبي', type: 'text', align: 'left' },
      { key: 'branch', label: 'الفرع', type: 'text' },
      { key: 'purchasesCount', label: 'فواتير/توريدات', type: 'number', align: 'center' },
      { key: 'returnsCount', label: 'المرتجعات', type: 'number', align: 'center' },
      { key: 'paymentsCount', label: 'سندات الصرف', type: 'number', align: 'center' },
      { key: 'qtyPurchased', label: 'الكمية المشتراة', type: 'number', align: 'center' },
      { key: 'purchasesOMR', label: 'إجمالي الشراء (⃄)', type: 'omr' },
      { key: 'returnsOMR', label: 'المرتجعات (⃄)', type: 'omr' },
      { key: 'netPurchasesOMR', label: 'صافي المشتريات (⃄)', type: 'omr' },
      { key: 'paidOMR', label: 'المدفوع (⃄)', type: 'omr' },
      { key: 'balanceOMR', label: 'الرصيد الحالي (⃄)', type: 'omr' },
    ],
    rows,
    totalsRow:
      rows.length > 0
        ? {
            supplier: 'الإجمالي',
            phone: `${rows.length} مورد`,
            taxNumber: '',
            branch: '',
            purchasesCount: totPurchasesCount,
            returnsCount: totReturnsCount,
            paymentsCount: totPaymentsCount,
            qtyPurchased: toQty(totQty),
            purchasesOMR: toOMR(totPurchases),
            returnsOMR: toOMR(totReturns),
            netPurchasesOMR: toOMR(totPurchases.minus(totReturns)),
            paidOMR: toOMR(totPaid),
            balanceOMR: toOMR(totBalance),
          }
        : undefined,
    summaryMetrics: [
      { label: 'عدد الموردين', value: String(rows.length) },
      { label: 'الكميات المشتراة', value: toQty(totQty) },
      { label: 'صافي المشتريات', value: `${toOMR(totPurchases.minus(totReturns))} ⃄`, tone: 'emerald' },
      { label: 'إجمالي المدفوع', value: `${toOMR(totPaid)} ⃄` },
    ],
  };
}

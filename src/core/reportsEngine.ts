import { computeFinancialStatements } from './accountingEngine.ts';
import { resolveInvoiceCustomerPhone } from './customerUtils.ts';
import { d, subOMR, toOMR, toQty } from './decimal.ts';
import { getVariantBarcode } from './productCodes.ts';
import type {
  Account,
  Branch,
  BranchTransfer,
  Expense,
  FixedAsset,
  Invoice,
  JournalEntry,
  Party,
  Product,
  StockReceiptVoucher,
  StocktakeRecord,
  TaxType,
  Treasury,
} from './types.ts';

export type ReportType =
  | 'sales_detailed'
  | 'sales_by_product'
  | 'expenses_detailed'
  | 'expenses_by_category'
  | 'sales_vs_expenses'
  | 'vat_sales_lines'
  | 'treasuries_list'
  | 'accounts_chart'
  | 'parties_list'
  | 'stock_receipt_voucher'
  | 'stock_receipts_log'
  | 'stocktake_sheet'
  | 'stocktakes_log'
  | 'branch_transfer_voucher'
  | 'branch_transfers_log'
  | 'accounting_journals'
  | 'accounting_general_ledger'
  | 'accounting_trial_balance'
  | 'accounting_income_statement'
  | 'accounting_balance_sheet'
  | 'fixed_assets'
  | 'gift_cards'
  | 'employee_commissions'
  | 'employee_commission_detail'
  | 'customer_payments'
  | 'sales_by_branch'
  | 'sales_by_category'
  | 'sales_by_invoice'
  | 'sales_by_employee'
  | 'sales_by_payment_status'
  | 'sales_by_customer'
  | 'sales_by_channel'
  | 'customer_transactions'
  | 'transactions_by_branch'
  | 'products_sold_to_customer'
  | 'sales_by_period'
  | 'sales_by_payment_method'
  | 'supplier_transactions'
  | 'purchase_invoices_summary'
  | 'receivables_from_suppliers'
  | 'payables_to_suppliers'
  | 'purchase_invoice_details'
  | 'cost_price_changes'
  | 'stocktake_summary'
  | 'supplier_transactions_summary'
  | 'cash_flow_indirect'
  | 'account_statements'
  | 'wallet_transactions'
  | 'expense_categories_ranked';

export interface ReportFilterOptions {
  dateFrom?: string; // YYYY-MM-DD
  dateTo?: string; // YYYY-MM-DD
  branchId: string | 'all';
  paymentMethod?: 'all' | 'cash' | 'bank' | 'credit' | 'split';
  salesDocType?: 'all' | 'sale' | 'sale_return';
  taxType?: 'all' | TaxType;
  expenseAccountId?: 'all' | string;
  groupByPeriod?: 'day' | 'month';
  searchQuery?: string;
}

export interface ReportColumn {
  key: string;
  label: string;
  align?: 'right' | 'center' | 'left';
  type?: 'text' | 'number' | 'omr' | 'percent';
}

export interface ReportDataset {
  type: ReportType;
  title: string;
  subtitle: string;
  sheetName: string;
  columns: ReportColumn[];
  rows: Array<Record<string, string | number>>;
  totalsRow?: Record<string, string | number>;
  summaryMetrics: Array<{ label: string; value: string; tone?: 'default' | 'emerald' | 'red' }>;
}

const PAYMENT_LABELS: Record<string, string> = {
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

export function buildSalesDetailedReport(params: {
  invoices: Invoice[];
  branches: Branch[];
  parties: Party[];
  filters: ReportFilterOptions;
}): ReportDataset {
  const { invoices, branches, parties, filters } = params;
  const q = (filters.searchQuery ?? '').trim().toLowerCase();

  const filtered = invoices
    .filter((inv) => {
      if (filters.branchId !== 'all' && inv.branchId !== filters.branchId) return false;
      if (inv.docType !== 'sale' && inv.docType !== 'sale_return') return false;
      if (filters.salesDocType && filters.salesDocType !== 'all' && inv.docType !== filters.salesDocType) return false;
      if (filters.paymentMethod && filters.paymentMethod !== 'all' && inv.paymentMethod !== filters.paymentMethod) {
        return false;
      }
      if (!matchesDateRange(inv.createdAt, filters.dateFrom, filters.dateTo)) return false;
      if (q) {
        const phone = resolveInvoiceCustomerPhone(inv, parties);
        const hay = `${inv.invoiceNumber} ${inv.partyName ?? ''} ${phone}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  let netSubtotal = d(0);
  let netVat = d(0);
  let netTotal = d(0);
  let netCogs = d(0);
  let totalItemsQty = d(0);
  let salesCount = 0;
  let returnsCount = 0;

  const rows = filtered.map((inv) => {
    const sign = inv.docType === 'sale' ? 1 : -1;
    if (inv.docType === 'sale') salesCount += 1;
    else returnsCount += 1;

    const invQty = inv.lines.reduce((acc, l) => acc.plus(d(l.quantity)), d(0));
    const signedSub = d(inv.subtotalOMR).times(sign);
    const signedVat = d(inv.vatAmountOMR).times(sign);
    const signedTotal = d(inv.totalOMR).times(sign);
    const signedCogs = d(inv.cogsOMR).times(sign);
    const signedProfit = signedSub.minus(signedCogs);

    netSubtotal = netSubtotal.plus(signedSub);
    netVat = netVat.plus(signedVat);
    netTotal = netTotal.plus(signedTotal);
    netCogs = netCogs.plus(signedCogs);
    totalItemsQty = totalItemsQty.plus(invQty.times(sign));

    const phone = resolveInvoiceCustomerPhone(inv, parties);

    return {
      invoiceNumber: inv.invoiceNumber,
      date: inv.createdAt.slice(0, 16).replace('T', ' '),
      docType: inv.docType === 'sale_return' ? 'مرتجع بيع' : 'مبيعات',
      branch: getBranchName(branches, inv.branchId),
      customer: inv.partyName || 'نقدي / عام',
      phone: phone || '—',
      payment: PAYMENT_LABELS[inv.paymentMethod] ?? inv.paymentMethod,
      qty: toQty(invQty.times(sign)),
      subtotalOMR: toOMR(signedSub),
      vatOMR: toOMR(signedVat),
      totalOMR: toOMR(signedTotal),
      cogsOMR: toOMR(signedCogs),
      profitOMR: toOMR(signedProfit),
    };
  });

  const grossProfit = netSubtotal.minus(netCogs);

  return {
    type: 'sales_detailed',
    title: 'تقرير المبيعات التفصيلي',
    subtitle: 'يشمل فواتير المبيعات والمرتجعات مع تفاصيل العميل وطريقة السداد والضريبة وربح FIFO',
    sheetName: 'المبيعات التفصيلية',
    columns: [
      { key: 'invoiceNumber', label: 'رقم الفاتورة', type: 'text' },
      { key: 'date', label: 'التاريخ والوقت', type: 'text' },
      { key: 'docType', label: 'النوع', type: 'text' },
      { key: 'branch', label: 'الفرع', type: 'text' },
      { key: 'customer', label: 'العميل', type: 'text' },
      { key: 'phone', label: 'الهاتف', type: 'text', align: 'left' },
      { key: 'payment', label: 'طريقة السداد', type: 'text' },
      { key: 'qty', label: 'الكمية', type: 'number', align: 'center' },
      { key: 'subtotalOMR', label: 'الصافي (⃄)', type: 'omr' },
      { key: 'vatOMR', label: 'الضريبة (⃄)', type: 'omr' },
      { key: 'totalOMR', label: 'الإجمالي (⃄)', type: 'omr' },
      { key: 'cogsOMR', label: 'التكلفة FIFO', type: 'omr' },
      { key: 'profitOMR', label: 'الربح الإجمالي', type: 'omr' },
    ],
    rows,
    totalsRow:
      rows.length > 0
        ? {
            invoiceNumber: 'الإجمالي الصافي',
            date: `${salesCount} بيع · ${returnsCount} مرتجع`,
            docType: '',
            branch: '',
            customer: '',
            phone: '',
            payment: '',
            qty: toQty(totalItemsQty),
            subtotalOMR: toOMR(netSubtotal),
            vatOMR: toOMR(netVat),
            totalOMR: toOMR(netTotal),
            cogsOMR: toOMR(netCogs),
            profitOMR: toOMR(grossProfit),
          }
        : undefined,
    summaryMetrics: [
      { label: 'عدد المستندات', value: `${salesCount} بيع / ${returnsCount} مرتجع` },
      { label: 'صافي المبيعات', value: `${toOMR(netSubtotal)} ⃄` },
      { label: 'إجمالي الضريبة', value: `${toOMR(netVat)} ⃄` },
      { label: 'الإجمالي شامل الضريبة', value: `${toOMR(netTotal)} ⃄`, tone: 'emerald' },
      { label: 'مجمل الربح (FIFO)', value: `${toOMR(grossProfit)} ⃄`, tone: grossProfit.lt(0) ? 'red' : 'emerald' },
    ],
  };
}

export function buildSalesByProductReport(params: {
  invoices: Invoice[];
  products: Product[];
  filters: ReportFilterOptions;
}): ReportDataset {
  const { invoices, products, filters } = params;
  const q = (filters.searchQuery ?? '').trim().toLowerCase();

  const map = new Map<
    string,
    {
      sku: string;
      productName: string;
      category: string;
      units: ReturnType<typeof d>;
      netRev: ReturnType<typeof d>;
      vat: ReturnType<typeof d>;
      cogs: ReturnType<typeof d>;
    }
  >();

  for (const inv of invoices) {
    if (filters.branchId !== 'all' && inv.branchId !== filters.branchId) continue;
    if (inv.docType !== 'sale' && inv.docType !== 'sale_return') continue;
    if (filters.salesDocType && filters.salesDocType !== 'all' && inv.docType !== filters.salesDocType) continue;
    if (filters.paymentMethod && filters.paymentMethod !== 'all' && inv.paymentMethod !== filters.paymentMethod) {
      continue;
    }
    if (!matchesDateRange(inv.createdAt, filters.dateFrom, filters.dateTo)) continue;
    const sign = inv.docType === 'sale' ? 1 : -1;

    for (const line of inv.lines) {
      const prod = products.find((p) => p.id === line.productId);
      const sku = prod?.sku ?? line.productId;
      const category = prod?.category ?? 'غير مصنف';
      if (q && !`${sku} ${line.productName} ${category}`.toLowerCase().includes(q)) continue;

      const cur = map.get(line.productId) ?? {
        sku,
        productName: line.productName,
        category,
        units: d(0),
        netRev: d(0),
        vat: d(0),
        cogs: d(0),
      };
      cur.units = cur.units.plus(d(line.quantity).times(sign));
      cur.netRev = cur.netRev.plus(d(line.netOMR).times(sign));
      cur.vat = cur.vat.plus(d(line.vatOMR).times(sign));
      cur.cogs = cur.cogs.plus(d(line.fifoCostOMR).times(sign));
      map.set(line.productId, cur);
    }
  }

  let totUnits = d(0);
  let totNet = d(0);
  let totVat = d(0);
  let totCogs = d(0);

  const rows = Array.from(map.values())
    .sort((a, b) => b.netRev.comparedTo(a.netRev))
    .map((item) => {
      const profit = item.netRev.minus(item.cogs);
      const margin = item.netRev.gt(0) ? profit.dividedBy(item.netRev).times(100).toFixed(1) : '0.0';
      totUnits = totUnits.plus(item.units);
      totNet = totNet.plus(item.netRev);
      totVat = totVat.plus(item.vat);
      totCogs = totCogs.plus(item.cogs);
      return {
        sku: item.sku,
        productName: item.productName,
        category: item.category,
        units: toQty(item.units),
        netOMR: toOMR(item.netRev),
        vatOMR: toOMR(item.vat),
        cogsOMR: toOMR(item.cogs),
        profitOMR: toOMR(profit),
        marginPct: `${margin}%`,
      };
    });

  const totProfit = totNet.minus(totCogs);
  const totMargin = totNet.gt(0) ? totProfit.dividedBy(totNet).times(100).toFixed(1) : '0.0';

  return {
    type: 'sales_by_product',
    title: 'تقرير المبيعات والربحية حسب الصنف',
    subtitle: 'تحليل الكميات المباعة والإيرادات وتكلفة البضاعة المباعة FIFO وهامش الربح لكل منتج',
    sheetName: 'المبيعات حسب الصنف',
    columns: [
      { key: 'sku', label: 'SKU', type: 'text' },
      { key: 'productName', label: 'اسم المنتج', type: 'text' },
      { key: 'category', label: 'الفئة', type: 'text' },
      { key: 'units', label: 'صافي الكمية', type: 'number', align: 'center' },
      { key: 'netOMR', label: 'صافي الإيراد (⃄)', type: 'omr' },
      { key: 'vatOMR', label: 'الضريبة (⃄)', type: 'omr' },
      { key: 'cogsOMR', label: 'التكلفة FIFO', type: 'omr' },
      { key: 'profitOMR', label: 'مجمل الربح (⃄)', type: 'omr' },
      { key: 'marginPct', label: 'هامش الربح', type: 'percent', align: 'center' },
    ],
    rows,
    totalsRow:
      rows.length > 0
        ? {
            sku: 'الإجمالي',
            productName: `${rows.length} أصناف`,
            category: '',
            units: toQty(totUnits),
            netOMR: toOMR(totNet),
            vatOMR: toOMR(totVat),
            cogsOMR: toOMR(totCogs),
            profitOMR: toOMR(totProfit),
            marginPct: `${totMargin}%`,
          }
        : undefined,
    summaryMetrics: [
      { label: 'عدد الأصناف المباعة', value: String(rows.length) },
      { label: 'صافي الكميات', value: toQty(totUnits) },
      { label: 'صافي الإيراد', value: `${toOMR(totNet)} ⃄` },
      { label: 'تكلفة FIFO', value: `${toOMR(totCogs)} ⃄` },
      { label: 'مجمل الربح', value: `${toOMR(totProfit)} ⃄ (${totMargin}%)`, tone: totProfit.lt(0) ? 'red' : 'emerald' },
    ],
  };
}

export function buildExpensesDetailedReport(params: {
  expenses: Expense[];
  branches: Branch[];
  accounts: Account[];
  treasuries: Treasury[];
  filters: ReportFilterOptions;
}): ReportDataset {
  const { expenses, branches, accounts, treasuries, filters } = params;
  const q = (filters.searchQuery ?? '').trim().toLowerCase();

  const filtered = expenses
    .filter((ex) => {
      if (filters.branchId !== 'all' && ex.branchId !== filters.branchId) return false;
      if (filters.expenseAccountId && filters.expenseAccountId !== 'all' && ex.expenseAccountId !== filters.expenseAccountId) {
        return false;
      }
      if (!matchesDateRange(ex.createdAt, filters.dateFrom, filters.dateTo)) return false;
      if (q) {
        const acc = accounts.find((a) => a.id === ex.expenseAccountId);
        const hay = `${ex.description} ${acc?.name ?? ''} ${acc?.code ?? ''} ${ex.attachmentName ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  let totNet = d(0);
  let totVat = d(0);
  let totAll = d(0);
  let attachedCount = 0;

  const rows = filtered.map((ex) => {
    const acc = accounts.find((a) => a.id === ex.expenseAccountId);
    const tr = treasuries.find((t) => t.id === ex.treasuryId);
    totNet = totNet.plus(d(ex.amountNetOMR));
    totVat = totVat.plus(d(ex.vatAmountOMR));
    totAll = totAll.plus(d(ex.totalOMR));
    if (ex.attachmentDataUrl) attachedCount += 1;

    return {
      date: ex.createdAt.slice(0, 16).replace('T', ' '),
      branch: getBranchName(branches, ex.branchId),
      account: acc ? `${acc.code} — ${acc.name}` : ex.expenseAccountId,
      treasury: tr?.name ?? ex.treasuryId,
      description: ex.description,
      attachment: ex.attachmentDataUrl ? `مرفق (${ex.attachmentName || 'مستند'})` : 'بدون مرفق',
      netOMR: ex.amountNetOMR,
      vatOMR: ex.vatAmountOMR,
      totalOMR: ex.totalOMR,
    };
  });

  return {
    type: 'expenses_detailed',
    title: 'تقرير المصاريف التفصيلي',
    subtitle: 'سجل جميع المصروفات التشغيلية مع الحساب المحاسبي والخزينة وضريبة المدخلات وحالة المرفق',
    sheetName: 'المصاريف التفصيلية',
    columns: [
      { key: 'date', label: 'التاريخ والوقت', type: 'text' },
      { key: 'branch', label: 'الفرع', type: 'text' },
      { key: 'account', label: 'بند المصروف', type: 'text' },
      { key: 'treasury', label: 'الخزينة / البنك', type: 'text' },
      { key: 'description', label: 'البيان', type: 'text' },
      { key: 'attachment', label: 'المرفق', type: 'text' },
      { key: 'netOMR', label: 'الصافي (⃄)', type: 'omr' },
      { key: 'vatOMR', label: 'الضريبة (⃄)', type: 'omr' },
      { key: 'totalOMR', label: 'الإجمالي (⃄)', type: 'omr' },
    ],
    rows,
    totalsRow:
      rows.length > 0
        ? {
            date: 'الإجمالي',
            branch: '',
            account: `${rows.length} مصروف`,
            treasury: '',
            description: `${attachedCount} مزوّد بمستند مرفق`,
            attachment: '',
            netOMR: toOMR(totNet),
            vatOMR: toOMR(totVat),
            totalOMR: toOMR(totAll),
          }
        : undefined,
    summaryMetrics: [
      { label: 'عدد المصروفات', value: String(rows.length) },
      { label: 'مستندات مرفقة', value: `${attachedCount} / ${rows.length}` },
      { label: 'الصافي قبل الضريبة', value: `${toOMR(totNet)} ⃄` },
      { label: 'ضريبة المدخلات', value: `${toOMR(totVat)} ⃄` },
      { label: 'إجمالي المصروفات', value: `${toOMR(totAll)} ⃄`, tone: 'red' },
    ],
  };
}

export function buildExpensesByCategoryReport(params: {
  expenses: Expense[];
  accounts: Account[];
  filters: ReportFilterOptions;
}): ReportDataset {
  const { expenses, accounts, filters } = params;
  const map = new Map<
    string,
    { code: string; name: string; count: number; net: ReturnType<typeof d>; vat: ReturnType<typeof d>; total: ReturnType<typeof d> }
  >();

  let grandTotal = d(0);
  let grandNet = d(0);
  let grandVat = d(0);
  let grandCount = 0;

  for (const ex of expenses) {
    if (filters.branchId !== 'all' && ex.branchId !== filters.branchId) continue;
    if (filters.expenseAccountId && filters.expenseAccountId !== 'all' && ex.expenseAccountId !== filters.expenseAccountId) {
      continue;
    }
    if (!matchesDateRange(ex.createdAt, filters.dateFrom, filters.dateTo)) continue;

    const acc = accounts.find((a) => a.id === ex.expenseAccountId);
    const cur = map.get(ex.expenseAccountId) ?? {
      code: acc?.code ?? '—',
      name: acc?.name ?? ex.expenseAccountId,
      count: 0,
      net: d(0),
      vat: d(0),
      total: d(0),
    };
    cur.count += 1;
    cur.net = cur.net.plus(d(ex.amountNetOMR));
    cur.vat = cur.vat.plus(d(ex.vatAmountOMR));
    cur.total = cur.total.plus(d(ex.totalOMR));
    map.set(ex.expenseAccountId, cur);

    grandCount += 1;
    grandNet = grandNet.plus(d(ex.amountNetOMR));
    grandVat = grandVat.plus(d(ex.vatAmountOMR));
    grandTotal = grandTotal.plus(d(ex.totalOMR));
  }

  const rows = Array.from(map.values())
    .sort((a, b) => b.total.comparedTo(a.total))
    .map((item) => {
      const share = grandTotal.gt(0) ? item.total.dividedBy(grandTotal).times(100).toFixed(1) : '0.0';
      return {
        code: item.code,
        name: item.name,
        count: item.count,
        netOMR: toOMR(item.net),
        vatOMR: toOMR(item.vat),
        totalOMR: toOMR(item.total),
        sharePct: `${share}%`,
      };
    });

  return {
    type: 'expenses_by_category',
    title: 'تقرير المصاريف حسب البند المحاسبي',
    subtitle: 'توزيع المصروفات التشغيلية ونسبة كل بند من إجمالي المصروفات',
    sheetName: 'المصاريف حسب البند',
    columns: [
      { key: 'code', label: 'رمز الحساب', type: 'text' },
      { key: 'name', label: 'اسم البند المحاسبي', type: 'text' },
      { key: 'count', label: 'عدد القيود', type: 'number', align: 'center' },
      { key: 'netOMR', label: 'الصافي (⃄)', type: 'omr' },
      { key: 'vatOMR', label: 'الضريبة (⃄)', type: 'omr' },
      { key: 'totalOMR', label: 'الإجمالي (⃄)', type: 'omr' },
      { key: 'sharePct', label: 'النسبة من الإجمالي', type: 'percent', align: 'center' },
    ],
    rows,
    totalsRow:
      rows.length > 0
        ? {
            code: 'الإجمالي',
            name: `${rows.length} بنود`,
            count: grandCount,
            netOMR: toOMR(grandNet),
            vatOMR: toOMR(grandVat),
            totalOMR: toOMR(grandTotal),
            sharePct: '100.0%',
          }
        : undefined,
    summaryMetrics: [
      { label: 'عدد البنود المستخدمة', value: String(rows.length) },
      { label: 'عدد المصروفات', value: String(grandCount) },
      { label: 'صافي المصاريف', value: `${toOMR(grandNet)} ⃄` },
      { label: 'إجمالي المصاريف', value: `${toOMR(grandTotal)} ⃄`, tone: 'red' },
    ],
  };
}

export function buildSalesVsExpensesReport(params: {
  invoices: Invoice[];
  expenses: Expense[];
  filters: ReportFilterOptions;
}): ReportDataset {
  const { invoices, expenses, filters } = params;
  const periodLen = filters.groupByPeriod === 'month' ? 7 : 10;

  const map = new Map<
    string,
    {
      salesCount: number;
      grossSales: ReturnType<typeof d>;
      returns: ReturnType<typeof d>;
      cogs: ReturnType<typeof d>;
      expensesCount: number;
      expensesTotal: ReturnType<typeof d>;
    }
  >();

  const ensureBucket = (key: string) => {
    let b = map.get(key);
    if (!b) {
      b = {
        salesCount: 0,
        grossSales: d(0),
        returns: d(0),
        cogs: d(0),
        expensesCount: 0,
        expensesTotal: d(0),
      };
      map.set(key, b);
    }
    return b;
  };

  for (const inv of invoices) {
    if (filters.branchId !== 'all' && inv.branchId !== filters.branchId) continue;
    if (inv.docType !== 'sale' && inv.docType !== 'sale_return') continue;
    if (!matchesDateRange(inv.createdAt, filters.dateFrom, filters.dateTo)) continue;
    const key = inv.createdAt.slice(0, periodLen);
    const b = ensureBucket(key);
    if (inv.docType === 'sale') {
      b.salesCount += 1;
      b.grossSales = b.grossSales.plus(d(inv.subtotalOMR));
      b.cogs = b.cogs.plus(d(inv.cogsOMR));
    } else {
      b.returns = b.returns.plus(d(inv.subtotalOMR));
      b.cogs = b.cogs.minus(d(inv.cogsOMR));
    }
  }

  for (const ex of expenses) {
    if (filters.branchId !== 'all' && ex.branchId !== filters.branchId) continue;
    if (!matchesDateRange(ex.createdAt, filters.dateFrom, filters.dateTo)) continue;
    const key = ex.createdAt.slice(0, periodLen);
    const b = ensureBucket(key);
    b.expensesCount += 1;
    b.expensesTotal = b.expensesTotal.plus(d(ex.amountNetOMR));
  }

  let totSalesCount = 0;
  let totGross = d(0);
  let totRet = d(0);
  let totCogs = d(0);
  let totExpCount = 0;
  let totExp = d(0);

  const rows = Array.from(map.entries())
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([period, b]) => {
      const netSales = b.grossSales.minus(b.returns);
      const grossProfit = netSales.minus(b.cogs);
      const netOperatingProfit = grossProfit.minus(b.expensesTotal);

      totSalesCount += b.salesCount;
      totGross = totGross.plus(b.grossSales);
      totRet = totRet.plus(b.returns);
      totCogs = totCogs.plus(b.cogs);
      totExpCount += b.expensesCount;
      totExp = totExp.plus(b.expensesTotal);

      return {
        period,
        salesCount: b.salesCount,
        grossSalesOMR: toOMR(b.grossSales),
        returnsOMR: toOMR(b.returns),
        netSalesOMR: toOMR(netSales),
        cogsOMR: toOMR(b.cogs),
        grossProfitOMR: toOMR(grossProfit),
        expensesCount: b.expensesCount,
        expensesOMR: toOMR(b.expensesTotal),
        netProfitOMR: toOMR(netOperatingProfit),
      };
    });

  const totNetSales = totGross.minus(totRet);
  const totGrossProfit = totNetSales.minus(totCogs);
  const totNetProfit = totGrossProfit.minus(totExp);

  return {
    type: 'sales_vs_expenses',
    title:
      filters.groupByPeriod === 'month'
        ? 'الملخص الشهري للمبيعات مقابل المصاريف'
        : 'الملخص اليومي للمبيعات مقابل المصاريف',
    subtitle: 'مقارنة الإيرادات الصافية وتكلفة المبيعات FIFO والمصاريف التشغيلية وصافي الربح التشغيلي',
    sheetName: 'ملخص المبيعات والمصاريف',
    columns: [
      { key: 'period', label: filters.groupByPeriod === 'month' ? 'الشهر' : 'التاريخ', type: 'text' },
      { key: 'salesCount', label: 'فواتير البيع', type: 'number', align: 'center' },
      { key: 'grossSalesOMR', label: 'إجمالي المبيعات', type: 'omr' },
      { key: 'returnsOMR', label: 'المرتجعات', type: 'omr' },
      { key: 'netSalesOMR', label: 'صافي المبيعات', type: 'omr' },
      { key: 'cogsOMR', label: 'التكلفة FIFO', type: 'omr' },
      { key: 'grossProfitOMR', label: 'مجمل الربح', type: 'omr' },
      { key: 'expensesCount', label: 'عدد المصاريف', type: 'number', align: 'center' },
      { key: 'expensesOMR', label: 'المصاريف (صافي)', type: 'omr' },
      { key: 'netProfitOMR', label: 'صافي الربح (⃄)', type: 'omr' },
    ],
    rows,
    totalsRow:
      rows.length > 0
        ? {
            period: 'الإجمالي',
            salesCount: totSalesCount,
            grossSalesOMR: toOMR(totGross),
            returnsOMR: toOMR(totRet),
            netSalesOMR: toOMR(totNetSales),
            cogsOMR: toOMR(totCogs),
            grossProfitOMR: toOMR(totGrossProfit),
            expensesCount: totExpCount,
            expensesOMR: toOMR(totExp),
            netProfitOMR: toOMR(totNetProfit),
          }
        : undefined,
    summaryMetrics: [
      { label: 'صافي المبيعات', value: `${toOMR(totNetSales)} ⃄`, tone: 'emerald' },
      { label: 'تكلفة FIFO', value: `${toOMR(totCogs)} ⃄` },
      { label: 'مجمل الربح', value: `${toOMR(totGrossProfit)} ⃄` },
      { label: 'المصاريف التشغيلية', value: `${toOMR(totExp)} ⃄`, tone: 'red' },
      { label: 'صافي الربح التشغيلي', value: `${toOMR(totNetProfit)} ⃄`, tone: totNetProfit.lt(0) ? 'red' : 'emerald' },
    ],
  };
}

const TAX_TYPE_LABELS: Record<TaxType, string> = {
  standard: 'قياسي',
  zero_rated: 'نسبة الصفر',
  exempt: 'معفى',
};

export function buildVatSalesLinesReport(params: {
  invoices: Invoice[];
  products: Product[];
  branches: Branch[];
  filters: ReportFilterOptions;
}): ReportDataset {
  const { invoices, products, branches, filters } = params;
  const q = (filters.searchQuery ?? '').trim().toLowerCase();

  const matchingInvoices = invoices
    .filter((inv) => {
      if (filters.branchId !== 'all' && inv.branchId !== filters.branchId) return false;
      if (inv.docType !== 'sale' && inv.docType !== 'sale_return') return false;
      if (filters.salesDocType && filters.salesDocType !== 'all' && inv.docType !== filters.salesDocType) {
        return false;
      }
      if (!matchesDateRange(inv.createdAt, filters.dateFrom, filters.dateTo)) return false;
      return true;
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  let totQty = d(0);
  let totNet = d(0);
  let totVat = d(0);
  let totGross = d(0);
  let salesLinesCount = 0;
  let returnLinesCount = 0;

  const rows: Array<Record<string, string | number>> = [];

  for (const inv of matchingInvoices) {
    const sign = inv.docType === 'sale' ? 1 : -1;
    const branchLabel = getBranchName(branches, inv.branchId);
    const saleDate = inv.createdAt.slice(0, 16).replace('T', ' ');
    const docTypeLabel = inv.docType === 'sale_return' ? 'مرتجع بيع' : 'مبيعات';

    for (const line of inv.lines) {
      if (filters.taxType && filters.taxType !== 'all' && line.taxType !== filters.taxType) {
        continue;
      }

      const prod = products.find((p) => p.id === line.productId);
      const barcode =
        getVariantBarcode(prod, line.color, line.size) ||
        prod?.barcode?.trim() ||
        prod?.sku?.trim() ||
        '—';
      const variantSuffix = [line.color, line.size ? `مقاس ${line.size}` : ''].filter(Boolean).join(' / ');
      const displayProductName = variantSuffix ? `${line.productName} (${variantSuffix})` : line.productName;

      if (q) {
        const hay = `${displayProductName} ${barcode} ${prod?.sku ?? ''} ${inv.invoiceNumber} ${branchLabel}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }

      const signedQty = d(line.quantity).times(sign);
      const signedNet = d(line.netOMR).times(sign);
      const signedVat = d(line.vatOMR).times(sign);
      const signedTotal = d(line.totalOMR).times(sign);

      totQty = totQty.plus(signedQty);
      totNet = totNet.plus(signedNet);
      totVat = totVat.plus(signedVat);
      totGross = totGross.plus(signedTotal);
      if (inv.docType === 'sale') salesLinesCount += 1;
      else returnLinesCount += 1;

      const rateClean = d(line.taxRatePercent).isInteger()
        ? `${d(line.taxRatePercent).toFixed(0)}%`
        : `${d(line.taxRatePercent).toFixed(2)}%`;

      rows.push({
        saleDate,
        invoiceNumber: inv.invoiceNumber,
        docType: docTypeLabel,
        branch: branchLabel,
        productName: displayProductName,
        barcode,
        qty: toQty(signedQty),
        unitPriceOMR: line.unitPriceOMR,
        netOMR: toOMR(signedNet),
        taxType: TAX_TYPE_LABELS[line.taxType] ?? line.taxType,
        taxRate: rateClean,
        vatOMR: toOMR(signedVat),
        totalOMR: toOMR(signedTotal),
      });
    }
  }

  return {
    type: 'vat_sales_lines',
    title: 'تفاصيل ضريبة المبيعات حسب المنتج والباركود',
    subtitle: 'بيان تفصيلي لكل منتج مُباع أو مرتجع مع الباركود والقيمة قبل الضريبة وقيمة الضريبة حسب تاريخ البيع',
    sheetName: 'تفاصيل ضريبة المبيعات',
    columns: [
      { key: 'saleDate', label: 'تاريخ البيع', type: 'text', align: 'left' },
      { key: 'invoiceNumber', label: 'رقم الفاتورة', type: 'text' },
      { key: 'docType', label: 'النوع', type: 'text' },
      { key: 'branch', label: 'الفرع', type: 'text' },
      { key: 'productName', label: 'اسم المنتج', type: 'text' },
      { key: 'barcode', label: 'الباركود', type: 'text', align: 'left' },
      { key: 'qty', label: 'الكمية', type: 'number', align: 'center' },
      { key: 'unitPriceOMR', label: 'سعر الوحدة', type: 'omr' },
      { key: 'netOMR', label: 'القيمة قبل الضريبة', type: 'omr' },
      { key: 'taxType', label: 'فئة الضريبة', type: 'text', align: 'center' },
      { key: 'taxRate', label: 'النسبة', type: 'percent', align: 'center' },
      { key: 'vatOMR', label: 'قيمة الضريبة (VAT)', type: 'omr' },
      { key: 'totalOMR', label: 'الإجمالي شامل الضريبة', type: 'omr' },
    ],
    rows,
    totalsRow:
      rows.length > 0
        ? {
            saleDate: 'الإجمالي الصافي',
            invoiceNumber: `${salesLinesCount} بيع · ${returnLinesCount} مرتجع`,
            docType: '',
            branch: '',
            productName: '',
            barcode: '',
            qty: toQty(totQty),
            unitPriceOMR: '',
            netOMR: toOMR(totNet),
            taxType: '',
            taxRate: '',
            vatOMR: toOMR(totVat),
            totalOMR: toOMR(totGross),
          }
        : undefined,
    summaryMetrics: [
      { label: 'عدد البنود', value: `${salesLinesCount} بيع / ${returnLinesCount} مرتجع` },
      { label: 'صافي الكميات', value: toQty(totQty) },
      { label: 'القيمة قبل الضريبة', value: `${toOMR(totNet)} ⃄` },
      { label: 'إجمالي الضريبة (VAT)', value: `${toOMR(totVat)} ⃄`, tone: totVat.lt(0) ? 'red' : 'emerald' },
      { label: 'الإجمالي شامل الضريبة', value: `${toOMR(totGross)} ⃄`, tone: 'emerald' },
    ],
  };
}

const ACCOUNT_TYPE_LABELS: Record<Account['accountType'], string> = {
  asset: 'أصول',
  liability: 'التزامات',
  equity: 'حقوق ملكية',
  revenue: 'إيرادات',
  expense: 'مصروفات',
};

const NORMAL_BALANCE_LABELS: Record<Account['normalBalance'], string> = {
  debit: 'مدين',
  credit: 'دائن',
};

export function buildTreasuriesReport(params: {
  treasuries: Treasury[];
  branches: Branch[];
  accounts: Account[];
  branchId: string | 'all';
  treasuryType?: 'all' | 'cash' | 'bank';
  searchQuery?: string;
}): ReportDataset {
  const { treasuries, branches, accounts, branchId, treasuryType = 'all', searchQuery = '' } = params;
  const q = searchQuery.trim().toLowerCase();

  const filtered = treasuries
    .filter((t) => {
      if (branchId !== 'all' && t.branchId !== branchId) return false;
      if (treasuryType !== 'all' && t.treasuryType !== treasuryType) return false;
      if (q) {
        const acc = accounts.find((a) => a.id === t.accountId);
        const hay = `${t.name} ${t.bankName ?? ''} ${t.accountNumber ?? ''} ${t.iban ?? ''} ${acc?.code ?? ''} ${acc?.name ?? ''} ${t.notes ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .slice()
    .sort((a, b) => a.branchId.localeCompare(b.branchId) || a.treasuryType.localeCompare(b.treasuryType) || a.name.localeCompare(b.name));

  let totalCash = d(0);
  let totalBank = d(0);
  let grandTotal = d(0);

  const rows = filtered.map((t) => {
    const acc = accounts.find((a) => a.id === t.accountId);
    const bal = d(t.balanceOMR);
    if (t.treasuryType === 'cash') totalCash = totalCash.plus(bal);
    else totalBank = totalBank.plus(bal);
    grandTotal = grandTotal.plus(bal);

    return {
      branch: getBranchName(branches, t.branchId),
      treasuryType: t.treasuryType === 'cash' ? 'خزينة نقدية' : 'حساب بنكي',
      name: t.name,
      bankName: t.bankName?.trim() || '—',
      accountNumber: t.accountNumber?.trim() || '—',
      iban: t.iban?.trim() || '—',
      glAccount: acc ? `${acc.code} — ${acc.name}` : t.accountId,
      balanceOMR: toOMR(bal),
      notes: t.notes?.trim() || '—',
      updatedAt: t.updatedAt.slice(0, 16).replace('T', ' '),
    };
  });

  return {
    type: 'treasuries_list',
    title: 'كشف الخزائن والحسابات البنكية',
    subtitle: 'بيان تفصيلي بأرصدة الصناديق النقدية والحسابات البنكية وأرقام الحسابات والآيبان والحساب المحاسبي المرتبط',
    sheetName: 'الخزائن والبنوك',
    columns: [
      { key: 'branch', label: 'الفرع', type: 'text' },
      { key: 'treasuryType', label: 'النوع', type: 'text' },
      { key: 'name', label: 'اسم الخزينة / الحساب', type: 'text' },
      { key: 'bankName', label: 'اسم البنك', type: 'text' },
      { key: 'accountNumber', label: 'رقم الحساب', type: 'text', align: 'left' },
      { key: 'iban', label: 'IBAN', type: 'text', align: 'left' },
      { key: 'glAccount', label: 'الحساب المحاسبي', type: 'text' },
      { key: 'balanceOMR', label: 'الرصيد (⃄)', type: 'omr' },
      { key: 'notes', label: 'ملاحظات', type: 'text' },
      { key: 'updatedAt', label: 'آخر تحديث', type: 'text', align: 'left' },
    ],
    rows,
    totalsRow:
      rows.length > 0
        ? {
            branch: 'الإجمالي',
            treasuryType: `${rows.length} حساب`,
            name: '',
            bankName: '',
            accountNumber: '',
            iban: '',
            glAccount: '',
            balanceOMR: toOMR(grandTotal),
            notes: '',
            updatedAt: '',
          }
        : undefined,
    summaryMetrics: [
      { label: 'عدد الخزائن والحسابات', value: String(rows.length) },
      { label: 'إجمالي النقدية بالخزائن', value: `${toOMR(totalCash)} ⃄` },
      { label: 'إجمالي الأرصدة البنكية', value: `${toOMR(totalBank)} ⃄` },
      { label: 'إجمالي السيولة', value: `${toOMR(grandTotal)} ⃄`, tone: grandTotal.lt(0) ? 'red' : 'emerald' },
    ],
  };
}

export function buildAccountsReport(params: {
  accounts: Account[];
  treasuries?: Treasury[];
  accountType?: 'all' | Account['accountType'];
  searchQuery?: string;
}): ReportDataset {
  const { accounts, treasuries = [], accountType = 'all', searchQuery = '' } = params;
  const q = searchQuery.trim().toLowerCase();

  const filtered = accounts
    .filter((a) => {
      if (accountType !== 'all' && a.accountType !== accountType) return false;
      if (q) {
        const hay = `${a.code} ${a.name} ${a.nameEn ?? ''} ${a.subType} ${ACCOUNT_TYPE_LABELS[a.accountType]}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .slice()
    .sort((a, b) => a.code.localeCompare(b.code, 'en', { numeric: true }));

  let systemCount = 0;
  let customCount = 0;

  const rows = filtered.map((a) => {
    if (a.isSystem) systemCount += 1;
    else customCount += 1;
    const linkedCount = treasuries.filter((t) => t.accountId === a.id).length;

    return {
      code: a.code,
      name: a.name,
      nameEn: a.nameEn?.trim() || '—',
      accountType: ACCOUNT_TYPE_LABELS[a.accountType] ?? a.accountType,
      subType: a.subType,
      normalBalance: NORMAL_BALANCE_LABELS[a.normalBalance] ?? a.normalBalance,
      kind: a.isSystem ? 'أساسي' : 'مخصص',
      linkedTreasuries: linkedCount,
      createdAt: a.createdAt.slice(0, 10),
    };
  });

  return {
    type: 'accounts_chart',
    title: 'دليل الحسابات (أرقام الحسابات المحاسبية)',
    subtitle: 'قائمة الحسابات المعتمدة مع أرقامها وتصنيفاتها وطبيعة أرصدتها وعدد الخزائن المرتبطة',
    sheetName: 'دليل الحسابات',
    columns: [
      { key: 'code', label: 'رقم الحساب', type: 'text', align: 'left' },
      { key: 'name', label: 'اسم الحساب', type: 'text' },
      { key: 'nameEn', label: 'الاسم بالإنجليزية', type: 'text', align: 'left' },
      { key: 'accountType', label: 'التصنيف الرئيسي', type: 'text', align: 'center' },
      { key: 'subType', label: 'التصنيف الفرعي', type: 'text' },
      { key: 'normalBalance', label: 'طبيعة الرصيد', type: 'text', align: 'center' },
      { key: 'kind', label: 'النوع', type: 'text', align: 'center' },
      { key: 'linkedTreasuries', label: 'خزائن مرتبطة', type: 'number', align: 'center' },
      { key: 'createdAt', label: 'تاريخ الإنشاء', type: 'text', align: 'left' },
    ],
    rows,
    summaryMetrics: [
      { label: 'إجمالي الحسابات', value: String(rows.length) },
      { label: 'حسابات أساسية', value: String(systemCount) },
      { label: 'حسابات مخصصة', value: String(customCount), tone: 'emerald' },
    ],
  };
}

export function buildPartiesReport(params: {
  parties: Party[];
  branches: Branch[];
  branchId: string | 'all';
  partyType?: 'all' | 'customer' | 'supplier';
  searchQuery?: string;
}): ReportDataset {
  const { parties, branches, branchId, partyType = 'all', searchQuery = '' } = params;
  const q = searchQuery.trim().toLowerCase();

  const filtered = parties
    .filter((p) => {
      if (branchId !== 'all' && p.branchId !== branchId) return false;
      if (partyType !== 'all' && p.partyType !== partyType) return false;
      if (q) {
        const hay = `${p.name} ${p.phone ?? ''} ${p.taxNumber ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .slice()
    .sort((a, b) => a.partyType.localeCompare(b.partyType) || a.name.localeCompare(b.name));

  let customersTotal = d(0);
  let suppliersTotal = d(0);
  let customersCount = 0;
  let suppliersCount = 0;

  const rows = filtered.map((p) => {
    const bal = d(p.balanceOMR);
    if (p.partyType === 'customer') {
      customersCount += 1;
      customersTotal = customersTotal.plus(bal);
    } else {
      suppliersCount += 1;
      suppliersTotal = suppliersTotal.plus(bal);
    }

    return {
      branch: getBranchName(branches, p.branchId),
      partyType: p.partyType === 'customer' ? 'عميل (ذمم مدينة)' : 'مورد (ذمم دائنة)',
      name: p.name,
      phone: p.phone?.trim() || '—',
      taxNumber: p.taxNumber?.trim() || '—',
      balanceOMR: toOMR(bal),
      createdAt: p.createdAt.slice(0, 10),
    };
  });

  const netAR = customersTotal.minus(suppliersTotal);

  return {
    type: 'parties_list',
    title: 'كشف الذمم المدينة والدائنة (العملاء والموردون)',
    subtitle: 'بيان تفصيلي بأرصدة العملاء والموردين وبيانات الاتصال والأرقام الضريبية',
    sheetName: 'الذمم والعملاء والموردون',
    columns: [
      { key: 'branch', label: 'الفرع', type: 'text' },
      { key: 'partyType', label: 'النوع', type: 'text' },
      { key: 'name', label: 'الاسم', type: 'text' },
      { key: 'phone', label: 'رقم الهاتف', type: 'text', align: 'left' },
      { key: 'taxNumber', label: 'الرقم الضريبي', type: 'text', align: 'left' },
      { key: 'balanceOMR', label: 'الرصيد (⃄)', type: 'omr' },
      { key: 'createdAt', label: 'تاريخ الإضافة', type: 'text', align: 'left' },
    ],
    rows,
    totalsRow:
      rows.length > 0
        ? {
            branch: 'الصافي',
            partyType: `${customersCount} عميل · ${suppliersCount} مورد`,
            name: '',
            phone: '',
            taxNumber: 'عملاء - موردون',
            balanceOMR: toOMR(netAR),
            createdAt: '',
          }
        : undefined,
    summaryMetrics: [
      { label: 'عدد الأطراف', value: `${customersCount} عميل / ${suppliersCount} مورد` },
      { label: 'إجمالي ذمم العملاء (AR)', value: `${toOMR(customersTotal)} ⃄`, tone: 'emerald' },
      { label: 'إجمالي ذمم الموردين (AP)', value: `${toOMR(suppliersTotal)} ⃄`, tone: 'red' },
      { label: 'صافي الذمم', value: `${toOMR(netAR)} ⃄` },
    ],
  };
}

export function buildStockReceiptVoucherReport(params: {
  voucher: Pick<
    StockReceiptVoucher,
    'voucherNumber' | 'branchId' | 'status' | 'supplierName' | 'notes' | 'createdAt' | 'deliveredAt' | 'lines' | 'totalQty' | 'totalCostOMR'
  >;
  branches: Branch[];
}): ReportDataset {
  const { voucher, branches } = params;
  const branchName = getBranchName(branches, voucher.branchId);
  const statusLabel = voucher.status === 'delivered' ? 'مسلّم ومعتمد بالمخزون' : 'مسودة قيد الإعداد';
  const dateLabel = (voucher.deliveredAt || voucher.createdAt).slice(0, 16).replace('T', ' ');

  const rows = voucher.lines.map((ln, idx) => ({
    idx: idx + 1,
    productName: ln.productName,
    sku: ln.sku || '—',
    barcode: ln.scannedBarcode || '—',
    color: ln.color || '—',
    size: ln.size || '—',
    quantity: toQty(ln.quantity),
    unitCostOMR: toOMR(ln.unitCostOMR),
    lineCostOMR: toOMR(ln.lineCostOMR),
  }));

  const subtitleParts = [
    `الفرع: ${branchName}`,
    `الحالة: ${statusLabel}`,
    voucher.supplierName ? `المورد: ${voucher.supplierName}` : '',
    `التاريخ: ${dateLabel}`,
    voucher.notes ? `ملاحظات: ${voucher.notes}` : '',
  ].filter(Boolean);

  return {
    type: 'stock_receipt_voucher',
    title: `سند إضافة مخزون رقم ${voucher.voucherNumber}`,
    subtitle: subtitleParts.join(' · '),
    sheetName: `سند ${voucher.voucherNumber}`.slice(0, 31),
    columns: [
      { key: 'idx', label: '#', type: 'number', align: 'center' },
      { key: 'productName', label: 'المنتج', type: 'text' },
      { key: 'sku', label: 'SKU', type: 'text', align: 'left' },
      { key: 'barcode', label: 'الباركود', type: 'text', align: 'left' },
      { key: 'color', label: 'اللون', type: 'text' },
      { key: 'size', label: 'المقاس', type: 'text', align: 'center' },
      { key: 'quantity', label: 'العدد', type: 'number' },
      { key: 'unitCostOMR', label: 'تكلفة الزوج (⃄)', type: 'omr' },
      { key: 'lineCostOMR', label: 'الإجمالي (⃄)', type: 'omr' },
    ],
    rows,
    totalsRow:
      rows.length > 0
        ? {
            idx: '',
            productName: `الإجمالي (${rows.length} أصناف)`,
            sku: '',
            barcode: '',
            color: '',
            size: '',
            quantity: toQty(voucher.totalQty),
            unitCostOMR: '',
            lineCostOMR: toOMR(voucher.totalCostOMR),
          }
        : undefined,
    summaryMetrics: [
      { label: 'رقم السند', value: voucher.voucherNumber },
      { label: 'الحالة', value: statusLabel, tone: voucher.status === 'delivered' ? 'emerald' : 'default' },
      { label: 'عدد الأصناف', value: String(rows.length) },
      { label: 'إجمالي الكمية', value: toQty(voucher.totalQty) },
      { label: 'إجمالي التكلفة', value: `${toOMR(voucher.totalCostOMR)} ⃄`, tone: 'emerald' },
    ],
  };
}

export function buildStockReceiptsLogReport(params: {
  receipts: StockReceiptVoucher[];
  branches: Branch[];
  statusFilter?: 'all' | 'draft' | 'delivered';
}): ReportDataset {
  const { receipts, branches, statusFilter = 'all' } = params;
  const filtered = receipts
    .filter((r) => (statusFilter === 'all' ? true : r.status === statusFilter))
    .sort((a, b) => (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt));

  let totalQty = d(0);
  let totalCost = d(0);
  let deliveredCount = 0;
  let draftCount = 0;

  const rows = filtered.map((v) => {
    totalQty = totalQty.plus(d(v.totalQty));
    totalCost = totalCost.plus(d(v.totalCostOMR));
    if (v.status === 'delivered') deliveredCount += 1;
    else draftCount += 1;

    return {
      voucherNumber: v.voucherNumber,
      date: (v.deliveredAt || v.updatedAt || v.createdAt).slice(0, 16).replace('T', ' '),
      branch: getBranchName(branches, v.branchId),
      supplierName: v.supplierName?.trim() || '—',
      status: v.status === 'delivered' ? 'مسلّم بالمخزون' : 'مسودة',
      linesCount: v.lines.length,
      totalQty: toQty(v.totalQty),
      totalCostOMR: toOMR(v.totalCostOMR),
      notes: v.notes?.trim() || '—',
    };
  });

  return {
    type: 'stock_receipts_log',
    title: 'سجل سندات إضافة المخزون',
    subtitle: 'بيان تفصيلي بسندات الاستلام والإضافة للمخزون (المسلّمة والمسودات)',
    sheetName: 'سجل سندات الإضافة',
    columns: [
      { key: 'voucherNumber', label: 'رقم السند', type: 'text', align: 'left' },
      { key: 'date', label: 'التاريخ', type: 'text', align: 'left' },
      { key: 'branch', label: 'الفرع', type: 'text' },
      { key: 'supplierName', label: 'المورد', type: 'text' },
      { key: 'status', label: 'الحالة', type: 'text' },
      { key: 'linesCount', label: 'عدد الأصناف', type: 'number' },
      { key: 'totalQty', label: 'إجمالي الكمية', type: 'number' },
      { key: 'totalCostOMR', label: 'إجمالي القيمة (⃄)', type: 'omr' },
      { key: 'notes', label: 'ملاحظات', type: 'text' },
    ],
    rows,
    totalsRow:
      rows.length > 0
        ? {
            voucherNumber: 'الإجمالي',
            date: '',
            branch: '',
            supplierName: '',
            status: `${deliveredCount} مسلّم / ${draftCount} مسودة`,
            linesCount: rows.reduce((s, r) => s + Number(r.linesCount), 0),
            totalQty: toQty(totalQty),
            totalCostOMR: toOMR(totalCost),
            notes: '',
          }
        : undefined,
    summaryMetrics: [
      { label: 'عدد السندات', value: String(rows.length) },
      { label: 'مسلّم / مسودة', value: `${deliveredCount} / ${draftCount}` },
      { label: 'إجمالي الكمية', value: toQty(totalQty) },
      { label: 'إجمالي القيمة', value: `${toOMR(totalCost)} ⃄`, tone: 'emerald' },
    ],
  };
}

export interface StocktakeSheetRowInput {
  productName: string;
  sku?: string;
  barcode?: string;
  color?: string;
  size?: string;
  bookQty: string;
  countedQty: string;
  varianceQty: string;
  varianceCostOMR?: string;
}

export function buildStocktakeSheetReport(params: {
  rows: StocktakeSheetRowInput[];
  branchName: string;
  title?: string;
  notes?: string;
  dateIso?: string;
}): ReportDataset {
  const { rows: inputRows, branchName, title, notes, dateIso } = params;
  const hasCost = inputRows.some((r) => r.varianceCostOMR !== undefined);

  let totalBook = d(0);
  let totalCounted = d(0);
  let totalVariance = d(0);
  let totalCost = d(0);

  const rows = inputRows.map((r, idx) => {
    totalBook = totalBook.plus(d(r.bookQty));
    totalCounted = totalCounted.plus(d(r.countedQty));
    const vDec = d(r.varianceQty);
    totalVariance = totalVariance.plus(vDec);
    if (r.varianceCostOMR !== undefined) {
      totalCost = totalCost.plus(d(r.varianceCostOMR));
    }

    return {
      idx: idx + 1,
      productName: r.productName,
      code: [r.sku, r.barcode].filter(Boolean).join(' / ') || '—',
      color: r.color || '—',
      size: r.size || '—',
      bookQty: toQty(r.bookQty),
      countedQty: toQty(r.countedQty),
      varianceQty: vDec.gt(0) ? `+${toQty(vDec)}` : toQty(vDec),
      ...(hasCost ? { varianceCostOMR: toOMR(r.varianceCostOMR ?? '0') } : {}),
    };
  });

  const subtitleParts = [
    `الفرع: ${branchName}`,
    dateIso ? `التاريخ: ${dateIso.slice(0, 16).replace('T', ' ')}` : '',
    notes ? `ملاحظات: ${notes}` : '',
  ].filter(Boolean);

  return {
    type: 'stocktake_sheet',
    title: title || 'كشف الجرد الفعلي للمخزون',
    subtitle: subtitleParts.join(' · '),
    sheetName: 'كشف الجرد الفعلي',
    columns: [
      { key: 'idx', label: '#', type: 'number', align: 'center' },
      { key: 'productName', label: 'المنتج', type: 'text' },
      { key: 'code', label: 'SKU / الباركود', type: 'text', align: 'left' },
      { key: 'color', label: 'اللون', type: 'text' },
      { key: 'size', label: 'المقاس', type: 'text', align: 'center' },
      { key: 'bookQty', label: 'الرصيد الدفتري', type: 'number' },
      { key: 'countedQty', label: 'الفعلي المعدود', type: 'number' },
      { key: 'varianceQty', label: 'الفرق', type: 'number' },
      ...(hasCost ? [{ key: 'varianceCostOMR', label: 'أثر التكلفة (⃄)', type: 'omr' as const }] : []),
    ],
    rows,
    totalsRow:
      rows.length > 0
        ? {
            idx: '',
            productName: `الإجمالي (${rows.length} أصناف)`,
            code: '',
            color: '',
            size: '',
            bookQty: toQty(totalBook),
            countedQty: toQty(totalCounted),
            varianceQty: totalVariance.gt(0) ? `+${toQty(totalVariance)}` : toQty(totalVariance),
            ...(hasCost ? { varianceCostOMR: toOMR(totalCost) } : {}),
          }
        : undefined,
    summaryMetrics: [
      { label: 'عدد الأصناف', value: String(rows.length) },
      { label: 'إجمالي الدفتري', value: toQty(totalBook) },
      { label: 'إجمالي الفعلي', value: toQty(totalCounted) },
      {
        label: 'صافي الفرق',
        value: totalVariance.gt(0) ? `+${toQty(totalVariance)}` : toQty(totalVariance),
        tone: totalVariance.lt(0) ? 'red' : totalVariance.gt(0) ? 'emerald' : 'default',
      },
      ...(hasCost
        ? [
            {
              label: 'أثر التكلفة',
              value: `${toOMR(totalCost)} ⃄`,
              tone: (totalCost.lt(0) ? 'red' : totalCost.gt(0) ? 'emerald' : 'default') as
                | 'default'
                | 'emerald'
                | 'red',
            },
          ]
        : []),
    ],
  };
}

export function buildStocktakesLogReport(params: {
  stocktakes: StocktakeRecord[];
  branches: Branch[];
  branchId: string | 'all';
}): ReportDataset {
  const { stocktakes, branches, branchId } = params;
  const filtered = stocktakes
    .filter((s) => (branchId === 'all' ? true : s.branchId === branchId))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  let totalBook = d(0);
  let totalCounted = d(0);
  let totalVariance = d(0);
  let totalCost = d(0);

  const rows = filtered.map((s) => {
    totalBook = totalBook.plus(d(s.bookQty));
    totalCounted = totalCounted.plus(d(s.countedQty));
    const vDec = d(s.varianceQty);
    totalVariance = totalVariance.plus(vDec);
    totalCost = totalCost.plus(d(s.varianceCostOMR));

    return {
      date: s.createdAt.slice(0, 16).replace('T', ' '),
      branch: getBranchName(branches, s.branchId),
      productName: s.productName,
      color: s.color || '—',
      size: s.size || '—',
      bookQty: toQty(s.bookQty),
      countedQty: toQty(s.countedQty),
      varianceQty: vDec.gt(0) ? `+${toQty(vDec)}` : toQty(vDec),
      varianceCostOMR: toOMR(s.varianceCostOMR),
      notes: s.notes?.trim() || '—',
    };
  });

  return {
    type: 'stocktakes_log',
    title: 'سجل عمليات الجرد والتسوية المعتمدة',
    subtitle: 'تفاصيل تسويات الجرد الفعلي وفروقات الكمية والتكلفة حسب طبقات FIFO',
    sheetName: 'سجل الجرد المعتمد',
    columns: [
      { key: 'date', label: 'التاريخ', type: 'text', align: 'left' },
      { key: 'branch', label: 'الفرع', type: 'text' },
      { key: 'productName', label: 'المنتج', type: 'text' },
      { key: 'color', label: 'اللون', type: 'text' },
      { key: 'size', label: 'المقاس', type: 'text', align: 'center' },
      { key: 'bookQty', label: 'الرصيد الدفتري', type: 'number' },
      { key: 'countedQty', label: 'الفعلي المعدود', type: 'number' },
      { key: 'varianceQty', label: 'الفرق', type: 'number' },
      { key: 'varianceCostOMR', label: 'تكلفة الفرق (⃄)', type: 'omr' },
      { key: 'notes', label: 'ملاحظات', type: 'text' },
    ],
    rows,
    totalsRow:
      rows.length > 0
        ? {
            date: 'الإجمالي',
            branch: '',
            productName: `${rows.length} حركة جرد`,
            color: '',
            size: '',
            bookQty: toQty(totalBook),
            countedQty: toQty(totalCounted),
            varianceQty: totalVariance.gt(0) ? `+${toQty(totalVariance)}` : toQty(totalVariance),
            varianceCostOMR: toOMR(totalCost),
            notes: '',
          }
        : undefined,
    summaryMetrics: [
      { label: 'عدد الحركات', value: String(rows.length) },
      { label: 'إجمالي الدفتري', value: toQty(totalBook) },
      { label: 'إجمالي الفعلي', value: toQty(totalCounted) },
      {
        label: 'صافي الفرق',
        value: totalVariance.gt(0) ? `+${toQty(totalVariance)}` : toQty(totalVariance),
        tone: totalVariance.lt(0) ? 'red' : totalVariance.gt(0) ? 'emerald' : 'default',
      },
      {
        label: 'إجمالي أثر التكلفة',
        value: `${toOMR(totalCost)} ⃄`,
        tone: totalCost.lt(0) ? 'red' : totalCost.gt(0) ? 'emerald' : 'default',
      },
    ],
  };
}

export interface TransferVoucherRowInput {
  productName: string;
  sku?: string;
  barcode?: string;
  color?: string;
  size?: string;
  quantity: string;
  totalCostOMR?: string;
}

export function buildTransferVoucherReport(params: {
  transferNumber: string;
  fromBranchName: string;
  toBranchName: string;
  statusLabel: string;
  dateIso?: string;
  rows: TransferVoucherRowInput[];
}): ReportDataset {
  const { transferNumber, fromBranchName, toBranchName, statusLabel, dateIso, rows: inputRows } = params;
  const hasCost = inputRows.some((r) => r.totalCostOMR !== undefined);

  let totalQty = d(0);
  let totalCost = d(0);

  const rows = inputRows.map((r, idx) => {
    totalQty = totalQty.plus(d(r.quantity));
    if (r.totalCostOMR !== undefined) {
      totalCost = totalCost.plus(d(r.totalCostOMR));
    }

    return {
      idx: idx + 1,
      productName: r.productName,
      code: [r.sku, r.barcode].filter(Boolean).join(' / ') || '—',
      color: r.color || '—',
      size: r.size || '—',
      quantity: toQty(r.quantity),
      ...(hasCost ? { totalCostOMR: toOMR(r.totalCostOMR ?? '0') } : {}),
    };
  });

  const subtitleParts = [
    `من: ${fromBranchName}`,
    `إلى: ${toBranchName}`,
    `الحالة: ${statusLabel}`,
    dateIso ? `التاريخ: ${dateIso.slice(0, 16).replace('T', ' ')}` : '',
  ].filter(Boolean);

  return {
    type: 'branch_transfer_voucher',
    title: `سند تحويل مخزون بين الفروع — ${transferNumber}`,
    subtitle: subtitleParts.join(' · '),
    sheetName: `تحويل ${transferNumber}`.slice(0, 31),
    columns: [
      { key: 'idx', label: '#', type: 'number', align: 'center' },
      { key: 'productName', label: 'المنتج', type: 'text' },
      { key: 'code', label: 'SKU / الباركود', type: 'text', align: 'left' },
      { key: 'color', label: 'اللون', type: 'text' },
      { key: 'size', label: 'المقاس', type: 'text', align: 'center' },
      { key: 'quantity', label: 'الكمية المحوّلة', type: 'number' },
      ...(hasCost ? [{ key: 'totalCostOMR', label: 'التكلفة (⃄)', type: 'omr' as const }] : []),
    ],
    rows,
    totalsRow:
      rows.length > 0
        ? {
            idx: '',
            productName: `الإجمالي (${rows.length} أصناف)`,
            code: '',
            color: '',
            size: '',
            quantity: toQty(totalQty),
            ...(hasCost ? { totalCostOMR: toOMR(totalCost) } : {}),
          }
        : undefined,
    summaryMetrics: [
      { label: 'رقم التحويل', value: transferNumber },
      { label: 'من فرع', value: fromBranchName },
      { label: 'إلى فرع', value: toBranchName },
      { label: 'إجمالي الكمية', value: toQty(totalQty) },
      ...(hasCost
        ? [{ label: 'إجمالي التكلفة', value: `${toOMR(totalCost)} ⃄`, tone: 'emerald' as const }]
        : []),
    ],
  };
}

export function buildTransfersLogReport(params: {
  transfers: BranchTransfer[];
  branches: Branch[];
  products: Product[];
  branchId: string | 'all';
}): ReportDataset {
  const { transfers, branches, products, branchId } = params;
  const filtered = transfers
    .filter((t) =>
      branchId === 'all' ? true : t.fromBranchId === branchId || t.toBranchId === branchId,
    )
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  let totalQty = d(0);
  let totalCost = d(0);

  const rows = filtered.map((t) => {
    totalQty = totalQty.plus(d(t.quantity));
    totalCost = totalCost.plus(d(t.totalCostOMR));
    const prod = products.find((p) => p.id === t.productId);

    return {
      transferNumber: t.transferNumber,
      date: t.createdAt.slice(0, 16).replace('T', ' '),
      fromBranch: getBranchName(branches, t.fromBranchId),
      toBranch: getBranchName(branches, t.toBranchId),
      productName: prod?.name ?? t.productId,
      color: t.color || '—',
      size: t.size || '—',
      quantity: toQty(t.quantity),
      totalCostOMR: toOMR(t.totalCostOMR),
    };
  });

  return {
    type: 'branch_transfers_log',
    title: 'سجل التحويلات المخزنية بين الفروع',
    subtitle: 'بيان جميع عمليات التحويل المنفذة بين الفروع مع حفظ تكلفة FIFO الأصلية',
    sheetName: 'سجل التحويلات',
    columns: [
      { key: 'transferNumber', label: 'رقم التحويل', type: 'text', align: 'left' },
      { key: 'date', label: 'التاريخ', type: 'text', align: 'left' },
      { key: 'fromBranch', label: 'من فرع', type: 'text' },
      { key: 'toBranch', label: 'إلى فرع', type: 'text' },
      { key: 'productName', label: 'المنتج', type: 'text' },
      { key: 'color', label: 'اللون', type: 'text' },
      { key: 'size', label: 'المقاس', type: 'text', align: 'center' },
      { key: 'quantity', label: 'الكمية', type: 'number' },
      { key: 'totalCostOMR', label: 'التكلفة (⃄)', type: 'omr' },
    ],
    rows,
    totalsRow:
      rows.length > 0
        ? {
            transferNumber: 'الإجمالي',
            date: '',
            fromBranch: '',
            toBranch: '',
            productName: `${rows.length} حركة تحويل`,
            color: '',
            size: '',
            quantity: toQty(totalQty),
            totalCostOMR: toOMR(totalCost),
          }
        : undefined,
    summaryMetrics: [
      { label: 'عدد التحويلات', value: String(rows.length) },
      { label: 'إجمالي الكمية المحوّلة', value: toQty(totalQty) },
      { label: 'إجمالي التكلفة', value: `${toOMR(totalCost)} ⃄`, tone: 'emerald' },
    ],
  };
}

const JOURNAL_SOURCE_LABELS: Record<JournalEntry['sourceType'], string> = {
  sale: 'فاتورة مبيعات',
  purchase: 'فاتورة مشتريات',
  sale_return: 'مرتجع مبيعات',
  purchase_return: 'مرتجع مشتريات',
  expense: 'مصروف تشغيلي',
  payment: 'سند قبض / صرف',
  transfer: 'تحويل',
  stocktake: 'تسوية جرد مخزني',
  stock_receipt: 'سند إضافة مخزون',
  depreciation: 'إهلاك أصل ثابت',
  shift_variance: 'فرق إغلاق وردية',
  reversal: 'قيد عكسي',
  manual: 'قيد يدوي',
};

const JOURNAL_STATUS_LABELS: Record<JournalEntry['status'], string> = {
  posted: 'مرحّل',
  reversed: 'معكوس',
  pending_sync: 'بانتظار المزامنة',
};

export function buildJournalEntriesReport(params: {
  entries: JournalEntry[];
  branches: Branch[];
}): ReportDataset {
  const { entries, branches } = params;
  const sorted = entries
    .slice()
    .sort((a, b) => b.entryDate.localeCompare(a.entryDate) || b.entryNumber.localeCompare(a.entryNumber));

  let totalDebit = d(0);
  let totalCredit = d(0);
  const rows: Array<Record<string, string | number>> = [];

  for (const je of sorted) {
    const branchName = getBranchName(branches, je.branchId);
    const sourceLabel = JOURNAL_SOURCE_LABELS[je.sourceType] ?? je.sourceType;
    const statusLabel = JOURNAL_STATUS_LABELS[je.status] ?? je.status;

    for (const line of je.lines) {
      totalDebit = totalDebit.plus(d(line.debitOMR));
      totalCredit = totalCredit.plus(d(line.creditOMR));
      rows.push({
        entryNumber: je.entryNumber,
        entryDate: je.entryDate,
        branch: branchName,
        source: sourceLabel,
        status: statusLabel,
        accountCode: line.accountCode,
        accountName: line.accountName,
        memo: line.memo || je.description,
        debitOMR: line.debitOMR,
        creditOMR: line.creditOMR,
      });
    }
  }

  const totDr = toOMR(totalDebit);
  const totCr = toOMR(totalCredit);
  const isBalanced = totDr === totCr;

  return {
    type: 'accounting_journals',
    title: 'سجل القيود اليومية المزدوجة',
    subtitle: 'كشف تفصيلي لجميع سطور القيود المحاسبية اليومية المرحلة والمعكوسة مع أرقام الحسابات والبيانات',
    sheetName: 'القيود اليومية',
    columns: [
      { key: 'entryNumber', label: 'رقم القيد', type: 'text', align: 'left' },
      { key: 'entryDate', label: 'التاريخ', type: 'text', align: 'left' },
      { key: 'branch', label: 'الفرع', type: 'text' },
      { key: 'source', label: 'المصدر', type: 'text' },
      { key: 'status', label: 'الحالة', type: 'text', align: 'center' },
      { key: 'accountCode', label: 'رمز الحساب', type: 'text', align: 'left' },
      { key: 'accountName', label: 'اسم الحساب', type: 'text' },
      { key: 'memo', label: 'البيان', type: 'text' },
      { key: 'debitOMR', label: 'مدين (⃄)', type: 'omr' },
      { key: 'creditOMR', label: 'دائن (⃄)', type: 'omr' },
    ],
    rows,
    totalsRow:
      rows.length > 0
        ? {
            entryNumber: 'الإجمالي',
            entryDate: `${sorted.length} قيد`,
            branch: '',
            source: '',
            status: isBalanced ? 'متوازن' : 'غير متوازن',
            accountCode: '',
            accountName: `${rows.length} سطر`,
            memo: '',
            debitOMR: totDr,
            creditOMR: totCr,
          }
        : undefined,
    summaryMetrics: [
      { label: 'عدد القيود', value: String(sorted.length) },
      { label: 'عدد السطور', value: String(rows.length) },
      { label: 'إجمالي المدين', value: `${totDr} ⃄` },
      { label: 'إجمالي الدائن', value: `${totCr} ⃄` },
      { label: 'حالة التوازن', value: isBalanced ? 'متوازن بدقة 0.001 ⃄' : 'غير متوازن', tone: isBalanced ? 'emerald' : 'red' },
    ],
  };
}

export function buildGeneralLedgerReport(params: {
  entries: JournalEntry[];
  accounts: Account[];
  branches: Branch[];
  selectedAccountId?: string | 'all';
}): ReportDataset {
  const { entries, accounts, branches, selectedAccountId = 'all' } = params;
  const targetAccounts = (
    selectedAccountId === 'all'
      ? accounts
      : accounts.filter((a) => a.id === selectedAccountId)
  )
    .slice()
    .sort((a, b) => a.code.localeCompare(b.code, 'en', { numeric: true }));

  const chronologicalEntries = entries
    .slice()
    .sort(
      (a, b) =>
        a.entryDate.localeCompare(b.entryDate) ||
        a.createdAt.localeCompare(b.createdAt) ||
        a.entryNumber.localeCompare(b.entryNumber),
    );

  let grandDebit = d(0);
  let grandCredit = d(0);
  const rows: Array<Record<string, string | number>> = [];
  let activeAccountsCount = 0;

  for (const acc of targetAccounts) {
    let running = d(0);
    let hasMoves = false;

    for (const je of chronologicalEntries) {
      const branchName = getBranchName(branches, je.branchId);
      const statusLabel = JOURNAL_STATUS_LABELS[je.status] ?? je.status;
      for (const line of je.lines) {
        if (line.accountId !== acc.id) continue;
        hasMoves = true;
        const dr = d(line.debitOMR);
        const cr = d(line.creditOMR);
        grandDebit = grandDebit.plus(dr);
        grandCredit = grandCredit.plus(cr);
        running = acc.normalBalance === 'debit' ? running.plus(dr).minus(cr) : running.plus(cr).minus(dr);

        rows.push({
          accountCode: acc.code,
          accountName: acc.name,
          entryNumber: je.entryNumber,
          entryDate: je.entryDate,
          branch: branchName,
          memo: line.memo || je.description,
          status: statusLabel,
          debitOMR: line.debitOMR,
          creditOMR: line.creditOMR,
          runningBalanceOMR: toOMR(running),
        });
      }
    }

    if (hasMoves) activeAccountsCount += 1;
  }

  const singleAccount = selectedAccountId !== 'all' ? accounts.find((a) => a.id === selectedAccountId) : undefined;
  const title = singleAccount
    ? `دفتر الأستاذ العام — ${singleAccount.code} ${singleAccount.name}`
    : 'دفتر الأستاذ العام التفصيلي (جميع الحسابات)';

  return {
    type: 'accounting_general_ledger',
    title,
    subtitle: singleAccount
      ? `حركات الحساب والرصيد التراكمي حسب طبيعة الحساب (${NORMAL_BALANCE_LABELS[singleAccount.normalBalance]})`
      : 'سجل تفصيلي لحركات كل حساب مع الرصيد التراكمي حسب الطبيعة المحاسبية لكل حساب',
    sheetName: 'دفتر الأستاذ العام',
    columns: [
      { key: 'accountCode', label: 'رمز الحساب', type: 'text', align: 'left' },
      { key: 'accountName', label: 'اسم الحساب', type: 'text' },
      { key: 'entryNumber', label: 'رقم القيد', type: 'text', align: 'left' },
      { key: 'entryDate', label: 'التاريخ', type: 'text', align: 'left' },
      { key: 'branch', label: 'الفرع', type: 'text' },
      { key: 'memo', label: 'البيان', type: 'text' },
      { key: 'status', label: 'الحالة', type: 'text', align: 'center' },
      { key: 'debitOMR', label: 'مدين (⃄)', type: 'omr' },
      { key: 'creditOMR', label: 'دائن (⃄)', type: 'omr' },
      { key: 'runningBalanceOMR', label: 'الرصيد التراكمي (⃄)', type: 'omr' },
    ],
    rows,
    totalsRow:
      rows.length > 0
        ? {
            accountCode: 'الإجمالي',
            accountName: `${activeAccountsCount} حساب`,
            entryNumber: `${rows.length} حركة`,
            entryDate: '',
            branch: '',
            memo: '',
            status: '',
            debitOMR: toOMR(grandDebit),
            creditOMR: toOMR(grandCredit),
            runningBalanceOMR: '',
          }
        : undefined,
    summaryMetrics: [
      { label: 'الحسابات النشطة', value: String(activeAccountsCount) },
      { label: 'عدد الحركات', value: String(rows.length) },
      { label: 'إجمالي المدين', value: `${toOMR(grandDebit)} ⃄` },
      { label: 'إجمالي الدائن', value: `${toOMR(grandCredit)} ⃄` },
    ],
  };
}

export function buildTrialBalanceReport(params: {
  entries: JournalEntry[];
  accounts: Account[];
}): ReportDataset {
  const { entries, accounts } = params;
  const { trialBalance } = computeFinancialStatements(entries, accounts);

  let sumGrossDr = d(0);
  let sumGrossCr = d(0);

  const rows = trialBalance.rows
    .slice()
    .sort((a, b) => a.accountCode.localeCompare(b.accountCode, 'en', { numeric: true }))
    .map((r) => {
      sumGrossDr = sumGrossDr.plus(d(r.totalDebitOMR));
      sumGrossCr = sumGrossCr.plus(d(r.totalCreditOMR));
      return {
        accountCode: r.accountCode,
        accountName: r.accountName,
        accountType: ACCOUNT_TYPE_LABELS[r.accountType] ?? r.accountType,
        totalDebitOMR: r.totalDebitOMR,
        totalCreditOMR: r.totalCreditOMR,
        netDebitOMR: r.netDebitOMR,
        netCreditOMR: r.netCreditOMR,
      };
    });

  return {
    type: 'accounting_trial_balance',
    title: 'ميزان المراجعة (Trial Balance)',
    subtitle: 'الأرصدة الإجمالية والصافية لجميع الحسابات المتحركة مع التحقق من التوازن المحاسبي بدقة 0.001 ⃄',
    sheetName: 'ميزان المراجعة',
    columns: [
      { key: 'accountCode', label: 'رمز الحساب', type: 'text', align: 'left' },
      { key: 'accountName', label: 'اسم الحساب', type: 'text' },
      { key: 'accountType', label: 'التصنيف', type: 'text', align: 'center' },
      { key: 'totalDebitOMR', label: 'إجمالي المدين (⃄)', type: 'omr' },
      { key: 'totalCreditOMR', label: 'إجمالي الدائن (⃄)', type: 'omr' },
      { key: 'netDebitOMR', label: 'رصيد مدين (⃄)', type: 'omr' },
      { key: 'netCreditOMR', label: 'رصيد دائن (⃄)', type: 'omr' },
    ],
    rows,
    totalsRow:
      rows.length > 0
        ? {
            accountCode: 'الإجمالي',
            accountName: `${rows.length} حساب`,
            accountType: trialBalance.isBalanced ? 'متوازن' : 'غير متوازن',
            totalDebitOMR: toOMR(sumGrossDr),
            totalCreditOMR: toOMR(sumGrossCr),
            netDebitOMR: trialBalance.totalDebitOMR,
            netCreditOMR: trialBalance.totalCreditOMR,
          }
        : undefined,
    summaryMetrics: [
      { label: 'عدد الحسابات', value: String(rows.length) },
      { label: 'إجمالي الأرصدة المدينة', value: `${trialBalance.totalDebitOMR} ⃄` },
      { label: 'إجمالي الأرصدة الدائنة', value: `${trialBalance.totalCreditOMR} ⃄` },
      {
        label: 'حالة الميزان',
        value: trialBalance.isBalanced ? 'متوازن بدقة 0.001 ⃄' : 'عدم توازن',
        tone: trialBalance.isBalanced ? 'emerald' : 'red',
      },
    ],
  };
}

export function buildIncomeStatementReport(params: {
  entries: JournalEntry[];
  accounts: Account[];
}): ReportDataset {
  const { entries, accounts } = params;
  const statements = computeFinancialStatements(entries, accounts);
  const { trialBalance, incomeStatement } = statements;

  const rows: Array<Record<string, string | number>> = [];

  const revRows = trialBalance.rows
    .filter((r) => r.accountType === 'revenue')
    .sort((a, b) => a.accountCode.localeCompare(b.accountCode, 'en', { numeric: true }));

  for (const r of revRows) {
    const acc = accounts.find((a) => a.id === r.accountId);
    const isReturn = acc?.subType === 'sales_return';
    const val = isReturn
      ? d(r.netDebitOMR).minus(d(r.netCreditOMR)).negated()
      : d(r.netCreditOMR).minus(d(r.netDebitOMR));
    rows.push({
      section: isReturn ? 'مردودات المبيعات' : 'الإيرادات',
      accountCode: r.accountCode,
      label: r.accountName,
      amountOMR: toOMR(val),
    });
  }

  rows.push({
    section: 'ملخص',
    accountCode: '—',
    label: 'صافي الإيرادات',
    amountOMR: incomeStatement.netRevenueOMR,
  });

  const cogsRows = trialBalance.rows
    .filter((r) => {
      const acc = accounts.find((a) => a.id === r.accountId);
      return r.accountType === 'expense' && acc?.subType === 'cogs';
    })
    .sort((a, b) => a.accountCode.localeCompare(b.accountCode, 'en', { numeric: true }));

  for (const r of cogsRows) {
    const val = d(r.netDebitOMR).minus(d(r.netCreditOMR));
    rows.push({
      section: 'تكلفة المبيعات (FIFO)',
      accountCode: r.accountCode,
      label: r.accountName,
      amountOMR: toOMR(val.negated()),
    });
  }

  rows.push({
    section: 'ملخص',
    accountCode: '—',
    label: 'مجمل الربح (Gross Profit)',
    amountOMR: incomeStatement.grossProfitOMR,
  });

  const opexRows = trialBalance.rows
    .filter((r) => {
      const acc = accounts.find((a) => a.id === r.accountId);
      return r.accountType === 'expense' && acc?.subType !== 'cogs';
    })
    .sort((a, b) => a.accountCode.localeCompare(b.accountCode, 'en', { numeric: true }));

  for (const r of opexRows) {
    const val = d(r.netDebitOMR).minus(d(r.netCreditOMR));
    rows.push({
      section: 'المصروفات التشغيلية والإهلاك',
      accountCode: r.accountCode,
      label: r.accountName,
      amountOMR: toOMR(val.negated()),
    });
  }

  const netProfitVal = d(incomeStatement.netProfitOMR);

  return {
    type: 'accounting_income_statement',
    title: 'قائمة الدخل (الأرباح والخسائر — FIFO)',
    subtitle: 'تفصيل الإيرادات والمردودات وتكلفة البضاعة المباعة FIFO والمصروفات التشغيلية والإهلاك وصولاً لصافي الربح',
    sheetName: 'قائمة الدخل',
    columns: [
      { key: 'section', label: 'القسم', type: 'text' },
      { key: 'accountCode', label: 'رمز الحساب', type: 'text', align: 'left' },
      { key: 'label', label: 'البند / اسم الحساب', type: 'text' },
      { key: 'amountOMR', label: 'المبلغ (⃄)', type: 'omr' },
    ],
    rows,
    totalsRow: {
      section: 'النتيجة',
      accountCode: '',
      label: 'صافي الربح / (الخسارة)',
      amountOMR: incomeStatement.netProfitOMR,
    },
    summaryMetrics: [
      { label: 'صافي الإيرادات', value: `${incomeStatement.netRevenueOMR} ⃄` },
      { label: 'تكلفة المبيعات (FIFO)', value: `${incomeStatement.cogsOMR} ⃄` },
      { label: 'مجمل الربح', value: `${incomeStatement.grossProfitOMR} ⃄`, tone: d(incomeStatement.grossProfitOMR).lt(0) ? 'red' : 'emerald' },
      { label: 'المصروفات التشغيلية والإهلاك', value: `${incomeStatement.operatingExpensesOMR} ⃄`, tone: 'red' },
      { label: 'صافي الربح / الخسارة', value: `${incomeStatement.netProfitOMR} ⃄`, tone: netProfitVal.lt(0) ? 'red' : 'emerald' },
    ],
  };
}

export function buildBalanceSheetReport(params: {
  entries: JournalEntry[];
  accounts: Account[];
}): ReportDataset {
  const { entries, accounts } = params;
  const statements = computeFinancialStatements(entries, accounts);
  const { trialBalance, balanceSheet, incomeStatement } = statements;

  const rows: Array<Record<string, string | number>> = [];

  const assetRows = trialBalance.rows
    .filter((r) => r.accountType === 'asset')
    .sort((a, b) => a.accountCode.localeCompare(b.accountCode, 'en', { numeric: true }));
  for (const r of assetRows) {
    const val = d(r.netDebitOMR).minus(d(r.netCreditOMR));
    rows.push({
      section: 'الأصول',
      accountCode: r.accountCode,
      label: r.accountName,
      amountOMR: toOMR(val),
    });
  }
  rows.push({
    section: 'ملخص الأصول',
    accountCode: '—',
    label: 'إجمالي الأصول',
    amountOMR: balanceSheet.totalAssetsOMR,
  });

  const liabilityRows = trialBalance.rows
    .filter((r) => r.accountType === 'liability')
    .sort((a, b) => a.accountCode.localeCompare(b.accountCode, 'en', { numeric: true }));
  for (const r of liabilityRows) {
    const val = d(r.netCreditOMR).minus(d(r.netDebitOMR));
    rows.push({
      section: 'الالتزامات',
      accountCode: r.accountCode,
      label: r.accountName,
      amountOMR: toOMR(val),
    });
  }
  rows.push({
    section: 'ملخص الالتزامات',
    accountCode: '—',
    label: 'إجمالي الالتزامات',
    amountOMR: balanceSheet.totalLiabilitiesOMR,
  });

  const equityRows = trialBalance.rows
    .filter((r) => r.accountType === 'equity')
    .sort((a, b) => a.accountCode.localeCompare(b.accountCode, 'en', { numeric: true }));
  for (const r of equityRows) {
    const val = d(r.netCreditOMR).minus(d(r.netDebitOMR));
    rows.push({
      section: 'حقوق الملكية',
      accountCode: r.accountCode,
      label: r.accountName,
      amountOMR: toOMR(val),
    });
  }
  rows.push({
    section: 'حقوق الملكية',
    accountCode: '—',
    label: 'صافي ربح / (خسارة) الفترة',
    amountOMR: incomeStatement.netProfitOMR,
  });
  rows.push({
    section: 'ملخص حقوق الملكية',
    accountCode: '—',
    label: 'إجمالي حقوق الملكية والأرباح المرحلة',
    amountOMR: balanceSheet.equityAndRetainedOMR,
  });

  const totalLiabAndEq = toOMR(d(balanceSheet.totalLiabilitiesOMR).plus(d(balanceSheet.equityAndRetainedOMR)));
  const isBalanced = balanceSheet.totalAssetsOMR === totalLiabAndEq;

  return {
    type: 'accounting_balance_sheet',
    title: 'قائمة المركز المالي (الميزانية العمومية)',
    subtitle: 'تفصيل حسابات الأصول والالتزامات وحقوق الملكية والأرباح المرحلة مع فحص معادلة الميزانية',
    sheetName: 'المركز المالي',
    columns: [
      { key: 'section', label: 'التصنيف', type: 'text' },
      { key: 'accountCode', label: 'رمز الحساب', type: 'text', align: 'left' },
      { key: 'label', label: 'اسم الحساب / البند', type: 'text' },
      { key: 'amountOMR', label: 'الرصيد (⃄)', type: 'omr' },
    ],
    rows,
    totalsRow: {
      section: isBalanced ? 'متوازن' : 'فرق توازن',
      accountCode: '',
      label: 'إجمالي الالتزامات وحقوق الملكية',
      amountOMR: totalLiabAndEq,
    },
    summaryMetrics: [
      { label: 'إجمالي الأصول', value: `${balanceSheet.totalAssetsOMR} ⃄`, tone: 'emerald' },
      { label: 'إجمالي الالتزامات', value: `${balanceSheet.totalLiabilitiesOMR} ⃄` },
      { label: 'حقوق الملكية والأرباح المرحلة', value: `${balanceSheet.equityAndRetainedOMR} ⃄` },
      { label: 'التزامات + حقوق ملكية', value: `${totalLiabAndEq} ⃄`, tone: isBalanced ? 'emerald' : 'red' },
    ],
  };
}

export function buildFixedAssetsReport(params: {
  assets: FixedAsset[];
  branches: Branch[];
}): ReportDataset {
  const { assets, branches } = params;
  const sorted = assets
    .slice()
    .sort((a, b) => a.assetCode.localeCompare(b.assetCode, 'en', { numeric: true }));

  let totalCost = d(0);
  let totalSalvage = d(0);
  let totalMonthly = d(0);
  let totalAccumDep = d(0);
  let totalBookVal = d(0);
  let activeCount = 0;

  const rows = sorted.map((asset) => {
    const months = Math.max(1, asset.usefulLifeMonths || 1);
    const monthly = d(asset.costOMR).minus(d(asset.salvageValueOMR)).dividedBy(months);
    const bookVal = d(subOMR(asset.costOMR, asset.accumulatedDepOMR));

    totalCost = totalCost.plus(d(asset.costOMR));
    totalSalvage = totalSalvage.plus(d(asset.salvageValueOMR));
    if (asset.status === 'active') {
      activeCount += 1;
      totalMonthly = totalMonthly.plus(monthly);
    }
    totalAccumDep = totalAccumDep.plus(d(asset.accumulatedDepOMR));
    totalBookVal = totalBookVal.plus(bookVal);

    return {
      assetCode: asset.assetCode,
      name: asset.name,
      category: asset.category || '—',
      branch: getBranchName(branches, asset.branchId),
      acquisitionDate: asset.acquisitionDate,
      costOMR: toOMR(asset.costOMR),
      salvageValueOMR: toOMR(asset.salvageValueOMR),
      usefulLifeMonths: months,
      monthlyDepOMR: toOMR(monthly),
      accumulatedDepOMR: toOMR(asset.accumulatedDepOMR),
      bookValueOMR: toOMR(bookVal),
      status: asset.status === 'fully_depreciated' ? 'مكتمل الخصم' : 'نشط',
    };
  });

  return {
    type: 'fixed_assets',
    title: 'سجل الأصول',
    subtitle: 'بيان مبسط بجميع الأصول وسعر الشراء والقيمة المتبقية والقسط الشهري والمخصوم والقيمة الحالية',
    sheetName: 'الأصول',
    columns: [
      { key: 'assetCode', label: 'رمز الأصل', type: 'text', align: 'left' },
      { key: 'name', label: 'اسم الأصل', type: 'text' },
      { key: 'category', label: 'الفئة', type: 'text' },
      { key: 'branch', label: 'الفرع', type: 'text' },
      { key: 'acquisitionDate', label: 'تاريخ الإضافة', type: 'text', align: 'left' },
      { key: 'costOMR', label: 'سعر الشراء (⃄)', type: 'omr' },
      { key: 'salvageValueOMR', label: 'القيمة المتبقية (⃄)', type: 'omr' },
      { key: 'usefulLifeMonths', label: 'المدة (أشهر)', type: 'number', align: 'center' },
      { key: 'monthlyDepOMR', label: 'القسط الشهري (⃄)', type: 'omr' },
      { key: 'accumulatedDepOMR', label: 'المخصوم حتى الآن (⃄)', type: 'omr' },
      { key: 'bookValueOMR', label: 'القيمة الحالية (⃄)', type: 'omr' },
      { key: 'status', label: 'الحالة', type: 'text', align: 'center' },
    ],
    rows,
    totalsRow:
      rows.length > 0
        ? {
            assetCode: 'الإجمالي',
            name: `${rows.length} أصل (${activeCount} نشط)`,
            category: '',
            branch: '',
            acquisitionDate: '',
            costOMR: toOMR(totalCost),
            salvageValueOMR: toOMR(totalSalvage),
            usefulLifeMonths: '',
            monthlyDepOMR: toOMR(totalMonthly),
            accumulatedDepOMR: toOMR(totalAccumDep),
            bookValueOMR: toOMR(totalBookVal),
            status: '',
          }
        : undefined,
    summaryMetrics: [
      { label: 'عدد الأصول', value: `${rows.length} (${activeCount} نشط)` },
      { label: 'إجمالي سعر الشراء', value: `${toOMR(totalCost)} ⃄` },
      { label: 'القسط الشهري النشط', value: `${toOMR(totalMonthly)} ⃄` },
      { label: 'المخصوم حتى الآن', value: `${toOMR(totalAccumDep)} ⃄`, tone: 'red' },
      { label: 'القيمة الحالية', value: `${toOMR(totalBookVal)} ⃄`, tone: 'emerald' },
    ],
  };
}

export {
  buildCustomerPaymentsReport,
  buildCustomerTransactionsReport,
  buildProductsSoldToCustomerReport,
  buildSalesByBranchReport,
  buildSalesByCategoryReport,
  buildSalesByChannelReport,
  buildSalesByCustomerReport,
  buildSalesByEmployeeReport,
  buildSalesByInvoiceReport,
  buildSalesByPaymentMethodReport,
  buildSalesByPaymentStatusReport,
  buildSalesByPeriodChartData,
  buildSalesByPeriodReport,
  buildTransactionsByBranchReport,
  getInvoiceChannelLabel,
  getInvoicePaymentStatusLabel,
  type SalesPeriodChartPoint,
  type SalesTopProductChartPoint,
} from './salesReportsExtended.ts';

export {
  buildCostPriceChangesReport,
  buildPayablesToSuppliersReport,
  buildPurchaseInvoiceDetailsReport,
  buildPurchaseInvoicesSummaryReport,
  buildReceivablesFromSuppliersReport,
  buildStocktakeSummaryReport,
  buildSupplierTransactionsReport,
  buildSupplierTransactionsSummaryReport,
} from './warehouseReports.ts';

export {
  buildAccountStatementsReport,
  buildCashFlowIndirectReport,
  buildExpenseCategoriesRankedReport,
  buildWalletTransactionsReport,
} from './financeReports.ts';




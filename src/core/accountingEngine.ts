import { d, sumOMR, toOMR } from './decimal.ts';
import type { Account, Invoice, JournalEntry, JournalLine, Expense } from './types.ts';

export const DEFAULT_CHART_OF_ACCOUNTS: Account[] = [
  { id: 'acc-cash', code: '1010', name: 'الصندوق الرئيسي', nameEn: 'Cash Treasury', accountType: 'asset', subType: 'cash', normalBalance: 'debit', isSystem: true, createdAt: '2026-01-01T00:00:00.000Z' },
  { id: 'acc-bank', code: '1020', name: 'الحساب البنكي', nameEn: 'Bank Account', accountType: 'asset', subType: 'bank', normalBalance: 'debit', isSystem: true, createdAt: '2026-01-01T00:00:00.000Z' },
  { id: 'acc-ar', code: '1100', name: 'الذمم المدينة (العملاء)', nameEn: 'Accounts Receivable', accountType: 'asset', subType: 'ar', normalBalance: 'debit', isSystem: true, createdAt: '2026-01-01T00:00:00.000Z' },
  { id: 'acc-inv', code: '1200', name: 'المخزون السلعي (FIFO)', nameEn: 'Inventory Asset', accountType: 'asset', subType: 'inventory', normalBalance: 'debit', isSystem: true, createdAt: '2026-01-01T00:00:00.000Z' },
  { id: 'acc-vat-in', code: '1300', name: 'ضريبة القيمة المضافة للمدخلات', nameEn: 'VAT Input Recoverable', accountType: 'asset', subType: 'vat_input', normalBalance: 'debit', isSystem: true, createdAt: '2026-01-01T00:00:00.000Z' },
  { id: 'acc-fixed-asset', code: '1500', name: 'الأصول الثابتة والمعدات', nameEn: 'Fixed Assets', accountType: 'asset', subType: 'fixed_asset', normalBalance: 'debit', isSystem: true, createdAt: '2026-01-01T00:00:00.000Z' },
  { id: 'acc-accum-dep', code: '1590', name: 'مجمع الإهلاك المتراكم', nameEn: 'Accumulated Depreciation', accountType: 'asset', subType: 'accum_depreciation', normalBalance: 'credit', isSystem: true, createdAt: '2026-01-01T00:00:00.000Z' },
  { id: 'acc-ap', code: '2100', name: 'الذمم الدائنة (الموردون)', nameEn: 'Accounts Payable', accountType: 'liability', subType: 'ap', normalBalance: 'credit', isSystem: true, createdAt: '2026-01-01T00:00:00.000Z' },
  { id: 'acc-vat-out', code: '2200', name: 'ضريبة القيمة المضافة للمخرجات', nameEn: 'VAT Output Payable', accountType: 'liability', subType: 'vat_output', normalBalance: 'credit', isSystem: true, createdAt: '2026-01-01T00:00:00.000Z' },
  { id: 'acc-equity', code: '3100', name: 'رأس المال والأرباح المحتجزة', nameEn: 'Owner Equity', accountType: 'equity', subType: 'capital', normalBalance: 'credit', isSystem: true, createdAt: '2026-01-01T00:00:00.000Z' },
  { id: 'acc-sales', code: '4100', name: 'إيرادات المبيعات', nameEn: 'Sales Revenue', accountType: 'revenue', subType: 'sales', normalBalance: 'credit', isSystem: true, createdAt: '2026-01-01T00:00:00.000Z' },
  { id: 'acc-sales-ret', code: '4200', name: 'مردودات المبيعات', nameEn: 'Sales Returns', accountType: 'revenue', subType: 'sales_return', normalBalance: 'debit', isSystem: true, createdAt: '2026-01-01T00:00:00.000Z' },
  { id: 'acc-cogs', code: '5100', name: 'تكلفة البضاعة المباعة (FIFO)', nameEn: 'Cost of Goods Sold', accountType: 'expense', subType: 'cogs', normalBalance: 'debit', isSystem: true, createdAt: '2026-01-01T00:00:00.000Z' },
  { id: 'acc-opex', code: '5200', name: 'المصروفات التشغيلية والإدارية', nameEn: 'Operating Expenses', accountType: 'expense', subType: 'operating_expense', normalBalance: 'debit', isSystem: true, createdAt: '2026-01-01T00:00:00.000Z' },
  { id: 'acc-rent', code: '5210', name: 'مصروفات الإيجار والمرافق', nameEn: 'Rent & Utilities', accountType: 'expense', subType: 'operating_expense', normalBalance: 'debit', isSystem: true, createdAt: '2026-01-01T00:00:00.000Z' },
  { id: 'acc-dep-exp', code: '5220', name: 'مصروف الإهلاك الشهري', nameEn: 'Depreciation Expense', accountType: 'expense', subType: 'depreciation', normalBalance: 'debit', isSystem: true, createdAt: '2026-01-01T00:00:00.000Z' },
  { id: 'acc-variance', code: '5230', name: 'تسويات وفروقات الجرد والصندوق', nameEn: 'Inventory & Cash Variance', accountType: 'expense', subType: 'variance', normalBalance: 'debit', isSystem: true, createdAt: '2026-01-01T00:00:00.000Z' },
  { id: 'acc-loyalty-exp', code: '5240', name: 'مكافآت وخصومات العملاء', nameEn: 'Customer Loyalty Rewards', accountType: 'expense', subType: 'loyalty_reward', normalBalance: 'debit', isSystem: true, createdAt: '2026-01-01T00:00:00.000Z' },
  { id: 'acc-shipping-exp', code: '5250', name: 'مصاريف الشحن والتوصيل', nameEn: 'Shipping & Delivery Expense', accountType: 'expense', subType: 'shipping', normalBalance: 'debit', isSystem: true, createdAt: '2026-01-01T00:00:00.000Z' },
];

function findAcc(accounts: Account[], id: string): Account {
  const acc = accounts.find((a) => a.id === id);
  if (!acc) throw new Error(`Account ${id} not found in Chart of Accounts`);
  return acc;
}

/**
 * Strictly validates double-entry balance before allowing a journal entry to post.
 */
export function validateAndBuildJournalEntry(params: {
  id: string;
  entryNumber: string;
  branchId: string;
  entryDate: string;
  description: string;
  sourceType: JournalEntry['sourceType'];
  sourceDocId: string;
  lines: JournalLine[];
  createdBy: string;
  createdAt: string;
  reversedEntryId?: string;
  reversalReason?: string;
}): JournalEntry {
  if (params.lines.length < 2) {
    throw new Error('القيد المحاسبي يجب أن يحتوي على طرفين على الأقل (مدين ودائن)');
  }

  for (const line of params.lines) {
    if (d(line.debitOMR).lt(0) || d(line.creditOMR).lt(0)) {
      throw new Error('لا يُسمح بقيم سالبة في سطور القيد المحاسبي');
    }
    if (d(line.debitOMR).gt(0) && d(line.creditOMR).gt(0)) {
      throw new Error('لا يمكن أن يكون السطر مديناً ودائناً في آنٍ واحد');
    }
  }

  const totalDebitOMR = sumOMR(params.lines.map((l) => l.debitOMR));
  const totalCreditOMR = sumOMR(params.lines.map((l) => l.creditOMR));

  if (d(totalDebitOMR).lte(0)) {
    throw new Error('إجمالي القيد المحاسبي يجب أن يكون أكبر من صفر');
  }

  if (totalDebitOMR !== totalCreditOMR) {
    throw new Error(
      `ممنوع ترحيل قيد غير متوازن: إجمالي المدين (${totalDebitOMR} \u20C4) لا يساوي إجمالي الدائن (${totalCreditOMR} \u20C4)`,
    );
  }

  const seenLineIds = new Set<string>();
  const uniqueLines: JournalLine[] = params.lines.map((line, idx) => {
    const baseId = line.id || `${params.id}-l${idx + 1}`;
    let candidate = baseId;
    let suffix = 2;
    while (seenLineIds.has(candidate)) {
      candidate = `${baseId}-${suffix}`;
      suffix += 1;
    }
    seenLineIds.add(candidate);
    return candidate === line.id ? line : { ...line, id: candidate };
  });

  return {
    id: params.id,
    entryNumber: params.entryNumber,
    branchId: params.branchId,
    entryDate: params.entryDate,
    description: params.description,
    sourceType: params.sourceType,
    sourceDocId: params.sourceDocId,
    reversedEntryId: params.reversedEntryId,
    reversalReason: params.reversalReason,
    status: 'posted',
    totalDebitOMR,
    totalCreditOMR,
    lines: uniqueLines,
    createdBy: params.createdBy,
    createdAt: params.createdAt,
  };
}

export function buildJournalForInvoice(invoice: Invoice, accounts: Account[], entryId: string, entryNumber: string): JournalEntry {
  const cashAcc = findAcc(accounts, 'acc-cash');
  const bankAcc = findAcc(accounts, 'acc-bank');
  const arAcc = findAcc(accounts, 'acc-ar');
  const apAcc = findAcc(accounts, 'acc-ap');
  const invAcc = findAcc(accounts, 'acc-inv');
  const vatInAcc = findAcc(accounts, 'acc-vat-in');
  const vatOutAcc = findAcc(accounts, 'acc-vat-out');
  const salesAcc = findAcc(accounts, 'acc-sales');
  const salesRetAcc = findAcc(accounts, 'acc-sales-ret');
  const cogsAcc = findAcc(accounts, 'acc-cogs');

  const lines: JournalLine[] = [];
  const getSettlementLines = (totalAmount: string, isDebit: boolean, memoPrefix: string): JournalLine[] => {
    if (invoice.paymentMethod === 'split' && invoice.paymentBreakdown) {
      const result: JournalLine[] = [];
      const parts: { acc: Account; amt: string; label: string }[] = [
        { acc: cashAcc, amt: invoice.paymentBreakdown.cashOMR, label: 'نقدي' },
        { acc: bankAcc, amt: invoice.paymentBreakdown.bankOMR, label: 'بطاقة/بنك' },
        {
          acc: invoice.docType === 'sale' || invoice.docType === 'sale_return' ? arAcc : apAcc,
          amt: invoice.paymentBreakdown.creditOMR,
          label: 'آجل',
        },
      ];
      parts.forEach((p, idx) => {
        if (d(p.amt).gt(0)) {
          result.push({
            id: `${entryId}-settle-${idx + 1}`,
            accountId: p.acc.id,
            accountCode: p.acc.code,
            accountName: p.acc.name,
            debitOMR: isDebit ? p.amt : '0.000',
            creditOMR: isDebit ? '0.000' : p.amt,
            memo: `${memoPrefix} (${p.label}) ${invoice.invoiceNumber}`,
          });
        }
      });
      return result;
    }

    const settlementAcc =
      invoice.paymentMethod === 'cash'
        ? cashAcc
        : invoice.paymentMethod === 'bank'
        ? bankAcc
        : invoice.docType === 'sale' || invoice.docType === 'sale_return'
        ? arAcc
        : apAcc;

    return [
      {
        id: `${entryId}-settle`,
        accountId: settlementAcc.id,
        accountCode: settlementAcc.code,
        accountName: settlementAcc.name,
        debitOMR: isDebit ? totalAmount : '0.000',
        creditOMR: isDebit ? '0.000' : totalAmount,
        memo: `${memoPrefix} ${invoice.invoiceNumber}`,
      },
    ];
  };

  if (invoice.docType === 'sale') {
    const rewardDiscount = invoice.rewardDiscountOMR ?? '0.000';
    const giftCardDiscount = invoice.giftCardDiscountOMR ?? '0.000';
    if (d(invoice.totalOMR).gt(0) || (d(rewardDiscount).lte(0) && d(giftCardDiscount).lte(0))) {
      lines.push(...getSettlementLines(invoice.totalOMR, true, 'تحصيل فاتورة مبيعات'));
    }
    if (d(rewardDiscount).gt(0)) {
      const loyaltyAcc =
        accounts.find((a) => a.id === 'acc-loyalty-exp') ??
        accounts.find((a) => a.id === 'acc-sales-ret') ??
        findAcc(accounts, 'acc-opex');
      lines.push({
        id: `${entryId}-lreward`,
        accountId: loyaltyAcc.id,
        accountCode: loyaltyAcc.code,
        accountName: loyaltyAcc.name,
        debitOMR: rewardDiscount,
        creditOMR: '0.000',
        memo: `خصم مكافأة ولاء لمرة واحدة ${invoice.invoiceNumber}`,
      });
    }
    if (d(giftCardDiscount).gt(0)) {
      const giftCardAcc =
        accounts.find((a) => a.id === 'acc-gift-cards') ??
        accounts.find((a) => a.id === 'acc-sales-ret') ??
        findAcc(accounts, 'acc-opex');
      lines.push({
        id: `${entryId}-lgiftcard`,
        accountId: giftCardAcc.id,
        accountCode: giftCardAcc.code,
        accountName: giftCardAcc.name,
        debitOMR: giftCardDiscount,
        creditOMR: '0.000',
        memo: `خصم بطاقة إهداء ${invoice.appliedGiftCardCode ?? ''} ${invoice.invoiceNumber}`.trim(),
      });
    }
    lines.push({
      id: `${entryId}-l2`,
      accountId: salesAcc.id,
      accountCode: salesAcc.code,
      accountName: salesAcc.name,
      debitOMR: '0.000',
      creditOMR: invoice.subtotalOMR,
      memo: `إيراد مبيعات ${invoice.invoiceNumber}`,
    });
    if (d(invoice.vatAmountOMR).gt(0)) {
      lines.push({
        id: `${entryId}-l3`,
        accountId: vatOutAcc.id,
        accountCode: vatOutAcc.code,
        accountName: vatOutAcc.name,
        debitOMR: '0.000',
        creditOMR: invoice.vatAmountOMR,
        memo: `ضريبة القيمة المضافة للمخرجات ${invoice.invoiceNumber}`,
      });
    }
    if (d(invoice.cogsOMR).gt(0)) {
      lines.push({
        id: `${entryId}-l4`,
        accountId: cogsAcc.id,
        accountCode: cogsAcc.code,
        accountName: cogsAcc.name,
        debitOMR: invoice.cogsOMR,
        creditOMR: '0.000',
        memo: `تكلفة مبيعات FIFO ${invoice.invoiceNumber}`,
      });
      lines.push({
        id: `${entryId}-l5`,
        accountId: invAcc.id,
        accountCode: invAcc.code,
        accountName: invAcc.name,
        debitOMR: '0.000',
        creditOMR: invoice.cogsOMR,
        memo: `صرف مخزون FIFO ${invoice.invoiceNumber}`,
      });
    }
    const shippingFee = invoice.shippingFeeOMR ?? '0.000';
    if (d(shippingFee).gt(0)) {
      const shippingAcc =
        accounts.find((a) => a.id === 'acc-shipping-exp') ??
        findAcc(accounts, 'acc-opex');
      const shippingPayAcc = invoice.shippingPaymentMethod === 'bank' ? bankAcc : cashAcc;
      lines.push({
        id: `${entryId}-lship-dr`,
        accountId: shippingAcc.id,
        accountCode: shippingAcc.code,
        accountName: shippingAcc.name,
        debitOMR: shippingFee,
        creditOMR: '0.000',
        memo: `رسوم شحن مدفوعة من الشركة (لا تُحسب على العميل) ${invoice.invoiceNumber}`,
      });
      lines.push({
        id: `${entryId}-lship-cr`,
        accountId: shippingPayAcc.id,
        accountCode: shippingPayAcc.code,
        accountName: shippingPayAcc.name,
        debitOMR: '0.000',
        creditOMR: shippingFee,
        memo: `سداد رسوم شحن من الشركة (${invoice.shippingPaymentMethod === 'bank' ? 'بنك' : 'صندوق'}) ${invoice.invoiceNumber}`,
      });
    }
  } else if (invoice.docType === 'purchase') {
    lines.push({
      id: `${entryId}-l1`,
      accountId: invAcc.id,
      accountCode: invAcc.code,
      accountName: invAcc.name,
      debitOMR: invoice.subtotalOMR,
      creditOMR: '0.000',
      memo: `استلام مخزون FIFO ${invoice.invoiceNumber}`,
    });
    if (d(invoice.vatAmountOMR).gt(0)) {
      lines.push({
        id: `${entryId}-l2`,
        accountId: vatInAcc.id,
        accountCode: vatInAcc.code,
        accountName: vatInAcc.name,
        debitOMR: invoice.vatAmountOMR,
        creditOMR: '0.000',
        memo: `ضريبة مدخلات مشتريات ${invoice.invoiceNumber}`,
      });
    }
    lines.push(...getSettlementLines(invoice.totalOMR, false, 'سداد/ذمة مشتريات'));
  } else if (invoice.docType === 'sale_return') {
    lines.push({
      id: `${entryId}-l1`,
      accountId: salesRetAcc.id,
      accountCode: salesRetAcc.code,
      accountName: salesRetAcc.name,
      debitOMR: invoice.subtotalOMR,
      creditOMR: '0.000',
      memo: `مرتجع مبيعات ${invoice.invoiceNumber}`,
    });
    if (d(invoice.vatAmountOMR).gt(0)) {
      lines.push({
        id: `${entryId}-l2`,
        accountId: vatOutAcc.id,
        accountCode: vatOutAcc.code,
        accountName: vatOutAcc.name,
        debitOMR: invoice.vatAmountOMR,
        creditOMR: '0.000',
        memo: `عكس ضريبة مبيعات ${invoice.invoiceNumber}`,
      });
    }
    lines.push(...getSettlementLines(invoice.totalOMR, false, 'رد قيمة مرتجع مبيعات'));
    if (d(invoice.cogsOMR).gt(0)) {
      lines.push({
        id: `${entryId}-l4`,
        accountId: invAcc.id,
        accountCode: invAcc.code,
        accountName: invAcc.name,
        debitOMR: invoice.cogsOMR,
        creditOMR: '0.000',
        memo: `إرجاع مخزون بتكلفة FIFO الأصلية ${invoice.invoiceNumber}`,
      });
      lines.push({
        id: `${entryId}-l5`,
        accountId: cogsAcc.id,
        accountCode: cogsAcc.code,
        accountName: cogsAcc.name,
        debitOMR: '0.000',
        creditOMR: invoice.cogsOMR,
        memo: `تخفيض تكلفة المبيعات ${invoice.invoiceNumber}`,
      });
    }
  } else if (invoice.docType === 'purchase_return') {
    lines.push(...getSettlementLines(invoice.totalOMR, true, 'إشعار مدين مرتجع مشتريات'));
    lines.push({
      id: `${entryId}-l2`,
      accountId: invAcc.id,
      accountCode: invAcc.code,
      accountName: invAcc.name,
      debitOMR: '0.000',
      creditOMR: invoice.subtotalOMR,
      memo: `صرف مخزون مرتجع مشتريات ${invoice.invoiceNumber}`,
    });
    if (d(invoice.vatAmountOMR).gt(0)) {
      lines.push({
        id: `${entryId}-l3`,
        accountId: vatInAcc.id,
        accountCode: vatInAcc.code,
        accountName: vatInAcc.name,
        debitOMR: '0.000',
        creditOMR: invoice.vatAmountOMR,
        memo: `عكس ضريبة مدخلات ${invoice.invoiceNumber}`,
      });
    }
  }

  return validateAndBuildJournalEntry({
    id: entryId,
    entryNumber,
    branchId: invoice.branchId,
    entryDate: invoice.createdAt.slice(0, 10),
    description: `قيد آلي — ${invoice.invoiceNumber}`,
    sourceType: invoice.docType,
    sourceDocId: invoice.id,
    lines,
    createdBy: invoice.createdBy,
    createdAt: invoice.createdAt,
  });
}

export function buildJournalForExpense(params: {
  expense: Expense;
  treasuryAccountId: string;
  accounts: Account[];
  entryId: string;
  entryNumber: string;
}): JournalEntry {
  const expAcc = findAcc(params.accounts, params.expense.expenseAccountId);
  const vatInAcc = findAcc(params.accounts, 'acc-vat-in');
  const treasuryAcc = findAcc(params.accounts, params.treasuryAccountId);

  const lines: JournalLine[] = [
    {
      id: `${params.entryId}-l1`,
      accountId: expAcc.id,
      accountCode: expAcc.code,
      accountName: expAcc.name,
      debitOMR: params.expense.amountNetOMR,
      creditOMR: '0.000',
      memo: params.expense.description,
    },
  ];

  if (d(params.expense.vatAmountOMR).gt(0)) {
    lines.push({
      id: `${params.entryId}-l2`,
      accountId: vatInAcc.id,
      accountCode: vatInAcc.code,
      accountName: vatInAcc.name,
      debitOMR: params.expense.vatAmountOMR,
      creditOMR: '0.000',
      memo: `ضريبة مدخلات مصروف — ${params.expense.description}`,
    });
  }

  lines.push({
    id: `${params.entryId}-l3`,
    accountId: treasuryAcc.id,
    accountCode: treasuryAcc.code,
    accountName: treasuryAcc.name,
    debitOMR: '0.000',
    creditOMR: params.expense.totalOMR,
    memo: `صرف من ${treasuryAcc.name}`,
  });

  return validateAndBuildJournalEntry({
    id: params.entryId,
    entryNumber: params.entryNumber,
    branchId: params.expense.branchId,
    entryDate: params.expense.createdAt.slice(0, 10),
    description: `مصروف تشغيلي — ${params.expense.description}`,
    sourceType: 'expense',
    sourceDocId: params.expense.id,
    lines,
    createdBy: params.expense.createdBy,
    createdAt: params.expense.createdAt,
  });
}

/**
 * Reverses an existing posted journal entry by creating an exact mirror reversing entry.
 * Posted entries are NEVER deleted.
 */
export function buildReversalJournalEntry(params: {
  originalEntry: JournalEntry;
  reversalId: string;
  reversalNumber: string;
  reason: string;
  userId: string;
  timestamp: string;
}): { updatedOriginal: JournalEntry; reversalEntry: JournalEntry } {
  if (params.originalEntry.status === 'reversed') {
    throw new Error('هذا القيد تم عكسه مسبقاً');
  }
  if (!params.reason.trim()) {
    throw new Error('يجب توثيق سبب القيد العكسي');
  }

  const reversedLines: JournalLine[] = params.originalEntry.lines.map((l, idx) => ({
    id: `${params.reversalId}-rev-${idx + 1}`,
    accountId: l.accountId,
    accountCode: l.accountCode,
    accountName: l.accountName,
    debitOMR: l.creditOMR,
    creditOMR: l.debitOMR,
    memo: `عكس قيد ${params.originalEntry.entryNumber}: ${params.reason}`,
  }));

  const reversalEntry = validateAndBuildJournalEntry({
    id: params.reversalId,
    entryNumber: params.reversalNumber,
    branchId: params.originalEntry.branchId,
    entryDate: params.timestamp.slice(0, 10),
    description: `قيد عكسي للقيد ${params.originalEntry.entryNumber} — ${params.reason}`,
    sourceType: 'reversal',
    sourceDocId: params.originalEntry.id,
    reversedEntryId: params.originalEntry.id,
    reversalReason: params.reason,
    lines: reversedLines,
    createdBy: params.userId,
    createdAt: params.timestamp,
  });

  const updatedOriginal: JournalEntry = {
    ...params.originalEntry,
    status: 'reversed',
  };

  return { updatedOriginal, reversalEntry };
}

export interface TrialBalanceRow {
  accountId: string;
  accountCode: string;
  accountName: string;
  accountType: Account['accountType'];
  totalDebitOMR: string;
  totalCreditOMR: string;
  netDebitOMR: string;
  netCreditOMR: string;
}

export function computeTrialBalance(entries: JournalEntry[], accounts: Account[]): {
  rows: TrialBalanceRow[];
  totalDebitOMR: string;
  totalCreditOMR: string;
  isBalanced: boolean;
} {
  const debitSums = new Map<string, ReturnType<typeof d>>();
  const creditSums = new Map<string, ReturnType<typeof d>>();

  for (const acc of accounts) {
    debitSums.set(acc.id, d(0));
    creditSums.set(acc.id, d(0));
  }

  // Note: Both original posted/reversed entries AND their reversal entries are summed
  // so the complete audit trail mathematically cancels out reversed entries!
  for (const entry of entries) {
    for (const line of entry.lines) {
      debitSums.set(line.accountId, (debitSums.get(line.accountId) ?? d(0)).plus(d(line.debitOMR)));
      creditSums.set(line.accountId, (creditSums.get(line.accountId) ?? d(0)).plus(d(line.creditOMR)));
    }
  }

  const rows: TrialBalanceRow[] = [];
  for (const acc of accounts) {
    const td = debitSums.get(acc.id) ?? d(0);
    const tc = creditSums.get(acc.id) ?? d(0);
    if (td.isZero() && tc.isZero()) continue;

    const diff = td.minus(tc);
    rows.push({
      accountId: acc.id,
      accountCode: acc.code,
      accountName: acc.name,
      accountType: acc.accountType,
      totalDebitOMR: toOMR(td),
      totalCreditOMR: toOMR(tc),
      netDebitOMR: diff.gt(0) ? toOMR(diff) : '0.000',
      netCreditOMR: diff.lt(0) ? toOMR(diff.abs()) : '0.000',
    });
  }

  const totalDebitOMR = sumOMR(rows.map((r) => r.netDebitOMR));
  const totalCreditOMR = sumOMR(rows.map((r) => r.netCreditOMR));

  return {
    rows,
    totalDebitOMR,
    totalCreditOMR,
    isBalanced: totalDebitOMR === totalCreditOMR,
  };
}

export function computeFinancialStatements(entries: JournalEntry[], accounts: Account[]) {
  const tb = computeTrialBalance(entries, accounts);

  let revenue = d(0);
  let salesReturns = d(0);
  let cogs = d(0);
  let operatingExpenses = d(0);
  let totalAssets = d(0);
  let totalLiabilities = d(0);
  let totalEquity = d(0);

  for (const row of tb.rows) {
    const acc = accounts.find((a) => a.id === row.accountId);
    if (!acc) continue;
    const netCreditMinusDebit = d(row.netCreditOMR).minus(d(row.netDebitOMR));
    const netDebitMinusCredit = d(row.netDebitOMR).minus(d(row.netCreditOMR));

    if (acc.accountType === 'revenue') {
      if (acc.subType === 'sales_return') {
        salesReturns = salesReturns.plus(netDebitMinusCredit);
      } else {
        revenue = revenue.plus(netCreditMinusDebit);
      }
    } else if (acc.accountType === 'expense') {
      if (acc.subType === 'cogs') {
        cogs = cogs.plus(netDebitMinusCredit);
      } else {
        operatingExpenses = operatingExpenses.plus(netDebitMinusCredit);
      }
    } else if (acc.accountType === 'asset') {
      totalAssets = totalAssets.plus(netDebitMinusCredit);
    } else if (acc.accountType === 'liability') {
      totalLiabilities = totalLiabilities.plus(netCreditMinusDebit);
    } else if (acc.accountType === 'equity') {
      totalEquity = totalEquity.plus(netCreditMinusDebit);
    }
  }

  const netRevenue = revenue.minus(salesReturns);
  const grossProfit = netRevenue.minus(cogs);
  const netProfit = grossProfit.minus(operatingExpenses);

  return {
    trialBalance: tb,
    incomeStatement: {
      grossSalesOMR: toOMR(revenue),
      salesReturnsOMR: toOMR(salesReturns),
      netRevenueOMR: toOMR(netRevenue),
      cogsOMR: toOMR(cogs),
      grossProfitOMR: toOMR(grossProfit),
      operatingExpensesOMR: toOMR(operatingExpenses),
      netProfitOMR: toOMR(netProfit),
    },
    balanceSheet: {
      totalAssetsOMR: toOMR(totalAssets),
      totalLiabilitiesOMR: toOMR(totalLiabilities),
      equityAndRetainedOMR: toOMR(totalEquity.plus(netProfit)),
    },
  };
}

export function buildJournalForStocktake(params: {
  branchId: string;
  docId: string;
  productName: string;
  isGain: boolean;
  varianceCostOMR: string;
  accounts: Account[];
  entryId: string;
  entryNumber: string;
  userId: string;
  timestamp: string;
}): JournalEntry {
  const invAcc = findAcc(params.accounts, 'acc-inv');
  const varAcc = findAcc(params.accounts, 'acc-variance');

  const lines: JournalLine[] = params.isGain
    ? [
        {
          id: `${params.entryId}-l1`,
          accountId: invAcc.id,
          accountCode: invAcc.code,
          accountName: invAcc.name,
          debitOMR: params.varianceCostOMR,
          creditOMR: '0.000',
          memo: `زيادة جرد مخزني — ${params.productName}`,
        },
        {
          id: `${params.entryId}-l2`,
          accountId: varAcc.id,
          accountCode: varAcc.code,
          accountName: varAcc.name,
          debitOMR: '0.000',
          creditOMR: params.varianceCostOMR,
          memo: `فائض جرد مخزني — ${params.productName}`,
        },
      ]
    : [
        {
          id: `${params.entryId}-l1`,
          accountId: varAcc.id,
          accountCode: varAcc.code,
          accountName: varAcc.name,
          debitOMR: params.varianceCostOMR,
          creditOMR: '0.000',
          memo: `عجز جرد مخزني (FIFO) — ${params.productName}`,
        },
        {
          id: `${params.entryId}-l2`,
          accountId: invAcc.id,
          accountCode: invAcc.code,
          accountName: invAcc.name,
          debitOMR: '0.000',
          creditOMR: params.varianceCostOMR,
          memo: `تسوية مخزون (عجز) — ${params.productName}`,
        },
      ];

  return validateAndBuildJournalEntry({
    id: params.entryId,
    entryNumber: params.entryNumber,
    branchId: params.branchId,
    entryDate: params.timestamp.slice(0, 10),
    description: `تسوية جرد مخزني — ${params.productName}`,
    sourceType: 'stocktake',
    sourceDocId: params.docId,
    lines,
    createdBy: params.userId,
    createdAt: params.timestamp,
  });
}

export function buildJournalForPartySettlement(params: {
  branchId: string;
  docId: string;
  partyType: 'customer' | 'supplier';
  partyName: string;
  treasuryAccountId: string;
  amountOMR: string;
  accounts: Account[];
  entryId: string;
  entryNumber: string;
  userId: string;
  timestamp: string;
}): JournalEntry {
  const treasuryAcc = findAcc(params.accounts, params.treasuryAccountId);
  const partyAcc = findAcc(params.accounts, params.partyType === 'customer' ? 'acc-ar' : 'acc-ap');

  const lines: JournalLine[] =
    params.partyType === 'customer'
      ? [
          {
            id: `${params.entryId}-l1`,
            accountId: treasuryAcc.id,
            accountCode: treasuryAcc.code,
            accountName: treasuryAcc.name,
            debitOMR: params.amountOMR,
            creditOMR: '0.000',
            memo: `تحصيل ذمم عميل: ${params.partyName}`,
          },
          {
            id: `${params.entryId}-l2`,
            accountId: partyAcc.id,
            accountCode: partyAcc.code,
            accountName: partyAcc.name,
            debitOMR: '0.000',
            creditOMR: params.amountOMR,
            memo: `سداد ذمم عميل: ${params.partyName}`,
          },
        ]
      : [
          {
            id: `${params.entryId}-l1`,
            accountId: partyAcc.id,
            accountCode: partyAcc.code,
            accountName: partyAcc.name,
            debitOMR: params.amountOMR,
            creditOMR: '0.000',
            memo: `سداد مستحقات مورد: ${params.partyName}`,
          },
          {
            id: `${params.entryId}-l2`,
            accountId: treasuryAcc.id,
            accountCode: treasuryAcc.code,
            accountName: treasuryAcc.name,
            debitOMR: '0.000',
            creditOMR: params.amountOMR,
            memo: `صرف سداد مورد: ${params.partyName}`,
          },
        ];

  return validateAndBuildJournalEntry({
    id: params.entryId,
    entryNumber: params.entryNumber,
    branchId: params.branchId,
    entryDate: params.timestamp.slice(0, 10),
    description: `${params.partyType === 'customer' ? 'سند قبض عميل' : 'سند صرف مورد'} — ${params.partyName}`,
    sourceType: 'payment',
    sourceDocId: params.docId,
    lines,
    createdBy: params.userId,
    createdAt: params.timestamp,
  });
}

export function buildJournalForDepreciation(params: {
  branchId: string;
  assetId: string;
  assetName: string;
  amountOMR: string;
  accounts: Account[];
  entryId: string;
  entryNumber: string;
  userId: string;
  timestamp: string;
}): JournalEntry {
  const depExpAcc = findAcc(params.accounts, 'acc-dep-exp');
  const accumDepAcc = findAcc(params.accounts, 'acc-accum-dep');

  return validateAndBuildJournalEntry({
    id: params.entryId,
    entryNumber: params.entryNumber,
    branchId: params.branchId,
    entryDate: params.timestamp.slice(0, 10),
    description: `إهلاك شهري لأصل ثابت — ${params.assetName}`,
    sourceType: 'depreciation',
    sourceDocId: params.assetId,
    lines: [
      {
        id: `${params.entryId}-l1`,
        accountId: depExpAcc.id,
        accountCode: depExpAcc.code,
        accountName: depExpAcc.name,
        debitOMR: params.amountOMR,
        creditOMR: '0.000',
        memo: `مصروف إهلاك — ${params.assetName}`,
      },
      {
        id: `${params.entryId}-l2`,
        accountId: accumDepAcc.id,
        accountCode: accumDepAcc.code,
        accountName: accumDepAcc.name,
        debitOMR: '0.000',
        creditOMR: params.amountOMR,
        memo: `مجمع إهلاك — ${params.assetName}`,
      },
    ],
    createdBy: params.userId,
    createdAt: params.timestamp,
  });
}

export function buildJournalForShiftVariance(params: {
  branchId: string;
  shiftId: string;
  registerName: string;
  isSurplus: boolean;
  varianceAbsOMR: string;
  accounts: Account[];
  entryId: string;
  entryNumber: string;
  userId: string;
  timestamp: string;
}): JournalEntry {
  const cashAcc = findAcc(params.accounts, 'acc-cash');
  const varAcc = findAcc(params.accounts, 'acc-variance');

  const lines: JournalLine[] = params.isSurplus
    ? [
        {
          id: `${params.entryId}-l1`,
          accountId: cashAcc.id,
          accountCode: cashAcc.code,
          accountName: cashAcc.name,
          debitOMR: params.varianceAbsOMR,
          creditOMR: '0.000',
          memo: `فائض صندوق وردية ${params.registerName}`,
        },
        {
          id: `${params.entryId}-l2`,
          accountId: varAcc.id,
          accountCode: varAcc.code,
          accountName: varAcc.name,
          debitOMR: '0.000',
          creditOMR: params.varianceAbsOMR,
          memo: `تسوية فائض وردية ${params.registerName}`,
        },
      ]
    : [
        {
          id: `${params.entryId}-l1`,
          accountId: varAcc.id,
          accountCode: varAcc.code,
          accountName: varAcc.name,
          debitOMR: params.varianceAbsOMR,
          creditOMR: '0.000',
          memo: `عجز صندوق وردية ${params.registerName}`,
        },
        {
          id: `${params.entryId}-l2`,
          accountId: cashAcc.id,
          accountCode: cashAcc.code,
          accountName: cashAcc.name,
          debitOMR: '0.000',
          creditOMR: params.varianceAbsOMR,
          memo: `تسوية عجز صندوق ${params.registerName}`,
        },
      ];

  return validateAndBuildJournalEntry({
    id: params.entryId,
    entryNumber: params.entryNumber,
    branchId: params.branchId,
    entryDate: params.timestamp.slice(0, 10),
    description: `إغلاق وردية كاشير (${params.registerName}) — فرق نقدي`,
    sourceType: 'shift_variance',
    sourceDocId: params.shiftId,
    lines,
    createdBy: params.userId,
    createdAt: params.timestamp,
  });
}

export function buildJournalForStockReceipt(params: {
  branchId: string;
  voucherId: string;
  voucherNumber: string;
  totalQty: string;
  totalCostOMR: string;
  accounts: Account[];
  entryId: string;
  entryNumber: string;
  userId: string;
  timestamp: string;
}): JournalEntry {
  const invAcc = findAcc(params.accounts, 'acc-inv');
  const eqAcc = findAcc(params.accounts, 'acc-equity');

  return validateAndBuildJournalEntry({
    id: params.entryId,
    entryNumber: params.entryNumber,
    branchId: params.branchId,
    entryDate: params.timestamp.slice(0, 10),
    description: `سند إضافة مخزون بالباركود رقم ${params.voucherNumber} (كمية ${params.totalQty})`,
    sourceType: 'stock_receipt',
    sourceDocId: params.voucherId,
    lines: [
      {
        id: `${params.entryId}-l1`,
        accountId: invAcc.id,
        accountCode: invAcc.code,
        accountName: invAcc.name,
        debitOMR: params.totalCostOMR,
        creditOMR: '0.000',
        memo: `إضافة مخزون بسند ${params.voucherNumber}`,
      },
      {
        id: `${params.entryId}-l2`,
        accountId: eqAcc.id,
        accountCode: eqAcc.code,
        accountName: eqAcc.name,
        debitOMR: '0.000',
        creditOMR: params.totalCostOMR,
        memo: `رصيد توريد مخزون ${params.voucherNumber}`,
      },
    ],
    createdBy: params.userId,
    createdAt: params.timestamp,
  });
}


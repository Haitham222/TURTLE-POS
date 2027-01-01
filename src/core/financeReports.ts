import { computeFinancialStatements } from './accountingEngine.ts';
import { d, toOMR } from './decimal.ts';
import type { ReportDataset, ReportFilterOptions } from './reportsEngine.ts';
import type { Account, Branch, Expense, JournalEntry } from './types.ts';

const ACCOUNT_TYPE_LABELS: Record<Account['accountType'], string> = {
  asset: 'أصول',
  liability: 'خصوم',
  equity: 'حقوق ملكية',
  revenue: 'إيرادات',
  expense: 'مصروفات',
};

const SOURCE_TYPE_LABELS: Record<JournalEntry['sourceType'], string> = {
  sale: 'فاتورة مبيعات',
  purchase: 'فاتورة مشتريات',
  sale_return: 'مرتجع مبيعات',
  purchase_return: 'مرتجع مشتريات',
  expense: 'مصروف تشغيلي',
  payment: 'سند قبض / صرف',
  transfer: 'تحويل بين الفروع',
  stocktake: 'تسوية جرد',
  stock_receipt: 'توريد مخزون',
  depreciation: 'قسط شهري للأصول',
  shift_variance: 'فرق صندوق نقطة بيع',
  reversal: 'قيد عكسي',
  manual: 'قيد يدوي',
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

function isCashOrBankAccount(acc: Account): boolean {
  return acc.subType === 'cash' || acc.subType === 'bank' || acc.code === '1010' || acc.code === '1020';
}

function filterPostedEntries(
  entries: JournalEntry[],
  filters: ReportFilterOptions,
): { periodEntries: JournalEntry[]; priorEntries: JournalEntry[] } {
  const periodEntries: JournalEntry[] = [];
  const priorEntries: JournalEntry[] = [];

  for (const je of entries) {
    if (je.status !== 'posted') continue;
    if (filters.branchId !== 'all' && je.branchId !== filters.branchId) continue;
    const day = (je.entryDate || je.createdAt).slice(0, 10);
    if (filters.dateFrom && day < filters.dateFrom) {
      priorEntries.push(je);
      continue;
    }
    if (filters.dateTo && day > filters.dateTo) continue;
    periodEntries.push(je);
  }

  return { periodEntries, priorEntries };
}

function netDebitMinusCredit(entries: JournalEntry[], predicate: (acc: Account) => boolean, accounts: Account[]): ReturnType<typeof d> {
  const matchingIds = new Set(accounts.filter(predicate).map((a) => a.id));
  let total = d(0);
  for (const je of entries) {
    for (const line of je.lines) {
      if (!matchingIds.has(line.accountId)) continue;
      total = total.plus(d(line.debitOMR)).minus(d(line.creditOMR));
    }
  }
  return total;
}

// 1. قائمة التدفقات النقدية (الطريقة غير المباشرة)
export function buildCashFlowIndirectReport(params: {
  entries: JournalEntry[];
  accounts: Account[];
  filters: ReportFilterOptions;
}): ReportDataset {
  const { entries, accounts, filters } = params;
  const { periodEntries, priorEntries } = filterPostedEntries(entries, filters);

  const openingCash = netDebitMinusCredit(priorEntries, isCashOrBankAccount, accounts);
  const actualCashChange = netDebitMinusCredit(periodEntries, isCashOrBankAccount, accounts);
  const closingCash = openingCash.plus(actualCashChange);

  const { incomeStatement } = computeFinancialStatements(periodEntries, accounts);
  const netProfit = d(incomeStatement.netProfitOMR);

  // Non-cash adjustments (Depreciation expense + other accum dep changes)
  const depreciationAdj = netDebitMinusCredit(
    periodEntries,
    (a) => a.subType === 'depreciation' || a.code === '5220',
    accounts,
  );

  // Working capital changes (asset increase = cash outflow; liability increase = cash inflow)
  const deltaAR = netDebitMinusCredit(periodEntries, (a) => a.subType === 'ar' || a.code === '1100', accounts).negated();
  const deltaInv = netDebitMinusCredit(periodEntries, (a) => a.subType === 'inventory' || a.code === '1200', accounts).negated();
  const deltaVatIn = netDebitMinusCredit(periodEntries, (a) => a.subType === 'vat_input' || a.code === '1300', accounts).negated();
  const deltaAP = netDebitMinusCredit(periodEntries, (a) => a.subType === 'ap' || a.code === '2100', accounts).negated(); // liability: credit-debit = -(debit-credit)
  const deltaVatOut = netDebitMinusCredit(periodEntries, (a) => a.subType === 'vat_output' || a.code === '2200', accounts).negated();

  // Investing activities: Fixed assets (1500)
  const investingFixedAssets = netDebitMinusCredit(
    periodEntries,
    (a) => a.subType === 'fixed_asset' || a.code === '1500',
    accounts,
  ).negated();

  // Financing activities: Equity / Capital (3100 / equity accounts)
  const financingEquity = netDebitMinusCredit(
    periodEntries,
    (a) => a.accountType === 'equity' || a.code === '3100',
    accounts,
  ).negated();

  const operatingSubtotalRaw = netProfit
    .plus(depreciationAdj)
    .plus(deltaAR)
    .plus(deltaInv)
    .plus(deltaVatIn)
    .plus(deltaAP)
    .plus(deltaVatOut);

  // Any remaining custom asset/liability accounts so reconciliation matches actual cash delta to 0.001 OMR
  const computedDelta = operatingSubtotalRaw.plus(investingFixedAssets).plus(financingEquity);
  const otherOperatingAdj = actualCashChange.minus(computedDelta);
  const operatingTotal = operatingSubtotalRaw.plus(otherOperatingAdj);

  const rows: Array<Record<string, string | number>> = [
    { section: 'الأنشطة التشغيلية', item: 'صافي الربح / (الخسارة) للفترة', amountOMR: toOMR(netProfit) },
    { section: 'الأنشطة التشغيلية', item: 'تسويات غير نقدية: أقساط الأصول الشهرية', amountOMR: toOMR(depreciationAdj) },
    { section: 'الأنشطة التشغيلية', item: 'التغير في الذمم المدينة (العملاء)', amountOMR: toOMR(deltaAR) },
    { section: 'الأنشطة التشغيلية', item: 'التغير في المخزون السلعي', amountOMR: toOMR(deltaInv) },
    { section: 'الأنشطة التشغيلية', item: 'التغير في ضريبة المدخلات', amountOMR: toOMR(deltaVatIn) },
    { section: 'الأنشطة التشغيلية', item: 'التغير في الذمم الدائنة (الموردون)', amountOMR: toOMR(deltaAP) },
    { section: 'الأنشطة التشغيلية', item: 'التغير في ضريبة المخرجات', amountOMR: toOMR(deltaVatOut) },
  ];

  if (!otherOperatingAdj.eq(0)) {
    rows.push({
      section: 'الأنشطة التشغيلية',
      item: 'تغيرات حسابات تشغيلية أخرى',
      amountOMR: toOMR(otherOperatingAdj),
    });
  }

  rows.push(
    { section: 'ملخص التشغيل', item: 'صافي التدفق النقدي من الأنشطة التشغيلية', amountOMR: toOMR(operatingTotal) },
    { section: 'الأنشطة الاستثمارية', item: 'التغير في الأصول الثابتة والمعدات', amountOMR: toOMR(investingFixedAssets) },
    { section: 'ملخص الاستثمار', item: 'صافي التدفق النقدي من الأنشطة الاستثمارية', amountOMR: toOMR(investingFixedAssets) },
    { section: 'الأنشطة التمويلية', item: 'التغير في رأس المال وحقوق الملكية', amountOMR: toOMR(financingEquity) },
    { section: 'ملخص التمويل', item: 'صافي التدفق النقدي من الأنشطة التمويلية', amountOMR: toOMR(financingEquity) },
    { section: 'ملخص النقد', item: 'صافي التغير في النقد ومعادلاته', amountOMR: toOMR(actualCashChange) },
    { section: 'ملخص النقد', item: 'رصيد النقد والبنك أول الفترة', amountOMR: toOMR(openingCash) },
    { section: 'ملخص النقد', item: 'رصيد النقد والبنك آخر الفترة', amountOMR: toOMR(closingCash) },
  );

  return {
    type: 'cash_flow_indirect',
    title: 'قائمة التدفقات النقدية (الطريقة غير المباشرة)',
    subtitle: 'حركة النقد ومعادلات النقد عبر الأنشطة التشغيلية والاستثمارية والتمويلية متطابقة مع أرصدة الصندوق والبنك',
    sheetName: 'التدفقات النقدية غير المباشرة',
    columns: [
      { key: 'section', label: 'القسم', type: 'text' },
      { key: 'item', label: 'البند', type: 'text' },
      { key: 'amountOMR', label: 'المبلغ (⃄)', type: 'omr' },
    ],
    rows,
    summaryMetrics: [
      { label: 'التدفق التشغيلي', value: `${toOMR(operatingTotal)} ⃄`, tone: operatingTotal.lt(0) ? 'red' : 'emerald' },
      { label: 'التدفق الاستثماري', value: `${toOMR(investingFixedAssets)} ⃄` },
      { label: 'التدفق التمويلي', value: `${toOMR(financingEquity)} ⃄` },
      { label: 'رصيد النقد آخر الفترة', value: `${toOMR(closingCash)} ⃄`, tone: closingCash.lt(0) ? 'red' : 'emerald' },
    ],
  };
}

// 2. كشوف الحسابات
export function buildAccountStatementsReport(params: {
  entries: JournalEntry[];
  accounts: Account[];
  branches: Branch[];
  filters: ReportFilterOptions;
  selectedAccountId?: string | 'all';
}): ReportDataset {
  const { entries, accounts, branches, filters, selectedAccountId = 'all' } = params;
  const { periodEntries, priorEntries } = filterPostedEntries(entries, filters);
  const q = (filters.searchQuery ?? '').trim().toLowerCase();

  // Single account detailed statement
  if (selectedAccountId !== 'all') {
    const acc = accounts.find((a) => a.id === selectedAccountId);
    if (acc) {
      const opening = netDebitMinusCredit(priorEntries, (a) => a.id === acc.id, accounts);
      const signedOpening = acc.normalBalance === 'credit' ? opening.negated() : opening;
      let running = signedOpening;
      let totDr = d(0);
      let totCr = d(0);

      const rows: Array<Record<string, string | number>> = [];
      if (filters.dateFrom && !opening.eq(0)) {
        rows.push({
          date: filters.dateFrom,
          entryNumber: '—',
          branch: '—',
          sourceType: 'رصيد افتتاحي',
          description: `رصيد مرحّل ما قبل ${filters.dateFrom}`,
          debitOMR: opening.gt(0) ? toOMR(opening) : '0.000',
          creditOMR: opening.lt(0) ? toOMR(opening.negated()) : '0.000',
          balanceOMR: toOMR(running),
          position: running.gt(0) ? (acc.normalBalance === 'credit' ? 'دائن' : 'مدين') : running.lt(0) ? (acc.normalBalance === 'credit' ? 'مدين' : 'دائن') : 'صفري',
        });
      }

      const sorted = periodEntries
        .slice()
        .sort((a, b) => (a.entryDate || a.createdAt).localeCompare(b.entryDate || b.createdAt));

      for (const je of sorted) {
        const branchName = getBranchName(branches, je.branchId);
        for (const line of je.lines) {
          if (line.accountId !== acc.id) continue;
          const dr = d(line.debitOMR);
          const cr = d(line.creditOMR);
          totDr = totDr.plus(dr);
          totCr = totCr.plus(cr);
          running = acc.normalBalance === 'credit' ? running.plus(cr).minus(dr) : running.plus(dr).minus(cr);
          const position =
            running.eq(0)
              ? 'صفري'
              : acc.normalBalance === 'credit'
              ? running.gt(0)
                ? 'دائن'
                : 'مدين'
              : running.gt(0)
              ? 'مدين'
              : 'دائن';

          rows.push({
            date: (je.entryDate || je.createdAt).slice(0, 10),
            entryNumber: je.entryNumber,
            branch: branchName,
            sourceType: SOURCE_TYPE_LABELS[je.sourceType] ?? je.sourceType,
            description: line.memo || je.description,
            debitOMR: toOMR(dr),
            creditOMR: toOMR(cr),
            balanceOMR: toOMR(running),
            position,
          });
        }
      }

      return {
        type: 'account_statements',
        title: `كشف حساب: ${acc.code} — ${acc.name}`,
        subtitle: `وضع الحساب (${acc.normalBalance === 'credit' ? 'طبيعته دائن' : 'طبيعته مدين'}) مع الرصيد الافتتاحي والحركات والرصيد الختامي`,
        sheetName: 'كشوف الحسابات',
        columns: [
          { key: 'date', label: 'التاريخ', type: 'text', align: 'left' },
          { key: 'entryNumber', label: 'رقم القيد', type: 'text' },
          { key: 'branch', label: 'الفرع', type: 'text' },
          { key: 'sourceType', label: 'نوع الحركة', type: 'text' },
          { key: 'description', label: 'البيان', type: 'text' },
          { key: 'debitOMR', label: 'مدين (⃄)', type: 'omr' },
          { key: 'creditOMR', label: 'دائن (⃄)', type: 'omr' },
          { key: 'balanceOMR', label: 'الرصيد (⃄)', type: 'omr' },
          { key: 'position', label: 'الوضع', type: 'text', align: 'center' },
        ],
        rows,
        totalsRow:
          rows.length > 0
            ? {
                date: 'الإجمالي',
                entryNumber: `${rows.length} حركة`,
                branch: '',
                sourceType: '',
                description: '',
                debitOMR: toOMR(totDr),
                creditOMR: toOMR(totCr),
                balanceOMR: toOMR(running),
                position: running.eq(0) ? 'صفري' : acc.normalBalance === 'credit' ? (running.gt(0) ? 'دائن' : 'مدين') : (running.gt(0) ? 'مدين' : 'دائن'),
              }
            : undefined,
        summaryMetrics: [
          { label: 'رصيد أول الفترة', value: `${toOMR(signedOpening)} ⃄` },
          { label: 'حركات مدين', value: `${toOMR(totDr)} ⃄` },
          { label: 'حركات دائن', value: `${toOMR(totCr)} ⃄` },
          { label: 'الرصيد النهائي', value: `${toOMR(running)} ⃄`, tone: running.lt(0) ? 'red' : 'emerald' },
        ],
      };
    }
  }

  // Summary view across all accounts
  let grandOpeningDr = d(0);
  let grandPeriodDr = d(0);
  let grandPeriodCr = d(0);
  let debitAccountsCount = 0;
  let creditAccountsCount = 0;

  const sortedAccounts = accounts
    .slice()
    .sort((a, b) => a.code.localeCompare(b.code, 'en', { numeric: true }));

  const rows: Array<Record<string, string | number>> = [];

  for (const acc of sortedAccounts) {
    if (q && !`${acc.code} ${acc.name} ${acc.nameEn ?? ''}`.toLowerCase().includes(q)) continue;

    const priorNet = netDebitMinusCredit(priorEntries, (a) => a.id === acc.id, accounts);
    let periodDr = d(0);
    let periodCr = d(0);
    for (const je of periodEntries) {
      for (const line of je.lines) {
        if (line.accountId !== acc.id) continue;
        periodDr = periodDr.plus(d(line.debitOMR));
        periodCr = periodCr.plus(d(line.creditOMR));
      }
    }

    const closingNet = priorNet.plus(periodDr).minus(periodCr); // positive = debit, negative = credit
    if (priorNet.eq(0) && periodDr.eq(0) && periodCr.eq(0)) continue;

    let position = 'صفري';
    if (closingNet.gt(0)) {
      position = 'مدين';
      debitAccountsCount += 1;
    } else if (closingNet.lt(0)) {
      position = 'دائن';
      creditAccountsCount += 1;
    }

    grandOpeningDr = grandOpeningDr.plus(priorNet);
    grandPeriodDr = grandPeriodDr.plus(periodDr);
    grandPeriodCr = grandPeriodCr.plus(periodCr);

    rows.push({
      accountCode: acc.code,
      accountName: acc.name,
      accountType: ACCOUNT_TYPE_LABELS[acc.accountType] ?? acc.accountType,
      openingBalanceOMR: toOMR(priorNet.abs()),
      openingSide: priorNet.gt(0) ? 'مدين' : priorNet.lt(0) ? 'دائن' : '—',
      periodDebitOMR: toOMR(periodDr),
      periodCreditOMR: toOMR(periodCr),
      closingBalanceOMR: toOMR(closingNet.abs()),
      position,
    });
  }

  return {
    type: 'account_statements',
    title: 'كشوف الحسابات',
    subtitle: 'بيان يوضح وضع كل حساب (مدين أو دائن) مع الرصيد الافتتاحي وحركات الفترة والرصيد الختامي — اختر حساباً لعرض كشفه التفصيلي',
    sheetName: 'كشوف الحسابات',
    columns: [
      { key: 'accountCode', label: 'رمز الحساب', type: 'text', align: 'left' },
      { key: 'accountName', label: 'اسم الحساب', type: 'text' },
      { key: 'accountType', label: 'التصنيف', type: 'text', align: 'center' },
      { key: 'openingBalanceOMR', label: 'رصيد أول الفترة (⃄)', type: 'omr' },
      { key: 'openingSide', label: 'طبيعته', type: 'text', align: 'center' },
      { key: 'periodDebitOMR', label: 'مدين الفترة (⃄)', type: 'omr' },
      { key: 'periodCreditOMR', label: 'دائن الفترة (⃄)', type: 'omr' },
      { key: 'closingBalanceOMR', label: 'الرصيد الختامي (⃄)', type: 'omr' },
      { key: 'position', label: 'وضع الحساب', type: 'text', align: 'center' },
    ],
    rows,
    totalsRow:
      rows.length > 0
        ? {
            accountCode: 'الإجمالي',
            accountName: `${rows.length} حساب متحرك`,
            accountType: '',
            openingBalanceOMR: '',
            openingSide: '',
            periodDebitOMR: toOMR(grandPeriodDr),
            periodCreditOMR: toOMR(grandPeriodCr),
            closingBalanceOMR: '',
            position: `${debitAccountsCount} مدين / ${creditAccountsCount} دائن`,
          }
        : undefined,
    summaryMetrics: [
      { label: 'الحسابات المتحركة', value: String(rows.length) },
      { label: 'إجمالي مدين الفترة', value: `${toOMR(grandPeriodDr)} ⃄` },
      { label: 'إجمالي دائن الفترة', value: `${toOMR(grandPeriodCr)} ⃄` },
      { label: 'حسابات مدينة / دائنة', value: `${debitAccountsCount} / ${creditAccountsCount}` },
    ],
  };
}

// 3. معاملات المحفظة (النقد والبنك ومعادلات النقد)
export function buildWalletTransactionsReport(params: {
  entries: JournalEntry[];
  accounts: Account[];
  branches: Branch[];
  filters: ReportFilterOptions;
  selectedAccountId?: string | 'all';
}): ReportDataset {
  const { entries, accounts, branches, filters, selectedAccountId = 'all' } = params;
  const { periodEntries, priorEntries } = filterPostedEntries(entries, filters);
  const q = (filters.searchQuery ?? '').trim().toLowerCase();

  const cashBankPredicate = (a: Account) =>
    isCashOrBankAccount(a) && (selectedAccountId === 'all' || a.id === selectedAccountId);
  const cashBankIds = new Set(accounts.filter(cashBankPredicate).map((a) => a.id));

  const openingBalance = netDebitMinusCredit(priorEntries, cashBankPredicate, accounts);
  let running = openingBalance;
  let totalIn = d(0);
  let totalOut = d(0);

  const sorted = periodEntries
    .slice()
    .sort(
      (a, b) =>
        (a.entryDate || a.createdAt).localeCompare(b.entryDate || b.createdAt) ||
        a.createdAt.localeCompare(b.createdAt),
    );

  const rows: Array<Record<string, string | number>> = [];

  for (const je of sorted) {
    const branchName = getBranchName(branches, je.branchId);
    for (const line of je.lines) {
      if (!cashBankIds.has(line.accountId)) continue;
      const desc = line.memo || je.description;
      const hay = `${je.entryNumber} ${line.accountName} ${line.accountCode} ${desc} ${branchName}`.toLowerCase();
      if (q && !hay.includes(q)) continue;

      const inflow = d(line.debitOMR);
      const outflow = d(line.creditOMR);
      const netChange = inflow.minus(outflow);
      totalIn = totalIn.plus(inflow);
      totalOut = totalOut.plus(outflow);
      running = running.plus(netChange);

      rows.push({
        date: (je.entryDate || je.createdAt).slice(0, 10),
        entryNumber: je.entryNumber,
        branch: branchName,
        accountCode: line.accountCode,
        accountName: line.accountName,
        sourceType: SOURCE_TYPE_LABELS[je.sourceType] ?? je.sourceType,
        description: desc,
        inflowOMR: toOMR(inflow),
        outflowOMR: toOMR(outflow),
        netChangeOMR: toOMR(netChange),
        runningBalanceOMR: toOMR(running),
      });
    }
  }

  return {
    type: 'wallet_transactions',
    title: 'معاملات المحفظة',
    subtitle: 'سجل تفصيلي للتغيرات التاريخية في النقد ومعادلات النقد (الصناديق والحسابات البنكية) مع الرصيد الجاري',
    sheetName: 'معاملات المحفظة',
    columns: [
      { key: 'date', label: 'التاريخ', type: 'text', align: 'left' },
      { key: 'entryNumber', label: 'رقم القيد', type: 'text' },
      { key: 'branch', label: 'الفرع', type: 'text' },
      { key: 'accountCode', label: 'الرمز', type: 'text', align: 'left' },
      { key: 'accountName', label: 'المحفظة / الحساب', type: 'text' },
      { key: 'sourceType', label: 'العملية', type: 'text' },
      { key: 'description', label: 'البيان', type: 'text' },
      { key: 'inflowOMR', label: 'وارد (⃄)', type: 'omr' },
      { key: 'outflowOMR', label: 'منصرف (⃄)', type: 'omr' },
      { key: 'netChangeOMR', label: 'صافي الحركة (⃄)', type: 'omr' },
      { key: 'runningBalanceOMR', label: 'الرصيد الجاري (⃄)', type: 'omr' },
    ],
    rows,
    totalsRow:
      rows.length > 0
        ? {
            date: 'الإجمالي',
            entryNumber: `${rows.length} حركة`,
            branch: '',
            accountCode: '',
            accountName: `أول الفترة: ${toOMR(openingBalance)}`,
            sourceType: '',
            description: '',
            inflowOMR: toOMR(totalIn),
            outflowOMR: toOMR(totalOut),
            netChangeOMR: toOMR(totalIn.minus(totalOut)),
            runningBalanceOMR: toOMR(running),
          }
        : undefined,
    summaryMetrics: [
      { label: 'رصيد أول الفترة', value: `${toOMR(openingBalance)} ⃄` },
      { label: 'إجمالي الوارد', value: `${toOMR(totalIn)} ⃄`, tone: 'emerald' },
      { label: 'إجمالي المنصرف', value: `${toOMR(totalOut)} ⃄`, tone: totalOut.gt(0) ? 'red' : 'default' },
      { label: 'الرصيد النهائي', value: `${toOMR(running)} ⃄`, tone: running.lt(0) ? 'red' : 'emerald' },
    ],
  };
}

// 4. تقرير فئات المصروفات (مرتب من الأعلى للأدنى)
export function buildExpenseCategoriesRankedReport(params: {
  expenses: Expense[];
  accounts: Account[];
  filters: ReportFilterOptions;
}): ReportDataset {
  const { expenses, accounts, filters } = params;
  const q = (filters.searchQuery ?? '').trim().toLowerCase();

  const map = new Map<
    string,
    {
      accountCode: string;
      category: string;
      txCount: number;
      net: ReturnType<typeof d>;
      vat: ReturnType<typeof d>;
      total: ReturnType<typeof d>;
    }
  >();

  let grandTotal = d(0);
  let grandNet = d(0);
  let grandVat = d(0);
  let grandCount = 0;

  for (const exp of expenses) {
    if (filters.branchId !== 'all' && exp.branchId !== filters.branchId) continue;
    if (!matchesDateRange(exp.createdAt, filters.dateFrom, filters.dateTo)) continue;
    if (filters.expenseAccountId && filters.expenseAccountId !== 'all' && exp.expenseAccountId !== filters.expenseAccountId) {
      continue;
    }
    const acc = accounts.find((a) => a.id === exp.expenseAccountId);
    const category = acc?.name ?? 'مصروفات عامة';
    const accountCode = acc?.code ?? '—';
    if (q && !`${category} ${accountCode}`.toLowerCase().includes(q)) continue;

    const cur = map.get(exp.expenseAccountId) ?? {
      accountCode,
      category,
      txCount: 0,
      net: d(0),
      vat: d(0),
      total: d(0),
    };
    cur.txCount += 1;
    cur.net = cur.net.plus(d(exp.amountNetOMR));
    cur.vat = cur.vat.plus(d(exp.vatAmountOMR));
    cur.total = cur.total.plus(d(exp.totalOMR));
    grandTotal = grandTotal.plus(d(exp.totalOMR));
    grandNet = grandNet.plus(d(exp.amountNetOMR));
    grandVat = grandVat.plus(d(exp.vatAmountOMR));
    grandCount += 1;
    map.set(exp.expenseAccountId, cur);
  }

  const rows = Array.from(map.values())
    .sort((a, b) => b.total.comparedTo(a.total))
    .map((item, idx) => ({
      rank: `#${idx + 1}`,
      accountCode: item.accountCode,
      category: item.category,
      txCount: item.txCount,
      netOMR: toOMR(item.net),
      vatOMR: toOMR(item.vat),
      totalOMR: toOMR(item.total),
      sharePct: grandTotal.gt(0) ? `${item.total.dividedBy(grandTotal).times(100).toFixed(1)}%` : '0.0%',
    }));

  const topCategory = rows[0] ? `${rows[0].category} (${rows[0].sharePct})` : '—';

  return {
    type: 'expense_categories_ranked',
    title: 'تقرير فئات المصروفات',
    subtitle: 'ترتيب فئات المصروفات من الأعلى إنفاقاً إلى الأقل خلال الفترة المحددة مع نسبة كل فئة',
    sheetName: 'فئات المصروفات',
    columns: [
      { key: 'rank', label: 'الترتيب', type: 'text', align: 'center' },
      { key: 'accountCode', label: 'رمز البند', type: 'text', align: 'left' },
      { key: 'category', label: 'فئة المصروف', type: 'text' },
      { key: 'txCount', label: 'عدد العمليات', type: 'number', align: 'center' },
      { key: 'netOMR', label: 'الصافي (⃄)', type: 'omr' },
      { key: 'vatOMR', label: 'الضريبة (⃄)', type: 'omr' },
      { key: 'totalOMR', label: 'الإجمالي (⃄)', type: 'omr' },
      { key: 'sharePct', label: 'النسبة من الإجمالي', type: 'percent', align: 'center' },
    ],
    rows,
    totalsRow:
      rows.length > 0
        ? {
            rank: '—',
            accountCode: 'الإجمالي',
            category: `${rows.length} فئات`,
            txCount: grandCount,
            netOMR: toOMR(grandNet),
            vatOMR: toOMR(grandVat),
            totalOMR: toOMR(grandTotal),
            sharePct: grandTotal.gt(0) ? '100.0%' : '0.0%',
          }
        : undefined,
    summaryMetrics: [
      { label: 'عدد الفئات', value: String(rows.length) },
      { label: 'أعلى فئة إنفاقاً', value: topCategory },
      { label: 'إجمالي الضريبة', value: `${toOMR(grandVat)} ⃄` },
      { label: 'إجمالي المصروفات', value: `${toOMR(grandTotal)} ⃄`, tone: grandTotal.gt(0) ? 'red' : 'default' },
    ],
  };
}

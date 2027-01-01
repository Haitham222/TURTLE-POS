import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildReversalJournalEntry,
  computeFinancialStatements,
  computeTrialBalance,
  DEFAULT_CHART_OF_ACCOUNTS,
  validateAndBuildJournalEntry,
} from '../src/core/accountingEngine.ts';
import {
  computeAllEmployeesCommissionReports,
  computeEmployeeCommissionReport,
  getRemainingToTargetOMR,
  resolveCommissionEmployeeId,
} from '../src/core/commissionEngine.ts';
import { addOMR, convertForeignToOMR, subOMR, toOMR } from '../src/core/decimal.ts';
import {
  consumeFIFO,
  createInventoryLayer,
  getBranchProductStock,
  getProductStockMatrix,
  restoreReturnLayersFIFO,
  transferBetweenBranchesFIFO,
} from '../src/core/fifoEngine.ts';
import {
  convertOmrForBranch,
  ensureGccCurrencies,
  formatOmrInBranchCurrency,
  GCC_COUNTRY_LIST,
  resolveBranchCurrency,
} from '../src/core/gccCountries.ts';
import { currencySymbolHtml } from '../src/lib/omrSymbol.ts';
import { translateArToEn } from '../src/i18n/domTranslator.ts';
import {
  auditDatabaseIntegrity,
  chunkArray,
  COLLECTION_GROUPS,
  COLLECTIONS,
  normalizeSnapshot,
  selectPrunableQueueIds,
  stripUndefined,
} from '../src/lib/dbSchema.ts';
import {
  classifyImportRows,
  parseCustomersSheetMatrix,
} from '../src/lib/customersExcel.ts';
import {
  buildPosShiftsReportPrintHtml,
  buildPosShiftsReportRows,
  computeShiftReportRow,
  summarizePosShiftsReport,
} from '../src/lib/posShiftReport.ts';
import {
  calculateLineVAT,
  generateOmanVATReturn,
  resolveProductPriceForTaxMode,
} from '../src/core/vatEngine.ts';
import {
  buildAccountsReport,
  buildAccountStatementsReport,
  buildBalanceSheetReport,
  buildCashFlowIndirectReport,
  buildCostPriceChangesReport,
  buildCustomerPaymentsReport,
  buildCustomerTransactionsReport,
  buildExpenseCategoriesRankedReport,
  buildExpensesByCategoryReport,
  buildExpensesDetailedReport,
  buildFixedAssetsReport,
  buildGeneralLedgerReport,
  buildWalletTransactionsReport,
  buildPayablesToSuppliersReport,
  buildPurchaseInvoiceDetailsReport,
  buildPurchaseInvoicesSummaryReport,
  buildReceivablesFromSuppliersReport,
  buildStocktakeSummaryReport,
  buildSupplierTransactionsReport,
  buildSupplierTransactionsSummaryReport,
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
  buildIncomeStatementReport,
  buildJournalEntriesReport,
  buildPartiesReport,
  buildSalesByProductReport,
  buildSalesDetailedReport,
  buildSalesVsExpensesReport,
  buildStockReceiptVoucherReport,
  buildStocktakeSheetReport,
  buildTransferVoucherReport,
  buildTreasuriesReport,
  buildTrialBalanceReport,
  buildVatSalesLinesReport,
} from '../src/core/reportsEngine.ts';
import {
  buildBarcodeSvgSpec,
  encodeBarcode,
  encodeCode128BBits,
  getSuggestedEan13Fix,
  isValidEan13,
  renderBarcodeSvgMarkup,
} from '../src/lib/barcodeSvg.ts';
import {
  BARCODE_SHEET_MARGIN_MM,
  buildBarcodeSheetHtml,
  computeAutoFitGrid,
  expandBarcodePrintQueue,
  paginateBalancedLabels,
  paginateLabels,
} from '../src/lib/barcodePrint.ts';
import {
  filterCloudSyncImages,
  MAX_CLOUD_PRODUCT_IMAGE_DATA_URL_LENGTH,
  MAX_CLOUD_PRODUCT_IMAGES_TOTAL_LENGTH,
} from '../src/lib/imageUtils.ts';
import {
  ALL_PERMISSIONS,
  canManageDatabaseConnection,
  canUserAccessBranch,
  DEFAULT_ROLE_PERMISSIONS,
  emailToAssignmentId,
  getEffectivePermissions,
  getPermissionsByGroup,
  getUserAllowedBranchIds,
  hasAnyPermission,
  hasPermission,
  normalizeAllowedBranchIds,
  PERMISSION_GROUPS,
} from '../src/core/permissions.ts';
import {
  findSimilarCustomersByPhone,
  getCustomerInvoices,
  getCustomerSalesSummary,
  matchesCustomerQuery,
} from '../src/core/customerUtils.ts';
import {
  collectOccupiedBarcodes,
  computeEan13CheckDigit,
  findProductOrVariantByCode,
  generateNextProductSku,
  generateUniqueBarcode,
  normalizeScannedBarcode,
  syncVariantBarcodes,
} from '../src/core/productCodes.ts';
import {
  authenticateOperator,
  generateSaltHex,
  hashPassword,
  isSessionAuthorized,
  MIN_PASSWORD_LENGTH,
  needsPasswordRehash,
  PBKDF2_ITERATIONS,
  verifyPassword,
} from '../src/core/authCredentials.ts';
import {
  formatPhoneClean,
  matchesInvoiceSearch,
  normalizePhoneForSearch,
  resolveInvoiceCustomerPhone,
} from '../src/core/customerUtils.ts';
import { InMemoryStorageAdapter } from '../src/offline/indexedDbStore.ts';
import { buildInitialSeedSnapshot } from '../src/offline/seedData.ts';
import {
  reconcileConfirmedQueueStatuses,
  SyncEngine,
  truncateConflictNote,
  type RemoteCommitProvider,
} from '../src/offline/syncEngine.ts';
import {
  formatDashboardPeriodLabel,
  matchesIsoDateRange,
  resolvePeriodDateRange,
} from '../src/core/dateRanges.ts';
import {
  DEFAULT_COMPANY_LOGO_URL,
  resolveCompanyLogoUrl,
} from '../src/core/branding.ts';
import { computeSafeScale, sanitizePdfFilename, scopeCssForPrint } from '../src/lib/pdfEngine.ts';
import {
  buildInvoiceLookupUrl,
  buildInvoiceVatTlvPayload,
  decodeTlvBase64,
  encodeTlvBase64,
  findInvoiceByQrPayload,
  generateRealQrSvgData,
  parseInvoiceQrScan,
} from '../src/lib/invoiceQr.ts';
import {
  buildOrganizedMultiSectionPdfReportHtml,
  buildOrganizedPdfReportHtml,
} from '../src/lib/reportExporter.ts';
import {
  addMonthsToIso,
  buildGiftCardQrPayload,
  buildGiftCardReportDataset,
  computeGiftCardSummary,
  findCustomerGiftCards,
  formatGiftCardBranchLabel,
  generateGiftCardCode,
  generateNextGiftCardSerial,
  getEffectiveGiftCardStatus,
  GLOBAL_GIFT_CARD_BRANCH_ID,
  isGiftCardRedeemable,
  parseGiftCardQrScan,
  resolveGiftCardSerialMap,
} from '../src/core/giftCardEngine.ts';
import { buildGiftCardPdfHtml } from '../src/lib/giftCardPdf.ts';
import type { GiftCard } from '../src/core/types.ts';

describe('TURTLE ERP — OMR Fixed-Point Arithmetic', () => {
  it('avoids floating point drift and keeps exact 3 decimal places (baisa precision)', () => {
    expect(addOMR('0.100', '0.200')).toBe('0.300');
    expect(toOMR('12.3456')).toBe('12.346');
    expect(convertForeignToOMR('100.00', '0.385000')).toBe('38.500');
  });
});

describe('TURTLE ERP — Pure FIFO Inventory Engine', () => {
  it('consumes oldest cost layers first (no weighted average) and preserves original cost on branch transfer & returns', () => {
    const l1 = createInventoryLayer({
      id: 'l1',
      branchId: 'branch-muscat',
      productId: 'prod-coffee',
      batchNumber: 'B-01',
      receivedAt: '2026-11-01T08:00:00.000Z',
      unitCostOMR: '4.000',
      quantity: '5.000',
      sourceType: 'purchase',
      sourceDocId: 'PO-1',
    });
    const l2 = createInventoryLayer({
      id: 'l2',
      branchId: 'branch-muscat',
      productId: 'prod-coffee',
      batchNumber: 'B-02',
      receivedAt: '2026-11-10T08:00:00.000Z',
      unitCostOMR: '6.000',
      quantity: '10.000',
      sourceType: 'purchase',
      sourceDocId: 'PO-2',
    });

    // Consume 7 units -> 5 * 4.000 (20.000) + 2 * 6.000 (12.000) = 32.000 OMR
    const consumed = consumeFIFO([l1, l2], 'branch-muscat', 'prod-coffee', '7.000');
    expect(consumed.totalCostOMR).toBe('32.000');
    expect(consumed.allocations).toHaveLength(2);
    expect(consumed.allocations[0].unitCostOMR).toBe('4.000');
    expect(consumed.allocations[1].unitCostOMR).toBe('6.000');

    // Transfer 3 remaining units from Muscat to Salalah -> must preserve 6.000 OMR originalUnitCostOMR
    const transfer = transferBetweenBranchesFIFO({
      allLayers: consumed.updatedLayers,
      fromBranchId: 'branch-muscat',
      toBranchId: 'branch-salalah',
      productId: 'prod-coffee',
      quantity: '3.000',
      transferId: 'TR-1',
      timestamp: '2026-12-05T10:00:00.000Z',
    });
    expect(transfer.totalCostOMR).toBe('18.000');
    expect(transfer.newDestLayers[0].originalUnitCostOMR).toBe('6.000');
    expect(getBranchProductStock(transfer.updatedLayers, 'branch-muscat', 'prod-coffee').totalQty).toBe('5.000');
    expect(getBranchProductStock(transfer.updatedLayers, 'branch-salalah', 'prod-coffee').totalQty).toBe('3.000');

    // Return 6 units from the earlier sale -> restores 5 @ 4.000 + 1 @ 6.000 = 26.000 OMR
    const ret = restoreReturnLayersFIFO({
      allLayers: transfer.updatedLayers,
      branchId: 'branch-muscat',
      productId: 'prod-coffee',
      quantityToReturn: '6.000',
      returnId: 'RET-1',
      timestamp: '2026-12-06T10:00:00.000Z',
      originalAllocations: consumed.allocations,
    });
    expect(ret.restoredCostOMR).toBe('26.000');
  });

  it('forbids consuming another branch stock when branch stock is insufficient', () => {
    const salalahOnly = createInventoryLayer({
      id: 'l-sll',
      branchId: 'branch-salalah',
      productId: 'prod-coffee',
      batchNumber: 'B-SLL',
      receivedAt: '2026-11-01T08:00:00.000Z',
      unitCostOMR: '5.000',
      quantity: '20.000',
      sourceType: 'opening',
      sourceDocId: 'OPEN-1',
    });

    expect(() => consumeFIFO([salalahOnly], 'branch-muscat', 'prod-coffee', '1.000')).toThrow();
  });
});

describe('TURTLE ERP — Configurable Oman VAT Engine', () => {
  const stdRule = {
    id: 'tax-5',
    code: 'OM-VAT-5',
    name: 'Oman 5%',
    ratePercent: '5.000',
    taxType: 'standard' as const,
    isDefault: true,
    isActive: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  };

  it('supports exclusive and inclusive VAT with exact baisa reconciliation (net + vat === total)', () => {
    const exc = calculateLineVAT('3.000', '10.000', stdRule, 'exclusive');
    expect(exc.netOMR).toBe('30.000');
    expect(exc.vatOMR).toBe('1.500');
    expect(exc.totalOMR).toBe('31.500');

    const inc = calculateLineVAT('1.000', '10.500', stdRule, 'inclusive');
    expect(inc.netOMR).toBe('10.000');
    expect(inc.vatOMR).toBe('0.500');
    expect(inc.totalOMR).toBe('10.500');
  });
});

describe('TURTLE ERP — Double-Entry Accounting & Reversals', () => {
  it('blocks unbalanced journal postings and uses documented reversing entries instead of deletion', () => {
    expect(() =>
      validateAndBuildJournalEntry({
        id: 'je-bad',
        entryNumber: 'JE-BAD',
        branchId: 'branch-muscat',
        entryDate: '2026-12-17',
        description: 'Unbalanced entry',
        sourceType: 'manual',
        sourceDocId: 'M-1',
        lines: [
          { id: '1', accountId: 'acc-cash', accountCode: '1010', accountName: 'Cash', debitOMR: '10.000', creditOMR: '0.000' },
          { id: '2', accountId: 'acc-sales', accountCode: '4100', accountName: 'Sales', debitOMR: '0.000', creditOMR: '9.999' },
        ],
        createdBy: 'u1',
        createdAt: '2026-12-17T10:00:00.000Z',
      }),
    ).toThrow();

    const valid = validateAndBuildJournalEntry({
      id: 'je-ok',
      entryNumber: 'JE-1',
      branchId: 'branch-muscat',
      entryDate: '2026-12-17',
      description: 'Capital injection',
      sourceType: 'manual',
      sourceDocId: 'M-2',
      lines: [
        { id: '1', accountId: 'acc-cash', accountCode: '1010', accountName: 'Cash', debitOMR: '100.000', creditOMR: '0.000' },
        { id: '2', accountId: 'acc-equity', accountCode: '3100', accountName: 'Equity', debitOMR: '0.000', creditOMR: '100.000' },
      ],
      createdBy: 'u1',
      createdAt: '2026-12-17T10:00:00.000Z',
    });

    const { updatedOriginal, reversalEntry } = buildReversalJournalEntry({
      originalEntry: valid,
      reversalId: 'je-rev-1',
      reversalNumber: 'JE-REV-1',
      reason: 'تصحيح خطأ إدخال',
      userId: 'u1',
      timestamp: '2026-12-17T11:00:00.000Z',
    });

    expect(updatedOriginal.status).toBe('reversed');
    expect(reversalEntry.totalDebitOMR).toBe('100.000');
    const tb = computeTrialBalance([updatedOriginal, reversalEntry], DEFAULT_CHART_OF_ACCOUNTS);
    expect(tb.isBalanced).toBe(true);
    expect(tb.totalDebitOMR).toBe('0.000');
  });
});

describe('TURTLE ERP — Offline-First Sync Engine & Idempotency', () => {
  it('queues offline sales, enforces offline quota & branch isolation, syncs in order, and prevents duplicate sales', async () => {
    const storage = new InMemoryStorageAdapter();
    const committedKeys = new Set<string>();
    const commitLog: string[] = [];

    const mockServer: RemoteCommitProvider = {
      async commitSyncItem(item) {
        if (committedKeys.has(item.idempotencyKey)) {
          return { alreadyConfirmed: true };
        }
        committedKeys.add(item.idempotencyKey);
        commitLog.push(item.idempotencyKey);
        return { alreadyConfirmed: false };
      },
    };

    const engine = new SyncEngine(storage, mockServer);
    let snapshot = buildInitialSeedSnapshot('admin-1');
    await storage.saveSnapshot(snapshot);

    // 1. Offline sale #1 (Muscat classic shoe, black size 42: 2 pairs @ 14.000 COGS = 28.000 OMR; sellPrice 24.500 * 2 = 49.000 + 5% VAT 2.450 = 51.450 OMR)
    const op1 = await engine.enqueueAndApplyLocal(snapshot, {
      idempotencyKey: 'offline-sale-1',
      branchId: 'branch-muscat',
      userId: 'cashier-mct',
      opType: 'create_sale',
      isOfflineMode: true,
      payload: {
        idempotencyKey: 'offline-sale-1',
        branchId: 'branch-muscat',
        docType: 'sale',
        currencyCode: 'OMR',
        taxMode: 'exclusive',
        paymentMethod: 'cash',
        items: [{ productId: 'prod-shoe-classic', color: 'أسود', size: '42', quantity: '2.000' }],
        userId: 'cashier-mct',
        timestamp: '2026-12-17T09:00:00.000Z',
      },
    });
    snapshot = op1.snapshot;

    // Verify local invoice is NOT marked centrally confirmed before server sync and variant FIFO was isolated
    expect(snapshot.invoices[0].status).toBe('pending_sync');
    expect(snapshot.invoices[0].cogsOMR).toBe('28.000'); // 2 * 14.000 OMR (black 42 FIFO layer)
    expect(snapshot.invoices[0].vatAmountOMR).toBe('2.450'); // 5% of 49.000
    expect(snapshot.invoices[0].totalOMR).toBe('51.450');
    // Dark brown size 43 stock must remain untouched (12.000 pairs)
    expect(getBranchProductStock(snapshot.inventoryLayers, 'branch-muscat', 'prod-shoe-classic', 'بني داكن', '43').totalQty).toBe('12.000');

    // 2. Offline quota breach test: Muscat classic shoe offline quota is 15.000 (13.000 left)
    await expect(
      engine.enqueueAndApplyLocal(snapshot, {
        idempotencyKey: 'offline-sale-too-big',
        branchId: 'branch-muscat',
        userId: 'cashier-mct',
        opType: 'create_sale',
        isOfflineMode: true,
        payload: {
          idempotencyKey: 'offline-sale-too-big',
          branchId: 'branch-muscat',
          docType: 'sale',
          currencyCode: 'OMR',
          taxMode: 'exclusive',
          paymentMethod: 'cash',
          items: [{ productId: 'prod-shoe-classic', color: 'أسود', size: '42', quantity: '14.000' }],
          userId: 'cashier-mct',
          timestamp: '2026-12-17T09:05:00.000Z',
        },
      }),
    ).rejects.toThrow();

    // 3. Offline sale #2 (Muscat orthopedic medical shoe: 0% zero-rated, 2 pairs @ 22.000 = 44.000 OMR)
    const op2 = await engine.enqueueAndApplyLocal(snapshot, {
      idempotencyKey: 'offline-sale-2',
      branchId: 'branch-muscat',
      userId: 'cashier-mct',
      opType: 'create_sale',
      isOfflineMode: true,
      payload: {
        idempotencyKey: 'offline-sale-2',
        branchId: 'branch-muscat',
        docType: 'sale',
        currencyCode: 'OMR',
        taxMode: 'exclusive',
        paymentMethod: 'cash',
        items: [{ productId: 'prod-shoe-med', color: 'أسود', size: '41', quantity: '2.000' }],
        userId: 'cashier-mct',
        timestamp: '2026-12-17T09:10:00.000Z',
      },
    });
    snapshot = op2.snapshot;

    // 4. Reconnect & flush queue -> must commit strictly in sequence #1 then #2
    const flush1 = await engine.flushSyncQueue(snapshot, true);
    expect(flush1.syncedCount).toBe(2);
    expect(commitLog).toEqual(['offline-sale-1', 'offline-sale-2']);
    expect(flush1.snapshot.invoices.every((i) => i.status === 'confirmed')).toBe(true);

    // 5. Idempotency replay test: re-enqueuing same key must NOT duplicate invoice or commit again
    const replay = await engine.enqueueAndApplyLocal(flush1.snapshot, {
      idempotencyKey: 'offline-sale-1',
      branchId: 'branch-muscat',
      userId: 'cashier-mct',
      opType: 'create_sale',
      isOfflineMode: false,
      payload: {
        idempotencyKey: 'offline-sale-1',
        branchId: 'branch-muscat',
        docType: 'sale',
        currencyCode: 'OMR',
        taxMode: 'exclusive',
        paymentMethod: 'cash',
        items: [{ productId: 'prod-shoe-classic', color: 'أسود', size: '42', quantity: '2.000' }],
        userId: 'cashier-mct',
        timestamp: '2026-12-17T09:00:00.000Z',
      },
    });
    expect(replay.snapshot.invoices).toHaveLength(2); // Still 2 invoices, ZERO duplicates!

    // 6. Verify Accounting Trial Balance & Oman VAT Return on synced invoices
    const fin = computeFinancialStatements(replay.snapshot.journalEntries, replay.snapshot.accounts);
    expect(fin.trialBalance.isBalanced).toBe(true);
    const vatReturn = generateOmanVATReturn(replay.snapshot.invoices);
    expect(vatReturn.standardSalesVatOMR).toBe('2.450');
    expect(vatReturn.zeroRatedSalesOMR).toBe('44.000');
  });
});

describe('TURTLE ERP — Rewaa Retail Modules (Split Pay, Shift Variance, Stocktake, Settlements, Depreciation)', () => {
  it('posts balanced double-entry journals for split payments, shift closing variance, FIFO stocktake, party settlement, and monthly depreciation', async () => {
    const storage = new InMemoryStorageAdapter();
    const engine = new SyncEngine(storage, null);
    let snapshot = buildInitialSeedSnapshot('admin-1');

    // Open a Muscat cashier register shift with 100.000 OMR opening cash
    snapshot.registerShifts.push({
      id: 'shift-1',
      branchId: 'branch-muscat',
      registerName: 'POS-01',
      cashierId: 'cashier-mct',
      cashierName: 'أمين صندوق مسقط',
      openedAt: '2026-12-17T08:00:00.000Z',
      openingCashOMR: '100.000',
      expectedCashOMR: '100.000',
      totalSalesOMR: '0.000',
      totalReturnsOMR: '0.000',
      salesCount: 0,
      status: 'open',
    });

    // 1. Split Payment Sale (Classic Shoe black 42: 2 * 24.500 = 49.000 + 5% VAT 2.450 = 51.450 OMR)
    // Split: 15.000 Cash + 26.450 Bank + 10.000 Credit to pty-cust-1
    const res1 = await engine.enqueueAndApplyLocal(snapshot, {
      idempotencyKey: 'split-sale-1',
      branchId: 'branch-muscat',
      userId: 'cashier-mct',
      opType: 'create_sale',
      isOfflineMode: false,
      payload: {
        idempotencyKey: 'split-sale-1',
        branchId: 'branch-muscat',
        shiftId: 'shift-1',
        docType: 'sale',
        partyId: 'pty-cust-1',
        partyName: 'شركة المها للتجارة ش.م.م',
        currencyCode: 'OMR',
        taxMode: 'exclusive',
        paymentMethod: 'split',
        paymentBreakdown: { cashOMR: '15.000', bankOMR: '26.450', creditOMR: '10.000' },
        items: [{ productId: 'prod-shoe-classic', color: 'أسود', size: '42', quantity: '2.000' }],
        userId: 'cashier-mct',
        timestamp: '2026-12-17T09:00:00.000Z',
      },
    });
    snapshot = res1.snapshot;
    expect(snapshot.registerShifts[0].expectedCashOMR).toBe('115.000');
    expect(snapshot.parties.find((p) => p.id === 'pty-cust-1')?.balanceOMR).toBe('10.000');

    // 2. Customer AR Settlement (collect 10.000 OMR into Muscat Cash Treasury)
    const res2 = await engine.enqueueAndApplyLocal(snapshot, {
      idempotencyKey: 'settle-cust-1',
      branchId: 'branch-muscat',
      userId: 'cashier-mct',
      opType: 'party_settlement',
      isOfflineMode: false,
      payload: {
        idempotencyKey: 'settle-cust-1',
        branchId: 'branch-muscat',
        partyId: 'pty-cust-1',
        treasuryId: 'trs-mct-cash',
        amountOMR: '10.000',
        userId: 'cashier-mct',
        timestamp: '2026-12-17T10:00:00.000Z',
      },
    });
    snapshot = res2.snapshot;
    expect(snapshot.parties.find((p) => p.id === 'pty-cust-1')?.balanceOMR).toBe('0.000');

    // 3. Physical Stocktake on Classic Shoe (أسود / 42): Book has 23.000 remaining (13 @ 14.000 + 10 @ 15.500), Counted 21.000 => shortage 2.000 @ 14.000 FIFO = 28.000 OMR
    const res3 = await engine.enqueueAndApplyLocal(snapshot, {
      idempotencyKey: 'stocktake-1',
      branchId: 'branch-muscat',
      userId: 'cashier-mct',
      opType: 'create_stocktake',
      isOfflineMode: false,
      payload: {
        idempotencyKey: 'stocktake-1',
        branchId: 'branch-muscat',
        productId: 'prod-shoe-classic',
        color: 'أسود',
        size: '42',
        countedQty: '21.000',
        notes: 'عجز جرد شهري',
        userId: 'cashier-mct',
        timestamp: '2026-12-17T11:00:00.000Z',
      },
    });
    snapshot = res3.snapshot;
    expect(snapshot.stocktakes[0].varianceQty).toBe('-2.000');
    expect(snapshot.stocktakes[0].varianceCostOMR).toBe('28.000');

    // 4. Monthly Fixed Asset Straight-Line Depreciation on fa-mct-pos-1: (480 - 60) / 36 = 11.667 OMR
    const res4 = await engine.enqueueAndApplyLocal(snapshot, {
      idempotencyKey: 'dep-1',
      branchId: 'branch-muscat',
      userId: 'cashier-mct',
      opType: 'post_depreciation',
      isOfflineMode: false,
      payload: {
        idempotencyKey: 'dep-1',
        branchId: 'branch-muscat',
        assetId: 'fa-mct-pos-1',
        userId: 'cashier-mct',
        timestamp: '2026-12-17T11:30:00.000Z',
      },
    });
    snapshot = res4.snapshot;
    expect(snapshot.fixedAssets.find((a) => a.id === 'fa-mct-pos-1')?.accumulatedDepOMR).toBe('81.667');

    // 5. Close Cashier Shift with counted cash 113.500 (shortage of 1.500 OMR vs expected 115.000)
    const res5 = await engine.enqueueAndApplyLocal(snapshot, {
      idempotencyKey: 'close-sh-1',
      branchId: 'branch-muscat',
      userId: 'cashier-mct',
      opType: 'close_shift',
      isOfflineMode: false,
      payload: {
        idempotencyKey: 'close-sh-1',
        branchId: 'branch-muscat',
        shiftId: 'shift-1',
        countedCashOMR: '113.500',
        userId: 'cashier-mct',
        timestamp: '2026-12-17T12:00:00.000Z',
      },
    });
    snapshot = res5.snapshot;
    expect(snapshot.registerShifts[0].status).toBe('closed');
    expect(snapshot.registerShifts[0].varianceOMR).toBe('-1.500');

    // Final Double-Entry Trial Balance MUST stay 100% balanced across all Rewaa operations
    const fin = computeFinancialStatements(snapshot.journalEntries, snapshot.accounts);
    expect(fin.trialBalance.isBalanced).toBe(true);
  });
});

describe('TURTLE ERP — Invoice Editing & Re-Posting', () => {
  it('edits an existing invoice, restores prior FIFO layers, reposts balanced reversal/new journals, and updates notes', async () => {
    const storage = new InMemoryStorageAdapter();
    const engine = new SyncEngine(storage, null);
    let snapshot = buildInitialSeedSnapshot('admin-1');

    // Initial sale: 2 pairs of black size 42 @ 24.500 (subtotal 49.000, VAT 2.450, total 51.450, COGS 28.000)
    const saleRes = await engine.enqueueAndApplyLocal(snapshot, {
      idempotencyKey: 'sale-to-edit',
      branchId: 'branch-muscat',
      userId: 'cashier-mct',
      opType: 'create_sale',
      isOfflineMode: false,
      payload: {
        idempotencyKey: 'sale-to-edit',
        branchId: 'branch-muscat',
        docType: 'sale',
        currencyCode: 'OMR',
        taxMode: 'exclusive',
        paymentMethod: 'cash',
        items: [{ productId: 'prod-shoe-classic', color: 'أسود', size: '42', quantity: '2.000' }],
        userId: 'cashier-mct',
        timestamp: '2026-12-17T09:00:00.000Z',
      },
    });
    snapshot = saleRes.snapshot;
    const targetInv = snapshot.invoices[0];
    expect(getBranchProductStock(snapshot.inventoryLayers, 'branch-muscat', 'prod-shoe-classic', 'أسود', '42').totalQty).toBe('23.000');

    // Edit invoice: change quantity from 2 to 3 pairs + update price to 25.000 + add customTitle & notes
    const editRes = await engine.enqueueAndApplyLocal(snapshot, {
      idempotencyKey: 'edit-sale-1',
      branchId: 'branch-muscat',
      userId: 'cashier-mct',
      opType: 'edit_invoice',
      isOfflineMode: false,
      payload: {
        idempotencyKey: 'edit-sale-1',
        invoiceId: targetInv.id,
        branchId: 'branch-muscat',
        currencyCode: 'OMR',
        taxMode: 'exclusive',
        paymentMethod: 'bank',
        customTitle: 'فاتورة معدّلة لعميل التجزئة',
        notes: 'تم تعديل المقاس والكمية بناءً على طلب العميل',
        items: [
          {
            productId: 'prod-shoe-classic',
            color: 'أسود',
            size: '42',
            quantity: '3.000',
            unitPriceForeignOrOMR: '25.000',
          },
        ],
        userId: 'cashier-mct',
        timestamp: '2026-12-17T09:30:00.000Z',
      },
    });
    snapshot = editRes.snapshot;

    const editedInv = snapshot.invoices.find((i) => i.id === targetInv.id)!;
    expect(editedInv.editCount).toBe(1);
    expect(editedInv.subtotalOMR).toBe('75.000');
    expect(editedInv.vatAmountOMR).toBe('3.750');
    expect(editedInv.totalOMR).toBe('78.750');
    expect(editedInv.cogsOMR).toBe('42.000'); // 3 * 14.000
    expect(editedInv.notes).toBe('تم تعديل المقاس والكمية بناءً على طلب العميل');
    expect(editedInv.customTitle).toBe('فاتورة معدّلة لعميل التجزئة');

    // Stock should reflect 25 - 3 = 22.000 (not 25 - 2 - 3 = 20!)
    expect(getBranchProductStock(snapshot.inventoryLayers, 'branch-muscat', 'prod-shoe-classic', 'أسود', '42').totalQty).toBe('22.000');

    // Accounting trial balance must stay 100% balanced after reversal + repost
    const fin = computeFinancialStatements(snapshot.journalEntries, snapshot.accounts);
    expect(fin.trialBalance.isBalanced).toBe(true);
  });
});

describe('TURTLE ERP — Role & Per-Employee Granular Permissions (RBAC)', () => {
  it('resolves role defaults, allows per-employee custom overrides, and builds valid deterministic assignment IDs', () => {
    const defaultCashierPerms = getEffectivePermissions({ role: 'cashier' });
    expect(hasPermission(defaultCashierPerms, 'pos_sell')).toBe(true);
    expect(hasPermission(defaultCashierPerms, 'pos_edit_invoice')).toBe(false);
    expect(hasPermission(defaultCashierPerms, 'users_manage')).toBe(false);

    const customCashierPerms = getEffectivePermissions({
      role: 'cashier',
      permissions: ['pos_sell', 'pos_edit_invoice', 'inventory_view'],
    });
    expect(hasPermission(customCashierPerms, 'pos_edit_invoice')).toBe(true);
    expect(hasPermission(customCashierPerms, 'accounting_manage')).toBe(false);

    const accountantDefaults = DEFAULT_ROLE_PERMISSIONS.accountant;
    expect(hasPermission(accountantDefaults, 'accounting_manage')).toBe(true);
    expect(hasPermission(accountantDefaults, 'vat_view')).toBe(true);
    expect(hasPermission(accountantDefaults, 'pos_sell')).toBe(false);

    const idA = emailToAssignmentId('  Employee.One@Company.OM ');
    const idB = emailToAssignmentId('employee.one@company.om');
    expect(idA).toBe(idB);
    expect(idA).toMatch(/^[a-zA-Z0-9_-]+$/);

    expect(canManageDatabaseConnection('central_admin', false)).toBe(true);
    expect(canManageDatabaseConnection('central_admin', true)).toBe(false);
    expect(canManageDatabaseConnection('branch_manager', false)).toBe(false);
    expect(canManageDatabaseConnection('accountant', false)).toBe(false);
    expect(canManageDatabaseConnection('cashier', false)).toBe(false);
    expect(hasPermission(DEFAULT_ROLE_PERMISSIONS.branch_manager, 'branches_sync')).toBe(false);
  });
});

describe('TURTLE ERP — Auto SKU & Unique Per-(Product, Color, Size) Barcodes', () => {
  it('generates sequential SKUs, unique 13-digit EAN-13 barcodes per (color, size), and resolves exact variants on scan', () => {
    const seed = buildInitialSeedSnapshot('admin-1');

    // 1. Seeded products must already have a distinct barcode per (product, color, size)
    const allVariantCodes = seed.products.flatMap((p) => (p.variantBarcodes ?? []).map((vb) => vb.barcode));
    const allModelCodes = seed.products.map((p) => p.barcode).filter(Boolean);
    const totalExpectedVariants = seed.products.reduce(
      (sum, p) => sum + (p.colors?.length ?? 0) * (p.sizes?.length ?? 0),
      0,
    );
    expect(allVariantCodes).toHaveLength(totalExpectedVariants);
    expect(new Set([...allVariantCodes, ...allModelCodes]).size).toBe(allVariantCodes.length + allModelCodes.length);

    // 2. Auto SKU generation picks next unique number with category prefix
    const nextSportSku = generateNextProductSku('أحذية رياضية', seed.products);
    expect(nextSportSku).toMatch(/^SH-SPT-\d+$/);
    expect(seed.products.some((p) => p.sku === nextSportSku)).toBe(false);

    // 3. Auto model barcode + variant barcodes stay globally unique & valid EAN-13
    const occupied = collectOccupiedBarcodes(seed.products);
    const newModelBarcode = generateUniqueBarcode(occupied, 550000);
    expect(newModelBarcode).toHaveLength(13);
    expect(newModelBarcode.slice(12)).toBe(computeEan13CheckDigit(newModelBarcode.slice(0, 12)));

    const variants = syncVariantBarcodes({
      baseSku: nextSportSku,
      colors: ['أسود', 'أبيض'],
      sizes: ['41', '42', '43'],
      occupiedBarcodes: occupied,
      seedOffset: 560000,
    });
    expect(variants).toHaveLength(6);
    expect(new Set(variants.map((v) => v.barcode)).size).toBe(6);

    // 4. Scanning a variant barcode in POS resolves exact product, color, and size
    const testCatalog = [
      ...seed.products,
      {
        id: 'prod-new-test',
        sku: nextSportSku,
        barcode: newModelBarcode,
        name: 'حذاء رياضي اختبار',
        unit: 'زوج',
        colors: ['أسود', 'أبيض'],
        sizes: ['41', '42', '43'],
        variantBarcodes: variants,
        taxRuleId: 'tax-std-5',
        sellPriceOMR: '19.500',
        isActive: true,
        createdAt: '2026-12-17T12:00:00.000Z',
      },
    ];

    const white43 = variants.find((v) => v.color === 'أبيض' && v.size === '43')!;
    const scanResult = findProductOrVariantByCode(testCatalog, white43.barcode);
    expect(scanResult?.matchType).toBe('variant');
    expect(scanResult?.product.id).toBe('prod-new-test');
    expect(scanResult?.color).toBe('أبيض');
    expect(scanResult?.size).toBe('43');
  });
});

describe('TURTLE ERP — Complete Product Deletion & Accounting Integrity', () => {
  it('deletes product, FIFO layers, and branch quotas while keeping historical invoices and trial balance intact', async () => {
    const storage = new InMemoryStorageAdapter();
    const engine = new SyncEngine(storage, null);
    let snapshot = buildInitialSeedSnapshot('admin-1');

    // Record a sale for prod-shoe-classic before deleting it
    const saleRes = await engine.enqueueAndApplyLocal(snapshot, {
      idempotencyKey: 'sale-before-delete',
      branchId: 'branch-muscat',
      userId: 'cashier-mct',
      opType: 'create_sale',
      isOfflineMode: false,
      payload: {
        idempotencyKey: 'sale-before-delete',
        branchId: 'branch-muscat',
        docType: 'sale',
        currencyCode: 'OMR',
        taxMode: 'exclusive',
        paymentMethod: 'cash',
        items: [{ productId: 'prod-shoe-classic', color: 'أسود', size: '42', quantity: '1.000' }],
        userId: 'cashier-mct',
        timestamp: '2026-12-17T10:00:00.000Z',
      },
    });
    snapshot = saleRes.snapshot;
    expect(snapshot.invoices).toHaveLength(1);

    // Perform complete product deletion (matching App.tsx handleDeleteProduct behavior)
    const deletedId = 'prod-shoe-classic';
    const afterDelete = {
      ...snapshot,
      products: snapshot.products.filter((p) => p.id !== deletedId),
      inventoryLayers: snapshot.inventoryLayers.filter((l) => l.productId !== deletedId),
      branchOfflineQuotas: snapshot.branchOfflineQuotas.filter((q) => q.productId !== deletedId),
    };
    await storage.saveSnapshot(afterDelete);
    const reloaded = await storage.loadSnapshot();

    expect(reloaded?.products.some((p) => p.id === deletedId)).toBe(false);
    expect(reloaded?.inventoryLayers.some((l) => l.productId === deletedId)).toBe(false);
    expect(reloaded?.branchOfflineQuotas.some((q) => q.productId === deletedId)).toBe(false);

    // Historical invoice snapshot & double-entry accounting remain intact & balanced
    expect(reloaded?.invoices).toHaveLength(1);
    expect(reloaded?.invoices[0].lines[0].productName).toBeTruthy();
    const fin = computeFinancialStatements(reloaded!.journalEntries, reloaded!.accounts);
    expect(fin.trialBalance.isBalanced).toBe(true);
  });
});

describe('TURTLE ERP — Operator Username/Email & Password Authentication', () => {
  it('hashes and verifies salted PBKDF2 passwords and authenticates by username or email', async () => {
    expect(PBKDF2_ITERATIONS).toBeGreaterThanOrEqual(600_000);
    expect(MIN_PASSWORD_LENGTH).toBeGreaterThanOrEqual(8);

    const salt1 = generateSaltHex(16);
    const hash1 = await hashPassword('Pass@2026', salt1);
    const salt1b = generateSaltHex(16);
    const hash1b = await hashPassword('Pass@2026', salt1b);
    const salt2 = generateSaltHex(16);
    const hash2 = await hashPassword('EmailPass!99', salt2);

    // Modern versioned format, unique salted output, fits Firestore rules maxLength (128)
    expect(hash1.startsWith(`pbkdf2$${PBKDF2_ITERATIONS}$`)).toBe(true);
    expect(hash1.length).toBeLessThanOrEqual(128);
    expect(hash1).not.toBe('Pass@2026');
    expect(hash1).not.toBe(hash1b);
    expect(needsPasswordRehash(hash1)).toBe(false);

    // Legacy 100,000-iteration raw hex hash remains verifiable and flags rehash upgrade
    const legacyVersioned = await hashPassword('Legacy!2026', salt1, 100_000);
    const legacyRawHex = legacyVersioned.split('$')[2];
    expect(await verifyPassword('Legacy!2026', salt1, legacyRawHex)).toBe(true);
    expect(await verifyPassword('WrongLegacy', salt1, legacyRawHex)).toBe(false);
    expect(needsPasswordRehash(legacyRawHex)).toBe(true);

    expect(await verifyPassword('Pass@2026', salt1, hash1)).toBe(true);
    expect(await verifyPassword('WrongPass', salt1, hash1)).toBe(false);

    const seed = buildInitialSeedSnapshot('admin-1');
    const directory = [
      ...seed.users,
      {
        uid: 'usr-salem',
        username: 'salem.pos',
        email: '',
        passwordHash: hash1,
        passwordSalt: salt1,
        passwordUpdatedAt: '2026-12-18T00:00:00.000Z',
        displayName: 'سالم المبيعات',
        role: 'cashier' as const,
        branchId: 'branch-muscat',
        permissions: DEFAULT_ROLE_PERMISSIONS.cashier,
        active: true,
        createdAt: '2026-12-18T00:00:00.000Z',
      },
      {
        uid: 'usr-noor',
        username: 'noor@company.om',
        email: 'noor@company.om',
        passwordHash: hash2,
        passwordSalt: salt2,
        passwordUpdatedAt: '2026-12-18T00:00:00.000Z',
        displayName: 'نور المحاسبة',
        role: 'accountant' as const,
        branchId: 'branch-muscat',
        permissions: DEFAULT_ROLE_PERMISSIONS.accountant,
        active: false,
        createdAt: '2026-12-18T00:00:00.000Z',
      },
    ];

    // Plain username login succeeds
    const okLogin = await authenticateOperator(directory, '  SALEM.POS ', 'Pass@2026');
    expect(okLogin.ok).toBe(true);
    if (okLogin.ok) {
      expect(okLogin.user.uid).toBe('usr-salem');
    }

    // Wrong password rejected
    const badLogin = await authenticateOperator(directory, 'salem.pos', 'wrong-pass');
    expect(badLogin.ok).toBe(false);

    // Inactive user rejected even with right password
    const inactiveLogin = await authenticateOperator(directory, 'noor@company.om', 'EmailPass!99');
    expect(inactiveLogin.ok).toBe(false);

    // User without admin-assigned password cannot log in
    const unsetLogin = await authenticateOperator(directory, 'cashier.muscat@turtleerp.om', 'anything');
    expect(unsetLogin.ok).toBe(false);
  });
});

describe('TURTLE ERP — Customers Directory, POS Quick-Add & Invoice Phone Search', () => {
  it('stores customer name & phone on sales invoices, resolves receipt phone, and matches Western & Arabic-Indic phone queries', async () => {
    const storage = new InMemoryStorageAdapter();
    const engine = new SyncEngine(storage, null);
    let snapshot = buildInitialSeedSnapshot('admin-1');

    const newCustomer = {
      id: 'pty-cust-quick-1',
      branchId: 'branch-muscat',
      partyType: 'customer' as const,
      name: 'ماجد السالمي',
      phone: formatPhoneClean('+968 ٩١٢٣ 4567'),
      balanceOMR: '0.000',
      createdAt: '2026-12-18T01:00:00.000Z',
    };
    expect(newCustomer.phone).toBe('+968 9123 4567');
    snapshot.parties.push(newCustomer);

    const saleRes = await engine.enqueueAndApplyLocal(snapshot, {
      idempotencyKey: 'sale-phone-1',
      branchId: 'branch-muscat',
      userId: 'cashier-mct',
      opType: 'create_sale',
      isOfflineMode: false,
      payload: {
        idempotencyKey: 'sale-phone-1',
        branchId: 'branch-muscat',
        docType: 'sale',
        partyId: newCustomer.id,
        partyName: newCustomer.name,
        partyPhone: newCustomer.phone,
        currencyCode: 'OMR',
        taxMode: 'exclusive',
        paymentMethod: 'cash',
        items: [{ productId: 'prod-shoe-classic', color: 'أسود', size: '42', quantity: '1.000' }],
        userId: 'cashier-mct',
        timestamp: '2026-12-18T01:05:00.000Z',
      },
    });
    snapshot = saleRes.snapshot;

    const inv = snapshot.invoices[0];
    expect(inv.partyName).toBe('ماجد السالمي');
    expect(inv.partyPhone).toBe('+968 9123 4567');
    expect(resolveInvoiceCustomerPhone(inv, snapshot.parties)).toBe('+968 9123 4567');
    expect(normalizePhoneForSearch('٩١٢٣-٤٥٦٧')).toBe('91234567');

    expect(matchesInvoiceSearch(inv, '91234567', snapshot.parties)).toBe(true);
    expect(matchesInvoiceSearch(inv, '٩١٢٣ ٤٥٦٧', snapshot.parties)).toBe(true);
    expect(matchesInvoiceSearch(inv, 'ماجد', snapshot.parties)).toBe(true);
    expect(matchesInvoiceSearch(inv, '99999999', snapshot.parties)).toBe(false);
  });
});

describe('TURTLE ERP — Barcode Stock-In Voucher, Draft Resume & Final Delivery', () => {
  it('resolves variant barcodes for counting, keeps drafts isolated from FIFO/GL, delivers balanced FIFO layers, and enforces idempotency', async () => {
    const storage = new InMemoryStorageAdapter();
    const engine = new SyncEngine(storage, null);
    let snapshot = buildInitialSeedSnapshot('admin-1');

    const classicShoe = snapshot.products.find((p) => p.id === 'prod-shoe-classic')!;
    const black42 = classicShoe.variantBarcodes!.find((vb) => vb.color === 'أسود' && vb.size === '42')!;
    const brown43 = classicShoe.variantBarcodes!.find((vb) => vb.color === 'بني داكن' && vb.size === '43')!;

    // 1. Scanning exact variant barcodes resolves exact product, color, and size
    const match1 = findProductOrVariantByCode(snapshot.products, black42.barcode);
    const match2 = findProductOrVariantByCode(snapshot.products, brown43.barcode);
    expect(match1?.product.id).toBe('prod-shoe-classic');
    expect(match1?.color).toBe('أسود');
    expect(match1?.size).toBe('42');
    expect(match2?.color).toBe('بني داكن');
    expect(match2?.size).toBe('43');

    const beforeStockBlack42 = getBranchProductStock(
      snapshot.inventoryLayers,
      'branch-muscat',
      'prod-shoe-classic',
      'أسود',
      '42',
    ).totalQty;
    const beforeLayersCount = snapshot.inventoryLayers.length;
    const beforeJournalCount = snapshot.journalEntries.length;

    // 2. Save voucher as draft: MUST NOT affect inventory layers or journal entries yet
    snapshot.stockReceipts = [
      ...(snapshot.stockReceipts ?? []),
      {
        id: 'rcv-draft-1',
        idempotencyKey: 'draft-rcv-draft-1',
        voucherNumber: 'RCV-1001',
        branchId: 'branch-muscat',
        status: 'draft',
        supplierName: 'مورد الأحذية المعتمد',
        notes: 'عد مبدئي بالباركود',
        lines: [
          {
            id: 'rln-1',
            productId: classicShoe.id,
            productName: classicShoe.name,
            sku: classicShoe.sku,
            scannedBarcode: black42.barcode,
            color: 'أسود',
            size: '42',
            quantity: '3.000',
            unitCostOMR: '14.000',
            lineCostOMR: '42.000',
          },
        ],
        totalQty: '3.000',
        totalCostOMR: '42.000',
        createdBy: 'admin-1',
        createdAt: '2026-12-18T02:00:00.000Z',
        updatedAt: '2026-12-18T02:00:00.000Z',
      },
    ];
    await storage.saveSnapshot(snapshot);
    snapshot = (await storage.loadSnapshot())!;

    expect(snapshot.inventoryLayers).toHaveLength(beforeLayersCount);
    expect(snapshot.journalEntries).toHaveLength(beforeJournalCount);
    expect(
      getBranchProductStock(snapshot.inventoryLayers, 'branch-muscat', 'prod-shoe-classic', 'أسود', '42').totalQty,
    ).toBe(beforeStockBlack42);

    // 3. Resume draft, add brown 43 count (2 pairs @ 15.000 OMR), and deliver voucher
    const deliverPayload = {
      idempotencyKey: 'rcv-deliver-1',
      voucherId: 'rcv-draft-1',
      voucherNumber: 'RCV-1001',
      branchId: 'branch-muscat',
      supplierName: 'مورد الأحذية المعتمد',
      notes: 'استكمال وتسليم الدفعة كاملة',
      items: [
        {
          id: 'rln-1',
          productId: classicShoe.id,
          scannedBarcode: black42.barcode,
          color: 'أسود',
          size: '42',
          quantity: '3.000',
          unitCostOMR: '14.000',
        },
        {
          id: 'rln-2',
          productId: classicShoe.id,
          scannedBarcode: brown43.barcode,
          color: 'بني داكن',
          size: '43',
          quantity: '2.000',
          unitCostOMR: '15.000',
        },
      ],
      userId: 'admin-1',
      timestamp: '2026-12-18T02:10:00.000Z',
    };

    const deliveredRes = await engine.enqueueAndApplyLocal(snapshot, {
      idempotencyKey: deliverPayload.idempotencyKey,
      branchId: 'branch-muscat',
      userId: 'admin-1',
      opType: 'deliver_stock_receipt',
      isOfflineMode: false,
      payload: deliverPayload,
    });
    snapshot = deliveredRes.snapshot;

    const voucher = (snapshot.stockReceipts ?? []).find((v) => v.id === 'rcv-draft-1')!;
    expect(voucher.status).toBe('delivered');
    expect(voucher.totalQty).toBe('5.000');
    expect(voucher.totalCostOMR).toBe('72.000');
    expect(voucher.journalEntryId).toBe('je-rcv-rcv-deliver-1');

    // Verify independent FIFO layers were created per color & size
    expect(snapshot.inventoryLayers).toHaveLength(beforeLayersCount + 2);
    expect(
      getBranchProductStock(snapshot.inventoryLayers, 'branch-muscat', 'prod-shoe-classic', 'أسود', '42').totalQty,
    ).toBe('28.000'); // 25 + 3
    expect(
      getBranchProductStock(snapshot.inventoryLayers, 'branch-muscat', 'prod-shoe-classic', 'بني داكن', '43').totalQty,
    ).toBe('14.000'); // 12 + 2

    // Verify balanced accounting journal & Trial Balance
    const je = snapshot.journalEntries.find((j) => j.id === 'je-rcv-rcv-deliver-1')!;
    expect(je.sourceType).toBe('stock_receipt');
    expect(je.totalDebitOMR).toBe('72.000');
    expect(je.totalCreditOMR).toBe('72.000');
    const fin = computeFinancialStatements(snapshot.journalEntries, snapshot.accounts);
    expect(fin.trialBalance.isBalanced).toBe(true);

    // 4. Idempotency replay must not duplicate layers or journals
    const replayRes = await engine.enqueueAndApplyLocal(snapshot, {
      idempotencyKey: deliverPayload.idempotencyKey,
      branchId: 'branch-muscat',
      userId: 'admin-1',
      opType: 'deliver_stock_receipt',
      isOfflineMode: false,
      payload: deliverPayload,
    });
    expect(replayRes.snapshot.inventoryLayers).toHaveLength(beforeLayersCount + 2);
    expect(replayRes.snapshot.stockReceipts).toHaveLength(1);
  });
});

describe('TURTLE ERP — Cross-Branch Product Stock Matrix by Color & Size', () => {
  it('computes exact per-(color, size) quantities across every branch and reconciles grand totals', () => {
    const snapshot = buildInitialSeedSnapshot('admin-1');
    const classicShoe = snapshot.products.find((p) => p.id === 'prod-shoe-classic')!;
    const matrix = getProductStockMatrix({
      layers: snapshot.inventoryLayers,
      branchIds: snapshot.branches.map((b) => b.id),
      productId: classicShoe.id,
      configuredColors: classicShoe.colors,
      configuredSizes: classicShoe.sizes,
    });

    const black42 = matrix.rows.find((r) => r.color === 'أسود' && r.size === '42')!;
    const brown43 = matrix.rows.find((r) => r.color === 'بني داكن' && r.size === '43')!;

    expect(black42.byBranchQty['branch-muscat']).toBe('25.000');
    expect(black42.byBranchQty['branch-salalah']).toBe('15.000');
    expect(black42.totalQty).toBe('40.000');

    expect(brown43.byBranchQty['branch-muscat']).toBe('12.000');
    expect(brown43.byBranchQty['branch-salalah']).toBe('0.000');
    expect(brown43.totalQty).toBe('12.000');

    expect(matrix.branchTotals['branch-muscat'].totalQty).toBe('37.000');
    expect(matrix.branchTotals['branch-salalah'].totalQty).toBe('15.000');
    expect(matrix.grandTotalQty).toBe('52.000');
  });
});

describe('TURTLE ERP — POS Customer Phone Similarity & Invoice History Linkage', () => {
  it('detects exact and partial phone matches (Western and Arabic-Indic digits) and links previous sales & returns', async () => {
    const storage = new InMemoryStorageAdapter();
    const engine = new SyncEngine(storage, null);
    let snapshot = buildInitialSeedSnapshot('admin-1');

    snapshot.parties.push(
      {
        id: 'pty-cust-sim-1',
        branchId: 'branch-muscat',
        partyType: 'customer',
        name: 'سعيد راشد الحارثي',
        phone: '+968 9123 4567',
        balanceOMR: '0.000',
        createdAt: '2026-12-18T00:00:00.000Z',
      },
      {
        id: 'pty-cust-sim-2',
        branchId: 'branch-muscat',
        partyType: 'customer',
        name: 'منى خلفان البوسعيدية',
        phone: '91239988',
        balanceOMR: '5.000',
        createdAt: '2026-12-18T00:00:00.000Z',
      },
      {
        id: 'pty-cust-other',
        branchId: 'branch-muscat',
        partyType: 'customer',
        name: 'عميل مختلف',
        phone: '97770000',
        balanceOMR: '0.000',
        createdAt: '2026-12-18T00:00:00.000Z',
      },
    );

    const branchCustomers = snapshot.parties.filter(
      (p) => p.branchId === 'branch-muscat' && p.partyType === 'customer',
    );

    // Partial digits match multiple similar numbers (including Arabic-Indic numerals)
    const partialMatches = findSimilarCustomersByPhone(branchCustomers, '٩١٢٣');
    expect(partialMatches).toHaveLength(2);
    expect(partialMatches.map((m) => m.customer.id)).toContain('pty-cust-sim-1');
    expect(partialMatches.map((m) => m.customer.id)).toContain('pty-cust-sim-2');
    expect(partialMatches.every((m) => !m.exact)).toBe(true);

    // Local 8-digit phone matches +968 stored phone as exact
    const exactLocalMatches = findSimilarCustomersByPhone(branchCustomers, '91234567');
    expect(exactLocalMatches[0].customer.id).toBe('pty-cust-sim-1');
    expect(exactLocalMatches[0].exact).toBe(true);

    // Directory search works by both name and phone
    expect(matchesCustomerQuery(branchCustomers.find((c) => c.id === 'pty-cust-sim-1')!, 'الحارثي')).toBe(true);
    expect(matchesCustomerQuery(branchCustomers.find((c) => c.id === 'pty-cust-sim-1')!, '4567')).toBe(true);
    expect(matchesCustomerQuery(branchCustomers.find((c) => c.id === 'pty-cust-sim-1')!, '9777')).toBe(false);

    // Create two invoices for سعيد: one by partyId and one walk-in matched only by phone
    const sale1 = await engine.enqueueAndApplyLocal(snapshot, {
      idempotencyKey: 'cust-link-sale-1',
      branchId: 'branch-muscat',
      userId: 'cashier-mct',
      opType: 'create_sale',
      isOfflineMode: false,
      payload: {
        idempotencyKey: 'cust-link-sale-1',
        branchId: 'branch-muscat',
        docType: 'sale',
        partyId: 'pty-cust-sim-1',
        partyName: 'سعيد راشد الحارثي',
        partyPhone: '+968 9123 4567',
        currencyCode: 'OMR',
        taxMode: 'exclusive',
        paymentMethod: 'cash',
        items: [{ productId: 'prod-shoe-med', color: 'أسود', size: '41', quantity: '1.000' }],
        userId: 'cashier-mct',
        timestamp: '2026-12-18T01:00:00.000Z',
      },
    });
    snapshot = sale1.snapshot;

    const sale2 = await engine.enqueueAndApplyLocal(snapshot, {
      idempotencyKey: 'cust-link-sale-2',
      branchId: 'branch-muscat',
      userId: 'cashier-mct',
      opType: 'create_sale',
      isOfflineMode: false,
      payload: {
        idempotencyKey: 'cust-link-sale-2',
        branchId: 'branch-muscat',
        docType: 'sale',
        partyName: 'سعيد الحارثي',
        partyPhone: '+968 9123 4567',
        currencyCode: 'OMR',
        taxMode: 'exclusive',
        paymentMethod: 'bank',
        items: [{ productId: 'prod-shoe-med', color: 'أسود', size: '41', quantity: '2.000' }],
        userId: 'cashier-mct',
        timestamp: '2026-12-18T02:00:00.000Z',
      },
    });
    snapshot = sale2.snapshot;

    const said = snapshot.parties.find((p) => p.id === 'pty-cust-sim-1')!;
    const linkedInvoices = getCustomerInvoices(said, snapshot.invoices, snapshot.parties);
    expect(linkedInvoices).toHaveLength(2);
    expect(linkedInvoices[0].createdAt).toBe('2026-12-18T02:00:00.000Z'); // Newest first

    const summary = getCustomerSalesSummary(linkedInvoices);
    expect(summary.salesCount).toBe(2);
    expect(summary.returnsCount).toBe(0);
    expect(summary.totalSalesOMR).toBe('66.000'); // (1 + 2) * 22.000 zero-rated
    expect(summary.netSalesOMR).toBe('66.000');

    // Regression: sale_return and purchase journal lines must always have strictly unique line IDs
    const returnOp = await engine.enqueueAndApplyLocal(snapshot, {
      idempotencyKey: 'sale-return-unique-ids',
      branchId: 'branch-muscat',
      userId: 'cashier-mct',
      opType: 'create_return',
      isOfflineMode: false,
      payload: {
        idempotencyKey: 'sale-return-unique-ids',
        branchId: 'branch-muscat',
        docType: 'sale_return',
        originalInvoiceId: sale1.snapshot.invoices[0].id,
        partyId: 'pty-cust-sim-1',
        partyName: 'سعيد راشد الحارثي',
        currencyCode: 'OMR',
        taxMode: 'exclusive',
        paymentMethod: 'cash',
        items: [{ productId: 'prod-shoe-med', color: 'أسود', size: '41', quantity: '1.000' }],
        userId: 'cashier-mct',
        timestamp: '2026-12-18T03:00:00.000Z',
      },
    });
    const returnJe = returnOp.snapshot.journalEntries[0];
    const lineIds = returnJe.lines.map((l) => l.id);
    expect(new Set(lineIds).size).toBe(lineIds.length);
  });
});

describe('TURTLE ERP — Expense Attachments & Detailed Sales/Expenses Reports Engine', () => {
  it('preserves expense document attachments and computes accurate sales, product, expense, category, and net profit reports', async () => {
    const storage = new InMemoryStorageAdapter();
    const engine = new SyncEngine(storage, null);
    let snapshot = buildInitialSeedSnapshot('admin-1');

    // Day 1 sale: 2 pairs of orthopedic shoe (0% VAT @ 22.000 = 44.000)
    const sale1 = await engine.enqueueAndApplyLocal(snapshot, {
      idempotencyKey: 'rpt-sale-1',
      branchId: 'branch-muscat',
      userId: 'cashier-mct',
      opType: 'create_sale',
      isOfflineMode: false,
      payload: {
        idempotencyKey: 'rpt-sale-1',
        branchId: 'branch-muscat',
        docType: 'sale',
        currencyCode: 'OMR',
        taxMode: 'exclusive',
        paymentMethod: 'cash',
        items: [{ productId: 'prod-shoe-med', color: 'أسود', size: '41', quantity: '2.000' }],
        userId: 'cashier-mct',
        timestamp: '2026-12-10T10:00:00.000Z',
      },
    });
    snapshot = sale1.snapshot;

    // Day 2 return: 1 pair of orthopedic shoe (-22.000)
    const ret1 = await engine.enqueueAndApplyLocal(snapshot, {
      idempotencyKey: 'rpt-ret-1',
      branchId: 'branch-muscat',
      userId: 'cashier-mct',
      opType: 'create_return',
      isOfflineMode: false,
      payload: {
        idempotencyKey: 'rpt-ret-1',
        branchId: 'branch-muscat',
        docType: 'sale_return',
        originalInvoiceId: sale1.snapshot.invoices[0].id,
        currencyCode: 'OMR',
        taxMode: 'exclusive',
        paymentMethod: 'cash',
        items: [{ productId: 'prod-shoe-med', color: 'أسود', size: '41', quantity: '1.000' }],
        userId: 'cashier-mct',
        timestamp: '2026-12-11T10:00:00.000Z',
      },
    });
    snapshot = ret1.snapshot;

    // Expense with attached PDF receipt
    const sampleDataUrl = 'data:application/pdf;base64,JVBERi0xLjQK';
    const exp1 = await engine.enqueueAndApplyLocal(snapshot, {
      idempotencyKey: 'rpt-exp-1',
      branchId: 'branch-muscat',
      userId: 'admin-1',
      opType: 'create_expense',
      isOfflineMode: false,
      payload: {
        idempotencyKey: 'rpt-exp-1',
        branchId: 'branch-muscat',
        treasuryId: 'trs-mct-cash',
        expenseAccountId: 'acc-opex',
        taxRuleId: 'tax-std-5',
        amountNetOMR: '10.000',
        description: 'فاتورة كهرباء الفرع',
        attachmentName: 'electricity-dec.pdf',
        attachmentMimeType: 'application/pdf',
        attachmentSizeBytes: 1234,
        attachmentDataUrl: sampleDataUrl,
        userId: 'admin-1',
        timestamp: '2026-12-11T12:00:00.000Z',
      },
    });
    snapshot = exp1.snapshot;

    // Expense without attachment (different date outside filter window)
    const exp2 = await engine.enqueueAndApplyLocal(snapshot, {
      idempotencyKey: 'rpt-exp-2',
      branchId: 'branch-muscat',
      userId: 'admin-1',
      opType: 'create_expense',
      isOfflineMode: false,
      payload: {
        idempotencyKey: 'rpt-exp-2',
        branchId: 'branch-muscat',
        treasuryId: 'trs-mct-cash',
        expenseAccountId: 'acc-opex',
        amountNetOMR: '5.000',
        description: 'أدوات مكتبية',
        userId: 'admin-1',
        timestamp: '2026-12-15T12:00:00.000Z',
      },
    });
    snapshot = exp2.snapshot;

    const savedExp = snapshot.expenses.find((e) => e.idempotencyKey === 'rpt-exp-1')!;
    expect(savedExp.attachmentName).toBe('electricity-dec.pdf');
    expect(savedExp.attachmentMimeType).toBe('application/pdf');
    expect(savedExp.attachmentSizeBytes).toBe(1234);
    expect(savedExp.attachmentDataUrl).toBe(sampleDataUrl);

    const rangeFilters = {
      branchId: 'branch-muscat',
      dateFrom: '2026-12-10',
      dateTo: '2026-12-12',
    };

    const salesDet = buildSalesDetailedReport({
      invoices: snapshot.invoices,
      branches: snapshot.branches,
      parties: snapshot.parties,
      filters: rangeFilters,
    });
    expect(salesDet.rows).toHaveLength(2);
    expect(salesDet.totalsRow?.subtotalOMR).toBe('22.000'); // 44.000 - 22.000 return

    const byProduct = buildSalesByProductReport({
      invoices: snapshot.invoices,
      products: snapshot.products,
      filters: rangeFilters,
    });
    expect(byProduct.rows).toHaveLength(1);
    expect(byProduct.rows[0].units).toBe('1.000');
    expect(byProduct.rows[0].netOMR).toBe('22.000');

    const expDet = buildExpensesDetailedReport({
      expenses: snapshot.expenses,
      branches: snapshot.branches,
      accounts: snapshot.accounts,
      treasuries: snapshot.treasuries,
      filters: rangeFilters,
    });
    expect(expDet.rows).toHaveLength(1);
    expect(String(expDet.rows[0].attachment)).toContain('electricity-dec.pdf');
    expect(expDet.totalsRow?.netOMR).toBe('10.000');
    expect(expDet.totalsRow?.vatOMR).toBe('0.500');
    expect(expDet.totalsRow?.totalOMR).toBe('10.500');

    const expCat = buildExpensesByCategoryReport({
      expenses: snapshot.expenses,
      accounts: snapshot.accounts,
      filters: { branchId: 'branch-muscat' },
    });
    expect(expCat.rows).toHaveLength(1);
    expect(expCat.rows[0].count).toBe(2);
    expect(expCat.rows[0].sharePct).toBe('100.0%');
    expect(expCat.totalsRow?.netOMR).toBe('15.000');

    const vsMonthly = buildSalesVsExpensesReport({
      invoices: snapshot.invoices,
      expenses: snapshot.expenses,
      filters: { ...rangeFilters, groupByPeriod: 'month' },
    });
    expect(vsMonthly.rows).toHaveLength(1);
    expect(vsMonthly.rows[0].period).toBe('2026-12');
    expect(vsMonthly.rows[0].grossSalesOMR).toBe('44.000');
    expect(vsMonthly.rows[0].returnsOMR).toBe('22.000');
    expect(vsMonthly.rows[0].netSalesOMR).toBe('22.000');
    expect(vsMonthly.rows[0].expensesOMR).toBe('10.000');
  });
});

describe('TURTLE ERP — Barcode SVG Encoder & A4 Batch Label Sheet Printing', () => {
  it('encodes valid EAN-13 barcodes to exact 95-module GS1 patterns, falls back to Code 128B for custom SKUs, and builds paginated A4 sheets honoring toggled fields', () => {
    const seed = buildInitialSeedSnapshot('admin-1');
    const shoe = seed.products.find((p) => p.id === 'prod-shoe-classic')!;
    const variant = shoe.variantBarcodes![0];

    expect(isValidEan13(variant.barcode)).toBe(true);
    const ean = encodeBarcode(variant.barcode);
    expect(ean.symbology).toBe('EAN-13');
    expect(ean.bits).toHaveLength(95);
    expect(ean.bits.startsWith('101')).toBe(true);
    expect(ean.bits.slice(45, 50)).toBe('01010');
    expect(ean.bits.endsWith('101')).toBe(true);

    // Custom SKU falls back cleanly to Code 128B
    const c128 = encodeBarcode('SH-CLS-101');
    expect(c128.symbology).toBe('CODE128');
    expect(c128.bits.endsWith('1100011101011')).toBe(true); // Stop pattern

    const svg = renderBarcodeSvgMarkup(variant.barcode);
    expect(svg).toContain('<svg');
    expect(svg).toContain('<rect');
    expect(svg).toContain(variant.barcode);
    expect(svg).toContain(`>${variant.barcode[0]}</text>`);
    expect(svg).toContain(`>${variant.barcode.slice(1, 7)}</text>`);
    expect(svg).toContain(`>${variant.barcode.slice(7, 13)}</text>`);

    // Expansion & A4 pagination (24 per page on 3x8 preset => 26 labels = 2 pages)
    const expanded = expandBarcodePrintQueue([
      { barcode: variant.barcode, color: variant.color, size: variant.size, sku: variant.sku, copies: 26 },
    ]);
    expect(expanded).toHaveLength(26);
    const pages = paginateLabels(expanded, 24);
    expect(pages).toHaveLength(2);
    expect(pages[0]).toHaveLength(24);
    expect(pages[1]).toHaveLength(2);

    // HTML includes toggled fields and excludes disabled fields
    const htmlWithAll = buildBarcodeSheetHtml({
      product: { ...shoe, images: ['https://example.com/shoe.jpg'] },
      items: [{ barcode: variant.barcode, color: variant.color, size: variant.size, sku: variant.sku, copies: 2 }],
      options: {
        showName: true,
        showImage: true,
        showColor: true,
        showSize: true,
        showPrice: true,
        showSku: true,
        labelBorder: true,
        gridPresetId: '3x8',
      },
    });
    expect(htmlWithAll).toContain(shoe.name);
    expect(htmlWithAll).toContain('https://example.com/shoe.jpg');
    expect(htmlWithAll).toContain(`اللون: ${variant.color}`);
    expect(htmlWithAll).toContain(`مقاس: ${variant.size}`);
    expect(htmlWithAll).toContain(shoe.sellPriceOMR);
    expect(htmlWithAll).toContain('class="omr-symbol"');
    expect(htmlWithAll).not.toContain(`${shoe.sellPriceOMR} OMR`);

    const htmlBarcodeOnly = buildBarcodeSheetHtml({
      product: { ...shoe, images: ['https://example.com/shoe.jpg'] },
      items: [{ barcode: variant.barcode, color: variant.color, size: variant.size, sku: variant.sku, copies: 1 }],
      options: {
        showName: false,
        showImage: false,
        showColor: false,
        showSize: false,
        showPrice: false,
        showSku: false,
        labelBorder: false,
        gridPresetId: '4x10',
      },
    });
    expect(htmlBarcodeOnly).not.toContain('https://example.com/shoe.jpg');
    expect(htmlBarcodeOnly).not.toContain(`اللون: ${variant.color}`);
    expect(htmlBarcodeOnly).not.toContain(`مقاس: ${variant.size}`);
    expect(htmlBarcodeOnly).toContain(variant.barcode);
  });

  it('validates all seeded EAN-13 barcodes, compresses numeric Code 128C, enforces ISO quiet zones, and normalizes hardware scanner strings', () => {
    const seed = buildInitialSeedSnapshot('admin-1');

    // All 5 seeded base product barcodes must be valid GS1 EAN-13 (95 modules)
    expect(seed.products.length).toBeGreaterThanOrEqual(5);
    for (const p of seed.products) {
      expect(p.barcode).toBeTruthy();
      expect(isValidEan13(p.barcode!)).toBe(true);
      const enc = encodeBarcode(p.barcode!);
      expect(enc.symbology).toBe('EAN-13');
      expect(enc.bits).toHaveLength(95);
    }

    // Mistyped EAN-13 check digit detection & suggestion
    expect(getSuggestedEan13Fix('6291041501011')).toBe('6291041501012');
    expect(getSuggestedEan13Fix('6291041501012')).toBeNull();
    expect(getSuggestedEan13Fix('SH-CLS-101')).toBeNull();

    // Code 128C compresses numeric non-EAN strings significantly narrower than pure Code 128B
    const numericNonEan = '6291041501011';
    const autoEnc = encodeBarcode(numericNonEan);
    const pureBEnc = encodeCode128BBits(numericNonEan);
    expect(autoEnc.symbology).toBe('CODE128');
    expect(autoEnc.bits.length).toBeLessThan(pureBEnc.length);

    // buildBarcodeSvgSpec enforces minimum ISO quiet zones even when caller requests smaller quietZone
    const eanSpec = buildBarcodeSvgSpec(seed.products[0].barcode!, { barHeight: 46, quietZone: 6 });
    expect(eanSpec.quietZoneLeft).toBeGreaterThanOrEqual(11);
    expect(eanSpec.quietZoneRight).toBeGreaterThanOrEqual(11);
    // EAN-13 extended guard bars are taller than standard bars
    expect(eanSpec.rects.some((r) => r.height > eanSpec.barHeight)).toBe(true);

    const c128Spec = buildBarcodeSvgSpec('SH-CLS-101', { barHeight: 46, quietZone: 6 });
    expect(c128Spec.quietZoneLeft).toBeGreaterThanOrEqual(12);
    expect(c128Spec.quietZoneRight).toBeGreaterThanOrEqual(12);

    // Rendered SVG uses geometricPrecision so fractional scaling doesn't distort bar/space ratios
    const renderedSvg = renderBarcodeSvgMarkup(seed.products[0].barcode!, { quietZone: 6 });
    expect(renderedSvg).toContain('shape-rendering="geometricPrecision"');
    expect(renderedSvg).not.toContain('shape-rendering="crispEdges"');

    // Scanner normalization strips AIM symbology prefixes, control chars, and converts Arabic-Indic digits
    const target = seed.products[0].barcode!;
    const arabicDigits = target.replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[Number(d)]);
    expect(normalizeScannedBarcode(`]E0${target}\r\n`)).toBe(target);
    expect(normalizeScannedBarcode(`]C1 ${arabicDigits}\t`)).toBe(target);
    expect(findProductOrVariantByCode(seed.products, `]E0${target}\r\n`)?.product.id).toBe(
      seed.products[0].id,
    );
    expect(findProductOrVariantByCode(seed.products, arabicDigits)?.product.id).toBe(
      seed.products[0].id,
    );
  });
});

describe('TURTLE ERP — Detailed Specialty-Grouped Permissions Catalog', () => {
  it('organizes unique granular permissions across all 9 specialties within Firestore limits and enforces role separation', () => {
    expect(PERMISSION_GROUPS.length).toBe(9);
    const keys = ALL_PERMISSIONS.map((p) => p.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.length).toBeLessThanOrEqual(60); // Matches firestore.rules size() <= 60

    const validGroups = new Set(PERMISSION_GROUPS.map((g) => g.id));
    for (const perm of ALL_PERMISSIONS) {
      expect(validGroups.has(perm.group)).toBe(true);
      expect(perm.label.trim().length).toBeGreaterThan(2);
      expect(perm.description.trim().length).toBeGreaterThan(5);
    }

    for (const g of PERMISSION_GROUPS) {
      expect(getPermissionsByGroup(g.id).length).toBeGreaterThan(0);
    }

    // Central admin has every single permission
    expect(DEFAULT_ROLE_PERMISSIONS.central_admin).toHaveLength(ALL_PERMISSIONS.length);

    // Branch manager does not get system-admin-only controls or product permanent deletion by default
    expect(hasPermission(DEFAULT_ROLE_PERMISSIONS.branch_manager, 'inventory_barcode_print')).toBe(true);
    expect(hasPermission(DEFAULT_ROLE_PERMISSIONS.branch_manager, 'inventory_delete')).toBe(false);
    expect(hasPermission(DEFAULT_ROLE_PERMISSIONS.branch_manager, 'branches_sync')).toBe(false);
    expect(hasPermission(DEFAULT_ROLE_PERMISSIONS.branch_manager, 'users_manage')).toBe(false);

    // Accountant gets financial, VAT, attachments, and report export permissions
    expect(hasPermission(DEFAULT_ROLE_PERMISSIONS.accountant, 'fixed_assets_manage')).toBe(true);
    expect(hasPermission(DEFAULT_ROLE_PERMISSIONS.accountant, 'treasury_attachments_view')).toBe(true);
    expect(hasPermission(DEFAULT_ROLE_PERMISSIONS.accountant, 'reports_export')).toBe(true);

    // Cashier gets POS selling/returns/shifts, customer view/manage, inventory view/barcode print
    expect(hasPermission(DEFAULT_ROLE_PERMISSIONS.cashier, 'pos_returns')).toBe(true);
    expect(hasPermission(DEFAULT_ROLE_PERMISSIONS.cashier, 'inventory_barcode_print')).toBe(true);
    expect(hasPermission(DEFAULT_ROLE_PERMISSIONS.cashier, 'inventory_delete')).toBe(false);
    expect(hasPermission(DEFAULT_ROLE_PERMISSIONS.cashier, 'reports_export')).toBe(false);

    // Out-of-stock selling permission is OFF by default for non-admins and ON for central_admin
    expect(hasPermission(DEFAULT_ROLE_PERMISSIONS.central_admin, 'pos_sell_out_of_stock')).toBe(true);
    expect(hasPermission(DEFAULT_ROLE_PERMISSIONS.branch_manager, 'pos_sell_out_of_stock')).toBe(false);
    expect(hasPermission(DEFAULT_ROLE_PERMISSIONS.accountant, 'pos_sell_out_of_stock')).toBe(false);
    expect(hasPermission(DEFAULT_ROLE_PERMISSIONS.cashier, 'pos_sell_out_of_stock')).toBe(false);

    expect(hasAnyPermission(['inventory_barcode_print'], ['inventory_view', 'inventory_barcode_print'])).toBe(true);
    expect(hasAnyPermission(['pos_sell'], ['accounting_view', 'vat_view'])).toBe(false);
  });
});

describe('TURTLE ERP — VAT Sales Lines Report (Product, Barcode, Net, Tax by Date/Branch)', () => {
  it('lists sold and returned products with exact variant barcode, tax value, date filtering, and branch/all-branches scope', async () => {
    const storage = new InMemoryStorageAdapter();
    const engine = new SyncEngine(storage, null);
    let snapshot = buildInitialSeedSnapshot('admin-1');

    const classic = snapshot.products.find((p) => p.id === 'prod-shoe-classic')!;
    const black42Barcode = classic.variantBarcodes!.find((vb) => vb.color === 'أسود' && vb.size === '42')!.barcode;

    // Muscat standard 5% sale on 2026-12-01 (2 * 24.500 = 49.000, VAT = 2.450, total = 51.450)
    const s1 = await engine.enqueueAndApplyLocal(snapshot, {
      idempotencyKey: 'vat-line-sale-mct',
      branchId: 'branch-muscat',
      userId: 'cashier-mct',
      opType: 'create_sale',
      isOfflineMode: false,
      payload: {
        idempotencyKey: 'vat-line-sale-mct',
        branchId: 'branch-muscat',
        docType: 'sale',
        currencyCode: 'OMR',
        taxMode: 'exclusive',
        paymentMethod: 'cash',
        items: [{ productId: 'prod-shoe-classic', color: 'أسود', size: '42', quantity: '2.000' }],
        userId: 'cashier-mct',
        timestamp: '2026-12-01T10:00:00.000Z',
      },
    });
    snapshot = s1.snapshot;

    // Salalah standard 5% sale on 2026-12-05 (1 * 24.500 = 24.500, VAT = 1.225, total = 25.725)
    const s2 = await engine.enqueueAndApplyLocal(snapshot, {
      idempotencyKey: 'vat-line-sale-sll',
      branchId: 'branch-salalah',
      userId: 'cashier-sll',
      opType: 'create_sale',
      isOfflineMode: false,
      payload: {
        idempotencyKey: 'vat-line-sale-sll',
        branchId: 'branch-salalah',
        docType: 'sale',
        currencyCode: 'OMR',
        taxMode: 'exclusive',
        paymentMethod: 'bank',
        items: [{ productId: 'prod-shoe-classic', color: 'أسود', size: '42', quantity: '1.000' }],
        userId: 'cashier-sll',
        timestamp: '2026-12-05T11:30:00.000Z',
      },
    });
    snapshot = s2.snapshot;

    // Muscat return on 2026-12-06 (-1 * 24.500 = -24.500, VAT = -1.225)
    const r1 = await engine.enqueueAndApplyLocal(snapshot, {
      idempotencyKey: 'vat-line-ret-mct',
      branchId: 'branch-muscat',
      userId: 'cashier-mct',
      opType: 'create_return',
      isOfflineMode: false,
      payload: {
        idempotencyKey: 'vat-line-ret-mct',
        branchId: 'branch-muscat',
        docType: 'sale_return',
        originalInvoiceId: s1.snapshot.invoices[0].id,
        currencyCode: 'OMR',
        taxMode: 'exclusive',
        paymentMethod: 'cash',
        items: [{ productId: 'prod-shoe-classic', color: 'أسود', size: '42', quantity: '1.000' }],
        userId: 'cashier-mct',
        timestamp: '2026-12-06T12:00:00.000Z',
      },
    });
    snapshot = r1.snapshot;

    // All branches full range: 3 lines -> net 49.000, VAT 2.450, total 51.450
    const allReport = buildVatSalesLinesReport({
      invoices: snapshot.invoices,
      products: snapshot.products,
      branches: snapshot.branches,
      filters: { branchId: 'all' },
    });
    expect(allReport.rows).toHaveLength(3);
    expect(allReport.rows[0].barcode).toBe(black42Barcode);
    expect(String(allReport.rows[0].productName)).toContain(classic.name);
    expect(allReport.totalsRow?.netOMR).toBe('49.000');
    expect(allReport.totalsRow?.vatOMR).toBe('2.450');
    expect(allReport.totalsRow?.totalOMR).toBe('51.450');

    // Single branch + date filter (Salalah, Dec 4–Dec 6)
    const salalahReport = buildVatSalesLinesReport({
      invoices: snapshot.invoices,
      products: snapshot.products,
      branches: snapshot.branches,
      filters: { branchId: 'branch-salalah', dateFrom: '2026-12-04', dateTo: '2026-12-06' },
    });
    expect(salalahReport.rows).toHaveLength(1);
    expect(salalahReport.rows[0].barcode).toBe(black42Barcode);
    expect(salalahReport.rows[0].netOMR).toBe('24.500');
    expect(salalahReport.rows[0].vatOMR).toBe('1.225');
    expect(salalahReport.rows[0].totalOMR).toBe('25.725');
    expect(String(salalahReport.rows[0].saleDate)).toContain('2026-12-05');

    // Search by barcode
    const byBarcode = buildVatSalesLinesReport({
      invoices: snapshot.invoices,
      products: snapshot.products,
      branches: snapshot.branches,
      filters: { branchId: 'all', searchQuery: black42Barcode },
    });
    expect(byBarcode.rows).toHaveLength(3);

    const noMatch = buildVatSalesLinesReport({
      invoices: snapshot.invoices,
      products: snapshot.products,
      branches: snapshot.branches,
      filters: { branchId: 'all', searchQuery: '9999999999999' },
    });
    expect(noMatch.rows).toHaveLength(0);
  });
});

describe('TURTLE ERP — Treasuries, Bank Accounts, Chart of Accounts & Parties Reports', () => {
  it('exports bank names, account numbers, IBANs, GL account codes, and accurate AR/AP totals', () => {
    const snapshot = buildInitialSeedSnapshot('admin-1');

    // Update a bank treasury with bankName, accountNumber, and IBAN
    const bankTr = snapshot.treasuries.find((t) => t.id === 'trs-mct-bank')!;
    bankTr.bankName = 'بنك مسقط';
    bankTr.accountNumber = '0123-45678901-001';
    bankTr.iban = 'OM430270000000000000001';

    // Add a custom account
    snapshot.accounts.push({
      id: 'acc-bank-ahli',
      code: '1025',
      name: 'حساب البنك الأهلي',
      nameEn: 'Ahli Bank',
      accountType: 'asset',
      subType: 'bank',
      normalBalance: 'debit',
      isSystem: false,
      createdAt: '2026-12-18T08:00:00.000Z',
    });

    // Set customer & supplier balances
    const cust = snapshot.parties.find((p) => p.id === 'pty-cust-1')!;
    cust.balanceOMR = '150.500';
    const sup = snapshot.parties.find((p) => p.id === 'pty-sup-1')!;
    sup.balanceOMR = '60.250';

    const trReport = buildTreasuriesReport({
      treasuries: snapshot.treasuries,
      branches: snapshot.branches,
      accounts: snapshot.accounts,
      branchId: 'branch-muscat',
      treasuryType: 'bank',
    });
    expect(trReport.rows).toHaveLength(1);
    expect(trReport.rows[0].bankName).toBe('بنك مسقط');
    expect(trReport.rows[0].accountNumber).toBe('0123-45678901-001');
    expect(trReport.rows[0].iban).toBe('OM430270000000000000001');
    expect(String(trReport.rows[0].glAccount)).toContain('1020');
    expect(trReport.totalsRow?.balanceOMR).toBe('14250.000');

    const trSearch = buildTreasuriesReport({
      treasuries: snapshot.treasuries,
      branches: snapshot.branches,
      accounts: snapshot.accounts,
      branchId: 'all',
      searchQuery: '0123-45678901',
    });
    expect(trSearch.rows).toHaveLength(1);

    const accReport = buildAccountsReport({
      accounts: snapshot.accounts,
      treasuries: snapshot.treasuries,
      searchQuery: '1025',
    });
    expect(accReport.rows).toHaveLength(1);
    expect(accReport.rows[0].code).toBe('1025');
    expect(accReport.rows[0].kind).toBe('مخصص');

    const ptyReport = buildPartiesReport({
      parties: snapshot.parties,
      branches: snapshot.branches,
      branchId: 'branch-muscat',
    });
    expect(ptyReport.rows).toHaveLength(2);
    expect(ptyReport.totalsRow?.balanceOMR).toBe('90.250'); // 150.500 - 60.250
  });
});

describe('TURTLE ERP — Dashboard Period & Date Range Helpers', () => {
  it('resolves today, this_week (starting Sunday), this_month, custom, and full period accurately', () => {
    // 2026-12-23 is a Wednesday (getDay() === 3) -> week starts Sunday 2026-12-20
    const wednesday = new Date(2026, 11, 23, 14, 30, 0);

    const today = resolvePeriodDateRange('today', wednesday);
    expect(today).toEqual({ dateFrom: '2026-12-23', dateTo: '2026-12-23', isReversed: false });

    const week = resolvePeriodDateRange('this_week', wednesday);
    expect(week).toEqual({ dateFrom: '2026-12-20', dateTo: '2026-12-23', isReversed: false });

    const month = resolvePeriodDateRange('this_month', wednesday);
    expect(month).toEqual({ dateFrom: '2026-12-01', dateTo: '2026-12-23', isReversed: false });

    const all = resolvePeriodDateRange('all', wednesday);
    expect(all).toEqual({ dateFrom: undefined, dateTo: undefined, isReversed: false });

    const reversedCustom = resolvePeriodDateRange('custom', wednesday, '2026-12-25', '2026-12-10');
    expect(reversedCustom).toEqual({ dateFrom: '2026-12-10', dateTo: '2026-12-25', isReversed: true });

    expect(matchesIsoDateRange('2026-12-20T08:00:00.000Z', week.dateFrom, week.dateTo)).toBe(true);
    expect(matchesIsoDateRange('2026-12-19T23:59:59.000Z', week.dateFrom, week.dateTo)).toBe(false);
    expect(matchesIsoDateRange('2026-12-23T19:00:00.000Z', week.dateFrom, week.dateTo)).toBe(true);
    expect(matchesIsoDateRange(undefined, week.dateFrom, week.dateTo)).toBe(false);
    expect(matchesIsoDateRange(undefined, all.dateFrom, all.dateTo)).toBe(true);

    expect(formatDashboardPeriodLabel('all', all)).toBe('كامل الفترة');
    expect(formatDashboardPeriodLabel('today', today)).toContain('2026-12-23');
    expect(formatDashboardPeriodLabel('this_week', week)).toContain('2026-12-20');
  });
});

describe('TURTLE ERP — Company Logo Branding', () => {
  it('sets the bundled logo in seed data, resolves fallbacks, and embeds logo in barcode labels when enabled', () => {
    const snapshot = buildInitialSeedSnapshot();
    expect(snapshot.companyProfile?.logoDataUrl).toBe(DEFAULT_COMPANY_LOGO_URL);
    expect(resolveCompanyLogoUrl(undefined)).toBe(DEFAULT_COMPANY_LOGO_URL);
    expect(resolveCompanyLogoUrl('   ')).toBe(DEFAULT_COMPANY_LOGO_URL);
    expect(resolveCompanyLogoUrl('https://cdn.example.com/logo.png')).toBe('https://cdn.example.com/logo.png');

    const html = buildBarcodeSheetHtml({
      product: snapshot.products[0],
      items: [{ barcode: snapshot.products[0].barcode!, copies: 2 }],
      options: {
        showName: true,
        showImage: false,
        showColor: false,
        showSize: false,
        showPrice: true,
        showSku: false,
        labelBorder: true,
        gridPresetId: '3x8',
        companyName: snapshot.companyProfile?.companyName,
        showCompanyName: true,
        companyLogoUrl: snapshot.companyProfile?.logoDataUrl,
        showCompanyLogo: true,
      },
    });
    expect(html).toContain('class="brand-logo"');
    expect(html).toContain(DEFAULT_COMPANY_LOGO_URL);
  });

  it('builds organized RTL Arabic PDF report HTML with logo, totals, and safe PDF filenames', () => {
    const snapshot = buildInitialSeedSnapshot();
    const dataset = buildTreasuriesReport({
      treasuries: snapshot.treasuries,
      branches: snapshot.branches,
      accounts: snapshot.accounts,
      branchId: 'all',
    });
    const html = buildOrganizedPdfReportHtml(dataset, {
      companyProfile: snapshot.companyProfile,
      branchScopeLabel: 'جميع الفروع',
      dateRangeLabel: 'كامل الفترة',
      generatedAt: '2026-12-20T12:00:00.000Z',
    });

    expect(html).toContain('dir="rtl"');
    expect(html).toContain(DEFAULT_COMPANY_LOGO_URL);
    expect(html).toContain('TURTLE ERP للأحذية');
    expect(html).toContain('جميع الفروع');
    expect(html).toContain('<tfoot>');

    expect(sanitizePdfFilename('report:sales/2026?.pdf')).toBe('report-sales-2026-.pdf');
    expect(sanitizePdfFilename('invoice INV-001')).toBe('invoice-INV-001.pdf');
  });

  it('builds structured stock receipt, stocktake, and transfer reports ready for Excel and PDF export', () => {
    const snapshot = buildInitialSeedSnapshot();
    const rcv = buildStockReceiptVoucherReport({
      branches: snapshot.branches,
      voucher: {
        voucherNumber: 'RCV-1001',
        branchId: 'branch-muscat',
        status: 'delivered',
        supplierName: 'مورد الجلديات',
        notes: 'توريد شتوي',
        createdAt: '2026-12-20T09:00:00.000Z',
        deliveredAt: '2026-12-20T10:00:00.000Z',
        totalQty: '5.000',
        totalCostOMR: '60.000',
        lines: [
          {
            id: 'l1',
            productId: snapshot.products[0].id,
            productName: snapshot.products[0].name,
            sku: snapshot.products[0].sku,
            scannedBarcode: snapshot.products[0].barcode,
            color: 'أسود',
            size: '42',
            quantity: '5.000',
            unitCostOMR: '12.000',
            lineCostOMR: '60.000',
          },
        ],
      },
    });
    expect(rcv.totalsRow?.quantity).toBe('5.000');
    expect(rcv.totalsRow?.lineCostOMR).toBe('60.000');

    const st = buildStocktakeSheetReport({
      branchName: 'فرع مسقط الرئيسي',
      rows: [
        {
          productName: snapshot.products[0].name,
          bookQty: '10.000',
          countedQty: '8.000',
          varianceQty: '-2.000',
          varianceCostOMR: '-24.000',
        },
      ],
    });
    expect(st.totalsRow?.varianceQty).toBe('-2.000');
    expect(st.totalsRow?.varianceCostOMR).toBe('-24.000');

    const tr = buildTransferVoucherReport({
      transferNumber: 'TRF-2001',
      fromBranchName: 'فرع مسقط الرئيسي',
      toBranchName: 'فرع صلالة التجاري',
      statusLabel: 'مكتمل (FIFO)',
      rows: [
        {
          productName: snapshot.products[0].name,
          quantity: '3.000',
          totalCostOMR: '36.000',
        },
      ],
    });
    expect(tr.totalsRow?.quantity).toBe('3.000');
    expect(tr.totalsRow?.totalCostOMR).toBe('36.000');

    const pdfHtml = buildOrganizedPdfReportHtml(tr, {
      companyProfile: snapshot.companyProfile,
      branchScopeLabel: 'فرع مسقط الرئيسي',
      dateRangeLabel: '2026-12-20',
    });
    expect(pdfHtml).toContain('TRF-2001');
    expect(pdfHtml).toContain(DEFAULT_COMPANY_LOGO_URL);
  });

  it('denies access before authentication and whenever the session is locked or disabled', () => {
    expect(
      isSessionAuthorized({
        hasGoogleUser: false,
        hasActiveOperator: false,
        sessionLocked: false,
        accountDisabled: false,
      }),
    ).toBe(false);
    expect(
      isSessionAuthorized({
        hasGoogleUser: true,
        hasActiveOperator: false,
        sessionLocked: true,
        accountDisabled: false,
      }),
    ).toBe(false);
    expect(
      isSessionAuthorized({
        hasGoogleUser: true,
        hasActiveOperator: false,
        sessionLocked: false,
        accountDisabled: true,
      }),
    ).toBe(false);
    expect(
      isSessionAuthorized({
        hasGoogleUser: false,
        hasActiveOperator: true,
        sessionLocked: true,
        accountDisabled: false,
      }),
    ).toBe(false);
    expect(
      isSessionAuthorized({
        hasGoogleUser: true,
        hasActiveOperator: false,
        sessionLocked: false,
        accountDisabled: false,
      }),
    ).toBe(true);
    expect(
      isSessionAuthorized({
        hasGoogleUser: false,
        hasActiveOperator: true,
        sessionLocked: false,
        accountDisabled: false,
      }),
    ).toBe(true);
  });

  it('flushes shortfall conflicts to the server, truncates notes to 240 chars, recovers legacy stranded conflicts, resolves them, and retries failures', async () => {
    const storage = new InMemoryStorageAdapter();
    let shouldFail = false;
    const committedKeys: string[] = [];
    const server: RemoteCommitProvider = {
      async commitSyncItem(item) {
        if (shouldFail) throw new Error('network timeout');
        committedKeys.push(item.idempotencyKey);
        return { alreadyConfirmed: false };
      },
    };

    const engine = new SyncEngine(storage, server);
    let snapshot = buildInitialSeedSnapshot('admin-1');
    await storage.saveSnapshot(snapshot);

    // 1. Truncation respects Firestore 240-char constraint
    const longNote = 'ت'.repeat(300);
    expect(truncateConflictNote(longNote)?.length).toBe(240);

    // 2. Without pos_sell_out_of_stock permission, selling more than available stock is strictly rejected
    await expect(
      engine.enqueueAndApplyLocal(snapshot, {
        idempotencyKey: 'blocked-out-of-stock-1',
        branchId: 'branch-muscat',
        userId: 'cashier-mct',
        opType: 'create_sale',
        isOfflineMode: false,
        payload: {
          idempotencyKey: 'blocked-out-of-stock-1',
          branchId: 'branch-muscat',
          docType: 'sale',
          currencyCode: 'OMR',
          taxMode: 'exclusive',
          paymentMethod: 'cash',
          items: [{ productId: 'prod-shoe-classic', color: 'أسود', size: '42', quantity: '999.000' }],
          userId: 'cashier-mct',
          timestamp: '2026-12-20T09:59:00.000Z',
        },
      }),
    ).rejects.toThrow(/البيع بدون توفر مخزون/);

    // 3. With allowOutOfStockSale=true, online sale exceeding branch variant stock records a conflict note and stays 'pending' so it flushes
    const op = await engine.enqueueAndApplyLocal(snapshot, {
      idempotencyKey: 'online-conflict-1',
      branchId: 'branch-muscat',
      userId: 'cashier-mct',
      opType: 'create_sale',
      isOfflineMode: false,
      allowOutOfStockSale: true,
      payload: {
        idempotencyKey: 'online-conflict-1',
        branchId: 'branch-muscat',
        docType: 'sale',
        currencyCode: 'OMR',
        taxMode: 'exclusive',
        paymentMethod: 'cash',
        items: [{ productId: 'prod-shoe-classic', color: 'أسود', size: '42', quantity: '999.000' }],
        userId: 'cashier-mct',
        timestamp: '2026-12-20T10:00:00.000Z',
      },
    });
    snapshot = op.snapshot;
    expect(op.queueItem.status).toBe('pending');
    expect(op.queueItem.conflictResolutionNote).toContain('تعارض مخزون');

    const flush1 = await engine.flushSyncQueue(snapshot, true);
    snapshot = flush1.snapshot;
    expect(committedKeys).toContain('online-conflict-1');
    expect(flush1.conflictCount).toBe(1);
    expect(flush1.failedCount).toBe(0);
    const syncedConflict = flush1.queue.find((q) => q.id === 'online-conflict-1');
    expect(syncedConflict?.status).toBe('conflict');
    expect(syncedConflict?.confirmedAt).toBeTruthy();
    const conflictInv = snapshot.invoices.find((i) => i.idempotencyKey === 'online-conflict-1');
    expect(conflictInv?.status).toBe('conflict_adjusted');
    const conflictJe = snapshot.journalEntries.find((j) => j.sourceDocId === conflictInv?.id);
    expect(conflictJe?.status).toBe('posted');

    // 3. Resolving the conflict updates queue item to confirmed + resolvedAt and invoice to confirmed
    const resolved = await engine.resolveConflictItem(
      snapshot,
      'online-conflict-1',
      'تم توريد الكمية الناقصة',
      true,
    );
    snapshot = resolved.snapshot;
    expect(resolved.resolved).toBe(true);
    expect(resolved.resolvedInvoiceId).toBe(conflictInv?.id);
    expect(resolved.queue.find((q) => q.id === 'online-conflict-1')?.status).toBe('confirmed');
    expect(resolved.queue.find((q) => q.id === 'online-conflict-1')?.resolvedAt).toBeTruthy();
    expect(snapshot.invoices.find((i) => i.id === conflictInv?.id)?.status).toBe('confirmed');

    // 4. Legacy stranded conflict (status='conflict' without confirmedAt) is flushed on next sync
    await storage.enqueueOperation({
      id: 'legacy-stranded-1',
      idempotencyKey: 'legacy-stranded-1',
      sequenceNumber: 99,
      branchId: 'branch-muscat',
      userId: 'cashier-mct',
      opType: 'create_sale',
      payload: {},
      status: 'conflict',
      retryCount: 0,
      conflictResolutionNote: 'تعارض قديم غير مرفوع',
      createdAt: '2026-12-20T10:05:00.000Z',
    });
    const flushLegacy = await engine.flushSyncQueue(snapshot, true);
    expect(committedKeys).toContain('legacy-stranded-1');
    expect(flushLegacy.queue.find((q) => q.id === 'legacy-stranded-1')?.confirmedAt).toBeTruthy();

    // 5. Failed sync item reports failedCount and recovers cleanly on retryQueueItem
    shouldFail = true;
    const opFail = await engine.enqueueAndApplyLocal(flushLegacy.snapshot, {
      idempotencyKey: 'retry-sale-1',
      branchId: 'branch-muscat',
      userId: 'cashier-mct',
      opType: 'create_sale',
      isOfflineMode: false,
      payload: {
        idempotencyKey: 'retry-sale-1',
        branchId: 'branch-muscat',
        docType: 'sale',
        currencyCode: 'OMR',
        taxMode: 'exclusive',
        paymentMethod: 'cash',
        items: [{ productId: 'prod-shoe-med', color: 'أسود', size: '41', quantity: '1.000' }],
        userId: 'cashier-mct',
        timestamp: '2026-12-20T10:10:00.000Z',
      },
    });
    const failedFlush = await engine.flushSyncQueue(opFail.snapshot, true);
    expect(failedFlush.failedCount).toBe(1);
    expect(failedFlush.lastErrorMessage).toBe('network timeout');
    expect(failedFlush.queue.find((q) => q.id === 'retry-sale-1')?.errorMessage).toBe('network timeout');

    shouldFail = false;
    const retried = await engine.retryQueueItem(failedFlush.snapshot, 'retry-sale-1', true);
    expect(retried.failedCount).toBe(0);
    expect(retried.syncedCount).toBe(1);
    expect(retried.queue.find((q) => q.id === 'retry-sale-1')?.status).toBe('confirmed');
    expect(retried.queue.find((q) => q.id === 'retry-sale-1')?.errorMessage).toBeUndefined();
  });

  it('enforces central_admin-only delete_invoice with independent financial and inventory options', async () => {
    const storage = new InMemoryStorageAdapter();
    const engine = new SyncEngine(storage, null);
    let snapshot = buildInitialSeedSnapshot('admin-1');
    const initialCash = snapshot.treasuries.find(
      (t) => t.branchId === 'branch-muscat' && t.treasuryType === 'cash',
    )!.balanceOMR;
    const initialStock = getBranchProductStock(
      snapshot.inventoryLayers,
      'branch-muscat',
      'prod-shoe-classic',
      'أسود',
      '42',
    ).totalQty;

    // Create a cash sale of 2 pairs
    const saleOp = await engine.enqueueAndApplyLocal(snapshot, {
      idempotencyKey: 'del-test-sale-1',
      branchId: 'branch-muscat',
      userId: 'admin-1',
      opType: 'create_sale',
      isOfflineMode: false,
      payload: {
        idempotencyKey: 'del-test-sale-1',
        branchId: 'branch-muscat',
        docType: 'sale',
        currencyCode: 'OMR',
        taxMode: 'exclusive',
        paymentMethod: 'cash',
        items: [{ productId: 'prod-shoe-classic', color: 'أسود', size: '42', quantity: '2.000' }],
        userId: 'admin-1',
        timestamp: '2026-12-20T11:00:00.000Z',
      },
    });
    snapshot = saleOp.snapshot;
    const saleInv = snapshot.invoices.find((i) => i.idempotencyKey === 'del-test-sale-1')!;

    // 1. Non-admin delete is strictly rejected
    await expect(
      engine.enqueueAndApplyLocal(snapshot, {
        idempotencyKey: 'del-nonadmin-1',
        branchId: 'branch-muscat',
        userId: 'cashier-mct',
        opType: 'delete_invoice',
        isOfflineMode: false,
        isCentralAdmin: false,
        payload: {
          idempotencyKey: 'del-nonadmin-1',
          invoiceId: saleInv.id,
          branchId: 'branch-muscat',
          applyFinancialImpact: true,
          applyInventoryImpact: true,
          userId: 'cashier-mct',
          timestamp: '2026-12-20T11:01:00.000Z',
        },
      }),
    ).rejects.toThrow(/مدير النظام فقط/);

    // 2. Admin deletes sale with BOTH financial and inventory impacts enabled
    const delSaleOp = await engine.enqueueAndApplyLocal(snapshot, {
      idempotencyKey: 'del-admin-sale-1',
      branchId: 'branch-muscat',
      userId: 'admin-1',
      opType: 'delete_invoice',
      isOfflineMode: false,
      isCentralAdmin: true,
      payload: {
        idempotencyKey: 'del-admin-sale-1',
        invoiceId: saleInv.id,
        branchId: 'branch-muscat',
        applyFinancialImpact: true,
        applyInventoryImpact: true,
        reason: 'إدخال تجريبي',
        userId: 'admin-1',
        timestamp: '2026-12-20T11:02:00.000Z',
      },
    });
    snapshot = delSaleOp.snapshot;
    expect(snapshot.invoices.find((i) => i.id === saleInv.id)).toBeUndefined();
    expect(
      snapshot.treasuries.find((t) => t.branchId === 'branch-muscat' && t.treasuryType === 'cash')!.balanceOMR,
    ).toBe(initialCash);
    expect(
      getBranchProductStock(snapshot.inventoryLayers, 'branch-muscat', 'prod-shoe-classic', 'أسود', '42').totalQty,
    ).toBe(initialStock);
    expect(computeFinancialStatements(snapshot.journalEntries, snapshot.accounts).trialBalance.isBalanced).toBe(true);

    // 3. Create a cash purchase of 5 pairs, then delete WITH financial impact only (keep inventory intact)
    const purOp = await engine.enqueueAndApplyLocal(snapshot, {
      idempotencyKey: 'del-test-pur-1',
      branchId: 'branch-muscat',
      userId: 'admin-1',
      opType: 'create_purchase',
      isOfflineMode: false,
      payload: {
        idempotencyKey: 'del-test-pur-1',
        branchId: 'branch-muscat',
        docType: 'purchase',
        currencyCode: 'OMR',
        taxMode: 'exclusive',
        paymentMethod: 'cash',
        items: [{ productId: 'prod-shoe-classic', color: 'أسود', size: '42', quantity: '5.000', unitPriceForeignOrOMR: '10.000' }],
        userId: 'admin-1',
        timestamp: '2026-12-20T11:05:00.000Z',
      },
    });
    snapshot = purOp.snapshot;
    const purInv = snapshot.invoices.find((i) => i.idempotencyKey === 'del-test-pur-1')!;
    const stockAfterPur = getBranchProductStock(
      snapshot.inventoryLayers,
      'branch-muscat',
      'prod-shoe-classic',
      'أسود',
      '42',
    ).totalQty;

    const delPurFinOnly = await engine.enqueueAndApplyLocal(snapshot, {
      idempotencyKey: 'del-admin-pur-fin',
      branchId: 'branch-muscat',
      userId: 'admin-1',
      opType: 'delete_invoice',
      isOfflineMode: false,
      isCentralAdmin: true,
      payload: {
        idempotencyKey: 'del-admin-pur-fin',
        invoiceId: purInv.id,
        branchId: 'branch-muscat',
        applyFinancialImpact: true,
        applyInventoryImpact: false,
        userId: 'admin-1',
        timestamp: '2026-12-20T11:06:00.000Z',
      },
    });
    snapshot = delPurFinOnly.snapshot;
    expect(snapshot.invoices.find((i) => i.id === purInv.id)).toBeUndefined();
    expect(
      snapshot.treasuries.find((t) => t.branchId === 'branch-muscat' && t.treasuryType === 'cash')!.balanceOMR,
    ).toBe(initialCash);
    // Inventory MUST remain untouched because applyInventoryImpact=false
    expect(
      getBranchProductStock(snapshot.inventoryLayers, 'branch-muscat', 'prod-shoe-classic', 'أسود', '42').totalQty,
    ).toBe(stockAfterPur);
    expect(computeFinancialStatements(snapshot.journalEntries, snapshot.accounts).trialBalance.isBalanced).toBe(true);
  });
});

describe('TURTLE ERP — Cloud Product Image Sync Filtering', () => {
  it('preserves compact uploaded data:image URLs and remote URLs while enforcing per-image and total Firestore budgets', () => {
    const smallDataImg = `data:image/jpeg;base64,${'A'.repeat(20_000)}`;
    const httpImg = 'https://cdn.example.com/shoe-1.jpg';
    const relativeImg = '/assets/default-shoe.png';
    const oversizedDataImg = `data:image/jpeg;base64,${'B'.repeat(MAX_CLOUD_PRODUCT_IMAGE_DATA_URL_LENGTH + 100)}`;
    const unsafeImg = 'javascript:alert(1)';

    const filtered = filterCloudSyncImages([
      smallDataImg,
      httpImg,
      relativeImg,
      oversizedDataImg,
      unsafeImg,
    ]);
    expect(filtered).toEqual([smallDataImg, httpImg, relativeImg]);

    // Total payload cap prevents exceeding Firestore's 1 MiB doc limit
    const chunk = `data:image/jpeg;base64,${'C'.repeat(150_000)}`;
    const many = [chunk, chunk, chunk, chunk, chunk, chunk];
    const capped = filterCloudSyncImages(many)!;
    const totalLen = capped.reduce((acc, s) => acc + s.length, 0);
    expect(capped.length).toBeGreaterThanOrEqual(3);
    expect(capped.length).toBeLessThan(many.length);
    expect(totalLen).toBeLessThanOrEqual(MAX_CLOUD_PRODUCT_IMAGES_TOTAL_LENGTH);
  });
});

describe('TURTLE ERP — Customer One-Time Loyalty Rewards', () => {
  it('earns reward only at/above admin threshold, redeems once with balanced accounting, blocks reuse, and restores on delete', async () => {
    const storage = new InMemoryStorageAdapter();
    const engine = new SyncEngine(storage, null);
    let snapshot = buildInitialSeedSnapshot('admin-1');

    snapshot.parties.push({
      id: 'pty-cust-rwd',
      branchId: 'branch-muscat',
      partyType: 'customer',
      name: 'خالد المعمري',
      phone: '92345678',
      balanceOMR: '0.000',
      createdAt: '2026-12-21T00:00:00.000Z',
    });

    snapshot.loyaltyConfig = {
      enabled: true,
      minPurchaseOMR: '50.000',
      rewardPercent: '10.000',
      updatedAt: '2026-12-21T00:00:00.000Z',
      updatedBy: 'admin-1',
    };

    const cashBefore = snapshot.treasuries.find(
      (t) => t.branchId === 'branch-muscat' && t.treasuryType === 'cash',
    )!.balanceOMR;

    // 1. Sale below threshold (1 x 22.000 OMR zero-rated = 22.000 < 50.000) -> NO reward
    const belowOp = await engine.enqueueAndApplyLocal(snapshot, {
      idempotencyKey: 'rwd-sale-below',
      branchId: 'branch-muscat',
      userId: 'cashier-mct',
      opType: 'create_sale',
      isOfflineMode: false,
      payload: {
        idempotencyKey: 'rwd-sale-below',
        branchId: 'branch-muscat',
        docType: 'sale',
        partyId: 'pty-cust-rwd',
        partyName: 'خالد المعمري',
        partyPhone: '92345678',
        currencyCode: 'OMR',
        taxMode: 'exclusive',
        paymentMethod: 'cash',
        items: [{ productId: 'prod-shoe-med', color: 'أسود', size: '41', quantity: '1.000' }],
        userId: 'cashier-mct',
        timestamp: '2026-12-21T08:00:00.000Z',
      },
    });
    snapshot = belowOp.snapshot;
    expect(snapshot.customerRewards ?? []).toHaveLength(0);

    // 2. Sale at/above threshold (3 x 22.000 OMR zero-rated = 66.000 >= 50.000) -> earns 6.600 OMR (10%)
    const earnOp = await engine.enqueueAndApplyLocal(snapshot, {
      idempotencyKey: 'rwd-sale-earn',
      branchId: 'branch-muscat',
      userId: 'cashier-mct',
      opType: 'create_sale',
      isOfflineMode: false,
      payload: {
        idempotencyKey: 'rwd-sale-earn',
        branchId: 'branch-muscat',
        docType: 'sale',
        partyId: 'pty-cust-rwd',
        partyName: 'خالد المعمري',
        partyPhone: '92345678',
        currencyCode: 'OMR',
        taxMode: 'exclusive',
        paymentMethod: 'cash',
        items: [{ productId: 'prod-shoe-med', color: 'أسود', size: '41', quantity: '3.000' }],
        userId: 'cashier-mct',
        timestamp: '2026-12-21T09:00:00.000Z',
      },
    });
    snapshot = earnOp.snapshot;
    const earnInv = snapshot.invoices.find((i) => i.idempotencyKey === 'rwd-sale-earn')!;
    expect(earnInv.totalOMR).toBe('66.000');
    expect(earnInv.earnedRewardOMR).toBe('6.600');
    expect(snapshot.customerRewards).toHaveLength(1);
    const reward = snapshot.customerRewards![0];
    expect(reward.status).toBe('available');
    expect(reward.amountOMR).toBe('6.600');

    // 3. Redeem reward on next sale (1 x 22.000 - 6.600 = 15.400 OMR payable)
    const redeemOp = await engine.enqueueAndApplyLocal(snapshot, {
      idempotencyKey: 'rwd-sale-redeem',
      branchId: 'branch-muscat',
      userId: 'cashier-mct',
      opType: 'create_sale',
      isOfflineMode: false,
      payload: {
        idempotencyKey: 'rwd-sale-redeem',
        branchId: 'branch-muscat',
        docType: 'sale',
        partyId: 'pty-cust-rwd',
        partyName: 'خالد المعمري',
        partyPhone: '92345678',
        currencyCode: 'OMR',
        taxMode: 'exclusive',
        paymentMethod: 'cash',
        appliedRewardId: reward.id,
        items: [{ productId: 'prod-shoe-med', color: 'أسود', size: '41', quantity: '1.000' }],
        userId: 'cashier-mct',
        timestamp: '2026-12-21T10:00:00.000Z',
      },
    });
    snapshot = redeemOp.snapshot;
    const redeemInv = snapshot.invoices.find((i) => i.idempotencyKey === 'rwd-sale-redeem')!;
    expect(redeemInv.rewardDiscountOMR).toBe('6.600');
    expect(redeemInv.totalOMR).toBe('15.400');

    // Reward is now strictly redeemed
    const updatedReward = snapshot.customerRewards!.find((r) => r.id === reward.id)!;
    expect(updatedReward.status).toBe('redeemed');
    expect(updatedReward.redeemedInvoiceId).toBe(redeemInv.id);

    // Cash increased by 22 + 66 + 15.400 = 103.400 OMR
    const cashAfter = snapshot.treasuries.find(
      (t) => t.branchId === 'branch-muscat' && t.treasuryType === 'cash',
    )!.balanceOMR;
    expect(cashAfter).toBe(addOMR(cashBefore, '103.400'));

    // Journal entry debited acc-loyalty-exp and trial balance stays strictly balanced
    const redeemJe = snapshot.journalEntries.find((j) => j.sourceDocId === redeemInv.id)!;
    expect(redeemJe.lines.some((l) => l.accountId === 'acc-loyalty-exp' && l.debitOMR === '6.600')).toBe(true);
    expect(computeFinancialStatements(snapshot.journalEntries, snapshot.accounts).trialBalance.isBalanced).toBe(true);

    // 4. Attempting to redeem the SAME one-time reward again MUST throw
    await expect(
      engine.enqueueAndApplyLocal(snapshot, {
        idempotencyKey: 'rwd-sale-reuse-blocked',
        branchId: 'branch-muscat',
        userId: 'cashier-mct',
        opType: 'create_sale',
        isOfflineMode: false,
        payload: {
          idempotencyKey: 'rwd-sale-reuse-blocked',
          branchId: 'branch-muscat',
          docType: 'sale',
          partyId: 'pty-cust-rwd',
          partyName: 'خالد المعمري',
          partyPhone: '92345678',
          currencyCode: 'OMR',
          taxMode: 'exclusive',
          paymentMethod: 'cash',
          appliedRewardId: reward.id,
          items: [{ productId: 'prod-shoe-med', color: 'أسود', size: '41', quantity: '1.000' }],
          userId: 'cashier-mct',
          timestamp: '2026-12-21T10:05:00.000Z',
        },
      }),
    ).rejects.toThrow();

    // 5. Editing the redeemed invoice keeps journal & trial balance strictly balanced
    const editRes = await engine.enqueueAndApplyLocal(snapshot, {
      idempotencyKey: 'rwd-edit-redeem',
      branchId: 'branch-muscat',
      userId: 'admin-1',
      opType: 'edit_invoice',
      isOfflineMode: false,
      payload: {
        idempotencyKey: 'rwd-edit-redeem',
        invoiceId: redeemInv.id,
        branchId: 'branch-muscat',
        partyId: 'pty-cust-rwd',
        partyName: 'خالد المعمري',
        partyPhone: '92345678',
        currencyCode: 'OMR',
        taxMode: 'exclusive',
        paymentMethod: 'cash',
        items: [{ productId: 'prod-shoe-med', color: 'أسود', size: '41', quantity: '2.000' }],
        userId: 'admin-1',
        timestamp: '2026-12-21T10:10:00.000Z',
      },
    });
    snapshot = editRes.snapshot;
    const editedRedeemInv = snapshot.invoices.find((i) => i.id === redeemInv.id)!;
    expect(editedRedeemInv.rewardDiscountOMR).toBe('6.600');
    expect(editedRedeemInv.totalOMR).toBe('37.400'); // 44.000 - 6.600
    expect(computeFinancialStatements(snapshot.journalEntries, snapshot.accounts).trialBalance.isBalanced).toBe(true);

    // 6. Deleting the redeeming invoice restores reward to available; deleting earning invoice cancels it
    const delRedeem = await engine.enqueueAndApplyLocal(snapshot, {
      idempotencyKey: 'rwd-del-redeem',
      branchId: 'branch-muscat',
      userId: 'admin-1',
      opType: 'delete_invoice',
      isOfflineMode: false,
      isCentralAdmin: true,
      payload: {
        idempotencyKey: 'rwd-del-redeem',
        invoiceId: redeemInv.id,
        branchId: 'branch-muscat',
        applyFinancialImpact: true,
        applyInventoryImpact: true,
        userId: 'admin-1',
        timestamp: '2026-12-21T10:20:00.000Z',
      },
    });
    snapshot = delRedeem.snapshot;
    expect(snapshot.customerRewards!.find((r) => r.id === reward.id)!.status).toBe('available');
    expect(snapshot.customerRewards!.find((r) => r.id === reward.id)!.redeemedInvoiceId).toBeUndefined();

    const delEarn = await engine.enqueueAndApplyLocal(snapshot, {
      idempotencyKey: 'rwd-del-earn',
      branchId: 'branch-muscat',
      userId: 'admin-1',
      opType: 'delete_invoice',
      isOfflineMode: false,
      isCentralAdmin: true,
      payload: {
        idempotencyKey: 'rwd-del-earn',
        invoiceId: earnInv.id,
        branchId: 'branch-muscat',
        applyFinancialImpact: true,
        applyInventoryImpact: true,
        userId: 'admin-1',
        timestamp: '2026-12-21T10:25:00.000Z',
      },
    });
    snapshot = delEarn.snapshot;
    expect(snapshot.customerRewards!.find((r) => r.id === reward.id)!.status).toBe('cancelled');
    expect(computeFinancialStatements(snapshot.journalEntries, snapshot.accounts).trialBalance.isBalanced).toBe(true);
  });
});

describe('TURTLE ERP — Sales Employee Monthly & Yearly Commissions', () => {
  it('computes net monthly and yearly rewards with returns deduction, targets, overrides, and disabled mode', () => {
    const baseSnapshot = buildInitialSeedSnapshot('admin-1');
    const makeInv = (overrides: Partial<typeof baseSnapshot.invoices[number]>) => ({
      id: `inv-${Math.random()}`,
      idempotencyKey: `key-${Math.random()}`,
      branchId: 'branch-muscat',
      invoiceNumber: 'INV-TEST',
      docType: 'sale' as const,
      currencyCode: 'OMR',
      exchangeRateToOMR: '1.000000',
      taxMode: 'exclusive' as const,
      subtotalOMR: '0.000',
      vatAmountOMR: '0.000',
      totalOMR: '0.000',
      cogsOMR: '0.000',
      paymentMethod: 'cash' as const,
      status: 'confirmed' as const,
      syncOrigin: 'online' as const,
      lines: [],
      createdBy: 'emp-1',
      createdAt: '2026-12-15T10:00:00.000Z',
      ...overrides,
    });

    const invoices = [
      // emp-1: Nov 2026 sale 100.000, Dec 2026 sale 250.000, Dec 2026 return 50.000 => Dec net 200.000, Year net 300.000
      makeInv({ id: 'i1', createdBy: 'emp-1', docType: 'sale', totalOMR: '100.000', createdAt: '2026-11-10T10:00:00.000Z' }),
      makeInv({ id: 'i2', createdBy: 'emp-1', docType: 'sale', totalOMR: '250.000', createdAt: '2026-12-05T10:00:00.000Z' }),
      makeInv({ id: 'i3', createdBy: 'emp-1', docType: 'sale_return', totalOMR: '50.000', createdAt: '2026-12-08T10:00:00.000Z' }),
      // Purchases MUST be excluded
      makeInv({ id: 'i4', createdBy: 'emp-1', docType: 'purchase', totalOMR: '999.000', createdAt: '2026-12-09T10:00:00.000Z' }),
      // emp-1: 2025 sale MUST be excluded from 2026
      makeInv({ id: 'i5', createdBy: 'emp-1', docType: 'sale', totalOMR: '400.000', createdAt: '2025-12-20T10:00:00.000Z' }),
      // emp-2: Dec 2026 sale 500.000 (custom rate 5%), Nov returns exceed sales (floored at 0)
      makeInv({ id: 'i6', createdBy: 'emp-2', docType: 'sale', totalOMR: '500.000', createdAt: '2026-12-12T10:00:00.000Z' }),
      makeInv({ id: 'i7', createdBy: 'emp-2', docType: 'sale_return', totalOMR: '80.000', createdAt: '2026-11-12T10:00:00.000Z' }),
    ];

    const users = [
      { uid: 'emp-1', email: 'e1@test.com', displayName: 'علي الحارثي', role: 'cashier' as const, branchId: 'branch-muscat', active: true, createdAt: '2026-01-01T00:00:00.000Z' },
      { uid: 'emp-2', email: 'e2@test.com', displayName: 'سالم البلوشي', role: 'cashier' as const, branchId: 'branch-muscat', active: true, createdAt: '2026-01-01T00:00:00.000Z' },
    ];

    const config = {
      enabled: true,
      defaultPercent: '2.500',
      monthlyTargetOMR: '150.000',
      yearlyTargetOMR: '400.000',
      employeeOverrides: { 'emp-2': '5.000' },
      updatedAt: '2026-12-01T00:00:00.000Z',
    };

    const emp1 = computeEmployeeCommissionReport({
      invoices,
      config,
      employeeId: 'emp-1',
      employeeName: 'علي الحارثي',
      year: 2026,
      month: 12,
    });
    expect(emp1.ratePercent).toBe('2.500');
    expect(emp1.hasCustomRate).toBe(false);
    // Dec 2026: net 200.000 >= 150.000 target -> 200 * 2.5% = 5.000
    expect(emp1.monthly.grossSalesOMR).toBe('250.000');
    expect(emp1.monthly.returnsOMR).toBe('50.000');
    expect(emp1.monthly.netSalesOMR).toBe('200.000');
    expect(emp1.monthly.targetMet).toBe(true);
    expect(emp1.monthly.rewardOMR).toBe('5.000');
    // Nov 2026: net 100.000 < 150.000 target -> 0.000
    expect(emp1.monthlyBreakdown[10].targetMet).toBe(false);
    expect(emp1.monthlyBreakdown[10].rewardOMR).toBe('0.000');
    expect(getRemainingToTargetOMR(emp1.monthlyBreakdown[10].netSalesOMR, emp1.monthlyBreakdown[10].targetOMR)).toBe('50.000');
    // Year 2026: net 300.000 < 400.000 target -> 0.000
    expect(emp1.yearly.netSalesOMR).toBe('300.000');
    expect(emp1.yearly.targetMet).toBe(false);
    expect(emp1.yearly.rewardOMR).toBe('0.000');

    const all = computeAllEmployeesCommissionReports({
      invoices,
      users,
      config,
      year: 2026,
      month: 12,
      branchFilter: 'branch-muscat',
    });
    const emp2Row = all.rows.find((r) => r.employeeId === 'emp-2')!;
    expect(emp2Row.hasCustomRate).toBe(true);
    expect(emp2Row.ratePercent).toBe('5.000');
    expect(emp2Row.monthly.rewardOMR).toBe('25.000'); // 500 * 5%
    expect(emp2Row.monthlyBreakdown[10].netSalesOMR).toBe('0.000'); // floored at 0
    expect(emp2Row.yearly.netSalesOMR).toBe('420.000'); // 500 - 80 >= 400 target
    expect(emp2Row.yearly.rewardOMR).toBe('21.000'); // 420 * 5%
    expect(all.totalMonthlyRewardOMR).toBe('30.000'); // 5 + 25
    expect(all.totalYearlyRewardOMR).toBe('21.000'); // 0 + 21

    // Disabled config yields 0.000 rewards even when target is met
    const disabled = computeEmployeeCommissionReport({
      invoices,
      config: { ...config, enabled: false },
      employeeId: 'emp-2',
      employeeName: 'سالم البلوشي',
      year: 2026,
      month: 12,
    });
    expect(disabled.monthly.rewardOMR).toBe('0.000');
    expect(disabled.yearly.rewardOMR).toBe('0.000');
  });

  it('attributes linked sale returns to the original selling employee even when processed by another employee or branch', () => {
    const baseSnapshot = buildInitialSeedSnapshot('admin-1');
    const makeInv = (overrides: Partial<typeof baseSnapshot.invoices[number]>) => ({
      id: `inv-${Math.random()}`,
      idempotencyKey: `key-${Math.random()}`,
      branchId: 'branch-muscat',
      invoiceNumber: 'INV-TEST',
      docType: 'sale' as const,
      currencyCode: 'OMR',
      exchangeRateToOMR: '1.000000',
      taxMode: 'exclusive' as const,
      subtotalOMR: '0.000',
      vatAmountOMR: '0.000',
      totalOMR: '0.000',
      cogsOMR: '0.000',
      paymentMethod: 'cash' as const,
      status: 'confirmed' as const,
      syncOrigin: 'online' as const,
      lines: [],
      createdBy: 'emp-1',
      createdAt: '2026-12-15T10:00:00.000Z',
      ...overrides,
    });

    const invoices = [
      // emp-1 sells 300 in Muscat
      makeInv({ id: 'sale-1', branchId: 'branch-muscat', createdBy: 'emp-1', docType: 'sale', totalOMR: '300.000', createdAt: '2026-12-02T10:00:00.000Z' }),
      // emp-2 processes a 100 return in Muscat linked to emp-1's sale -> MUST deduct from emp-1
      makeInv({ id: 'ret-1', branchId: 'branch-muscat', createdBy: 'emp-2', docType: 'sale_return', originalInvoiceId: 'sale-1', totalOMR: '100.000', createdAt: '2026-12-05T10:00:00.000Z' }),
      // emp-2 sells 200 in Muscat -> must remain intact
      makeInv({ id: 'sale-2', branchId: 'branch-muscat', createdBy: 'emp-2', docType: 'sale', totalOMR: '200.000', createdAt: '2026-12-06T10:00:00.000Z' }),
      // emp-2 processes a cross-branch 50 return in Salalah linked to emp-1's Muscat sale -> MUST deduct from emp-1, not emp-2
      makeInv({ id: 'ret-xbranch', branchId: 'branch-salalah', createdBy: 'emp-2', docType: 'sale_return', originalInvoiceId: 'sale-1', totalOMR: '50.000', createdAt: '2026-12-07T10:00:00.000Z' }),
      // Standalone unlinked return by emp-2 -> falls back to emp-2
      makeInv({ id: 'ret-unlinked', branchId: 'branch-salalah', createdBy: 'emp-2', docType: 'sale_return', totalOMR: '20.000', createdAt: '2026-12-08T10:00:00.000Z' }),
      // Return referencing a missing original invoice -> falls back to emp-2
      makeInv({ id: 'ret-missing', branchId: 'branch-muscat', createdBy: 'emp-2', docType: 'sale_return', originalInvoiceId: 'does-not-exist', totalOMR: '10.000', createdAt: '2026-12-09T10:00:00.000Z' }),
      // Cyclic return references -> must never infinite-loop and must fall back safely
      makeInv({ id: 'ret-cyc-a', branchId: 'branch-muscat', createdBy: 'emp-3', docType: 'sale_return', originalInvoiceId: 'ret-cyc-b', totalOMR: '15.000', createdAt: '2026-12-10T10:00:00.000Z' }),
      makeInv({ id: 'ret-cyc-b', branchId: 'branch-muscat', createdBy: 'emp-4', docType: 'sale_return', originalInvoiceId: 'ret-cyc-a', totalOMR: '15.000', createdAt: '2026-12-10T10:00:00.000Z' }),
      // Chained return referencing another return linked to sale-1 -> resolves to emp-1
      makeInv({ id: 'ret-chain', branchId: 'branch-muscat', createdBy: 'emp-2', docType: 'sale_return', originalInvoiceId: 'ret-1', totalOMR: '25.000', createdAt: '2026-12-11T10:00:00.000Z' }),
    ];

    const byId = new Map(invoices.map((i) => [i.id, i]));
    expect(resolveCommissionEmployeeId(byId.get('ret-1')!, byId)).toBe('emp-1');
    expect(resolveCommissionEmployeeId(byId.get('ret-xbranch')!, byId)).toBe('emp-1');
    expect(resolveCommissionEmployeeId(byId.get('ret-unlinked')!, byId)).toBe('emp-2');
    expect(resolveCommissionEmployeeId(byId.get('ret-missing')!, byId)).toBe('emp-2');
    expect(resolveCommissionEmployeeId(byId.get('ret-chain')!, byId)).toBe('emp-1');
    expect(resolveCommissionEmployeeId(byId.get('ret-cyc-a')!, byId)).toBe('emp-3');

    const config = {
      enabled: true,
      defaultPercent: '10.000',
      monthlyTargetOMR: '0.000',
      yearlyTargetOMR: '0.000',
      employeeOverrides: {},
      updatedAt: '2026-12-01T00:00:00.000Z',
    };

    const users = [
      { uid: 'emp-1', email: 'e1@test.com', displayName: 'علي', role: 'cashier' as const, branchId: 'branch-muscat', active: true, createdAt: '2026-01-01T00:00:00.000Z' },
      { uid: 'emp-2', email: 'e2@test.com', displayName: 'سالم', role: 'cashier' as const, branchId: 'branch-muscat', active: true, createdAt: '2026-01-01T00:00:00.000Z' },
    ];

    // Full company report:
    // emp-1: gross 300, returns 100 (ret-1) + 50 (ret-xbranch) + 25 (ret-chain) = 175 -> net 125 -> reward 12.500
    // emp-2: gross 200, returns 20 (ret-unlinked) + 10 (ret-missing) = 30 -> net 170 -> reward 17.000
    const all = computeAllEmployeesCommissionReports({
      invoices,
      users,
      config,
      year: 2026,
      month: 12,
      branchFilter: 'all',
    });
    const emp1All = all.rows.find((r) => r.employeeId === 'emp-1')!;
    const emp2All = all.rows.find((r) => r.employeeId === 'emp-2')!;
    expect(emp1All.monthly.grossSalesOMR).toBe('300.000');
    expect(emp1All.monthly.returnsOMR).toBe('175.000');
    expect(emp1All.monthly.netSalesOMR).toBe('125.000');
    expect(emp1All.monthly.rewardOMR).toBe('12.500');
    expect(emp2All.monthly.grossSalesOMR).toBe('200.000');
    expect(emp2All.monthly.returnsOMR).toBe('30.000');
    expect(emp2All.monthly.netSalesOMR).toBe('170.000');
    expect(emp2All.monthly.rewardOMR).toBe('17.000');

    // Individual report for emp-1 matches
    const emp1Single = computeEmployeeCommissionReport({
      invoices,
      config,
      employeeId: 'emp-1',
      employeeName: 'علي',
      year: 2026,
      month: 12,
    });
    expect(emp1Single.monthly.returnsOMR).toBe('175.000');
    expect(emp1Single.monthly.netSalesOMR).toBe('125.000');

    // Cross-branch report filtered to Salalah ONLY:
    // emp-1 appears because ret-xbranch (50) is attributed to them, WITHOUT leaking Muscat's 300 sale!
    // emp-2 only bears ret-unlinked (20), NOT ret-xbranch (50).
    const salalah = computeAllEmployeesCommissionReports({
      invoices,
      users,
      config,
      year: 2026,
      month: 12,
      branchFilter: 'branch-salalah',
    });
    const emp1Salalah = salalah.rows.find((r) => r.employeeId === 'emp-1')!;
    const emp2Salalah = salalah.rows.find((r) => r.employeeId === 'emp-2')!;
    expect(emp1Salalah).toBeDefined();
    expect(emp1Salalah.monthly.grossSalesOMR).toBe('0.000');
    expect(emp1Salalah.monthly.returnsOMR).toBe('50.000');
    expect(emp1Salalah.monthly.netSalesOMR).toBe('0.000');
    expect(emp2Salalah.monthly.returnsOMR).toBe('20.000');
  });
});

describe('TURTLE ERP — Company-Paid Shipping Fees on Sales', () => {
  it('records shipping fees as company expenses without charging the customer and handles edit/delete reversals cleanly', async () => {
    const storage = new InMemoryStorageAdapter();
    const engine = new SyncEngine(storage, null);
    let snapshot = buildInitialSeedSnapshot('admin-1');

    const cashTrBefore = snapshot.treasuries.find((t) => t.id === 'trs-mct-cash')!.balanceOMR;
    const bankTrBefore = snapshot.treasuries.find((t) => t.id === 'trs-mct-bank')!.balanceOMR;

    // Open a register shift in Muscat
    snapshot.registerShifts = [
      {
        id: 'shift-ship-1',
        branchId: 'branch-muscat',
        registerName: 'POS-1',
        cashierId: 'cashier-mct',
        cashierName: 'كاشير مسقط',
        openedAt: '2026-12-20T08:00:00.000Z',
        openingCashOMR: '100.000',
        expectedCashOMR: '100.000',
        totalSalesOMR: '0.000',
        totalReturnsOMR: '0.000',
        salesCount: 0,
        status: 'open',
      },
    ];

    // 1) Sale #1: cash customer payment + 3.500 company-paid CASH shipping fee
    const sale1 = await engine.enqueueAndApplyLocal(snapshot, {
      idempotencyKey: 'ship-sale-1',
      branchId: 'branch-muscat',
      userId: 'cashier-mct',
      opType: 'create_sale',
      isOfflineMode: false,
      payload: {
        idempotencyKey: 'ship-sale-1',
        branchId: 'branch-muscat',
        shiftId: 'shift-ship-1',
        docType: 'sale',
        currencyCode: 'OMR',
        taxMode: 'exclusive',
        paymentMethod: 'cash',
        treasuryId: 'trs-mct-cash',
        shippingFeeOMR: '3.500',
        shippingPaymentMethod: 'cash',
        shippingTreasuryId: 'trs-mct-cash',
        items: [{ productId: 'prod-shoe-med', color: 'أسود', size: '41', quantity: '1.000' }],
        userId: 'cashier-mct',
        timestamp: '2026-12-20T09:00:00.000Z',
      },
    });
    snapshot = sale1.snapshot;

    const inv1 = snapshot.invoices.find((i) => i.idempotencyKey === 'ship-sale-1')!;
    // prod-shoe-med is 22.000 (0% VAT) -> customer pays ONLY 22.000, NOT 25.500
    expect(inv1.totalOMR).toBe('22.000');
    expect(inv1.shippingFeeOMR).toBe('3.500');
    expect(inv1.shippingPaymentMethod).toBe('cash');

    const cashTrAfter1 = snapshot.treasuries.find((t) => t.id === 'trs-mct-cash')!.balanceOMR;
    expect(cashTrAfter1).toBe(addOMR(subOMR(cashTrBefore, '3.500'), '22.000'));
    const shift1 = snapshot.registerShifts.find((s) => s.id === 'shift-ship-1')!;
    expect(shift1.totalSalesOMR).toBe('22.000');
    expect(shift1.expectedCashOMR).toBe('118.500'); // 100 + 22 - 3.5

    const je1 = snapshot.journalEntries.find((j) => j.sourceDocId === inv1.id)!;
    const shipLineDr1 = je1.lines.find((l) => l.accountId === 'acc-shipping-exp');
    expect(shipLineDr1?.debitOMR).toBe('3.500');
    expect(computeTrialBalance(snapshot.journalEntries, snapshot.accounts).isBalanced).toBe(true);

    // 2) Sale #2: cash customer payment + 4.000 company-paid BANK shipping fee
    const sale2 = await engine.enqueueAndApplyLocal(snapshot, {
      idempotencyKey: 'ship-sale-2',
      branchId: 'branch-muscat',
      userId: 'cashier-mct',
      opType: 'create_sale',
      isOfflineMode: false,
      payload: {
        idempotencyKey: 'ship-sale-2',
        branchId: 'branch-muscat',
        shiftId: 'shift-ship-1',
        docType: 'sale',
        currencyCode: 'OMR',
        taxMode: 'exclusive',
        paymentMethod: 'cash',
        treasuryId: 'trs-mct-cash',
        shippingFeeOMR: '4.000',
        shippingPaymentMethod: 'bank',
        shippingTreasuryId: 'trs-mct-bank',
        items: [{ productId: 'prod-shoe-med', color: 'أسود', size: '41', quantity: '1.000' }],
        userId: 'cashier-mct',
        timestamp: '2026-12-20T10:00:00.000Z',
      },
    });
    snapshot = sale2.snapshot;

    const inv2 = snapshot.invoices.find((i) => i.idempotencyKey === 'ship-sale-2')!;
    expect(inv2.totalOMR).toBe('22.000');
    expect(snapshot.treasuries.find((t) => t.id === 'trs-mct-cash')!.balanceOMR).toBe(addOMR(cashTrAfter1, '22.000'));
    expect(snapshot.treasuries.find((t) => t.id === 'trs-mct-bank')!.balanceOMR).toBe(subOMR(bankTrBefore, '4.000'));
    expect(snapshot.registerShifts.find((s) => s.id === 'shift-ship-1')!.expectedCashOMR).toBe('140.500');

    // 3) Edit Sale #1: move shipping from 3.500 cash -> 2.000 bank
    const edited = await engine.enqueueAndApplyLocal(snapshot, {
      idempotencyKey: 'ship-edit-1',
      branchId: 'branch-muscat',
      userId: 'admin-1',
      opType: 'edit_invoice',
      isOfflineMode: false,
      payload: {
        idempotencyKey: 'ship-edit-1',
        invoiceId: inv1.id,
        branchId: 'branch-muscat',
        currencyCode: 'OMR',
        taxMode: 'exclusive',
        paymentMethod: 'cash',
        treasuryId: 'trs-mct-cash',
        shippingFeeOMR: '2.000',
        shippingPaymentMethod: 'bank',
        shippingTreasuryId: 'trs-mct-bank',
        items: [{ productId: 'prod-shoe-med', color: 'أسود', size: '41', quantity: '1.000' }],
        userId: 'admin-1',
        timestamp: '2026-12-20T11:00:00.000Z',
      },
    });
    snapshot = edited.snapshot;

    expect(snapshot.treasuries.find((t) => t.id === 'trs-mct-cash')!.balanceOMR).toBe(addOMR(cashTrBefore, '44.000'));
    expect(snapshot.treasuries.find((t) => t.id === 'trs-mct-bank')!.balanceOMR).toBe(subOMR(bankTrBefore, '6.000'));
    expect(snapshot.registerShifts.find((s) => s.id === 'shift-ship-1')!.expectedCashOMR).toBe('144.000');
    expect(computeTrialBalance(snapshot.journalEntries, snapshot.accounts).isBalanced).toBe(true);

    // 4) Delete Sale #1 with financial & inventory impact -> cash & bank restored cleanly
    const deleted = await engine.enqueueAndApplyLocal(snapshot, {
      idempotencyKey: 'ship-del-1',
      branchId: 'branch-muscat',
      userId: 'admin-1',
      opType: 'delete_invoice',
      isOfflineMode: false,
      isCentralAdmin: true,
      payload: {
        idempotencyKey: 'ship-del-1',
        invoiceId: inv1.id,
        branchId: 'branch-muscat',
        applyFinancialImpact: true,
        applyInventoryImpact: true,
        userId: 'admin-1',
        timestamp: '2026-12-20T12:00:00.000Z',
      },
    });
    snapshot = deleted.snapshot;

    expect(snapshot.invoices.some((i) => i.id === inv1.id)).toBe(false);
    expect(snapshot.treasuries.find((t) => t.id === 'trs-mct-cash')!.balanceOMR).toBe(addOMR(cashTrBefore, '22.000'));
    expect(snapshot.treasuries.find((t) => t.id === 'trs-mct-bank')!.balanceOMR).toBe(subOMR(bankTrBefore, '4.000'));
    expect(snapshot.registerShifts.find((s) => s.id === 'shift-ship-1')!.expectedCashOMR).toBe('122.000');

    const finalTb = computeTrialBalance(snapshot.journalEntries, snapshot.accounts);
    expect(finalTb.isBalanced).toBe(true);
    const shipAccRow = finalTb.rows.find((r) => r.accountId === 'acc-shipping-exp');
    expect(shipAccRow?.netDebitOMR).toBe('4.000');
  });
});

describe('TURTLE ERP — Full Accounting & Fixed Assets Export (Excel / PDF)', () => {
  it('builds balanced journal, general ledger, trial balance, financial statements, fixed assets reports, and multi-section PDF HTML with OMR SVG symbol', async () => {
    const storage = new InMemoryStorageAdapter();
    const engine = new SyncEngine(storage, null);
    let snapshot = buildInitialSeedSnapshot('admin-1');

    // Create a sale so journals, ledger, trial balance, P&L, and balance sheet are populated
    const saleRes = await engine.enqueueAndApplyLocal(snapshot, {
      idempotencyKey: 'acc-exp-sale-1',
      branchId: 'branch-muscat',
      userId: 'admin-1',
      opType: 'create_sale',
      isOfflineMode: false,
      payload: {
        idempotencyKey: 'acc-exp-sale-1',
        branchId: 'branch-muscat',
        docType: 'sale',
        currencyCode: 'OMR',
        taxMode: 'exclusive',
        paymentMethod: 'cash',
        treasuryId: 'trs-mct-cash',
        items: [{ productId: 'prod-shoe-med', color: 'أسود', size: '41', quantity: '2.000' }],
        userId: 'admin-1',
        timestamp: '2026-12-21T10:00:00.000Z',
      },
    });
    snapshot = saleRes.snapshot;

    // Ensure at least one fixed asset exists
    snapshot.fixedAssets = [
      {
        id: 'fa-test-1',
        branchId: 'branch-muscat',
        assetCode: 'FA-101',
        name: 'طابعة باركود حرارية',
        category: 'أجهزة ومعدات',
        acquisitionDate: '2026-01-01',
        costOMR: '400.000',
        salvageValueOMR: '40.000',
        usefulLifeMonths: 36,
        accumulatedDepOMR: '50.000',
        status: 'active',
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ];

    const jeReport = buildJournalEntriesReport({ entries: snapshot.journalEntries, branches: snapshot.branches });
    expect(jeReport.rows.length).toBeGreaterThan(0);
    expect(jeReport.totalsRow?.debitOMR).toBe(jeReport.totalsRow?.creditOMR);
    expect(jeReport.totalsRow?.status).toBe('متوازن');

    const glReport = buildGeneralLedgerReport({
      entries: snapshot.journalEntries,
      accounts: snapshot.accounts,
      branches: snapshot.branches,
      selectedAccountId: 'all',
    });
    expect(glReport.rows.length).toBe(jeReport.rows.length);
    expect(glReport.totalsRow?.debitOMR).toBe(glReport.totalsRow?.creditOMR);

    const tbReport = buildTrialBalanceReport({ entries: snapshot.journalEntries, accounts: snapshot.accounts });
    expect(tbReport.totalsRow?.accountType).toBe('متوازن');
    expect(tbReport.totalsRow?.netDebitOMR).toBe(tbReport.totalsRow?.netCreditOMR);

    const plReport = buildIncomeStatementReport({ entries: snapshot.journalEntries, accounts: snapshot.accounts });
    expect(plReport.rows.length).toBeGreaterThan(0);
    expect(plReport.totalsRow?.amountOMR).toBeDefined();

    const bsReport = buildBalanceSheetReport({ entries: snapshot.journalEntries, accounts: snapshot.accounts });
    const computed = computeFinancialStatements(snapshot.journalEntries, snapshot.accounts);
    expect(bsReport.totalsRow?.section).toBe('متوازن');
    expect(bsReport.summaryMetrics[0].value).toContain(computed.balanceSheet.totalAssetsOMR);

    const faReport = buildFixedAssetsReport({ assets: snapshot.fixedAssets, branches: snapshot.branches });
    expect(faReport.rows).toHaveLength(1);
    expect(faReport.rows[0].monthlyDepOMR).toBe('10.000'); // (400 - 40) / 36
    expect(faReport.rows[0].bookValueOMR).toBe('350.000'); // 400 - 50
    expect(faReport.totalsRow?.costOMR).toBe('400.000');
    expect(faReport.totalsRow?.bookValueOMR).toBe('350.000');

    const accReport = buildAccountsReport({ accounts: snapshot.accounts, treasuries: snapshot.treasuries });

    const multiPdfHtml = buildOrganizedMultiSectionPdfReportHtml({
      title: 'التقرير الشامل للمحاسبة والأصول الثابتة',
      subtitle: 'اختبار التصدير الشامل',
      datasets: [jeReport, glReport, tbReport, plReport, bsReport, faReport, accReport],
      meta: {
        companyProfile: snapshot.companyProfile,
        branchScopeLabel: 'تقرير موحد لجميع الفروع',
        dateRangeLabel: 'كافة الفترات المسجلة',
        generatedAt: '2026-12-21T12:00:00.000Z',
      },
    });
    expect(multiPdfHtml).toContain('dir="rtl"');
    expect(multiPdfHtml).toContain('الأقسام المضمنة (7)');
    expect(multiPdfHtml).toContain('FA-101');
    expect(multiPdfHtml).toContain('طابعة باركود حرارية');
    expect(multiPdfHtml).toContain('class="omr-symbol"');
    expect(multiPdfHtml).toContain('@page { size: A4 landscape; margin: 12mm; }');
    expect(multiPdfHtml).toContain('padding: 12mm;');
    expect(multiPdfHtml).toContain('page-break');
    expect(multiPdfHtml).not.toContain('\u20C4'); // replaced by inline SVG vector for PDF rendering
  });

  it('scopes standalone print CSS safely without leaking onto the app or breaking @page and @media print', () => {
    const raw = `
      /* comment */
      @page { size: A4 portrait; margin: 7mm; }
      * { box-sizing: border-box; }
      html, body { margin: 0; background: #fff; }
      tbody tr:nth-child(even) { background: #fafafa; }
      @media print {
        .page-break { page-break-before: always; break-before: page; }
      }
    `;
    const forPrint = scopeCssForPrint(raw, 'turtle-print-portal', { preserveAtPage: true });
    expect(forPrint).toContain('@page { size: A4 portrait; margin: 7mm; }');
    expect(forPrint).toContain('#turtle-print-portal, #turtle-print-portal *');
    expect(forPrint).toContain('#turtle-print-portal, #turtle-print-portal');
    expect(forPrint).toContain('#turtle-print-portal tbody tr:nth-child(even)');
    expect(forPrint).not.toContain('#turtle-print-portal t#turtle-print-portal');
    expect(forPrint).toContain('@media print { #turtle-print-portal .page-break');

    const forPdf = scopeCssForPrint(raw, 'pdf-scope', { preserveAtPage: false });
    expect(forPdf).not.toContain('@page');
    expect(forPdf).toContain('#pdf-scope tbody tr:nth-child(even)');

    // High-DPI print-grade PDF raster scaling (300+ DPI for normal sheets & receipts, safe cap on ultra-tall docs)
    expect(computeSafeScale(703, 994, 4)).toBe(4);
    expect(computeSafeScale(1032, 1400, 3.5)).toBe(3.5);
    const tallScale = computeSafeScale(1032, 12000, 3);
    expect(tallScale).toBeGreaterThanOrEqual(1.3);
    expect(tallScale * 12000).toBeLessThanOrEqual(16_384);
  });
});

describe('TURTLE ERP — Real Scannable Invoice QR Code & Retrieval', () => {
  it('generates real ISO/IEC 18004 QR codes with valid finder patterns, encodes/decodes UTF-8 TLV, and retrieves invoices via URL, TLV, prefix, JSON, or Arabic digits', async () => {
    const storage = new InMemoryStorageAdapter();
    const engine = new SyncEngine(storage, null);
    let snapshot = buildInitialSeedSnapshot('admin-1');

    const saleRes = await engine.enqueueAndApplyLocal(snapshot, {
      idempotencyKey: 'qr-sale-1',
      branchId: 'branch-muscat',
      userId: 'admin-1',
      opType: 'create_sale',
      isOfflineMode: false,
      payload: {
        idempotencyKey: 'qr-sale-1',
        branchId: 'branch-muscat',
        docType: 'sale',
        currencyCode: 'OMR',
        taxMode: 'exclusive',
        paymentMethod: 'cash',
        treasuryId: 'trs-mct-cash',
        items: [{ productId: 'prod-shoe-med', color: 'أسود', size: '41', quantity: '1.000' }],
        userId: 'admin-1',
        timestamp: '2026-12-22T09:00:00.000Z',
      },
    });
    snapshot = saleRes.snapshot;
    const inv = snapshot.invoices.find((i) => i.idempotencyKey === 'qr-sale-1')!;
    const branch = snapshot.branches.find((b) => b.id === inv.branchId)!;

    // 1. Real ISO 18004 QR matrix has exact 7x7 finder patterns in all 3 corners + quiet zone
    const lookupUrl = buildInvoiceLookupUrl(inv.invoiceNumber, 'https://shop.turtle-erp.om');
    expect(lookupUrl).toBe(`https://shop.turtle-erp.om/?invoice=${encodeURIComponent(inv.invoiceNumber)}`);

    const qrSvg = generateRealQrSvgData(lookupUrl, 3);
    expect(qrSvg.version).toBeGreaterThanOrEqual(1);
    expect(qrSvg.margin).toBe(3);
    expect(qrSvg.viewBoxSize).toBe(qrSvg.size + 6);
    expect(qrSvg.pathD.length).toBeGreaterThan(20);
    // Verify top-left, top-right, bottom-left 7x7 finder corners (outer ring dark, inner 3x3 dark)
    const checkFinder = (r0: number, c0: number) => {
      expect(qrSvg.modules[r0][c0]).toBe(true);
      expect(qrSvg.modules[r0][c0 + 6]).toBe(true);
      expect(qrSvg.modules[r0 + 6][c0]).toBe(true);
      expect(qrSvg.modules[r0 + 1][c0 + 1]).toBe(false);
      expect(qrSvg.modules[r0 + 3][c0 + 3]).toBe(true);
    };
    checkFinder(0, 0);
    checkFinder(0, qrSvg.size - 7);
    checkFinder(qrSvg.size - 7, 0);

    // 2. UTF-8 TLV round-trip with Arabic names + embedded Tag 6 (invoiceNumber) and Tag 7 (invoiceId)
    const tlv = buildInvoiceVatTlvPayload({
      invoice: inv,
      branch,
      companyName: 'متجر السلحفاة للأحذية',
      vatNumber: 'OM1100294810',
    });
    const decoded = decodeTlvBase64(tlv)!;
    expect(decoded.find((f) => f.tag === 1)?.value).toContain('متجر السلحفاة');
    expect(decoded.find((f) => f.tag === 2)?.value).toBe('OM1100294810');
    expect(decoded.find((f) => f.tag === 4)?.value).toBe(inv.totalOMR);
    expect(decoded.find((f) => f.tag === 6)?.value).toBe(inv.invoiceNumber);
    expect(decoded.find((f) => f.tag === 7)?.value).toBe(inv.id);

    // Verify TLV QR also generates cleanly via qrcode
    const tlvQr = generateRealQrSvgData(tlv, 3);
    expect(tlvQr.version).toBeGreaterThanOrEqual(1);
    expect(tlvQr.pathD.length).toBeGreaterThan(20);

    // 3. Invoice retrieval works from ALL scan formats
    expect(findInvoiceByQrPayload(lookupUrl, snapshot.invoices)?.id).toBe(inv.id);
    expect(findInvoiceByQrPayload(`https://shop.turtle-erp.om/#invoice=${inv.invoiceNumber}`, snapshot.invoices)?.id).toBe(inv.id);
    expect(findInvoiceByQrPayload(tlv, snapshot.invoices)?.id).toBe(inv.id);
    expect(findInvoiceByQrPayload(`TURTLE-INV:${inv.invoiceNumber}`, snapshot.invoices)?.id).toBe(inv.id);
    expect(findInvoiceByQrPayload(JSON.stringify({ invoiceNumber: inv.invoiceNumber, invoiceId: inv.id }), snapshot.invoices)?.id).toBe(inv.id);
    expect(findInvoiceByQrPayload(inv.invoiceNumber, snapshot.invoices)?.id).toBe(inv.id);

    // Arabic-Indic digit normalization
    const arabicDigitsInv = inv.invoiceNumber.replace(/[0-9]/g, (d) => '٠١٢٣٤٥٦٧٨٩'[Number(d)]);
    expect(parseInvoiceQrScan(arabicDigitsInv).invoiceNumber).toBe(inv.invoiceNumber);
    expect(findInvoiceByQrPayload(arabicDigitsInv, snapshot.invoices)?.id).toBe(inv.id);

    // matchesInvoiceSearch recognizes scanned URL & TLV Base64 strings
    expect(matchesInvoiceSearch(inv, lookupUrl, snapshot.parties)).toBe(true);
    expect(matchesInvoiceSearch(inv, tlv, snapshot.parties)).toBe(true);
    expect(encodeTlvBase64([{ tag: 1, value: 'اختبار' }]).length).toBeGreaterThan(4);
  });
});

describe('TURTLE ERP — Performance, Optimistic Sync & Database Organization', () => {
  it('reconciles confirmed statuses without clobbering newer pending_sync operations added during background flush', async () => {
    const adapter = new InMemoryStorageAdapter();
    const remoteCalls: string[] = [];
    const remote: RemoteCommitProvider = {
      async commitSyncItem(item) {
        remoteCalls.push(item.idempotencyKey);
        return { alreadyConfirmed: false };
      },
    };
    const engine = new SyncEngine(adapter, remote);
    const seed = buildInitialSeedSnapshot('admin-1');
    await adapter.saveSnapshot(seed);

    // 1. Short-circuits when queue is empty (no remote call, no unnecessary clone/write)
    let saveCalls = 0;
    const origSave = adapter.saveSnapshot.bind(adapter);
    adapter.saveSnapshot = async (snap) => {
      saveCalls += 1;
      return origSave(snap);
    };
    const emptyFlush = await engine.flushSyncQueue(seed, true);
    expect(emptyFlush.syncedCount).toBe(0);
    expect(emptyFlush.conflictCount).toBe(0);
    expect(remoteCalls).toHaveLength(0);
    expect(saveCalls).toBe(0);

    // Restore saveSnapshot for offline sales
    adapter.saveSnapshot = origSave;

    const res1 = await engine.enqueueAndApplyLocal(seed, {
      idempotencyKey: 'opt-sale-1',
      branchId: 'branch-muscat',
      userId: 'admin-1',
      opType: 'create_sale',
      isOfflineMode: true,
      payload: {
        idempotencyKey: 'opt-sale-1',
        branchId: 'branch-muscat',
        docType: 'sale',
        currencyCode: 'OMR',
        taxMode: 'exclusive',
        paymentMethod: 'cash',
        treasuryId: 'trs-mct-cash',
        items: [{ productId: 'prod-shoe-med', color: 'أسود', size: '41', quantity: '1.000' }],
        userId: 'admin-1',
        timestamp: '2026-12-23T12:00:00.000Z',
      },
    });
    const res2 = await engine.enqueueAndApplyLocal(res1.snapshot, {
      idempotencyKey: 'opt-sale-2',
      branchId: 'branch-muscat',
      userId: 'admin-1',
      opType: 'create_sale',
      isOfflineMode: true,
      payload: {
        idempotencyKey: 'opt-sale-2',
        branchId: 'branch-muscat',
        docType: 'sale',
        currencyCode: 'OMR',
        taxMode: 'exclusive',
        paymentMethod: 'cash',
        treasuryId: 'trs-mct-cash',
        items: [{ productId: 'prod-shoe-med', color: 'أسود', size: '41', quantity: '1.000' }],
        userId: 'admin-1',
        timestamp: '2026-12-23T12:00:02.000Z',
      },
    });

    // Simulate queue where only opt-sale-1 has been confirmed while opt-sale-2 is still pending
    const simulatedQueue = [res1.queueItem, res2.queueItem].map((q) =>
      q.idempotencyKey === 'opt-sale-1'
        ? { ...q, status: 'confirmed' as const, confirmedAt: '2026-12-23T12:00:05.000Z' }
        : q,
    );
    const reconciled = reconcileConfirmedQueueStatuses(
      res2.snapshot,
      simulatedQueue,
      '2026-12-23T12:00:05.000Z',
    );
    expect(reconciled.changed).toBe(true);
    const inv1 = reconciled.snapshot.invoices.find((i) => i.idempotencyKey === 'opt-sale-1')!;
    const inv2 = reconciled.snapshot.invoices.find((i) => i.idempotencyKey === 'opt-sale-2')!;
    const je1 = reconciled.snapshot.journalEntries.find((j) => j.id === 'je-inv-opt-sale-1')!;
    const je2 = reconciled.snapshot.journalEntries.find((j) => j.id === 'je-inv-opt-sale-2')!;
    expect(inv1.status).toBe('confirmed');
    expect(je1.status).toBe('posted');
    expect(inv2.status).toBe('pending_sync');
    expect(je2.status).toBe('pending_sync');
    expect(reconciled.snapshot.lastSyncedAt).toBe('2026-12-23T12:00:05.000Z');

    // Reconciling again when nothing new changed is a no-op returning the same reference
    const noop = reconcileConfirmedQueueStatuses(reconciled.snapshot, simulatedQueue);
    expect(noop.changed).toBe(false);
    expect(noop.snapshot).toBe(reconciled.snapshot);
  });

  it('keeps firebase-blueprint.json synchronized with every domain collection in firestore.rules', () => {
    const rootDir = process.cwd();
    const rulesText = fs.readFileSync(path.join(rootDir, 'firestore.rules'), 'utf8');
    const blueprint = JSON.parse(
      fs.readFileSync(path.join(rootDir, 'firebase-blueprint.json'), 'utf8'),
    ) as { firestore: Record<string, unknown>; entities: Record<string, unknown> };

    const blueprintPaths = Object.keys(blueprint.firestore);
    const matchRegex = /match\s+\/([a-zA-Z0-9_]+)\/(\{[a-zA-Z0-9_]+\}|[a-zA-Z0-9_]+)/g;
    const ruleSegments: string[] = [];
    let match: RegExpExecArray | null;
    while ((match = matchRegex.exec(rulesText)) !== null) {
      const col = match[1];
      if (col === 'databases' || col === 'documents' || col === 'admins' || col === 'test') {
        continue;
      }
      ruleSegments.push(col);
    }
    const uniqueRuleCollections = Array.from(new Set(ruleSegments));
    for (const col of uniqueRuleCollections) {
      const declared = blueprintPaths.some((p) => p.includes(`/${col}/`));
      expect(declared, `Collection "${col}" from firestore.rules should be declared in firebase-blueprint.json`).toBe(true);
    }
    // Check nested subcollections explicitly
    expect(blueprintPaths.some((p) => p.includes('/invoices/') && p.includes('/lines/'))).toBe(true);
    expect(blueprintPaths.some((p) => p.includes('/journalEntries/') && p.includes('/lines/'))).toBe(true);
    expect(blueprintPaths.some((p) => p.includes('/stockReceipts/') && p.includes('/lines/'))).toBe(true);
  });
});

describe('TURTLE ERP — GCC Countries & Multi-Currency Branch Support', () => {
  it('resolves all 6 GCC countries, defaults legacy branches to Oman/OMR, converts accurately with decimal precision, and preserves custom rates', () => {
    expect(GCC_COUNTRY_LIST).toHaveLength(6);
    const seed = buildInitialSeedSnapshot('admin-1');
    const codes = new Set(seed.currencies.map((c) => c.code));
    for (const c of GCC_COUNTRY_LIST) {
      expect(codes.has(c.currencyCode)).toBe(true);
    }

    // Legacy branch without countryCode/currencyCode safely defaults to OM / OMR
    const legacyResolved = resolveBranchCurrency(
      { id: 'legacy', code: 'OLD-1', name: 'فرع قديم', location: 'مسقط', isActive: true, createdAt: '2026-01-01T00:00:00.000Z' },
      seed.currencies,
    );
    expect(legacyResolved.countryCode).toBe('OM');
    expect(legacyResolved.currencyCode).toBe('OMR');
    expect(legacyResolved.isBaseOMR).toBe(true);
    expect(legacyResolved.decimals).toBe(3);

    // Saudi Arabia branch uses SAR, 2 decimals, 15% VAT, and ZATCA tax authority
    const saResolved = resolveBranchCurrency(
      { countryCode: 'SA', currencyCode: 'SAR' },
      seed.currencies,
    );
    expect(saResolved.isBaseOMR).toBe(false);
    expect(saResolved.decimals).toBe(2);
    expect(saResolved.shortSymbol).toBe('ر.س');
    expect(saResolved.defaultVatRate).toBe('15.000');
    expect(saResolved.taxAuthorityAr).toContain('الزكاة');
    // 10.260 OMR / 0.102600 = exactly 100.00 SAR
    expect(convertOmrForBranch('10.260', saResolved)).toBe('100.00');
    expect(formatOmrInBranchCurrency('10.260', saResolved)).toBe('100.00 ر.س');

    // Kuwait branch uses KWD with 3 decimals
    const kwResolved = resolveBranchCurrency(
      { countryCode: 'KW', currencyCode: 'KWD' },
      seed.currencies,
    );
    expect(kwResolved.decimals).toBe(3);
    expect(kwResolved.shortSymbol).toBe('د.ك');
    // 12.550 OMR / 1.255000 = exactly 10.000 KWD
    expect(convertOmrForBranch('12.550', kwResolved)).toBe('10.000');

    // ensureGccCurrencies adds missing GCC currencies without overwriting admin-edited rates
    const customSar = {
      id: 'cur-sar',
      code: 'SAR',
      name: 'الريال السعودي',
      rateToOMR: '0.105000',
      decimals: 2,
      isBase: false,
      updatedAt: '2026-12-23T00:00:00.000Z',
    };
    const merged = ensureGccCurrencies([customSar]);
    expect(merged.length).toBeGreaterThanOrEqual(6);
    expect(merged.find((c) => c.code === 'SAR')?.rateToOMR).toBe('0.105000');
    expect(merged.find((c) => c.code === 'AED')).toBeDefined();
    expect(merged.find((c) => c.code === 'KWD')).toBeDefined();
    expect(merged.find((c) => c.code === 'BHD')).toBeDefined();
    expect(merged.find((c) => c.code === 'QAR')).toBeDefined();

    // Symbol HTML returns SVG for OMR and crisp text span for GCC currencies
    expect(currencySymbolHtml('OMR')).toContain('omr-symbol');
    expect(currencySymbolHtml('SAR')).toContain('ر.س');
    expect(currencySymbolHtml('AED')).toContain('د.إ');
  });
});

describe('TURTLE ERP — Multi-Branch Employee Permissions (All Role Levels)', () => {
  const branches = ['branch-muscat', 'branch-salalah', 'branch-dubai', 'branch-riyadh'];

  it('scopes allowed branches accurately for all roles including restricted central_admin sub-accounts', () => {
    // Legacy cashier without allowedBranchIds gets only primary branch
    const legacyCashier = { role: 'cashier' as const, branchId: 'branch-muscat', email: 'c@turtle.om' };
    expect(getUserAllowedBranchIds(legacyCashier, branches)).toEqual(['branch-muscat']);
    expect(canUserAccessBranch(legacyCashier, 'branch-muscat', branches)).toBe(true);
    expect(canUserAccessBranch(legacyCashier, 'branch-dubai', branches)).toBe(false);

    // Multi-branch cashier explicitly assigned to 2 branches
    const multiCashier = {
      role: 'cashier' as const,
      branchId: 'branch-muscat',
      allowedBranchIds: ['branch-muscat', 'branch-dubai'],
      email: 'mc@turtle.om',
    };
    expect(getUserAllowedBranchIds(multiCashier, branches)).toEqual(['branch-muscat', 'branch-dubai']);
    expect(canUserAccessBranch(multiCashier, 'branch-dubai', branches)).toBe(true);
    expect(canUserAccessBranch(multiCashier, 'branch-riyadh', branches)).toBe(false);

    // Branch manager & accountant with explicit multi-branch lists
    const manager = {
      role: 'branch_manager' as const,
      branchId: 'branch-salalah',
      allowedBranchIds: ['branch-salalah', 'branch-muscat', 'deleted-branch'],
      email: 'm@turtle.om',
    };
    expect(getUserAllowedBranchIds(manager, branches)).toEqual(['branch-salalah', 'branch-muscat']);

    const accountant = {
      role: 'accountant' as const,
      branchId: 'branch-riyadh',
      allowedBranchIds: ['branch-riyadh', 'branch-dubai'],
      email: 'acc@turtle.om',
    };
    expect(getUserAllowedBranchIds(accountant, branches)).toEqual(['branch-riyadh', 'branch-dubai']);

    // Sub-admin (central_admin) WITH explicit restricted allowedBranchIds respects the restriction
    const scopedAdmin = {
      role: 'central_admin' as const,
      branchId: 'branch-muscat',
      allowedBranchIds: ['branch-muscat', 'branch-salalah'],
      email: 'subadmin@turtle.om',
    };
    expect(getUserAllowedBranchIds(scopedAdmin, branches)).toEqual(['branch-muscat', 'branch-salalah']);
    expect(canUserAccessBranch(scopedAdmin, 'branch-dubai', branches)).toBe(false);

    // Legacy central_admin without allowedBranchIds retains access to all branches
    const legacyAdmin = { role: 'central_admin' as const, branchId: 'branch-muscat', email: 'admin@turtle.om' };
    expect(getUserAllowedBranchIds(legacyAdmin, branches)).toEqual(branches);

    // Protected primary admin ALWAYS retains access to all branches even if restricted list is passed
    const primaryAdmin = {
      role: 'central_admin' as const,
      branchId: 'branch-muscat',
      allowedBranchIds: ['branch-muscat'],
      email: 'almqbali-2006@hotmail.com',
    };
    expect(getUserAllowedBranchIds(primaryAdmin, branches)).toEqual(branches);
  });

  it('normalizes allowedBranchIds by deduplicating, removing unknown IDs, and keeping primary branch', () => {
    expect(
      normalizeAllowedBranchIds(
        'branch-dubai',
        ['branch-muscat', 'branch-muscat', 'ghost-branch'],
        branches,
      ),
    ).toEqual(['branch-muscat', 'branch-dubai']);

    // All stale selections fall back cleanly to primary branch
    expect(normalizeAllowedBranchIds('branch-salalah', ['ghost-1'], branches)).toEqual(['branch-salalah']);
    // Empty selection with invalid primary falls back to first existing branch
    expect(normalizeAllowedBranchIds('ghost-primary', [], branches)).toEqual(['branch-muscat']);
  });
});

describe('TURTLE ERP — Database Organization, Schema Sync & Integrity Audit', () => {
  it('strips undefined fields cleanly and chunks arrays safely for Firestore limits', () => {
    expect(stripUndefined({ a: 1, b: undefined, c: 'ok', d: null })).toEqual({ a: 1, c: 'ok', d: null });
    expect(chunkArray([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(() => chunkArray([1], 0)).toThrow();
  });

  it('keeps COLLECTION_GROUPS synchronized 1:1 with firebase-blueprint.json paths', () => {
    const blueprintRaw = fs.readFileSync(path.resolve(process.cwd(), 'firebase-blueprint.json'), 'utf8');
    const blueprint = JSON.parse(blueprintRaw) as { firestore: Record<string, { group?: string }> };
    const blueprintPaths = Object.keys(blueprint.firestore);

    for (const groupEntries of Object.values(COLLECTION_GROUPS)) {
      for (const name of groupEntries) {
        if (name.includes('/')) {
          expect(blueprintPaths).toContain(`/${name}`);
        } else {
          const matchesPrefix = blueprintPaths.some((p) => p.startsWith(`/${name}/`));
          expect(matchesPrefix).toBe(true);
        }
      }
    }

    // Every blueprint path has a declared logical group matching COLLECTION_GROUPS
    const validGroups = new Set(Object.keys(COLLECTION_GROUPS));
    for (const [docPath, meta] of Object.entries(blueprint.firestore)) {
      expect(validGroups.has(meta.group ?? ''), `Missing or invalid group on ${docPath}`).toBe(true);
    }

    // Ensure key collections are exported cleanly
    expect(COLLECTIONS.syncOperations).toBe('syncOperations');
    expect(COLLECTIONS.stockReceipts).toBe('stockReceipts');
  });

  it('normalizes snapshots (deduplicating, initializing optional arrays, sorting deterministically)', () => {
    const seed = buildInitialSeedSnapshot('admin-1');
    const messy = structuredClone(seed);
    messy.products.push(structuredClone(messy.products[0]));
    messy.branches.push(structuredClone(messy.branches[0]));
    messy.currencies.reverse();
    delete (messy as { customerRewards?: unknown }).customerRewards;
    delete (messy as { stockReceipts?: unknown }).stockReceipts;

    const normalized = normalizeSnapshot(messy);
    expect(normalized.products).toHaveLength(seed.products.length);
    expect(normalized.branches).toHaveLength(seed.branches.length);
    expect(normalized.currencies[0].isBase).toBe(true);
    expect(normalized.customerRewards).toEqual([]);
    expect(normalized.stockReceipts).toEqual([]);
    expect(normalized.version).toBeGreaterThanOrEqual(3);
  });

  it('audits database integrity: passes on clean seed and detects duplicates, orphans, and unbalanced journals', () => {
    const clean = buildInitialSeedSnapshot('admin-1');
    const cleanReport = auditDatabaseIntegrity(clean);
    expect(cleanReport.isHealthy).toBe(true);
    expect(cleanReport.duplicateIds).toHaveLength(0);
    expect(cleanReport.orphanedRefs).toHaveLength(0);
    expect(cleanReport.unbalancedJournals).toHaveLength(0);
    expect(cleanReport.totalRecords).toBeGreaterThan(0);

    const broken = structuredClone(clean);
    broken.branches.push(structuredClone(broken.branches[0]));
    broken.inventoryLayers.push({
      ...broken.inventoryLayers[0],
      id: 'lyr-orphan',
      branchId: 'missing-branch',
      productId: 'missing-product',
    });
    broken.journalEntries.push({
      id: 'je-unbalanced',
      entryNumber: 'JE-BAD-1',
      branchId: 'branch-muscat',
      entryDate: '2026-12-01',
      description: 'unbalanced',
      sourceType: 'manual',
      sourceDocId: 'DOC-1',
      status: 'posted',
      totalDebitOMR: '10.000',
      totalCreditOMR: '9.500',
      lines: [],
      createdBy: 'admin-1',
      createdAt: '2026-12-01T00:00:00.000Z',
    });

    const brokenReport = auditDatabaseIntegrity(broken);
    expect(brokenReport.isHealthy).toBe(false);
    expect(brokenReport.duplicateIds).toHaveLength(1);
    expect(brokenReport.orphanedRefs.length).toBeGreaterThanOrEqual(2);
    expect(brokenReport.unbalancedJournals).toHaveLength(1);
  });

  it('prunes only excess old confirmed sync queue items while retaining pending/conflict items and latest confirmed records', async () => {
    const adapter = new InMemoryStorageAdapter();
    for (let seq = 1; seq <= 6; seq++) {
      await adapter.enqueueOperation({
        id: `op-${seq}`,
        idempotencyKey: `op-${seq}`,
        sequenceNumber: seq,
        branchId: 'branch-muscat',
        userId: 'admin-1',
        opType: 'create_sale',
        payload: {},
        status: seq === 2 ? 'pending' : seq === 4 ? 'conflict' : 'confirmed',
        retryCount: 0,
        createdAt: `2026-12-0${seq}T00:00:00.000Z`,
      });
    }

    const prunable = selectPrunableQueueIds(await adapter.getQueueItems(), 2);
    expect(prunable).toEqual(['op-3', 'op-1']);

    const removed = await adapter.pruneConfirmedQueueItems(2);
    expect(removed).toBe(2);

    const remaining = await adapter.getQueueItems();
    expect(remaining.map((i) => i.id)).toEqual(['op-2', 'op-4', 'op-5', 'op-6']);

    const stats = await adapter.getStorageStats();
    expect(stats.dbVersion).toBe(2);
    expect(stats.totalQueueItems).toBe(4);
    expect(stats.pendingQueueItems).toBe(1);
    expect(stats.conflictQueueItems).toBe(1);
    expect(stats.confirmedQueueItems).toBe(2);
    expect(stats.lastOrganizedAt).toBeTruthy();
  });
});

describe('TURTLE ERP — Bilingual Arabic / English Localization', () => {
  it('translates exact ERP labels, trailing punctuation, composite headers, and parenthetical counts accurately', () => {
    expect(translateArToEn('تسجيل الدخول')).toBe('Sign In');
    expect(translateArToEn('الرئيسية والإحصائيات')).toBe('Home & Analytics');
    expect(translateArToEn('الفرع النشط')).toBe('Active Branch');
    expect(translateArToEn('إغلاق:')).toBe('Close:');
    expect(translateArToEn('فرع مسقط الرئيسي · الرئيسية والإحصائيات')).toBe('Muscat HQ Branch · Home & Analytics');
    expect(translateArToEn('إلغاء (3)')).toBe('Cancel (3)');
    expect(translateArToEn('تعديل بيانات الفرع')).toBe('Edit Branch Details');
    expect(translateArToEn('تنظيم وفحص قاعدة البيانات')).toBe('Organize & Audit Database');
    // Pure English and numbers remain unchanged
    expect(translateArToEn('TURTLE ERP')).toBe('TURTLE ERP');
    expect(translateArToEn('125.500')).toBe('125.500');
  });

  it('provides English labels for every system role', async () => {
    const { ROLE_LABELS, ROLE_LABELS_EN } = await import('../src/core/permissions.ts');
    const roleKeys = Object.keys(ROLE_LABELS);
    for (const key of roleKeys) {
      expect((ROLE_LABELS_EN as Record<string, string>)[key]?.trim().length).toBeGreaterThan(0);
    }
  });

  it('translates all permission groups, permissions, COA accounts, period options, GCC metadata, and tricky messages with zero leftover Arabic', async () => {
    const arRx = /[\u0600-\u06FF]/;
    const { PERMISSION_GROUPS, ALL_PERMISSIONS } = await import('../src/core/permissions.ts');
    const { DASHBOARD_PERIOD_OPTIONS } = await import('../src/core/dateRanges.ts');
    const { DEFAULT_CHART_OF_ACCOUNTS } = await import('../src/core/accountingEngine.ts');
    const { GCC_COUNTRY_LIST } = await import('../src/core/gccCountries.ts');
    const { localizeHtmlForActiveLang } = await import('../src/i18n/domTranslator.ts');

    const stringsToCheck: string[] = [
      ...PERMISSION_GROUPS.flatMap((g) => [g.label, g.description]),
      ...ALL_PERMISSIONS.flatMap((p) => [p.label, p.description]),
      ...DASHBOARD_PERIOD_OPTIONS.map((o) => o.label),
      ...DEFAULT_CHART_OF_ACCOUNTS.filter((a) => a.isSystem).map((a) => a.name),
      ...GCC_COUNTRY_LIST.flatMap((c) => [
        c.nameAr,
        c.currencyNameAr,
        c.taxAuthorityAr,
        c.vatLabelAr,
        c.defaultLocationAr,
      ]),
      'الخزائن والبنوك',
      'دليل الحسابات',
      'سند إضافة مخزون',
      'رصيد افتتاحي',
      'TURTLE ERP للأحذية',
      'المبلغ (⃄)',
      'توزيع الدفع المتعدد (SAR)',
      'اليوم (2026-12-25)',
      'إجمالي القيد المحاسبي يجب أن يكون أكبر من صفر',
      'مكافأة العميل المختارة غير موجودة',
      'عدد السجلات:',
      'تقرير مُستخرج آلياً من',
    ];

    for (const s of stringsToCheck) {
      const en = translateArToEn(s);
      expect(arRx.test(en), `Leftover Arabic in "${s}" => "${en}"`).toBe(false);
    }

    // Ensure no corrupted mixed Arabic/English word substitutions occur
    expect(translateArToEn('إجمالي القيد المحاسبي يجب أن يكون أكبر من صفر')).toBe(
      'Journal entry total must be greater than zero',
    );
    expect(translateArToEn('مكافأة العميل المختارة غير موجودة')).toBe(
      'Selected customer reward was not found',
    );

    // Printable HTML localization flips direction and protects style/svg blocks
    const sampleHtml = `<!doctype html><html lang="ar" dir="rtl"><head><style>.x{content:"الفرع"}</style></head><body><h1>دليل الحسابات</h1><svg><text>ريال عماني</text></svg></body></html>`;
    const enHtml = localizeHtmlForActiveLang(sampleHtml, 'en');
    expect(enHtml).toContain('<html lang="en" dir="ltr">');
    expect(enHtml).toContain('<h1>Chart of Accounts</h1>');
    expect(enHtml).toContain('<style>.x{content:"الفرع"}</style>');
    expect(enHtml).toContain('<svg><text>ريال عماني</text></svg>');
  });

  it('translates previously missed multi-line JSX buttons, split labels, and dynamic assembled notices cleanly without corrupting Arabic words', () => {
    const arRx = /[\u0600-\u06FF]/;
    const mustBeCleanEnglish = [
      'طباعة مباشرة',
      'حفظ الملف يدوياً',
      'فتح PDF',
      'حفظ يدوياً',
      'إظهار الشعار في المخرجات',
      'استدعاء الفاتورة',
      'ضريبي (TLV)',
      'الشهور',
      'شاشة الكاشير وإصدار الفواتير',
      'شعار وإعدادات الفاتورة',
      'إغلاق الوردية وجرد الصندوق',
      'تعليق السلة',
      'إضافة صنف',
      'فتح في سجل الفواتير',
      'حفظ في قائمة العملاء الآن',
      'اعتماد الاسم المسجل',
      'طباعة ملصقات A4',
      'طباعة الباركود (A4)',
      'طباعة A4',
      'تصدير شامل Excel',
      'Excel شامل (5 تقارير)',
      'تصدير الكل Excel',
      'تصدير الكل PDF',
      'تصدير المبيعات Excel',
      'تصدير المبيعات PDF',
      'إضافة خزينة',
      'إضافة حساب بنكي',
      'إضافة حساب',
      'إزالة',
      'عرض المرفق',
      'استكمال العمل',
      'إعادة تعيين',
      'تأكيد العكس',
      'تحديد جميع الفروع',
      'الفرع الأساسي فقط',
      'مدير النظام فقط',
      '· بطاقة',
      '· آجل',
      '· ضريبة افتراضية:',
      '· نمط الضريبة:',
      '· العملة:',
      '· الباركود العام:',
      '· السعر:',
      '· رصيد:',
      '· مستهلك:',
      '· متبقي:',
      'مكافآت وعمولات مبيعاتي —',
      'مكافأة شهر',
      'الرقم الضريبي (VAT):',
      'هاتف:',
      'فرع:',
      'إجمالي:',
      'تم حفظ السند',
      'تم تسليم واعتماد السند',
      'تم استدعاء الفاتورة',
      'تم حفظ تعديلات الفاتورة',
      'تم إنشاء حساب "salem"',
      'لقائمة التحويل — الكمية:',
      'اسم المستخدم "salem" مسجل مسبقاً لمستخدم آخر',
      'هل أنت متأكد من حذف "Main Cash"؟ لن يتم السماح بالحذف إذا كانت هناك فواتير أو مصروفات مرتبطة به.',
      'صندوق نقدية فرع مسقط الرئيسي',
      'تم تحديث سعر صرف SAR مقابل الريال العُماني وحفظه سحابياً.',
      'لا يمكن حذف فرع "Muscat" لوجود بيانات مرتبطة به (3 فواتير، 2 قيود محاسبية). يمكنك إيقاف تفعيله بدلاً من الحذف.',
    ];

    for (const s of mustBeCleanEnglish) {
      const en = translateArToEn(s);
      expect(arRx.test(en), `Leftover Arabic in "${s}" => "${en}"`).toBe(false);
      // Guard against ugly mixed-word corruption
      expect(en).not.toMatch(/مrecords|الBarcode|labelsات|الAccountantي|not foundة/);
    }
  });
});

describe('TURTLE ERP — Gift Cards Module (QR, Phone Link, 3-Month Expiry, POS, PDF, RBAC)', () => {
  const makeCard = (overrides: Partial<GiftCard> = {}): GiftCard => ({
    id: 'gc-test-1',
    code: 'TRG-ABCD-2345',
    branchId: 'branch-muscat',
    customerId: 'pty-cust-1',
    customerName: 'سالم العامري',
    customerPhone: '+968 9123 4567',
    normalizedPhone: '96891234567',
    currencyCode: 'OMR',
    initialBalanceOMR: '50.000',
    totalToppedUpOMR: '0.000',
    totalRedeemedOMR: '0.000',
    balanceOMR: '50.000',
    issuedAt: '2026-01-15T10:00:00.000Z',
    expiresAt: addMonthsToIso('2026-01-15T10:00:00.000Z', 3),
    status: 'active',
    createdBy: 'admin-1',
    createdAt: '2026-01-15T10:00:00.000Z',
    updatedAt: '2026-01-15T10:00:00.000Z',
    transactions: [],
    ...overrides,
  });

  it('generates unique codes and computes exact 3-month expiry including month-end clamping', () => {
    const existing = new Set<string>();
    for (let i = 0; i < 40; i++) {
      const code = generateGiftCardCode(existing);
      expect(code).toMatch(/^TRG-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
      expect(existing.has(code)).toBe(false);
      existing.add(code);
    }

    expect(addMonthsToIso('2026-01-15T10:00:00.000Z', 3).slice(0, 10)).toBe('2026-04-15');
    expect(addMonthsToIso('2026-01-31T10:00:00.000Z', 3).slice(0, 10)).toBe('2026-04-30');
    expect(addMonthsToIso('2026-11-30T10:00:00.000Z', 3).slice(0, 10)).toBe('2027-02-28');
  });

  it('builds and parses gift card QR payloads and links cards by equivalent phone or customerId', () => {
    const payload = buildGiftCardQrPayload('TRG-ABCD-2345');
    expect(payload).toBe('TRG-ABCD-2345');
    expect(payload).not.toContain('http');
    expect(parseGiftCardQrScan(payload).code).toBe('TRG-ABCD-2345');
    expect(parseGiftCardQrScan('https://example.com/?giftcard=TRG-ABCD-2345').code).toBe('TRG-ABCD-2345');
    expect(parseGiftCardQrScan('TURTLE-GC:TRG-ABCD-2345').code).toBe('TRG-ABCD-2345');
    expect(parseGiftCardQrScan(JSON.stringify({ code: 'trg-abcd-2345' })).code).toBe('TRG-ABCD-2345');
    expect(parseGiftCardQrScan('trg-abcd-2345').code).toBe('TRG-ABCD-2345');

    const c1 = makeCard({ id: 'gc-1', customerId: 'pty-cust-1', customerPhone: '+968 9123 4567' });
    const c2 = makeCard({ id: 'gc-2', customerId: undefined, customerPhone: '91234567', code: 'TRG-EFGH-6789' });
    const c3 = makeCard({ id: 'gc-3', customerId: 'other', customerPhone: '99998888', code: 'TRG-ZZZZ-9999' });

    expect(generateNextGiftCardSerial([c1, { serialNumber: 'GC-00004' }])).toBe('GC-00005');
    const serialMap = resolveGiftCardSerialMap([c1, c2]);
    expect(serialMap.get('gc-1')).toBe('GC-00001');
    expect(serialMap.get('gc-2')).toBe('GC-00002');

    const matched = findCustomerGiftCards([c1, c2, c3], { id: 'pty-cust-1', phone: '91234567' });
    expect(matched.map((c) => c.id)).toEqual(['gc-1', 'gc-2']);
  });

  it('enforces effective statuses (active, depleted, expired, disabled) and blocks invalid redemptions', async () => {
    const active = makeCard();
    const expired = makeCard({ id: 'gc-exp', expiresAt: '2026-01-20T10:00:00.000Z' });
    const depleted = makeCard({ id: 'gc-dep', balanceOMR: '0.000', totalRedeemedOMR: '50.000' });
    const disabled = makeCard({ id: 'gc-dis', status: 'disabled' });

    const nowIso = '2026-02-01T10:00:00.000Z';
    expect(getEffectiveGiftCardStatus(active, nowIso)).toBe('active');
    expect(getEffectiveGiftCardStatus(expired, nowIso)).toBe('expired');
    expect(getEffectiveGiftCardStatus(depleted, nowIso)).toBe('depleted');
    expect(getEffectiveGiftCardStatus(disabled, nowIso)).toBe('disabled');
    expect(isGiftCardRedeemable(active, nowIso)).toBe(true);
    expect(isGiftCardRedeemable(expired, nowIso)).toBe(false);
    expect(isGiftCardRedeemable(depleted, nowIso)).toBe(false);
    expect(isGiftCardRedeemable(disabled, nowIso)).toBe(false);

    const storage = new InMemoryStorageAdapter();
    const engine = new SyncEngine(storage, null);
    const snapshot = buildInitialSeedSnapshot('admin-1');
    snapshot.giftCards = [expired, disabled, depleted];

    for (const badCard of [expired, disabled, depleted]) {
      await expect(
        engine.enqueueAndApplyLocal(snapshot, {
          idempotencyKey: `bad-gc-${badCard.id}`,
          branchId: 'branch-muscat',
          userId: 'cashier-mct',
          opType: 'create_sale',
          isOfflineMode: false,
          payload: {
            idempotencyKey: `bad-gc-${badCard.id}`,
            branchId: 'branch-muscat',
            docType: 'sale',
            partyId: 'pty-cust-1',
            partyName: 'عميل اختبار',
            currencyCode: 'OMR',
            taxMode: 'exclusive',
            paymentMethod: 'cash',
            items: [{ productId: 'prod-shoe-classic', color: 'أسود', size: '42', quantity: '1.000' }],
            appliedGiftCardId: badCard.id,
            giftCardRedeemAmountOMR: '5.000',
            userId: 'cashier-mct',
            timestamp: nowIso,
          },
        }),
      ).rejects.toThrow();
    }
  });

  it('redeems partially and fully in POS, keeps trial balance balanced, and refunds on edit/delete', async () => {
    const storage = new InMemoryStorageAdapter();
    const engine = new SyncEngine(storage, null);
    let snapshot = buildInitialSeedSnapshot('admin-1');
    const card = makeCard({
      id: 'gc-pos-1',
      initialBalanceOMR: '20.000',
      balanceOMR: '20.000',
      issuedAt: '2026-12-01T10:00:00.000Z',
      expiresAt: '2027-03-01T10:00:00.000Z',
    });
    snapshot.giftCards = [card];

    // Sale 1: classic shoe 24.500 + 5% VAT 1.225 = 25.725 OMR; partial gift card redeem 10.000 OMR
    const r1 = await engine.enqueueAndApplyLocal(snapshot, {
      idempotencyKey: 'gc-sale-1',
      branchId: 'branch-muscat',
      userId: 'cashier-mct',
      opType: 'create_sale',
      isOfflineMode: false,
      payload: {
        idempotencyKey: 'gc-sale-1',
        branchId: 'branch-muscat',
        docType: 'sale',
        partyId: 'pty-cust-1',
        partyName: 'سالم العامري',
        currencyCode: 'OMR',
        taxMode: 'exclusive',
        paymentMethod: 'cash',
        items: [{ productId: 'prod-shoe-classic', color: 'أسود', size: '42', quantity: '1.000' }],
        appliedGiftCardId: 'gc-pos-1',
        giftCardRedeemAmountOMR: '10.000',
        userId: 'cashier-mct',
        timestamp: '2026-12-17T09:00:00.000Z',
      },
    });
    snapshot = r1.snapshot;
    let updatedCard = snapshot.giftCards!.find((c) => c.id === 'gc-pos-1')!;
    expect(updatedCard.balanceOMR).toBe('10.000');
    expect(updatedCard.totalRedeemedOMR).toBe('10.000');
    expect(updatedCard.status).toBe('active');
    expect(updatedCard.transactions?.length).toBe(1);
    expect(updatedCard.transactions?.[0].type).toBe('redeem');

    // Trial balance remains strictly balanced
    expect(computeTrialBalance(snapshot.journalEntries, snapshot.accounts).isBalanced).toBe(true);

    // Sale 2: redeem remaining 10.000 OMR -> depleted
    const r2 = await engine.enqueueAndApplyLocal(snapshot, {
      idempotencyKey: 'gc-sale-2',
      branchId: 'branch-muscat',
      userId: 'cashier-mct',
      opType: 'create_sale',
      isOfflineMode: false,
      payload: {
        idempotencyKey: 'gc-sale-2',
        branchId: 'branch-muscat',
        docType: 'sale',
        partyId: 'pty-cust-1',
        partyName: 'سالم العامري',
        currencyCode: 'OMR',
        taxMode: 'exclusive',
        paymentMethod: 'cash',
        items: [{ productId: 'prod-shoe-classic', color: 'أسود', size: '42', quantity: '1.000' }],
        appliedGiftCardId: 'gc-pos-1',
        giftCardRedeemAmountOMR: '10.000',
        userId: 'cashier-mct',
        timestamp: '2026-12-17T10:00:00.000Z',
      },
    });
    snapshot = r2.snapshot;
    updatedCard = snapshot.giftCards!.find((c) => c.id === 'gc-pos-1')!;
    expect(updatedCard.balanceOMR).toBe('0.000');
    expect(updatedCard.totalRedeemedOMR).toBe('20.000');
    expect(updatedCard.status).toBe('depleted');

    // Delete Sale 2 -> refunds 10.000 OMR and reactivates card
    const inv2 = snapshot.invoices.find((i) => i.appliedGiftCardId === 'gc-pos-1' && i.invoiceNumber !== snapshot.invoices[0]?.invoiceNumber)
      ?? snapshot.invoices[snapshot.invoices.length - 1];
    const rDel = await engine.enqueueAndApplyLocal(snapshot, {
      idempotencyKey: 'gc-del-2',
      branchId: 'branch-muscat',
      userId: 'admin-1',
      opType: 'delete_invoice',
      isOfflineMode: false,
      isCentralAdmin: true,
      payload: {
        idempotencyKey: 'gc-del-2',
        invoiceId: inv2.id,
        branchId: 'branch-muscat',
        userId: 'admin-1',
        applyFinancialImpact: true,
        applyInventoryImpact: true,
        appliedGiftCardId: inv2.appliedGiftCardId,
        giftCardDiscountOMR: inv2.giftCardDiscountOMR,
        timestamp: '2026-12-17T11:00:00.000Z',
      },
    });
    snapshot = rDel.snapshot;
    updatedCard = snapshot.giftCards!.find((c) => c.id === 'gc-pos-1')!;
    expect(updatedCard.balanceOMR).toBe('10.000');
    expect(updatedCard.totalRedeemedOMR).toBe('10.000');
    expect(updatedCard.status).toBe('active');
    expect(computeTrialBalance(snapshot.journalEntries, snapshot.accounts).isBalanced).toBe(true);
  });

  it('builds luxury gift card PDF HTML with QR, logo, and privacy toggles for balance & phone', () => {
    const card = makeCard({
      customerPhone: '+968 9123 4567',
      balanceOMR: '37.500',
      message: 'كل عام وأنتم بخير',
    });

    const fullHtml = buildGiftCardPdfHtml(card, {
      showBalance: true,
      showPhone: true,
      showMessage: true,
      nowIso: '2026-02-01T10:00:00.000Z',
    });
    expect(fullHtml).toContain('TRG-ABCD-2345');
    expect(fullHtml).toContain('<svg');
    expect(fullHtml).toContain('37.500');
    expect(fullHtml).toContain('+968 9123 4567');
    expect(fullHtml).toContain('كل عام وأنتم بخير');

    const hiddenHtml = buildGiftCardPdfHtml(card, {
      showBalance: false,
      showPhone: false,
      showMessage: false,
      nowIso: '2026-02-01T10:00:00.000Z',
    });
    expect(hiddenHtml).toContain('TRG-ABCD-2345');
    expect(hiddenHtml).toContain('<svg');
    expect(hiddenHtml).not.toContain('37.500');
    expect(hiddenHtml).not.toContain('+968 9123 4567');
    expect(hiddenHtml).not.toContain('كل عام وأنتم بخير');
  });

  it('computes accurate summary stats, report dataset, RBAC defaults, and db integrity', () => {
    const nowIso = '2026-02-01T10:00:00.000Z';
    const cards = [
      makeCard({ id: 'a', initialBalanceOMR: '50.000', totalRedeemedOMR: '10.000', balanceOMR: '40.000' }),
      makeCard({ id: 'b', initialBalanceOMR: '20.000', totalRedeemedOMR: '20.000', balanceOMR: '0.000' }),
      makeCard({ id: 'c', initialBalanceOMR: '30.000', totalRedeemedOMR: '0.000', balanceOMR: '30.000', expiresAt: '2026-01-20T00:00:00.000Z' }),
      makeCard({ id: 'd', initialBalanceOMR: '15.000', totalRedeemedOMR: '0.000', balanceOMR: '15.000', status: 'disabled' }),
    ];

    const summary = computeGiftCardSummary(cards, nowIso);
    expect(summary.totalCount).toBe(4);
    expect(summary.activeCount).toBe(1);
    expect(summary.depletedCount).toBe(1);
    expect(summary.expiredCount).toBe(1);
    expect(summary.disabledCount).toBe(1);
    expect(summary.totalLoadedOMR).toBe('115.000');
    expect(summary.totalRedeemedOMR).toBe('30.000');
    expect(summary.totalRemainingOMR).toBe('85.000');
    expect(summary.activeRemainingOMR).toBe('40.000');

    const report = buildGiftCardReportDataset(cards, { nowIso });
    expect(report.rows.length).toBe(4);
    expect(report.totalsRow?.balanceOMR).toBe('85.000');

    // RBAC: sensitive manage permission is central_admin only by default
    expect(DEFAULT_ROLE_PERMISSIONS.central_admin).toContain('gift_cards_manage');
    expect(DEFAULT_ROLE_PERMISSIONS.branch_manager).not.toContain('gift_cards_manage');
    expect(DEFAULT_ROLE_PERMISSIONS.accountant).not.toContain('gift_cards_manage');
    expect(DEFAULT_ROLE_PERMISSIONS.cashier).not.toContain('gift_cards_manage');
    expect(DEFAULT_ROLE_PERMISSIONS.cashier).toContain('gift_cards_redeem');

    // Schema integrity includes giftCards collection
    const snap = buildInitialSeedSnapshot('admin-1');
    snap.giftCards = cards;
    const audit = auditDatabaseIntegrity(snap);
    expect(audit.isHealthy).toBe(true);

    // Clean English translations on Gift Cards labels
    const arRx = /[\u0600-\u06FF]/;
    for (const label of [
      'بطاقات الإهداء',
      'إصدار بطاقة إهداء جديدة',
      'الرصيد المستخدم',
      'الرصيد المتبقي',
      'إظهار الرصيد',
      'إظهار رقم الهاتف',
      'إيقاف بطاقة الإهداء',
      'تقرير بطاقات الإهداء الشامل',
      'تمديد صلاحية البطاقة',
      'إعادة تفعيل البطاقة',
    ]) {
      const en = translateArToEn(label);
      expect(arRx.test(en), `Leftover Arabic in "${label}" => "${en}"`).toBe(false);
    }
    expect(translateArToEn('الرصيد المستخدم')).toBe('Redeemed');
    expect(translateArToEn('الرصيد المتبقي')).toBe('Remaining Balance');
  });

  it('supports branch-agnostic global gift cards across integrity audit, PDF, reports, and cross-branch POS redemption', async () => {
    const globalCard = makeCard({
      id: 'gc-global-1',
      code: 'TRG-GLOB-0001',
      branchId: GLOBAL_GIFT_CARD_BRANCH_ID,
      issuedAt: '2026-12-01T10:00:00.000Z',
      expiresAt: '2027-03-01T10:00:00.000Z',
      balanceOMR: '30.000',
      initialBalanceOMR: '30.000',
      createdByName: 'مدير النظام',
    });

    expect(formatGiftCardBranchLabel(GLOBAL_GIFT_CARD_BRANCH_ID)).toBe('جميع الفروع');

    // Audit integrity passes with zero orphan warnings for branchId: 'global'
    const snap = buildInitialSeedSnapshot('admin-1');
    snap.giftCards = [globalCard];
    const audit = auditDatabaseIntegrity(snap);
    expect(audit.isHealthy).toBe(true);
    expect(audit.orphanedRefs).toEqual([]);

    // PDF omits creator name and 'جميع الفروع', keeps serial number & top-left barcode SVG, and prevents Arabic letter-spacing overlap
    const pdfHtml = buildGiftCardPdfHtml(globalCard, {
      serialNumber: 'GC-00001',
      nowIso: '2026-12-10T10:00:00.000Z',
    });
    expect(pdfHtml).not.toContain('جميع الفروع');
    expect(pdfHtml).not.toContain('منشئ البطاقة');
    expect(pdfHtml).not.toContain('مدير النظام');
    expect(pdfHtml).not.toContain('letter-spacing: 0.14em');
    expect(pdfHtml).not.toContain('letter-spacing: 0.04em');
    expect(pdfHtml).not.toContain('letter-spacing: 0.02em');
    expect(pdfHtml).toContain('GC-00001');
    expect(pdfHtml).toContain('aria-label="Barcode"');
    expect(pdfHtml).not.toContain('?giftcard=');

    // Global card can be redeemed at a specific branch (e.g., branch-salalah) recording branch & user
    const storage = new InMemoryStorageAdapter();
    const engine = new SyncEngine(storage, null);
    const saleRes = await engine.enqueueAndApplyLocal(snap, {
      idempotencyKey: 'gc-global-sale-1',
      branchId: 'branch-salalah',
      userId: 'cashier-sal',
      opType: 'create_sale',
      isOfflineMode: false,
      payload: {
        idempotencyKey: 'gc-global-sale-1',
        branchId: 'branch-salalah',
        docType: 'sale',
        partyId: 'pty-cust-1',
        partyName: 'سالم العامري',
        currencyCode: 'OMR',
        taxMode: 'exclusive',
        paymentMethod: 'cash',
        items: [{ productId: 'prod-shoe-classic', color: 'أسود', size: '42', quantity: '1.000' }],
        appliedGiftCardId: 'gc-global-1',
        giftCardRedeemAmountOMR: '10.000',
        userId: 'cashier-sal',
        performedByName: 'سعيد الكاشير',
        timestamp: '2026-12-17T09:00:00.000Z',
      },
    });
    const updated = saleRes.snapshot.giftCards!.find((c) => c.id === 'gc-global-1')!;
    expect(updated.branchId).toBe('global');
    expect(updated.balanceOMR).toBe('20.000');
    expect(updated.transactions?.[0].branchId).toBe('branch-salalah');
    expect(updated.transactions?.[0].performedByName).toBe('سعيد الكاشير');

    const report = buildGiftCardReportDataset([updated], {
      branchNameById: new Map([['branch-salalah', 'فرع صلالة']]),
      nowIso: '2026-12-17T10:00:00.000Z',
    });
    expect(report.rows[0].createdBy).toBe('مدير النظام');
    expect(report.rows[0].lastRedeem).toBe('فرع صلالة — سعيد الكاشير');

    // Clean English translations for new labels
    const arRx = /[\u0600-\u06FF]/;
    for (const s of [
      'بطاقات عامة (كل الفروع)',
      'صالحة للاستخدام والخصم في جميع الفروع',
      'تم العثور على عملاء مطابقين لرقم الهاتف — اضغط للاختيار والربط:',
      'اختيار العميل',
      'إلغاء الربط',
      'أو ابحث واختر من قائمة العملاء المسجلين (اختياري)',
      'ابحث بالاسم أو رقم الهاتف في قائمة العملاء...',
      'لم يتم العثور على بطاقة إهداء مطابقة.',
    ]) {
      const en = translateArToEn(s);
      expect(arRx.test(en), `Leftover Arabic in "${s}" => "${en}"`).toBe(false);
    }
  });
});

describe('TURTLE ERP — Product Catalog Sorting & Numbered Pagination', () => {
  it('sorts products newest-first or oldest-first by createdAt and paginates 30/50/100 cleanly', async () => {
    const {
      buildPaginationRange,
      DEFAULT_PRODUCTS_PAGE_SIZE,
      paginateItems,
      PRODUCTS_PAGE_SIZE_OPTIONS,
      sortByCreatedAt,
    } = await import('../src/core/listPagination.ts');

    expect(DEFAULT_PRODUCTS_PAGE_SIZE).toBe(30);
    expect([...PRODUCTS_PAGE_SIZE_OPTIONS]).toEqual([30, 50, 100]);

    const items = Array.from({ length: 125 }, (_, i) => ({
      id: `prod-${String(i + 1).padStart(3, '0')}`,
      createdAt: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString(),
    }));

    const newestFirst = sortByCreatedAt(items, 'newest');
    expect(newestFirst[0].id).toBe('prod-125');
    expect(newestFirst[124].id).toBe('prod-001');

    const oldestFirst = sortByCreatedAt(items, 'oldest');
    expect(oldestFirst[0].id).toBe('prod-001');
    expect(oldestFirst[124].id).toBe('prod-125');

    // Page 1 at 30 items/page -> 5 total pages
    const page1 = paginateItems(newestFirst, 1, 30);
    expect(page1.totalPages).toBe(5);
    expect(page1.pageItems).toHaveLength(30);
    expect(page1.startIndex).toBe(1);
    expect(page1.endIndex).toBe(30);
    expect(page1.pageItems[0].id).toBe('prod-125');

    // Out-of-range page clamps safely to last page
    const lastClamped = paginateItems(newestFirst, 99, 30);
    expect(lastClamped.safePage).toBe(5);
    expect(lastClamped.pageItems).toHaveLength(5);
    expect(lastClamped.startIndex).toBe(121);
    expect(lastClamped.endIndex).toBe(125);

    // 50 and 100 per page
    expect(paginateItems(newestFirst, 1, 50).totalPages).toBe(3);
    expect(paginateItems(newestFirst, 1, 100).totalPages).toBe(2);

    // Numbered pagination ranges
    expect(buildPaginationRange(1, 5)).toEqual([1, 2, 3, 4, 5]);
    expect(buildPaginationRange(1, 10)).toEqual([1, 2, 3, 4, 'ellipsis', 10]);
    expect(buildPaginationRange(5, 10)).toEqual([1, 'ellipsis', 4, 5, 6, 'ellipsis', 10]);
    expect(buildPaginationRange(10, 10)).toEqual([1, 'ellipsis', 7, 8, 9, 10]);
  });
});

describe('TURTLE ERP — Multi-Page PDF Expense Attachment Viewer', () => {
  it('decodes PDF data URLs safely, clamps page numbers, and formats Arabic page counts', async () => {
    const {
      parsePdfDataUrlToBytes,
      clampPdfPageNumber,
      formatArabicPagesCount,
    } = await import('../src/lib/pdfViewerUtils.ts');

    const samplePdfHeader = '%PDF-1.4\n1 0 obj\n<<>>\nendobj\n';
    const b64 = Buffer.from(samplePdfHeader, 'utf8').toString('base64');
    const bytes = parsePdfDataUrlToBytes(`data:application/pdf;base64,${b64}`);
    expect(bytes).not.toBeNull();
    expect(Buffer.from(bytes!).toString('utf8')).toBe(samplePdfHeader);

    // Rejects non-PDF or malformed inputs
    expect(parsePdfDataUrlToBytes(`data:image/png;base64,${b64}`)).toBeNull();
    expect(parsePdfDataUrlToBytes('not-a-data-url')).toBeNull();
    expect(parsePdfDataUrlToBytes('data:application/pdf;base64,')).toBeNull();

    // Clamps page numbers
    expect(clampPdfPageNumber(0, 4)).toBe(1);
    expect(clampPdfPageNumber(3, 4)).toBe(3);
    expect(clampPdfPageNumber(99, 4)).toBe(4);
    expect(clampPdfPageNumber(Number.NaN, 4)).toBe(1);

    // Arabic pluralization
    expect(formatArabicPagesCount(1)).toBe('صفحة واحدة');
    expect(formatArabicPagesCount(2)).toBe('صفحتان');
    expect(formatArabicPagesCount(3)).toBe('3 صفحات');
    expect(formatArabicPagesCount(10)).toBe('10 صفحات');
    expect(formatArabicPagesCount(12)).toBe('12 صفحة');

    // Verify TreasuryExpensesView uses MultiPagePdfViewer for previewing PDF attachments
    const viewSource = fs.readFileSync(
      path.resolve('src/components/views/TreasuryExpensesView.tsx'),
      'utf8',
    );
    expect(viewSource).toContain('MultiPagePdfViewer');
    expect(viewSource).not.toContain('<iframe\n                    src={previewExpense.attachmentDataUrl}');

    // Verify hardened attachment URL validation
    const { isSafeAttachmentSrc } = await import('../src/lib/imageUtils.ts');
    expect(isSafeAttachmentSrc(`data:application/pdf;base64,${b64}`)).toBe(true);
    expect(isSafeAttachmentSrc('data:image/png;base64,iVBORw0KGgo=')).toBe(true);
    expect(isSafeAttachmentSrc('https://example.com/invoice.pdf')).toBe(true);
    expect(isSafeAttachmentSrc('javascript:alert(1)')).toBe(false);
    expect(isSafeAttachmentSrc('data:application/pdf;base64,JVBERi0=" onclick="alert(1)')).toBe(false);
    expect(isSafeAttachmentSrc('data:image/svg+xml,<svg onload=alert(1)>')).toBe(false);
    expect(isSafeAttachmentSrc('data:text/html;base64,PHNjcmlwdD4=')).toBe(false);
  });
});

describe('TURTLE ERP — Return Invoice Lookup & Selective/All Product Return', () => {
  it('filters invoices by number, ranks exact matches first, and builds selected/clamped return lines', async () => {
    const {
      filterInvoicesForReturn,
      findExactReturnInvoiceMatch,
      clampReturnQuantity,
      buildSelectedReturnLines,
    } = await import('../src/core/returnSelection.ts');

    const baseSnapshot = buildInitialSeedSnapshot('admin-1');
    const makeInv = (overrides: Partial<typeof baseSnapshot.invoices[number]>) => ({
      id: `inv-${Math.random()}`,
      idempotencyKey: `key-${Math.random()}`,
      branchId: 'branch-muscat',
      invoiceNumber: 'INV-1000',
      docType: 'sale' as const,
      currencyCode: 'OMR',
      exchangeRateToOMR: '1.000000',
      taxMode: 'exclusive' as const,
      subtotalOMR: '0.000',
      vatAmountOMR: '0.000',
      totalOMR: '0.000',
      cogsOMR: '0.000',
      paymentMethod: 'cash' as const,
      status: 'confirmed' as const,
      syncOrigin: 'online' as const,
      lines: [],
      createdBy: 'emp-1',
      createdAt: '2026-12-15T10:00:00.000Z',
      ...overrides,
    });

    const invoices = [
      makeInv({ id: 's1', invoiceNumber: 'INV-100', partyName: 'أحمد', createdAt: '2026-12-10T10:00:00.000Z' }),
      makeInv({ id: 's2', invoiceNumber: 'INV-1002', partyName: 'خالد', createdAt: '2026-12-12T10:00:00.000Z' }),
      makeInv({ id: 's3', invoiceNumber: 'INV-10', partyName: 'محمد', createdAt: '2026-12-11T10:00:00.000Z' }),
      makeInv({ id: 'p1', invoiceNumber: 'INV-10', docType: 'purchase', createdAt: '2026-12-13T10:00:00.000Z' }),
    ];

    const byPrefix = filterInvoicesForReturn(invoices, 'sale', 'INV-10');
    expect(byPrefix.map((i) => i.id)).toEqual(['s3', 's2', 's1']); // exact INV-10 ranked first, purchase excluded
    expect(findExactReturnInvoiceMatch(invoices, 'sale', 'inv-1002')?.id).toBe('s2');
    expect(findExactReturnInvoiceMatch(invoices, 'sale', 'خالد')?.id).toBe('s2');
    expect(findExactReturnInvoiceMatch(invoices, 'sale', 'INV-9999')).toBeNull();

    // Multi-line selection and clamping
    const origLines = [
      {
        id: 'line-1',
        productId: 'prod-1',
        productName: 'حذاء جلدي 1',
        color: 'أسود',
        size: '42',
        quantity: '3',
        unitPriceOMR: '20.000',
        taxRuleId: 'tax-5',
        taxRatePercent: '5.00',
        taxType: 'standard' as const,
        netOMR: '60.000',
        vatOMR: '3.000',
        totalOMR: '63.000',
        fifoCostOMR: '30.000',
        fifoAllocations: [],
      },
      {
        id: 'line-2',
        productId: 'prod-2',
        productName: 'حذاء جلدي 2',
        color: 'بني',
        size: '43',
        quantity: '2',
        unitPriceOMR: '15.000',
        taxRuleId: 'tax-5',
        taxRatePercent: '5.00',
        taxType: 'standard' as const,
        netOMR: '30.000',
        vatOMR: '1.500',
        totalOMR: '31.500',
        fifoCostOMR: '18.000',
        fifoAllocations: [],
      },
    ];

    expect(clampReturnQuantity('1', '3')).toBe('1.000');
    expect(clampReturnQuantity('99', '3')).toBe('3.000');
    expect(clampReturnQuantity('', '2')).toBe('2.000');
    expect(clampReturnQuantity('abc', '2')).toBe('2');

    // Return only the second product with partial quantity 1
    const singleSelected = buildSelectedReturnLines({
      originalLines: origLines,
      selectedIndices: [1],
      quantitiesByIndex: { 1: '1' },
    });
    expect(singleSelected).toHaveLength(1);
    expect(singleSelected[0].productId).toBe('prod-2');
    expect(singleSelected[0].quantity).toBe('1.000');

    // Return all products with clamped qty on line 0
    const allSelected = buildSelectedReturnLines({
      originalLines: origLines,
      selectedIndices: [1, 0],
      quantitiesByIndex: { 0: '10', 1: '2' },
    });
    expect(allSelected).toHaveLength(2);
    expect(allSelected[0].productId).toBe('prod-1');
    expect(allSelected[0].quantity).toBe('3.000');
    expect(allSelected[1].productId).toBe('prod-2');
    expect(allSelected[1].quantity).toBe('2.000');
  });
});

describe('TURTLE ERP — Employee Commission Export Reports (All & Individual)', () => {
  it('builds structured Excel/PDF datasets for all employees and for a single employee with 12-month breakdown', async () => {
    const {
      buildAllEmployeesCommissionReportDataset,
      buildSingleEmployeeCommissionReportDataset,
    } = await import('../src/core/commissionEngine.ts');
    const { buildOrganizedPdfReportHtml } = await import('../src/lib/reportExporter.ts');

    const baseSnapshot = buildInitialSeedSnapshot('admin-1');
    const makeInv = (overrides: Partial<typeof baseSnapshot.invoices[number]>) => ({
      id: `inv-${Math.random()}`,
      idempotencyKey: `key-${Math.random()}`,
      branchId: 'branch-muscat',
      invoiceNumber: 'INV-COMM',
      docType: 'sale' as const,
      currencyCode: 'OMR',
      exchangeRateToOMR: '1.000000',
      taxMode: 'exclusive' as const,
      subtotalOMR: '0.000',
      vatAmountOMR: '0.000',
      totalOMR: '0.000',
      cogsOMR: '0.000',
      paymentMethod: 'cash' as const,
      status: 'confirmed' as const,
      syncOrigin: 'online' as const,
      lines: [],
      createdBy: 'emp-1',
      createdAt: '2026-12-10T10:00:00.000Z',
      ...overrides,
    });

    const invoices = [
      makeInv({ id: 'c1', createdBy: 'emp-1', docType: 'sale', totalOMR: '400.000', createdAt: '2026-12-05T10:00:00.000Z' }),
      makeInv({ id: 'c2', createdBy: 'emp-2', docType: 'sale_return', originalInvoiceId: 'c1', totalOMR: '100.000', createdAt: '2026-12-08T10:00:00.000Z' }),
      makeInv({ id: 'c3', createdBy: 'emp-2', docType: 'sale', totalOMR: '200.000', createdAt: '2026-12-09T10:00:00.000Z' }),
    ];

    const users = [
      { uid: 'emp-1', email: 'e1@test.com', displayName: 'سعيد', role: 'cashier' as const, branchId: 'branch-muscat', active: true, createdAt: '2026-01-01T00:00:00.000Z' },
      { uid: 'emp-2', email: 'e2@test.com', displayName: 'ماجد', role: 'cashier' as const, branchId: 'branch-muscat', active: true, createdAt: '2026-01-01T00:00:00.000Z' },
    ];

    const config = {
      enabled: true,
      defaultPercent: '5.000',
      monthlyTargetOMR: '0.000',
      yearlyTargetOMR: '0.000',
      employeeOverrides: {},
      updatedAt: '2026-12-01T00:00:00.000Z',
    };

    const allReport = computeAllEmployeesCommissionReports({
      invoices,
      users,
      config,
      year: 2026,
      month: 12,
      branchFilter: 'all',
    });

    const branchMap = new Map(baseSnapshot.branches.map((b) => [b.id, b.name]));
    const allDataset = buildAllEmployeesCommissionReportDataset({
      report: allReport,
      selectedYear: 2026,
      selectedMonth: 12,
      branchScopeLabel: 'جميع الفروع',
      roleLabels: { cashier: 'كاشير' },
      branchNameById: branchMap,
    });

    expect(allDataset.type).toBe('employee_commissions');
    expect(allDataset.rows).toHaveLength(2);
    expect(allDataset.totalsRow?.monthNet).toBe('500.000'); // (400-100) + 200
    expect(allDataset.totalsRow?.monthReward).toBe('25.000'); // 5% of 500

    const emp1Row = allReport.rows.find((r) => r.employeeId === 'emp-1')!;
    const singleDataset = buildSingleEmployeeCommissionReportDataset({
      report: emp1Row,
      selectedYear: 2026,
      selectedMonth: 12,
      branchLabel: 'فرع مسقط',
      roleLabel: 'كاشير',
    });

    expect(singleDataset.type).toBe('employee_commission_detail');
    expect(singleDataset.rows).toHaveLength(12);
    expect(singleDataset.totalsRow?.grossSales).toBe('400.000');
    expect(singleDataset.totalsRow?.returns).toBe('100.000');
    expect(singleDataset.totalsRow?.netSales).toBe('300.000');
    expect(singleDataset.totalsRow?.reward).toBe('15.000');

    const htmlAll = buildOrganizedPdfReportHtml(allDataset, {
      companyProfile: baseSnapshot.companyProfile,
      branchScopeLabel: 'جميع الفروع',
      dateRangeLabel: 'ديسمبر 2026',
    });
    expect(htmlAll).toContain('تقرير مكافآت وعمولات الموظفين');
    expect(htmlAll).toContain('سعيد');
    expect(htmlAll).toContain('ماجد');

    const htmlSingle = buildOrganizedPdfReportHtml(singleDataset, {
      companyProfile: baseSnapshot.companyProfile,
      branchScopeLabel: 'فرع مسقط',
      dateRangeLabel: 'ديسمبر 2026',
    });
    expect(htmlSingle).toContain('تقرير مكافآت الموظف: سعيد');
    expect(htmlSingle).toContain('الإجمالي السنوي (2026)');
  });
});

describe('TURTLE ERP — Instant Automatic Cloud Sync Coalescing & FIFO Retry', () => {
  it('coalesces back-to-back flushSyncQueue calls so newly enqueued items upload immediately without being dropped and preserve confirmed statuses', async () => {
    const storage = new InMemoryStorageAdapter();
    let releaseFirst!: () => void;
    const firstStarted = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let allowFirstFinish!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      allowFirstFinish = resolve;
    });

    const committedKeys: string[] = [];
    const mockProvider = {
      async commitSyncItem(item: { idempotencyKey: string }) {
        committedKeys.push(item.idempotencyKey);
        if (item.idempotencyKey === 'key-auto-1') {
          releaseFirst();
          await firstGate;
        }
        return { alreadyConfirmed: false };
      },
    };

    const engine = new SyncEngine(storage, mockProvider);
    const seed = buildInitialSeedSnapshot('admin-1');
    const product = seed.products[0];

    const op1 = await engine.enqueueAndApplyLocal(seed, {
      idempotencyKey: 'key-auto-1',
      branchId: 'branch-muscat',
      userId: 'admin-1',
      opType: 'create_sale',
      isOfflineMode: false,
      payload: {
        idempotencyKey: 'key-auto-1',
        branchId: 'branch-muscat',
        docType: 'sale',
        currencyCode: 'OMR',
        taxMode: 'exclusive',
        paymentMethod: 'cash',
        items: [{ productId: product.id, quantity: '1' }],
        userId: 'admin-1',
        timestamp: '2026-12-27T10:00:00.000Z',
      },
    });

    const flush1Promise = engine.flushSyncQueue(op1.snapshot, true);
    await firstStarted;

    // Enqueue a second operation WHILE the first upload is still in flight
    const op2 = await engine.enqueueAndApplyLocal(op1.snapshot, {
      idempotencyKey: 'key-auto-2',
      branchId: 'branch-muscat',
      userId: 'admin-1',
      opType: 'create_sale',
      isOfflineMode: false,
      payload: {
        idempotencyKey: 'key-auto-2',
        branchId: 'branch-muscat',
        docType: 'sale',
        currencyCode: 'OMR',
        taxMode: 'exclusive',
        paymentMethod: 'cash',
        items: [{ productId: product.id, quantity: '1' }],
        userId: 'admin-1',
        timestamp: '2026-12-27T10:00:05.000Z',
      },
    });

    const flush2Promise = engine.flushSyncQueue(op2.snapshot, true);
    allowFirstFinish();

    const [res1, res2] = await Promise.all([flush1Promise, flush2Promise]);

    expect(committedKeys).toEqual(['key-auto-1', 'key-auto-2']);
    expect(res1.syncedCount).toBe(2);
    expect(res2.syncedCount).toBe(2);
    expect(res2.failedCount).toBe(0);
    expect(res2.queue.filter((q) => q.status === 'pending')).toHaveLength(0);

    const inv1 = res2.snapshot.invoices.find((i) => i.idempotencyKey === 'key-auto-1');
    const inv2 = res2.snapshot.invoices.find((i) => i.idempotencyKey === 'key-auto-2');
    expect(inv1?.status).toBe('confirmed');
    expect(inv2?.status).toBe('confirmed');
  });

  it('stops cleanly on transient error preserving FIFO order and uploads both items on the next automatic flush', async () => {
    const storage = new InMemoryStorageAdapter();
    let failOnce = true;
    const committedKeys: string[] = [];
    const mockProvider = {
      async commitSyncItem(item: { idempotencyKey: string }) {
        if (item.idempotencyKey === 'key-fifo-1' && failOnce) {
          failOnce = false;
          throw new Error('network-timeout');
        }
        committedKeys.push(item.idempotencyKey);
        return { alreadyConfirmed: false };
      },
    };

    const engine = new SyncEngine(storage, mockProvider);
    const seed = buildInitialSeedSnapshot('admin-1');
    const product = seed.products[0];

    const op1 = await engine.enqueueAndApplyLocal(seed, {
      idempotencyKey: 'key-fifo-1',
      branchId: 'branch-muscat',
      userId: 'admin-1',
      opType: 'create_sale',
      isOfflineMode: false,
      payload: {
        idempotencyKey: 'key-fifo-1',
        branchId: 'branch-muscat',
        docType: 'sale',
        currencyCode: 'OMR',
        taxMode: 'exclusive',
        paymentMethod: 'cash',
        items: [{ productId: product.id, quantity: '1' }],
        userId: 'admin-1',
        timestamp: '2026-12-27T10:01:00.000Z',
      },
    });

    const op2 = await engine.enqueueAndApplyLocal(op1.snapshot, {
      idempotencyKey: 'key-fifo-2',
      branchId: 'branch-muscat',
      userId: 'admin-1',
      opType: 'create_sale',
      isOfflineMode: false,
      payload: {
        idempotencyKey: 'key-fifo-2',
        branchId: 'branch-muscat',
        docType: 'sale',
        currencyCode: 'OMR',
        taxMode: 'exclusive',
        paymentMethod: 'cash',
        items: [{ productId: product.id, quantity: '1' }],
        userId: 'admin-1',
        timestamp: '2026-12-27T10:01:05.000Z',
      },
    });

    const failedPass = await engine.flushSyncQueue(op2.snapshot, true);
    expect(failedPass.failedCount).toBe(1);
    expect(committedKeys).toEqual([]);
    const item1AfterFail = failedPass.queue.find((q) => q.idempotencyKey === 'key-fifo-1');
    const item2AfterFail = failedPass.queue.find((q) => q.idempotencyKey === 'key-fifo-2');
    expect(item1AfterFail?.retryCount).toBe(1);
    expect(item1AfterFail?.errorMessage).toBe('network-timeout');
    expect(item2AfterFail?.status).toBe('pending');
    expect(item2AfterFail?.retryCount).toBe(0);

    const retryPass = await engine.flushSyncQueue(op2.snapshot, true);
    expect(retryPass.failedCount).toBe(0);
    expect(retryPass.syncedCount).toBe(2);
    expect(committedKeys).toEqual(['key-fifo-1', 'key-fifo-2']);
    expect(retryPass.queue.every((q) => q.status === 'confirmed')).toBe(true);
  });

  it('auto-resolves shortfall conflicts after remote commit and skips single-item invalid-argument errors without stalling valid items', async () => {
    const storage = new InMemoryStorageAdapter();
    const seed = buildInitialSeedSnapshot('admin-1');
    const product = seed.products[0];
    await storage.saveSnapshot(seed);

    const committedKeys: string[] = [];
    const provider = {
      async commitSyncItem(item: { idempotencyKey: string }) {
        if (item.idempotencyKey === 'bad-item-1') {
          throw new Error('invalid-argument: malformed payload');
        }
        committedKeys.push(item.idempotencyKey);
        return { alreadyConfirmed: false };
      },
    };
    const engine = new SyncEngine(storage, provider);

    // 1. Single malformed item should be skipped so valid conflict item behind it still flushes
    const opBad = await engine.enqueueAndApplyLocal(seed, {
      idempotencyKey: 'bad-item-1',
      branchId: 'branch-muscat',
      userId: 'admin-1',
      opType: 'create_sale',
      isOfflineMode: false,
      payload: {
        idempotencyKey: 'bad-item-1',
        branchId: 'branch-muscat',
        docType: 'sale',
        currencyCode: 'OMR',
        taxMode: 'exclusive',
        paymentMethod: 'cash',
        items: [{ productId: product.id, quantity: '1' }],
        userId: 'admin-1',
        timestamp: '2026-12-30T10:00:00.000Z',
      },
    });

    const opConflict = await engine.enqueueAndApplyLocal(opBad.snapshot, {
      idempotencyKey: 'auto-conflict-1',
      branchId: 'branch-muscat',
      userId: 'admin-1',
      opType: 'create_sale',
      isOfflineMode: false,
      allowOutOfStockSale: true,
      payload: {
        idempotencyKey: 'auto-conflict-1',
        branchId: 'branch-muscat',
        docType: 'sale',
        currencyCode: 'OMR',
        taxMode: 'exclusive',
        paymentMethod: 'cash',
        items: [{ productId: product.id, quantity: '9999' }],
        userId: 'admin-1',
        timestamp: '2026-12-30T10:00:05.000Z',
      },
    });

    const res = await engine.flushSyncQueue(opConflict.snapshot, true, {
      autoResolveConflicts: true,
      continueOnBlockedError: (msg) => Boolean(msg?.includes('invalid-argument')),
    });

    expect(committedKeys).toEqual(['auto-conflict-1']);
    expect(res.failedCount).toBe(1);
    expect(res.resolvedConflictCount).toBe(1);
    expect(res.resolvedConflictInvoiceIds).toHaveLength(1);

    const badQ = res.queue.find((q) => q.idempotencyKey === 'bad-item-1');
    expect(badQ?.status).toBe('pending');
    expect(badQ?.errorMessage).toContain('invalid-argument');

    const resolvedQ = res.queue.find((q) => q.idempotencyKey === 'auto-conflict-1');
    expect(resolvedQ?.status).toBe('confirmed');
    expect(resolvedQ?.confirmedAt).toBeTruthy();
    expect(resolvedQ?.resolvedAt).toBeTruthy();
    expect(resolvedQ?.conflictResolutionNote).toContain('معالجة تلقائية');

    const inv = res.snapshot.invoices.find((i) => i.idempotencyKey === 'auto-conflict-1');
    expect(inv?.status).toBe('confirmed');
  });

  it('uses ultra-narrow 2mm margins, auto-scales selected barcode counts evenly across A4, and balances large counts across multiple pages', () => {
    // 1. Balanced multi-page pagination
    const items50 = Array.from({ length: 50 }, (_, i) => i);
    const pages50 = paginateBalancedLabels(items50, 24);
    expect(pages50.map((p) => p.length)).toEqual([17, 17, 16]);

    const pages26 = paginateBalancedLabels(Array.from({ length: 26 }, (_, i) => i), 24);
    expect(pages26.map((p) => p.length)).toEqual([13, 13]);

    // 2. Auto-fit grid enlarges labels when fewer items are printed
    const g1 = computeAutoFitGrid(1);
    const g4 = computeAutoFitGrid(4);
    const g24 = computeAutoFitGrid(24);
    expect(g1.columns).toBe(1);
    expect(g1.rows).toBe(1);
    expect(g4.columns * g4.rows).toBe(4);
    expect(g4.barcodeMaxHeightMm).toBeGreaterThan(g24.barcodeMaxHeightMm);
    expect(g4.fontSizePx).toBeGreaterThan(g24.fontSizePx);
    expect(g24.columns * g24.rows).toBeGreaterThanOrEqual(24);

    // 3. Generated HTML uses 2mm margin, full usable sheet size, and balanced pages
    const seed = buildInitialSeedSnapshot('admin-1');
    const product = seed.products[0];
    const html = buildBarcodeSheetHtml({
      product,
      items: [{ barcode: product.barcode || '6291041500213', copies: 30 }],
      options: {
        showName: true,
        showImage: false,
        showColor: true,
        showSize: true,
        showPrice: true,
        showSku: false,
        labelBorder: true,
        gridPresetId: 'auto',
      },
    });
    expect(html).toContain(`margin: ${BARCODE_SHEET_MARGIN_MM}mm;`);
    expect(BARCODE_SHEET_MARGIN_MM).toBe(2);
    expect(html).toContain('width: 206mm;');
    expect(html).toContain('height: 293mm;');
    expect(html).toContain('color: #000000;');
    expect((html.match(/<section class="sheet/g) || []).length).toBe(2);
  });

  it('parses Arabic and English customer Excel sheets, validates rows, detects duplicates, and classifies existing customers', () => {
    const arResult = parseCustomersSheetMatrix([
      ['اسم العميل', 'رقم الهاتف', 'الرقم الضريبي'],
      ['أحمد سعيد البلوشي', 91234567, 'OM11001'],
      ['سارة علي', '+968 9222 3333', ''],
      ['   ', '93334444', ''],
      ['خالد', '123', ''],
      ['أحمد مكرر', '91234567', ''],
      ['', '', ''],
      ['منى سالم', '94445555', 'OM22002'],
    ]);
    expect(arResult.validRows).toHaveLength(3);
    expect(arResult.validRows[0].name).toBe('أحمد سعيد البلوشي');
    expect(arResult.validRows[0].phone).toBe('91234567');
    expect(arResult.validRows[0].taxNumber).toBe('OM11001');
    expect(arResult.errors).toHaveLength(3);

    const enResult = parseCustomersSheetMatrix([
      ['Customer Name', 'Mobile', 'TRN'],
      ['Ali Hassan', '95556666', 'OM33003'],
    ]);
    expect(enResult.validRows).toHaveLength(1);
    expect(enResult.validRows[0].name).toBe('Ali Hassan');
    expect(enResult.validRows[0].taxNumber).toBe('OM33003');
    expect(enResult.errors).toHaveLength(0);

    const classified = classifyImportRows(arResult.validRows, [
      {
        id: 'pty-1',
        branchId: 'branch-muscat',
        partyType: 'customer',
        name: 'أحمد القديم',
        phone: '+968 91234567',
        balanceOMR: '10.000',
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ]);
    expect(classified.existingRows).toHaveLength(1);
    expect(classified.existingRows[0].normalizedPhone).toBe(arResult.validRows[0].normalizedPhone);
    expect(classified.newRows).toHaveLength(2);
  });

  it('converts product sellPriceOMR cleanly between tax-inclusive and tax-exclusive invoice modes without double-taxing', () => {
    const stdRule = {
      id: 'tax-std-5',
      code: 'VAT5',
      name: 'ضريبة 5%',
      taxType: 'standard' as const,
      ratePercent: '5.000',
      isActive: true,
      isDefault: true,
      createdAt: '2026-01-01T00:00:00.000Z',
    };

    // Product priced 10.500 tax-inclusive -> same in inclusive mode, 10.000 in exclusive mode
    expect(resolveProductPriceForTaxMode('10.500', true, stdRule, 'inclusive')).toBe('10.500');
    const convertedExcl = resolveProductPriceForTaxMode('10.500', true, stdRule, 'exclusive');
    expect(convertedExcl).toBe('10.000');
    expect(calculateLineVAT('1', convertedExcl, stdRule, 'exclusive').totalOMR).toBe('10.500');

    // Product priced 10.000 tax-exclusive -> same in exclusive mode, 10.500 in inclusive mode
    expect(resolveProductPriceForTaxMode('10.000', false, stdRule, 'exclusive')).toBe('10.000');
    const convertedIncl = resolveProductPriceForTaxMode('10.000', false, stdRule, 'inclusive');
    expect(convertedIncl).toBe('10.500');
    expect(calculateLineVAT('1', convertedIncl, stdRule, 'inclusive').netOMR).toBe('10.000');
  });

  it('builds POS shifts report with cash/bank/split sales, returns, cash withdrawals, variance status, and date filtering', () => {
    const shiftShortage = {
      id: 'sh-1',
      branchId: 'branch-muscat',
      registerName: 'الكاشير الرئيسي - 01',
      cashierId: 'u-1',
      cashierName: 'أحمد',
      openedAt: '2026-12-10T08:00:00.000Z',
      closedAt: '2026-12-10T20:00:00.000Z',
      openingCashOMR: '100.000',
      expectedCashOMR: '115.000', // 100 + 30 cash sale + 10 split cash - 5 cash return - 20 withdrawal
      countedCashOMR: '110.000',
      varianceOMR: '-5.000',
      totalSalesOMR: '55.000',
      totalReturnsOMR: '5.000',
      totalWithdrawnOMR: '20.000',
      cashWithdrawals: [
        {
          id: 'wd-1',
          amountOMR: '20.000',
          reason: 'إيداع بنكي منتصف اليوم',
          withdrawnBy: 'u-1',
          withdrawnByName: 'أحمد',
          createdAt: '2026-12-10T14:00:00.000Z',
        },
      ],
      salesCount: 2,
      status: 'closed' as const,
    };

    const shiftSurplus = {
      id: 'sh-2',
      branchId: 'branch-muscat',
      registerName: 'الكاشير 02',
      cashierId: 'u-2',
      cashierName: 'منى',
      openedAt: '2026-12-15T08:00:00.000Z',
      closedAt: '2026-12-15T18:00:00.000Z',
      openingCashOMR: '50.000',
      expectedCashOMR: '50.000',
      countedCashOMR: '52.000',
      varianceOMR: '2.000',
      totalSalesOMR: '0.000',
      totalReturnsOMR: '0.000',
      salesCount: 0,
      status: 'closed' as const,
    };

    const invoices = [
      {
        id: 'inv-1',
        branchId: 'branch-muscat',
        shiftId: 'sh-1',
        docType: 'sale',
        paymentMethod: 'cash',
        totalOMR: '30.000',
        createdAt: '2026-12-10T09:00:00.000Z',
      },
      {
        id: 'inv-2',
        branchId: 'branch-muscat',
        shiftId: 'sh-1',
        docType: 'sale',
        paymentMethod: 'split',
        paymentBreakdown: { cashOMR: '10.000', bankOMR: '15.000', creditOMR: '0.000' },
        totalOMR: '25.000',
        createdAt: '2026-12-10T11:00:00.000Z',
      },
      {
        id: 'inv-3',
        branchId: 'branch-muscat',
        shiftId: 'sh-1',
        docType: 'sale_return',
        paymentMethod: 'cash',
        totalOMR: '5.000',
        createdAt: '2026-12-10T15:00:00.000Z',
      },
    ] as unknown as Parameters<typeof computeShiftReportRow>[1];

    const row1 = computeShiftReportRow(shiftShortage, invoices, 'فرع مسقط');
    expect(row1.cashSalesOMR).toBe('40.000');
    expect(row1.bankSalesOMR).toBe('15.000');
    expect(row1.totalSalesOMR).toBe('55.000');
    expect(row1.totalReturnsOMR).toBe('5.000');
    expect(row1.totalWithdrawnOMR).toBe('20.000');
    expect(row1.expectedCashOMR).toBe('115.000');
    expect(row1.varianceStatus).toBe('shortage');

    const filtered = buildPosShiftsReportRows(
      [shiftShortage, shiftSurplus],
      invoices,
      { 'branch-muscat': 'فرع مسقط' },
      { branchId: 'branch-muscat', fromDate: '2026-12-10', toDate: '2026-12-12' },
    );
    expect(filtered).toHaveLength(1);
    expect(filtered[0].shift.id).toBe('sh-1');

    const allRows = buildPosShiftsReportRows(
      [shiftShortage, shiftSurplus],
      invoices,
      { 'branch-muscat': 'فرع مسقط' },
      { branchId: 'branch-muscat' },
    );
    const summary = summarizePosShiftsReport(allRows);
    expect(summary.totalShifts).toBe(2);
    expect(summary.totalCashSalesOMR).toBe('40.000');
    expect(summary.totalBankSalesOMR).toBe('15.000');
    expect(summary.totalWithdrawnOMR).toBe('20.000');
    expect(summary.totalVarianceOMR).toBe('-3.000');
    expect(summary.shiftsWithVarianceCount).toBe(2);

    const html = buildPosShiftsReportPrintHtml(allRows, {
      companyName: 'TURTLE ERP',
      companyProfile: {
        companyName: 'TURTLE ERP',
        logoDataUrl: 'https://example.com/logo.png',
        vatNumber: 'OM123456',
        showLogoOnReceipt: true,
      },
      branchName: 'فرع مسقط',
      fromDate: '2026-12-01',
      toDate: '2026-12-31',
    });
    expect(html).toContain('إيداع بنكي منتصف اليوم');
    expect(html).toContain('أحمد');
    expect(html).toContain('عجز مالي');
    expect(html).toContain('زيادة مالية');
    expect(html).toContain('<img src="https://example.com/logo.png"');
    expect(html).toContain('OM123456');

    const htmlNoLogo = buildPosShiftsReportPrintHtml(allRows, {
      companyName: 'TURTLE ERP',
      companyProfile: {
        companyName: 'TURTLE ERP',
        logoDataUrl: 'https://example.com/logo.png',
        showLogoOnReceipt: false,
      },
      branchName: 'فرع مسقط',
      fromDate: '2026-12-01',
      toDate: '2026-12-31',
    });
    expect(htmlNoLogo).not.toContain('<img ');
  });

  it('builds all 13 extended sales reports and period charts accurately', () => {
    const branches = [
      { id: 'b1', code: 'MCT', name: 'فرع مسقط', location: 'مسقط', isActive: true, createdAt: '2026-01-01T00:00:00.000Z' },
      { id: 'b2', code: 'SLL', name: 'فرع صلالة', location: 'صلالة', isActive: true, createdAt: '2026-01-01T00:00:00.000Z' },
    ];
    const products = [
      { id: 'p1', sku: 'SH-1', name: 'حذاء رياضي', category: 'رياضي', unit: 'زوج', taxRuleId: 't1', sellPriceOMR: '20.000', isActive: true, createdAt: '2026-01-01T00:00:00.000Z' },
      { id: 'p2', sku: 'SH-2', name: 'حذاء رسمي', category: 'رسمي', unit: 'زوج', taxRuleId: 't1', sellPriceOMR: '30.000', isActive: true, createdAt: '2026-01-01T00:00:00.000Z' },
    ];
    const parties = [
      { id: 'c1', branchId: 'b1', partyType: 'customer' as const, name: 'أحمد السالمي', phone: '99112233', balanceOMR: '10.000', createdAt: '2026-01-01T00:00:00.000Z' },
      { id: 'c2', branchId: 'b2', partyType: 'customer' as const, name: 'سارة البلوشي', phone: '99445566', balanceOMR: '0.000', createdAt: '2026-01-01T00:00:00.000Z' },
    ];
    const users = [
      { uid: 'u1', email: 'u1@test.om', displayName: 'محمد', role: 'cashier' as const, branchId: 'b1', active: true, createdAt: '2026-01-01T00:00:00.000Z' },
      { uid: 'u2', email: 'u2@test.om', displayName: 'فاطمة', role: 'cashier' as const, branchId: 'b2', active: true, createdAt: '2026-01-01T00:00:00.000Z' },
    ];
    const invoices = [
      {
        id: 'inv-1',
        idempotencyKey: 'k1',
        branchId: 'b1',
        shiftId: 'sh-1',
        invoiceNumber: 'INV-001',
        docType: 'sale' as const,
        partyId: 'c1',
        partyName: 'أحمد السالمي',
        currencyCode: 'OMR',
        exchangeRateToOMR: '1.000000',
        taxMode: 'exclusive' as const,
        subtotalOMR: '40.000',
        vatAmountOMR: '2.000',
        totalOMR: '42.000',
        cogsOMR: '24.000',
        paymentMethod: 'split' as const,
        paymentBreakdown: { cashOMR: '22.000', bankOMR: '10.000', creditOMR: '10.000' },
        status: 'confirmed' as const,
        syncOrigin: 'online' as const,
        lines: [
          {
            id: 'l1',
            productId: 'p1',
            productName: 'حذاء رياضي',
            quantity: '2.000',
            unitPriceOMR: '20.000',
            taxRuleId: 't1',
            taxRatePercent: '5.000',
            taxType: 'standard' as const,
            netOMR: '40.000',
            vatOMR: '2.000',
            totalOMR: '42.000',
            fifoCostOMR: '24.000',
            fifoAllocations: [],
          },
        ],
        createdBy: 'u1',
        createdAt: '2026-12-10T10:00:00.000Z',
      },
      {
        id: 'inv-2',
        idempotencyKey: 'k2',
        branchId: 'b2',
        invoiceNumber: 'INV-002',
        docType: 'sale' as const,
        partyId: 'c2',
        partyName: 'سارة البلوشي',
        currencyCode: 'OMR',
        exchangeRateToOMR: '1.000000',
        taxMode: 'exclusive' as const,
        shippingFeeOMR: '2.000',
        subtotalOMR: '30.000',
        vatAmountOMR: '1.500',
        totalOMR: '31.500',
        cogsOMR: '18.000',
        paymentMethod: 'bank' as const,
        status: 'confirmed' as const,
        syncOrigin: 'online' as const,
        lines: [
          {
            id: 'l2',
            productId: 'p2',
            productName: 'حذاء رسمي',
            quantity: '1.000',
            unitPriceOMR: '30.000',
            taxRuleId: 't1',
            taxRatePercent: '5.000',
            taxType: 'standard' as const,
            netOMR: '30.000',
            vatOMR: '1.500',
            totalOMR: '31.500',
            fifoCostOMR: '18.000',
            fifoAllocations: [],
          },
        ],
        createdBy: 'u2',
        createdAt: '2026-12-11T12:00:00.000Z',
      },
    ];
    const journalEntries = [
      {
        id: 'je-pay-1',
        entryNumber: 'JE-100',
        branchId: 'b1',
        entryDate: '2026-12-12',
        description: 'تحصيل من أحمد السالمي',
        sourceType: 'payment' as const,
        sourceDocId: 'c1',
        status: 'posted' as const,
        totalDebitOMR: '5.000',
        totalCreditOMR: '5.000',
        lines: [
          { id: 'jl1', accountId: 'acc-cash', accountCode: '1010', accountName: 'الصندوق', debitOMR: '5.000', creditOMR: '0.000' },
          { id: 'jl2', accountId: 'acc-ar', accountCode: '1100', accountName: 'ذمم العملاء', debitOMR: '0.000', creditOMR: '5.000' },
        ],
        createdBy: 'u1',
        createdAt: '2026-12-12T09:00:00.000Z',
      },
    ];
    const expenses = [
      {
        id: 'exp-1',
        idempotencyKey: 'ek1',
        branchId: 'b1',
        treasuryId: 'tr-1',
        expenseAccountId: 'acc-exp',
        amountNetOMR: '10.000',
        vatAmountOMR: '0.000',
        totalOMR: '10.000',
        description: 'كهرباء',
        createdBy: 'u1',
        createdAt: '2026-12-10T15:00:00.000Z',
      },
    ];
    const branchTransfers = [
      {
        id: 'trf-1',
        transferNumber: 'TR-1',
        fromBranchId: 'b1',
        toBranchId: 'b2',
        productId: 'p1',
        quantity: '1.000',
        totalCostOMR: '12.000',
        allocations: [],
        status: 'completed' as const,
        createdBy: 'u1',
        createdAt: '2026-12-11T08:00:00.000Z',
      },
    ];
    const registerShifts = [
      {
        id: 'sh-1',
        branchId: 'b1',
        registerName: 'POS 1',
        cashierId: 'u1',
        cashierName: 'محمد',
        openedAt: '2026-12-10T08:00:00.000Z',
        openingCashOMR: '50.000',
        expectedCashOMR: '67.000',
        totalSalesOMR: '22.000',
        totalReturnsOMR: '0.000',
        totalWithdrawnOMR: '5.000',
        cashWithdrawals: [
          { id: 'w1', amountOMR: '5.000', reason: 'مصروف عاجل', withdrawnBy: 'u1', withdrawnByName: 'محمد', createdAt: '2026-12-10T13:00:00.000Z' },
        ],
        salesCount: 1,
        status: 'open' as const,
      },
    ];
    const filters = { branchId: 'all' as const, groupByPeriod: 'day' as const };

    const r1 = buildCustomerPaymentsReport({ invoices, journalEntries, branches, parties, filters });
    expect(r1.rows).toHaveLength(3);
    expect(r1.totalsRow?.dueOMR).toBe('5.000');

    const r2 = buildSalesByBranchReport({ invoices, branches, filters });
    expect(r2.rows).toHaveLength(2);
    expect(r2.totalsRow?.netSalesOMR).toBe('70.000');

    const r3 = buildSalesByCategoryReport({ invoices, products, filters });
    expect(r3.rows.map((r) => r.category)).toContain('رياضي');
    expect(r3.totalsRow?.profitOMR).toBe('28.000');

    const r4 = buildSalesByInvoiceReport({ invoices, branches, parties, users, filters });
    expect(r4.rows).toHaveLength(2);
    expect(r4.rows.find((r) => r.invoiceNumber === 'INV-001')?.status).toBe('مدفوعة جزئياً');
    expect(r4.rows.find((r) => r.invoiceNumber === 'INV-002')?.status).toBe('مدفوعة بالكامل');

    const r5 = buildSalesByEmployeeReport({ invoices, branches, users, filters });
    expect(r5.rows).toHaveLength(2);
    expect(r5.totalsRow?.netSalesOMR).toBe('70.000');

    const r6 = buildSalesByPaymentStatusReport({ invoices, filters });
    expect(r6.rows.find((r) => r.status === 'مدفوعة جزئياً')?.invoiceCount).toBe(1);
    expect(r6.rows.find((r) => r.status === 'مدفوعة بالكامل')?.invoiceCount).toBe(1);

    const r7 = buildSalesByCustomerReport({ invoices, parties, filters });
    expect(r7.rows).toHaveLength(2);
    expect(r7.totalsRow?.profitOMR).toBe('28.000');

    const r8 = buildSalesByChannelReport({ invoices, filters });
    expect(r8.rows.map((r) => r.channel)).toEqual(expect.arrayContaining(['نقطة البيع (POS)', 'مبيعات بشحن وتوصيل']));

    const r9 = buildCustomerTransactionsReport({ invoices, journalEntries, branches, parties, users, filters });
    expect(r9.rows).toHaveLength(3);

    const r10 = buildTransactionsByBranchReport({ invoices, expenses, branchTransfers, registerShifts, branches, filters });
    expect(r10.rows).toHaveLength(2);
    expect(r10.rows.find((r) => r.branch === 'فرع مسقط')?.withdrawalsOMR).toBe('5.000');
    expect(r10.rows.find((r) => r.branch === 'فرع مسقط')?.expensesOMR).toBe('10.000');

    const r11 = buildProductsSoldToCustomerReport({ invoices, products, parties, filters });
    expect(r11.rows).toHaveLength(2);

    const r12 = buildSalesByPeriodReport({ invoices, filters });
    expect(r12.rows).toHaveLength(2);
    const chartData = buildSalesByPeriodChartData({ invoices, filters });
    expect(chartData.periodSeries).toHaveLength(2);
    expect(chartData.topProducts[0].productName).toBe('حذاء رياضي');

    const r13 = buildSalesByPaymentMethodReport({ invoices, filters });
    expect(r13.rows.find((r) => r.method === 'نقدي')?.netCollectedOMR).toBe('22.000');
    expect(r13.rows.find((r) => r.method === 'بطاقة / تحويل بنكي')?.netCollectedOMR).toBe('41.500');
    expect(r13.rows.find((r) => r.method === 'غير محصّل (متبقي)')?.netCollectedOMR).toBe('10.000');
  });

  it('builds all 8 warehouse and supplier reports accurately', () => {
    const branches = [
      { id: 'b1', code: 'MCT', name: 'فرع مسقط', location: 'مسقط', isActive: true, createdAt: '2026-01-01T00:00:00.000Z' },
    ];
    const products = [
      { id: 'p1', sku: 'SH-1', name: 'حذاء رياضي', category: 'رياضي', unit: 'زوج', taxRuleId: 't1', sellPriceOMR: '25.000', isActive: true, createdAt: '2026-01-01T00:00:00.000Z' },
    ];
    const parties = [
      { id: 's1', branchId: 'b1', partyType: 'supplier' as const, name: 'مورد النخبة', phone: '91112222', taxNumber: 'OM999', balanceOMR: '30.000', createdAt: '2026-01-01T00:00:00.000Z' },
    ];
    const users = [
      { uid: 'u1', email: 'u1@test.om', displayName: 'أحمد', role: 'central_admin' as const, branchId: 'b1', active: true, createdAt: '2026-01-01T00:00:00.000Z' },
    ];
    const invoices = [
      {
        id: 'pur-1',
        idempotencyKey: 'pk1',
        branchId: 'b1',
        invoiceNumber: 'PUR-001',
        docType: 'purchase' as const,
        partyId: 's1',
        partyName: 'مورد النخبة',
        currencyCode: 'OMR',
        exchangeRateToOMR: '1.000000',
        taxMode: 'exclusive' as const,
        subtotalOMR: '100.000',
        vatAmountOMR: '5.000',
        totalOMR: '105.000',
        cogsOMR: '0.000',
        paymentMethod: 'split' as const,
        paymentBreakdown: { cashOMR: '50.000', bankOMR: '0.000', creditOMR: '55.000' },
        status: 'confirmed' as const,
        syncOrigin: 'online' as const,
        lines: [
          {
            id: 'pl1',
            productId: 'p1',
            productName: 'حذاء رياضي',
            color: 'أسود',
            size: '42',
            quantity: '10.000',
            unitPriceOMR: '10.000',
            taxRuleId: 't1',
            taxRatePercent: '5.000',
            taxType: 'standard' as const,
            netOMR: '100.000',
            vatOMR: '5.000',
            totalOMR: '105.000',
            fifoCostOMR: '0.000',
            fifoAllocations: [],
          },
        ],
        createdBy: 'u1',
        createdAt: '2026-12-01T10:00:00.000Z',
      },
      {
        id: 'pret-1',
        idempotencyKey: 'prk1',
        branchId: 'b1',
        invoiceNumber: 'PR-001',
        docType: 'purchase_return' as const,
        partyId: 's1',
        partyName: 'مورد النخبة',
        currencyCode: 'OMR',
        exchangeRateToOMR: '1.000000',
        taxMode: 'exclusive' as const,
        subtotalOMR: '20.000',
        vatAmountOMR: '1.000',
        totalOMR: '21.000',
        cogsOMR: '0.000',
        paymentMethod: 'credit' as const,
        status: 'confirmed' as const,
        syncOrigin: 'online' as const,
        lines: [
          {
            id: 'prl1',
            productId: 'p1',
            productName: 'حذاء رياضي',
            quantity: '2.000',
            unitPriceOMR: '10.000',
            taxRuleId: 't1',
            taxRatePercent: '5.000',
            taxType: 'standard' as const,
            netOMR: '20.000',
            vatOMR: '1.000',
            totalOMR: '21.000',
            fifoCostOMR: '0.000',
            fifoAllocations: [],
          },
        ],
        createdBy: 'u1',
        createdAt: '2026-12-03T10:00:00.000Z',
      },
    ];
    const journalEntries = [
      {
        id: 'je-sup-pay',
        entryNumber: 'JE-201',
        branchId: 'b1',
        entryDate: '2026-12-04',
        description: 'سداد دفعة لمورد النخبة',
        sourceType: 'payment' as const,
        sourceDocId: 's1',
        status: 'posted' as const,
        totalDebitOMR: '20.000',
        totalCreditOMR: '20.000',
        lines: [
          { id: 'l1', accountId: 'acc-ap', accountCode: '2100', accountName: 'ذمم الموردين', debitOMR: '20.000', creditOMR: '0.000' },
          { id: 'l2', accountId: 'acc-cash', accountCode: '1010', accountName: 'الصندوق', debitOMR: '0.000', creditOMR: '20.000' },
        ],
        createdBy: 'u1',
        createdAt: '2026-12-04T09:00:00.000Z',
      },
    ];
    const stockReceipts = [
      {
        id: 'sr-1',
        idempotencyKey: 'srk1',
        voucherNumber: 'SR-001',
        branchId: 'b1',
        status: 'delivered' as const,
        supplierName: 'مورد النخبة',
        lines: [],
        totalQty: '5.000',
        totalCostOMR: '60.000',
        createdBy: 'u1',
        createdAt: '2026-12-05T10:00:00.000Z',
        updatedAt: '2026-12-05T10:00:00.000Z',
        deliveredAt: '2026-12-05T10:00:00.000Z',
      },
    ];
    const inventoryLayers = [
      {
        id: 'ly-1',
        branchId: 'b1',
        productId: 'p1',
        batchNumber: 'B-1',
        receivedAt: '2026-12-01T10:00:00.000Z',
        unitCostOMR: '10.000',
        originalUnitCostOMR: '10.000',
        initialQty: '10.000',
        remainingQty: '8.000',
        sourceType: 'purchase' as const,
        sourceDocId: 'pur-1',
        createdAt: '2026-12-01T10:00:00.000Z',
      },
      {
        id: 'ly-2',
        branchId: 'b1',
        productId: 'p1',
        batchNumber: 'B-2',
        receivedAt: '2026-12-05T10:00:00.000Z',
        unitCostOMR: '12.000',
        originalUnitCostOMR: '12.000',
        initialQty: '5.000',
        remainingQty: '5.000',
        sourceType: 'stock_receipt' as const,
        sourceDocId: 'sr-1',
        createdAt: '2026-12-05T10:00:00.000Z',
      },
    ];
    const stocktakes = [
      {
        id: 'st-1',
        idempotencyKey: 'stk1',
        branchId: 'b1',
        productId: 'p1',
        productName: 'حذاء رياضي',
        bookQty: '13.000',
        countedQty: '12.000',
        varianceQty: '-1.000',
        varianceCostOMR: '-10.000',
        createdBy: 'u1',
        createdAt: '2026-12-06T12:00:00.000Z',
      },
    ];
    const filters = { branchId: 'all' as const, groupByPeriod: 'day' as const };

    const w1 = buildSupplierTransactionsReport({ invoices, journalEntries, stockReceipts, branches, parties, users, filters });
    expect(w1.rows).toHaveLength(4);

    const w2 = buildPurchaseInvoicesSummaryReport({ invoices, filters });
    expect(w2.rows).toHaveLength(2);
    expect(w2.totalsRow?.netPurchasesOMR).toBe('84.000');

    const w3 = buildReceivablesFromSuppliersReport({ invoices, journalEntries, branches, parties, filters });
    expect(w3.rows).toHaveLength(3);
    expect(w3.totalsRow?.debitOMR).toBe('41.000');

    const w4 = buildPayablesToSuppliersReport({ invoices, journalEntries, branches, parties, filters });
    expect(w4.rows).toHaveLength(3);
    expect(w4.totalsRow?.dueToSupplierOMR).toBe('14.000');

    const w5 = buildPurchaseInvoiceDetailsReport({ invoices, products, branches, parties, filters });
    expect(w5.rows).toHaveLength(2);
    expect(w5.totalsRow?.qty).toBe('8.000');

    const w6 = buildCostPriceChangesReport({ inventoryLayers, products, branches, filters });
    expect(w6.rows).toHaveLength(2);
    expect(w6.rows[0].changeOMR).toBe('2.000');
    expect(w6.rows[0].profitImpact).toBe('انخفاض في الربح');

    const w7 = buildStocktakeSummaryReport({ stocktakes, products, branches, filters });
    expect(w7.rows).toHaveLength(1);
    expect(w7.rows[0].resultType).toBe('عجز جرد');
    expect(w7.totalsRow?.varianceCostOMR).toBe('-10.000');

    const w8 = buildSupplierTransactionsSummaryReport({ invoices, journalEntries, stockReceipts, branches, parties, filters });
    expect(w8.rows).toHaveLength(1);
    expect(w8.rows[0].qtyPurchased).toBe('13.000');
    expect(w8.rows[0].paidOMR).toBe('70.000');
  });

  it('builds indirect cash flow, account statements, wallet transactions, and ranked expense categories accurately', () => {
    const accounts = DEFAULT_CHART_OF_ACCOUNTS;
    const branches = [
      { id: 'b1', code: 'MCT', name: 'فرع مسقط', location: 'مسقط', isActive: true, createdAt: '2026-01-01T00:00:00.000Z' },
    ];
    const entries = [
      // Prior period capital injection: Dr Cash 1000, Cr Equity 1000
      {
        id: 'je-open',
        entryNumber: 'JE-001',
        branchId: 'b1',
        entryDate: '2026-11-15',
        description: 'رأس مال افتتاحي',
        sourceType: 'manual' as const,
        sourceDocId: 'm1',
        status: 'posted' as const,
        totalDebitOMR: '1000.000',
        totalCreditOMR: '1000.000',
        lines: [
          { id: 'l1', accountId: 'acc-cash', accountCode: '1010', accountName: 'الصندوق', debitOMR: '1000.000', creditOMR: '0.000' },
          { id: 'l2', accountId: 'acc-equity', accountCode: '3100', accountName: 'رأس المال', debitOMR: '0.000', creditOMR: '1000.000' },
        ],
        createdBy: 'u1',
        createdAt: '2026-11-15T10:00:00.000Z',
      },
      // Period sale: Dr Cash 200, Cr Sales 200
      {
        id: 'je-sale',
        entryNumber: 'JE-002',
        branchId: 'b1',
        entryDate: '2026-12-05',
        description: 'مبيعات نقدية',
        sourceType: 'sale' as const,
        sourceDocId: 's1',
        status: 'posted' as const,
        totalDebitOMR: '200.000',
        totalCreditOMR: '200.000',
        lines: [
          { id: 'l3', accountId: 'acc-cash', accountCode: '1010', accountName: 'الصندوق', debitOMR: '200.000', creditOMR: '0.000' },
          { id: 'l4', accountId: 'acc-sales', accountCode: '4100', accountName: 'المبيعات', debitOMR: '0.000', creditOMR: '200.000' },
        ],
        createdBy: 'u1',
        createdAt: '2026-12-05T10:00:00.000Z',
      },
      // Period asset purchase: Dr Fixed Asset 300, Cr Bank 300
      {
        id: 'je-asset',
        entryNumber: 'JE-003',
        branchId: 'b1',
        entryDate: '2026-12-06',
        description: 'شراء جهاز كاشير',
        sourceType: 'manual' as const,
        sourceDocId: 'a1',
        status: 'posted' as const,
        totalDebitOMR: '300.000',
        totalCreditOMR: '300.000',
        lines: [
          { id: 'l5', accountId: 'acc-fixed-asset', accountCode: '1500', accountName: 'الأصول الثابتة', debitOMR: '300.000', creditOMR: '0.000' },
          { id: 'l6', accountId: 'acc-bank', accountCode: '1020', accountName: 'البنك', debitOMR: '0.000', creditOMR: '300.000' },
        ],
        createdBy: 'u1',
        createdAt: '2026-12-06T10:00:00.000Z',
      },
      // Period depreciation: Dr Dep Exp 20, Cr Accum Dep 20
      {
        id: 'je-dep',
        entryNumber: 'JE-004',
        branchId: 'b1',
        entryDate: '2026-12-07',
        description: 'قسط شهري للأصل',
        sourceType: 'depreciation' as const,
        sourceDocId: 'd1',
        status: 'posted' as const,
        totalDebitOMR: '20.000',
        totalCreditOMR: '20.000',
        lines: [
          { id: 'l7', accountId: 'acc-dep-exp', accountCode: '5220', accountName: 'مصروف الإهلاك', debitOMR: '20.000', creditOMR: '0.000' },
          { id: 'l8', accountId: 'acc-accum-dep', accountCode: '1590', accountName: 'مجمع الإهلاك', debitOMR: '0.000', creditOMR: '20.000' },
        ],
        createdBy: 'u1',
        createdAt: '2026-12-07T10:00:00.000Z',
      },
    ];
    const filters = { branchId: 'all' as const, dateFrom: '2026-12-01', dateTo: '2026-12-31' };

    const cf = buildCashFlowIndirectReport({ entries, accounts, filters });
    // Opening cash 1000, Operating +200 (Profit 180 + Dep 20), Investing -300, Closing cash = 900
    expect(cf.rows.find((r) => r.item === 'صافي التدفق النقدي من الأنشطة التشغيلية')?.amountOMR).toBe('200.000');
    expect(cf.rows.find((r) => r.item === 'صافي التدفق النقدي من الأنشطة الاستثمارية')?.amountOMR).toBe('-300.000');
    expect(cf.rows.find((r) => r.item === 'رصيد النقد والبنك أول الفترة')?.amountOMR).toBe('1000.000');
    expect(cf.rows.find((r) => r.item === 'رصيد النقد والبنك آخر الفترة')?.amountOMR).toBe('900.000');

    const stmtAll = buildAccountStatementsReport({ entries, accounts, branches, filters, selectedAccountId: 'all' });
    expect(stmtAll.rows.length).toBeGreaterThanOrEqual(5);

    const stmtCash = buildAccountStatementsReport({ entries, accounts, branches, filters, selectedAccountId: 'acc-cash' });
    expect(stmtCash.totalsRow?.balanceOMR).toBe('1200.000');

    const wallet = buildWalletTransactionsReport({ entries, accounts, branches, filters });
    expect(wallet.rows).toHaveLength(2);
    expect(wallet.totalsRow?.runningBalanceOMR).toBe('900.000');

    const expenses = [
      { id: 'e1', idempotencyKey: 'ek1', branchId: 'b1', treasuryId: 't1', expenseAccountId: 'acc-opex', amountNetOMR: '30.000', vatAmountOMR: '0.000', totalOMR: '30.000', description: 'قرطاسية', createdBy: 'u1', createdAt: '2026-12-02T10:00:00.000Z' },
      { id: 'e2', idempotencyKey: 'ek2', branchId: 'b1', treasuryId: 't1', expenseAccountId: 'acc-rent', amountNetOMR: '70.000', vatAmountOMR: '0.000', totalOMR: '70.000', description: 'إيجار', createdBy: 'u1', createdAt: '2026-12-03T10:00:00.000Z' },
    ];
    const ranked = buildExpenseCategoriesRankedReport({ expenses, accounts, filters });
    expect(ranked.rows).toHaveLength(2);
    expect(ranked.rows[0].accountCode).toBe('5210');
    expect(ranked.rows[0].sharePct).toBe('70.0%');
    expect(ranked.rows[1].sharePct).toBe('30.0%');
  });

  it('persists explicit salesChannel, supplierInvoiceRef, and attachment metadata through SyncEngine into Sales and Warehouse reports', async () => {
    const storage = new InMemoryStorageAdapter();
    const engine = new SyncEngine(storage, null);
    let snapshot = buildInitialSeedSnapshot('admin-1');
    const prod = snapshot.products[0];
    const branchId = snapshot.branches[0].id;
    const cashTreasury = snapshot.treasuries.find((t) => t.branchId === branchId && t.treasuryType === 'cash')!;

    // 1. Sale with explicit salesChannel='online'
    const saleRes = await engine.enqueueAndApplyLocal(snapshot, {
      idempotencyKey: 'chan-online-1',
      branchId,
      userId: 'admin-1',
      opType: 'create_sale',
      isOfflineMode: false,
      payload: {
        idempotencyKey: 'chan-online-1',
        branchId,
        docType: 'sale',
        currencyCode: 'OMR',
        taxMode: 'exclusive',
        paymentMethod: 'cash',
        treasuryId: cashTreasury.id,
        salesChannel: 'online',
        items: [{ productId: prod.id, quantity: '1.000', unitPriceForeignOrOMR: prod.sellPriceOMR }],
        userId: 'admin-1',
        timestamp: '2026-12-20T10:00:00.000Z',
      },
    });
    snapshot = saleRes.snapshot;

    const savedSale = snapshot.invoices.find((i) => i.idempotencyKey === 'chan-online-1')!;
    expect(savedSale.salesChannel).toBe('online');

    const byChannel = buildSalesByChannelReport({
      invoices: [savedSale],
      filters: { branchId },
    });
    expect(byChannel.rows).toHaveLength(1);
    expect(byChannel.rows[0].channel).toBe('المتجر الإلكتروني');

    // 2. Credit purchase with supplierInvoiceRef + attachment
    const samplePdf = 'data:application/pdf;base64,JVBERi0xLjQK';
    const purRes = await engine.enqueueAndApplyLocal(snapshot, {
      idempotencyKey: 'pur-ref-1',
      branchId,
      userId: 'admin-1',
      opType: 'create_purchase',
      isOfflineMode: false,
      payload: {
        idempotencyKey: 'pur-ref-1',
        branchId,
        docType: 'purchase',
        partyName: 'مورد الاختبار',
        partyPhone: '91234567',
        currencyCode: 'OMR',
        taxMode: 'exclusive',
        paymentMethod: 'credit',
        supplierInvoiceRef: 'SUP-9001',
        attachmentName: 'inv-9001.pdf',
        attachmentMimeType: 'application/pdf',
        attachmentSizeBytes: 512,
        attachmentDataUrl: samplePdf,
        items: [{ productId: prod.id, quantity: '5.000', unitPriceForeignOrOMR: '10.000' }],
        userId: 'admin-1',
        timestamp: '2026-12-21T10:00:00.000Z',
      },
    });
    snapshot = purRes.snapshot;

    const savedPur = snapshot.invoices.find((i) => i.idempotencyKey === 'pur-ref-1')!;
    expect(savedPur.supplierInvoiceRef).toBe('SUP-9001');
    expect(savedPur.attachmentName).toBe('inv-9001.pdf');
    expect(savedPur.attachmentDataUrl).toBe(samplePdf);

    const supTx = buildSupplierTransactionsReport({
      invoices: [savedPur],
      journalEntries: [],
      stockReceipts: [],
      branches: snapshot.branches,
      parties: snapshot.parties,
      users: snapshot.users ?? [],
      filters: { branchId },
    });
    expect(supTx.rows).toHaveLength(1);
    expect(String(supTx.rows[0].reference)).toContain('SUP-9001');
    expect(String(supTx.rows[0].notes)).toContain('مرفق');

    const purDet = buildPurchaseInvoiceDetailsReport({
      invoices: [savedPur],
      products: snapshot.products,
      branches: snapshot.branches,
      parties: snapshot.parties,
      filters: { branchId },
    });
    expect(purDet.rows).toHaveLength(1);
    expect(purDet.rows[0].supplierInvoiceRef).toBe('SUP-9001');
    expect(purDet.rows[0].attachmentStatus).toBe('مرفق');
  });

  it('scopes visible sales channels strictly by user permissions', async () => {
    const { getAllowedSalesChannels, DEFAULT_ROLE_PERMISSIONS } = await import('../src/core/permissions.ts');
    expect(getAllowedSalesChannels(DEFAULT_ROLE_PERMISSIONS.central_admin)).toEqual([
      'pos',
      'direct',
      'delivery',
      'online',
      'wholesale',
      'social',
    ]);
    expect(getAllowedSalesChannels(DEFAULT_ROLE_PERMISSIONS.branch_manager)).toHaveLength(6);
    expect(getAllowedSalesChannels(DEFAULT_ROLE_PERMISSIONS.cashier)).toEqual(['pos', 'direct']);
    expect(getAllowedSalesChannels(DEFAULT_ROLE_PERMISSIONS.accountant)).toEqual([]);
    expect(getAllowedSalesChannels(['pos_sell', 'pos_channel_online', 'pos_channel_social'])).toEqual([
      'online',
      'social',
    ]);
  });

  it('rejects non-positive expenses, zero/negative invoice qty, negative prices, and negative split amounts', async () => {
    const storage = new InMemoryStorageAdapter();
    const engine = new SyncEngine(storage, null);
    const snapshot = buildInitialSeedSnapshot('admin-1');
    const branchId = snapshot.branches[0].id;
    const prod = snapshot.products[0];
    const treasury = snapshot.treasuries.find((t) => t.branchId === branchId && t.treasuryType === 'cash')!;
    const expenseAcc = snapshot.accounts.find((a) => a.accountType === 'expense')!;
    const cashBefore = treasury.balanceOMR;

    await expect(
      engine.enqueueAndApplyLocal(snapshot, {
        idempotencyKey: 'audit-exp-zero',
        branchId,
        userId: 'admin-1',
        opType: 'create_expense',
        isOfflineMode: false,
        payload: {
          idempotencyKey: 'audit-exp-zero',
          branchId,
          treasuryId: treasury.id,
          expenseAccountId: expenseAcc.id,
          amountNetOMR: '0.000',
          description: 'مصروف صفري',
          userId: 'admin-1',
          timestamp: '2026-12-22T09:00:00.000Z',
        },
      }),
    ).rejects.toThrow();

    await expect(
      engine.enqueueAndApplyLocal(snapshot, {
        idempotencyKey: 'audit-exp-neg',
        branchId,
        userId: 'admin-1',
        opType: 'create_expense',
        isOfflineMode: false,
        payload: {
          idempotencyKey: 'audit-exp-neg',
          branchId,
          treasuryId: treasury.id,
          expenseAccountId: expenseAcc.id,
          amountNetOMR: '-10.000',
          description: 'مصروف سالب',
          userId: 'admin-1',
          timestamp: '2026-12-22T09:01:00.000Z',
        },
      }),
    ).rejects.toThrow();

    await expect(
      engine.enqueueAndApplyLocal(snapshot, {
        idempotencyKey: 'audit-pur-qty-neg',
        branchId,
        userId: 'admin-1',
        opType: 'create_purchase',
        isOfflineMode: false,
        payload: {
          idempotencyKey: 'audit-pur-qty-neg',
          branchId,
          docType: 'purchase',
          currencyCode: 'OMR',
          taxMode: 'exclusive',
          paymentMethod: 'cash',
          items: [{ productId: prod.id, quantity: '-2.000', unitPriceForeignOrOMR: '5.000' }],
          userId: 'admin-1',
          timestamp: '2026-12-22T09:02:00.000Z',
        },
      }),
    ).rejects.toThrow();

    await expect(
      engine.enqueueAndApplyLocal(snapshot, {
        idempotencyKey: 'audit-pur-price-neg',
        branchId,
        userId: 'admin-1',
        opType: 'create_purchase',
        isOfflineMode: false,
        payload: {
          idempotencyKey: 'audit-pur-price-neg',
          branchId,
          docType: 'purchase',
          currencyCode: 'OMR',
          taxMode: 'exclusive',
          paymentMethod: 'cash',
          items: [{ productId: prod.id, quantity: '2.000', unitPriceForeignOrOMR: '-5.000' }],
          userId: 'admin-1',
          timestamp: '2026-12-22T09:03:00.000Z',
        },
      }),
    ).rejects.toThrow();

    await expect(
      engine.enqueueAndApplyLocal(snapshot, {
        idempotencyKey: 'audit-pur-split-neg',
        branchId,
        userId: 'admin-1',
        opType: 'create_purchase',
        isOfflineMode: false,
        payload: {
          idempotencyKey: 'audit-pur-split-neg',
          branchId,
          docType: 'purchase',
          currencyCode: 'OMR',
          taxMode: 'exclusive',
          paymentMethod: 'split',
          paymentBreakdown: { cashOMR: '15.000', bankOMR: '-5.000', creditOMR: '0.000' },
          items: [{ productId: prod.id, quantity: '2.000', unitPriceForeignOrOMR: '5.000' }],
          userId: 'admin-1',
          timestamp: '2026-12-22T09:04:00.000Z',
        },
      }),
    ).rejects.toThrow();

    expect(
      snapshot.treasuries.find((t) => t.id === treasury.id)!.balanceOMR,
    ).toBe(cashBefore);
  });

  it('tracks previousProductIds on edit_invoice when a product line is removed', async () => {
    const storage = new InMemoryStorageAdapter();
    const engine = new SyncEngine(storage, null);
    let snapshot = buildInitialSeedSnapshot('admin-1');
    const branchId = 'branch-muscat';
    const prodA = snapshot.products.find((p) => p.id === 'prod-shoe-classic')!;
    const prodB = snapshot.products.find((p) => p.id === 'prod-shoe-med')!;

    const saleRes = await engine.enqueueAndApplyLocal(snapshot, {
      idempotencyKey: 'audit-ed-sale-1',
      branchId,
      userId: 'admin-1',
      opType: 'create_sale',
      isOfflineMode: false,
      allowOutOfStockSale: true,
      payload: {
        idempotencyKey: 'audit-ed-sale-1',
        branchId,
        docType: 'sale',
        currencyCode: 'OMR',
        taxMode: 'exclusive',
        paymentMethod: 'cash',
        items: [
          { productId: prodA.id, color: 'أسود', size: '42', quantity: '1.000' },
          { productId: prodB.id, color: 'أسود', size: '41', quantity: '1.000' },
        ],
        userId: 'admin-1',
        timestamp: '2026-12-22T10:00:00.000Z',
      },
    });
    snapshot = saleRes.snapshot;
    const inv = snapshot.invoices.find((i) => i.idempotencyKey === 'audit-ed-sale-1')!;

    const editRes = await engine.enqueueAndApplyLocal(snapshot, {
      idempotencyKey: 'audit-ed-mod-1',
      branchId,
      userId: 'admin-1',
      opType: 'edit_invoice',
      isOfflineMode: false,
      allowOutOfStockSale: true,
      payload: {
        idempotencyKey: 'audit-ed-mod-1',
        invoiceId: inv.id,
        branchId,
        currencyCode: 'OMR',
        taxMode: 'exclusive',
        paymentMethod: 'cash',
        items: [{ productId: prodA.id, color: 'أسود', size: '42', quantity: '1.000' }],
        userId: 'admin-1',
        timestamp: '2026-12-22T10:05:00.000Z',
      },
    });

    const editPayload = editRes.queueItem.payload as { previousProductIds?: string[] };
    expect(editPayload.previousProductIds).toContain(prodA.id);
    expect(editPayload.previousProductIds).toContain(prodB.id);
    expect(computeFinancialStatements(editRes.snapshot.journalEntries, editRes.snapshot.accounts).trialBalance.isBalanced).toBe(true);
  });

  it('keeps firebase-blueprint.json limits aligned with firestore.rules', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const bpRaw = fs.readFileSync(path.resolve('firebase-blueprint.json'), 'utf8');
    const bp = JSON.parse(bpRaw);
    const rulesRaw = fs.readFileSync(path.resolve('firestore.rules'), 'utf8');

    expect(bp.entities.Product.properties.colors.maxItems).toBe(30);
    expect(bp.entities.Product.properties.variantBarcodes.maxItems).toBe(250);
    expect(bp.entities.Invoice.properties.paymentBreakdown.required).toEqual([
      'cashOMR',
      'bankOMR',
      'creditOMR',
    ]);
    expect(bp.entities.Expense.properties.attachmentMimeType.enum).toEqual([
      'image/jpeg',
      'image/png',
      'image/webp',
      'application/pdf',
    ]);
    expect(rulesRaw).toContain("'paymentBreakdown'");
    expect(rulesRaw).toContain("hasPermissionInProfile('pos_edit_invoice')");
    expect(rulesRaw).toContain("hasPermissionInProfile('accounting_manage')");
  });
});

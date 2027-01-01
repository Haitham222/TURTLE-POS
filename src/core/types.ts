export type UserRole = 'central_admin' | 'branch_manager' | 'cashier' | 'accountant';

export type PermissionKey =
  // المبيعات ونقطة البيع (POS)
  | 'pos_sell'
  | 'pos_returns'
  | 'pos_edit_invoice'
  | 'pos_sell_out_of_stock'
  | 'pos_shifts_manage'
  | 'pos_receipt_branding'
  | 'pos_channel_pos'
  | 'pos_channel_direct'
  | 'pos_channel_delivery'
  | 'pos_channel_online'
  | 'pos_channel_wholesale'
  | 'pos_channel_social'
  // العملاء وذمم المبيعات
  | 'customers_view'
  | 'customers_manage'
  | 'customers_settle'
  | 'customers_export'
  | 'customers_import'
  // المخزون ودليل المنتجات والباركود
  | 'inventory_view'
  | 'inventory_manage'
  | 'inventory_delete'
  | 'inventory_barcode_print'
  | 'inventory_stock_receipt'
  | 'inventory_stocktake'
  | 'inventory_transfer'
  | 'inventory_quotas_manage'
  // الخزائن والمصاريف والموردون
  | 'treasury_view'
  | 'treasury_manage'
  | 'treasury_attachments_view'
  | 'suppliers_settle'
  // المحاسبة والأصول الثابتة
  | 'accounting_view'
  | 'accounting_manage'
  | 'fixed_assets_manage'
  // الضرائب العُمانية (VAT)
  | 'vat_view'
  | 'vat_manage'
  // التقارير والتحليلات
  | 'analytics_view'
  | 'reports_sales_expenses'
  | 'reports_export'
  // الفروع وإدارة النظام والمستخدمين
  | 'home_stats_view'
  | 'branches_manage'
  | 'branches_sync'
  | 'users_manage'
  | 'users_preview'
  // بطاقات الإهداء
  | 'gift_cards_view'
  | 'gift_cards_redeem'
  | 'gift_cards_manage'
  | 'gift_cards_reports';

export type TaxType = 'standard' | 'zero_rated' | 'exempt';
export type TaxMode = 'inclusive' | 'exclusive';
export type DocType = 'sale' | 'purchase' | 'sale_return' | 'purchase_return';
export type PaymentMethod = 'cash' | 'bank' | 'credit' | 'split';
export type SalesChannel = 'pos' | 'direct' | 'delivery' | 'online' | 'wholesale' | 'social';

export interface UserProfile {
  uid: string;
  username?: string;
  email: string;
  passwordHash?: string;
  passwordSalt?: string;
  passwordUpdatedAt?: string;
  displayName: string;
  role: UserRole;
  branchId: string;
  allowedBranchIds?: string[];
  permissions?: PermissionKey[];
  active: boolean;
  createdAt: string;
}

export interface Branch {
  id: string;
  code: string;
  name: string;
  nameEn?: string;
  location: string;
  vatNumber?: string;
  countryCode?: 'OM' | 'SA' | 'AE' | 'KW' | 'BH' | 'QA';
  currencyCode?: string;
  defaultVatRate?: string;
  isActive: boolean;
  createdAt: string;
}

export interface TaxRule {
  id: string;
  code: string;
  name: string;
  nameEn?: string;
  ratePercent: string; // e.g. "5.000"
  taxType: TaxType;
  isDefault: boolean;
  isActive: boolean;
  createdAt: string;
}

export interface CurrencyRate {
  id: string;
  code: string; // OMR, USD, AED, EUR, GBP
  name: string;
  rateToOMR: string; // 6 decimal precision, e.g. "1.000000", "0.385000"
  decimals: number;
  isBase: boolean;
  updatedAt: string;
}

export interface VariantBarcodeEntry {
  color: string;
  size: string;
  barcode: string;
  sku?: string;
}

export interface Product {
  id: string;
  sku: string;
  barcode?: string;
  name: string;
  nameEn?: string;
  brand?: string;
  unit: string;
  category?: string;
  colors?: string[]; // ألوان الحذاء المتوفرة حسب الحاجة
  sizes?: string[]; // مقاسات الحذاء المتوفرة حسب الحاجة
  variantBarcodes?: VariantBarcodeEntry[]; // باركود مستقل لكل (منتج + لون + مقاس)
  images?: string[]; // صور موديل الحذاء (روابط أو صور محلية مضغوطة)
  taxRuleId: string;
  purchasePriceOMR?: string; // سعر شراء المنتج الافتراضي (للمساعدة في احتساب الأرباح وتوريد المخزون)
  sellPriceOMR: string; // "0.000"
  sellPriceIncludesTax?: boolean; // true = السعر يشمل الضريبة، false/undefined = الضريبة منفصلة
  minStockAlert?: string; // "5.000"
  isActive: boolean;
  createdAt: string;
  updatedAt?: string;
}

export interface InventoryLayer {
  id: string;
  branchId: string;
  productId: string;
  color?: string;
  size?: string;
  batchNumber: string;
  receivedAt: string;
  expiryDate?: string;
  unitCostOMR: string;
  originalUnitCostOMR: string;
  initialQty: string;
  remainingQty: string;
  sourceType: 'purchase' | 'transfer_in' | 'return' | 'opening' | 'stocktake_gain' | 'stock_receipt';
  sourceDocId: string;
  createdAt: string;
}

export interface FIFOConsumptionAllocation {
  layerId: string;
  batchNumber: string;
  qtyConsumed: string;
  unitCostOMR: string;
  lineCostOMR: string;
}

export interface BranchOfflineQuota {
  id: string;
  branchId: string;
  productId: string;
  allocatedOfflineQty: string;
  consumedOfflineQty: string;
  updatedAt: string;
}

export interface BranchTransfer {
  id: string;
  transferNumber: string;
  fromBranchId: string;
  toBranchId: string;
  productId: string;
  color?: string;
  size?: string;
  quantity: string;
  totalCostOMR: string;
  allocations: FIFOConsumptionAllocation[];
  status: 'completed';
  createdBy: string;
  createdAt: string;
}

export interface InvoiceLine {
  id: string;
  productId: string;
  productName: string;
  color?: string;
  size?: string;
  quantity: string;
  unitPriceOMR: string;
  discountOMR?: string;
  taxRuleId: string;
  taxRatePercent: string;
  taxType: TaxType;
  netOMR: string;
  vatOMR: string;
  totalOMR: string;
  fifoCostOMR: string;
  fifoAllocations: FIFOConsumptionAllocation[];
}

export interface SplitPaymentBreakdown {
  cashOMR: string;
  bankOMR: string;
  creditOMR: string;
}

export interface CompanyProfile {
  companyName: string;
  headerNote?: string;
  logoDataUrl?: string;
  vatNumber?: string;
  phone?: string;
  footerNote?: string;
  showLogoOnReceipt: boolean;
  updatedAt?: string;
  updatedBy?: string;
}

export interface Invoice {
  id: string;
  idempotencyKey: string;
  branchId: string;
  shiftId?: string;
  invoiceNumber: string;
  docType: DocType;
  originalInvoiceId?: string;
  partyId?: string;
  partyName?: string;
  partyPhone?: string;
  currencyCode: string;
  exchangeRateToOMR: string;
  taxMode: TaxMode;
  discountOMR?: string;
  appliedRewardId?: string;
  rewardDiscountOMR?: string;
  earnedRewardId?: string;
  earnedRewardOMR?: string;
  appliedGiftCardId?: string;
  appliedGiftCardCode?: string;
  giftCardDiscountOMR?: string;
  subtotalOMR: string;
  vatAmountOMR: string;
  totalOMR: string;
  totalForeign?: string;
  cogsOMR: string;
  paymentMethod: PaymentMethod;
  paymentBreakdown?: SplitPaymentBreakdown;
  treasuryId?: string;
  shippingFeeOMR?: string;
  shippingPaymentMethod?: 'cash' | 'bank';
  shippingTreasuryId?: string;
  salesChannel?: SalesChannel;
  supplierInvoiceRef?: string;
  attachmentName?: string;
  attachmentMimeType?: string;
  attachmentSizeBytes?: number;
  attachmentDataUrl?: string;
  notes?: string;
  customTitle?: string;
  status: 'confirmed' | 'conflict_adjusted' | 'pending_sync';
  syncOrigin: 'online' | 'offline_queue';
  lines: InvoiceLine[];
  createdBy: string;
  createdAt: string;
  updatedAt?: string;
  editCount?: number;
  lastEditKey?: string;
}

export interface LoyaltyRewardConfig {
  enabled: boolean;
  minPurchaseOMR: string; // e.g. "50.000"
  rewardPercent: string; // e.g. "5.000"
  updatedAt: string;
  updatedBy?: string;
}

export interface CustomerReward {
  id: string;
  branchId: string;
  partyId: string;
  partyName?: string;
  sourceInvoiceId: string;
  sourceInvoiceNumber: string;
  qualifyingTotalOMR: string;
  rewardPercent: string;
  amountOMR: string;
  status: 'available' | 'redeemed' | 'cancelled';
  redeemedInvoiceId?: string;
  redeemedInvoiceNumber?: string;
  redeemedAt?: string;
  createdAt: string;
}

export interface SalesCommissionConfig {
  enabled: boolean;
  defaultPercent: string; // e.g. "2.500"
  monthlyTargetOMR: string; // minimum monthly net sales required ("0.000" = reward on all sales)
  yearlyTargetOMR: string; // minimum yearly net sales required ("0.000" = reward on all sales)
  employeeOverrides?: Record<string, string>; // optional uid -> percent ("3.000")
  updatedAt: string;
  updatedBy?: string;
}

export interface ShiftCashWithdrawal {
  id: string;
  amountOMR: string;
  reason: string;
  withdrawnBy: string;
  withdrawnByName: string;
  createdAt: string;
}

export interface RegisterShift {
  id: string;
  branchId: string;
  registerName: string;
  cashierId: string;
  cashierName: string;
  openedAt: string;
  closedAt?: string;
  openingCashOMR: string;
  expectedCashOMR: string;
  countedCashOMR?: string;
  varianceOMR?: string;
  totalSalesOMR: string;
  totalReturnsOMR: string;
  totalWithdrawnOMR?: string;
  cashWithdrawals?: ShiftCashWithdrawal[];
  salesCount: number;
  status: 'open' | 'closed';
}

export interface StocktakeRecord {
  id: string;
  idempotencyKey: string;
  branchId: string;
  productId: string;
  productName: string;
  color?: string;
  size?: string;
  bookQty: string;
  countedQty: string;
  varianceQty: string;
  varianceCostOMR: string;
  journalEntryId?: string;
  notes?: string;
  createdBy: string;
  createdAt: string;
}

export interface StockReceiptLine {
  id: string;
  productId: string;
  productName: string;
  sku: string;
  scannedBarcode?: string;
  color?: string;
  size?: string;
  quantity: string; // e.g. "5.000"
  unitCostOMR: string; // e.g. "12.000"
  lineCostOMR: string; // quantity * unitCostOMR
}

export interface StockReceiptVoucher {
  id: string;
  idempotencyKey: string;
  voucherNumber: string;
  branchId: string;
  status: 'draft' | 'delivered';
  supplierName?: string;
  notes?: string;
  lines: StockReceiptLine[];
  totalQty: string;
  totalCostOMR: string;
  journalEntryId?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  deliveredAt?: string;
}

export interface FixedAsset {
  id: string;
  branchId: string;
  assetCode: string;
  name: string;
  category: string;
  acquisitionDate: string;
  costOMR: string;
  salvageValueOMR: string;
  usefulLifeMonths: number;
  accumulatedDepOMR: string;
  status: 'active' | 'fully_depreciated';
  createdAt: string;
}

export interface Account {
  id: string;
  code: string;
  name: string;
  nameEn?: string;
  accountType: 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';
  subType: string;
  normalBalance: 'debit' | 'credit';
  isSystem: boolean;
  createdAt: string;
}

export interface JournalLine {
  id: string;
  accountId: string;
  accountCode: string;
  accountName: string;
  debitOMR: string;
  creditOMR: string;
  memo?: string;
}

export interface JournalEntry {
  id: string;
  entryNumber: string;
  branchId: string;
  entryDate: string;
  description: string;
  sourceType:
    | 'sale'
    | 'purchase'
    | 'sale_return'
    | 'purchase_return'
    | 'expense'
    | 'payment'
    | 'transfer'
    | 'stocktake'
    | 'stock_receipt'
    | 'depreciation'
    | 'shift_variance'
    | 'reversal'
    | 'manual';
  sourceDocId: string;
  reversedEntryId?: string;
  reversalReason?: string;
  status: 'posted' | 'reversed' | 'pending_sync';
  totalDebitOMR: string;
  totalCreditOMR: string;
  lines: JournalLine[];
  createdBy: string;
  createdAt: string;
}

export interface Treasury {
  id: string;
  branchId: string;
  treasuryType: 'cash' | 'bank';
  name: string;
  bankName?: string;
  accountNumber?: string;
  iban?: string;
  notes?: string;
  accountId: string;
  balanceOMR: string;
  updatedAt: string;
}

export interface Party {
  id: string;
  branchId: string;
  partyType: 'customer' | 'supplier';
  name: string;
  phone?: string;
  taxNumber?: string;
  balanceOMR: string;
  createdAt: string;
}

export interface Expense {
  id: string;
  idempotencyKey: string;
  branchId: string;
  treasuryId: string;
  expenseAccountId: string;
  taxRuleId?: string;
  amountNetOMR: string;
  vatAmountOMR: string;
  totalOMR: string;
  description: string;
  attachmentName?: string;
  attachmentMimeType?: string;
  attachmentSizeBytes?: number;
  attachmentDataUrl?: string;
  journalEntryId?: string;
  status?: 'confirmed' | 'pending_sync';
  createdBy: string;
  createdAt: string;
}

export type SyncQueueOpType =
  | 'create_sale'
  | 'create_purchase'
  | 'create_return'
  | 'edit_invoice'
  | 'delete_invoice'
  | 'create_expense'
  | 'create_transfer'
  | 'create_stocktake'
  | 'deliver_stock_receipt'
  | 'party_settlement'
  | 'post_depreciation'
  | 'close_shift'
  | 'reverse_journal';

export interface SyncQueueItem {
  id: string;
  idempotencyKey: string;
  sequenceNumber: number;
  branchId: string;
  userId: string;
  opType: SyncQueueOpType;
  payload: unknown;
  status: 'pending' | 'syncing' | 'confirmed' | 'conflict';
  retryCount: number;
  errorMessage?: string;
  conflictResolutionNote?: string;
  createdAt: string;
  confirmedAt?: string;
  resolvedAt?: string;
}

export type GiftCardStatus = 'active' | 'depleted' | 'disabled';
export type GiftCardEffectiveStatus = GiftCardStatus | 'expired';
export type GiftCardTransactionType =
  | 'issue'
  | 'topup'
  | 'redeem'
  | 'refund'
  | 'extend'
  | 'disable'
  | 'enable';

export interface GiftCardTransaction {
  id: string;
  cardId: string;
  branchId: string;
  type: GiftCardTransactionType;
  amountOMR: string; // "0.000" (0.000 for non-balance ops)
  balanceAfterOMR: string; // "0.000"
  invoiceId?: string;
  invoiceNumber?: string;
  note?: string;
  performedBy: string;
  performedByName?: string;
  createdAt: string;
}

export interface GiftCard {
  id: string;
  code: string; // Unique code e.g. "TRG-XXXX-XXXX"
  serialNumber?: string; // Sequential serial e.g. "GC-00001"
  branchId: string;
  customerId?: string;
  customerName: string;
  customerPhone: string;
  normalizedPhone: string;
  currencyCode: string;
  initialBalanceOMR: string; // "0.000"
  totalToppedUpOMR: string; // "0.000"
  totalRedeemedOMR: string; // "0.000"
  balanceOMR: string; // "0.000"
  status: GiftCardStatus;
  issuedAt: string; // ISO date-time
  expiresAt: string; // Default: issuedAt + 3 calendar months
  note?: string;
  message?: string;
  transactions: GiftCardTransaction[];
  createdBy: string;
  createdByName?: string;
  createdAt: string;
  updatedAt: string;
}

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { OmrSymbol, OmrText } from '../OmrSymbol.tsx';
import {
  Award,
  Banknote,
  Barcode,
  Building2,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  CreditCard,
  FileBarChart2,
  Gift,
  Image as ImageIcon,
  PauseCircle,
  Pencil,
  Phone,
  PlayCircle,
  Plus,
  Printer,
  Receipt,
  RotateCcw,
  Search,
  ShoppingCart,
  Trash2,
  Truck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  findSimilarCustomersByPhone,
  formatPhoneClean,
  getCustomerInvoices,
  getCustomerSalesSummary,
  matchesCustomerQuery,
  matchesInvoiceSearch,
  normalizePhoneForSearch,
  resolveInvoiceCustomerPhone,
  type CustomerSalesSummary,
} from '../../core/customerUtils.ts';
import { computeEmployeeCommissionReport } from '../../core/commissionEngine.ts';
import { addOMR, convertOMRToForeign, d, subOMR, sumOMR, toOMR, toQty } from '../../core/decimal.ts';
import { getBranchProductStock } from '../../core/fifoEngine.ts';
import { findProductOrVariantByCode, getVariantBarcode } from '../../core/productCodes.ts';
import {
  buildSelectedReturnLines,
  filterInvoicesForReturn,
  findExactReturnInvoiceMatch,
} from '../../core/returnSelection.ts';
import { SALES_CHANNEL_META } from '../../core/permissions.ts';
import { calculateLineVAT, resolveProductPriceForTaxMode } from '../../core/vatEngine.ts';
import type {
  Branch,
  CompanyProfile,
  DocType,
  Invoice,
  Party,
  PaymentMethod,
  RegisterShift,
  SalesChannel,
  SplitPaymentBreakdown,
  TaxMode,
} from '../../core/types.ts';
import { isSafeImageSrc } from '../../lib/imageUtils.ts';
import { findInvoiceByQrPayload } from '../../lib/invoiceQr.ts';
import type { ERPStateSnapshot } from '../../offline/indexedDbStore.ts';
import type { CloseShiftInput, DeleteInvoiceInput, EditInvoiceInput, SaleOrPurchaseInput } from '../../offline/syncEngine.ts';
import { CompanyInvoiceSettingsModal } from '../CompanyInvoiceSettingsModal.tsx';
import { DeleteInvoiceModal } from '../DeleteInvoiceModal.tsx';
import { EmployeeRewardModal } from '../EmployeeRewardModal.tsx';
import { resolveBranchCurrency } from '../../core/gccCountries.ts';
import {
  findCustomerGiftCards,
  findExactGiftCardByCodeOrQr,
  isGiftCardRedeemable,
  matchesGiftCardQuery,
} from '../../core/giftCardEngine.ts';
import { TaxReceiptModal } from '../TaxReceiptModal.tsx';
import { PosShiftsReportModal } from './PosShiftsReportModal.tsx';

interface PosInvoicesViewProps {
  snapshot: ERPStateSnapshot;
  activeBranchId: string;
  userId: string;
  currentEmployeeId?: string;
  currentEmployeeName?: string;
  isOnline: boolean;
  canEditInvoice?: boolean;
  canDeleteInvoice?: boolean;
  canSellOutOfStock?: boolean;
  canRedeemGiftCards?: boolean;
  allowedSalesChannels?: SalesChannel[];
  initialInvoiceSearch?: { query: string; nonce: number; openReceipt?: boolean } | null;
  onSubmitOperation: (
    opType: 'create_sale' | 'create_purchase' | 'create_return' | 'edit_invoice' | 'delete_invoice',
    payload: SaleOrPurchaseInput | EditInvoiceInput | DeleteInvoiceInput,
  ) => Promise<ERPStateSnapshot | undefined>;
  onSaveCustomer: (customer: { id?: string; name: string; phone: string; taxNumber?: string }) => Promise<Party>;
  onUpdateCompanyProfile: (profile: CompanyProfile) => Promise<void>;
  onOpenShift: (registerName: string, openingCashOMR: string) => Promise<RegisterShift>;
  onCloseShift: (payload: CloseShiftInput) => Promise<void>;
  onShiftCashWithdrawal?: (shiftId: string, amountOMR: string, reason: string) => Promise<void>;
  accessibleBranches?: Branch[];
}

interface DraftLine {
  productId: string;
  color?: string;
  size?: string;
  quantity: string;
  unitPriceForeignOrOMR: string;
  taxRuleId: string;
}

interface HeldCart {
  id: string;
  label: string;
  savedAt: string;
  lines: DraftLine[];
  partyId: string;
  customerName: string;
  customerPhone: string;
  taxMode: TaxMode;
}

export const PosInvoicesView: React.FC<PosInvoicesViewProps> = ({
  snapshot,
  activeBranchId,
  userId,
  currentEmployeeId,
  currentEmployeeName = 'موظف المبيعات',
  isOnline,
  canEditInvoice = true,
  canDeleteInvoice = false,
  canSellOutOfStock = false,
  canRedeemGiftCards = true,
  allowedSalesChannels,
  initialInvoiceSearch = null,
  onSubmitOperation,
  onSaveCustomer,
  onUpdateCompanyProfile,
  onOpenShift,
  onCloseShift,
  onShiftCashWithdrawal,
  accessibleBranches,
}) => {
  const editorRef = useRef<HTMLFormElement | null>(null);
  const resolvedEmployeeId = currentEmployeeId ?? userId;
  const [showMyRewardsModal, setShowMyRewardsModal] = useState<boolean>(false);
  const myCurrentReward = useMemo(() => {
    const now = new Date();
    return computeEmployeeCommissionReport({
      invoices: snapshot.invoices,
      config: snapshot.salesCommissionConfig,
      employeeId: resolvedEmployeeId,
      employeeName: currentEmployeeName,
      year: now.getFullYear(),
      month: now.getMonth() + 1,
    });
  }, [snapshot.invoices, snapshot.salesCommissionConfig, resolvedEmployeeId, currentEmployeeName]);
  const [docType, setDocType] = useState<DocType>('sale');
  const [currencyCode, setCurrencyCode] = useState<string>('OMR');
  const [taxMode, setTaxMode] = useState<TaxMode>('exclusive');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [splitCash, setSplitCash] = useState<string>('0.000');
  const [splitBank, setSplitBank] = useState<string>('0.000');
  const [splitCredit, setSplitCredit] = useState<string>('0.000');
  const [cashTendered, setCashTendered] = useState<string>('');
  const [partyId, setPartyId] = useState<string>('');
  const [customerNameInput, setCustomerNameInput] = useState<string>('');
  const [customerPhoneInput, setCustomerPhoneInput] = useState<string>('');
  const [selectedRewardId, setSelectedRewardId] = useState<string>('');
  const [giftCardLookupInput, setGiftCardLookupInput] = useState<string>('');
  const [selectedGiftCardId, setSelectedGiftCardId] = useState<string>('');
  const [giftCardRedeemInput, setGiftCardRedeemInput] = useState<string>('');
  const [giftCardLookupError, setGiftCardLookupError] = useState<string>('');
  const [shippingFeeInput, setShippingFeeInput] = useState<string>('');
  const [shippingPaymentMethod, setShippingPaymentMethod] = useState<'cash' | 'bank'>('cash');
  const [shippingTreasuryId, setShippingTreasuryId] = useState<string>('');
  const [originalInvoiceId, setOriginalInvoiceId] = useState<string>('');
  const [returnInvoiceQuery, setReturnInvoiceQuery] = useState<string>('');
  const [selectedReturnLineIndices, setSelectedReturnLineIndices] = useState<number[]>([]);
  const [returnLineQuantities, setReturnLineQuantities] = useState<Record<number, string>>({});
  const [invoiceNotes, setInvoiceNotes] = useState<string>('');
  const [invoiceCustomTitle, setInvoiceCustomTitle] = useState<string>('');
  const [salesChannel, setSalesChannel] = useState<SalesChannel | ''>('');
  const permittedSalesChannels = useMemo(
    () =>
      allowedSalesChannels === undefined
        ? SALES_CHANNEL_META.map((m) => m.channel)
        : SALES_CHANNEL_META.filter((m) => allowedSalesChannels.includes(m.channel)).map((m) => m.channel),
    [allowedSalesChannels],
  );
  const [editingInvoice, setEditingInvoice] = useState<Invoice | null>(null);
  const [deletingInvoice, setDeletingInvoice] = useState<Invoice | null>(null);
  const [showBrandingModal, setShowBrandingModal] = useState<boolean>(false);
  const [scannerQuery, setScannerQuery] = useState<string>('');
  const [heldCarts, setHeldCarts] = useState<HeldCart[]>([]);
  const [receiptInvoice, setReceiptInvoice] = useState<Invoice | null>(null);
  const [autoPrintReceipt, setAutoPrintReceipt] = useState<boolean>(false);
  const [autoPrintOnSale, setAutoPrintOnSale] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('turtle_erp_auto_print_sale');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });

  const [registerName, setRegisterName] = useState<string>('الكاشير الرئيسي - 01');
  const [openingCashInput, setOpeningCashInput] = useState<string>('100.000');
  const [showCloseShiftForm, setShowCloseShiftForm] = useState<boolean>(false);
  const [countedCashInput, setCountedCashInput] = useState<string>('');
  const [showShiftReportModal, setShowShiftReportModal] = useState<boolean>(false);
  const [showWithdrawForm, setShowWithdrawForm] = useState<boolean>(false);
  const [withdrawAmountInput, setWithdrawAmountInput] = useState<string>('');
  const [withdrawReasonInput, setWithdrawReasonInput] = useState<string>('');
  const [withdrawingCash, setWithdrawingCash] = useState<boolean>(false);

  const [lines, setLines] = useState<DraftLine[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [expandedInvoiceId, setExpandedInvoiceId] = useState<string | null>(null);
  const [filterType, setFilterType] = useState<'all' | DocType>('all');
  const [invoiceSearchQuery, setInvoiceSearchQuery] = useState<string>('');
  const [posTab, setPosTab] = useState<'pos' | 'invoices'>('pos');
  const [showCustomersModal, setShowCustomersModal] = useState<boolean>(false);
  const [customerModalSearch, setCustomerModalSearch] = useState<string>('');
  const [selectedModalCustomerId, setSelectedModalCustomerId] = useState<string | null>(null);
  const [expandedModalInvoiceId, setExpandedModalInvoiceId] = useState<string | null>(null);

  useEffect(() => {
    if (!initialInvoiceSearch) return;
    setPosTab('invoices');
    setFilterType('all');
    setInvoiceSearchQuery(initialInvoiceSearch.query);
    if (initialInvoiceSearch.openReceipt) {
      const pool = snapshot.invoices.filter((i) => i.branchId === activeBranchId);
      const matched =
        findInvoiceByQrPayload(initialInvoiceSearch.query, pool) ??
        (canDeleteInvoice ? findInvoiceByQrPayload(initialInvoiceSearch.query, snapshot.invoices) : null);
      if (matched) {
        setAutoPrintReceipt(false);
        setReceiptInvoice(matched);
        setExpandedInvoiceId(matched.id);
        setFeedback({ type: 'ok', text: `تم استدعاء الفاتورة ${matched.invoiceNumber} عبر رمز QR.` });
      } else {
        setFeedback({
          type: 'err',
          text: `لم يتم العثور على فاتورة مطابقة للرمز "${initialInvoiceSearch.query}" في هذا الفرع.`,
        });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialInvoiceSearch]);

  useEffect(() => {
    if (!showCustomersModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowCustomersModal(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showCustomersModal]);

  useEffect(() => {
    const validIds = new Set(snapshot.products.map((p) => p.id));
    setLines((prev) => {
      const filtered = prev.filter((l) => validIds.has(l.productId));
      return filtered.length === prev.length ? prev : filtered;
    });
  }, [snapshot.products]);

  const activeBranch = snapshot.branches.find((b) => b.id === activeBranchId) ?? snapshot.branches[0];
  const activeBranchCurrency = resolveBranchCurrency(activeBranch, snapshot.currencies);
  useEffect(() => {
    if (!editingInvoice && !originalInvoiceId) {
      setCurrencyCode(activeBranchCurrency.currencyCode);
    }
  }, [activeBranchId, activeBranchCurrency.currencyCode, editingInvoice, originalInvoiceId]);
  const companyProfile: CompanyProfile = snapshot.companyProfile ?? {
    companyName: 'TURTLE ERP للأحذية',
    vatNumber: activeBranch.vatNumber ?? 'OM1100294810',
    showLogoOnReceipt: true,
  };
  const openShift = useMemo(
    () => (snapshot.registerShifts ?? []).find((s) => s.branchId === activeBranchId && s.status === 'open') ?? null,
    [snapshot.registerShifts, activeBranchId],
  );

  const branchInvoices = useMemo(
    () => snapshot.invoices.filter((i) => i.branchId === activeBranchId),
    [snapshot.invoices, activeBranchId],
  );

  const filteredInvoices = useMemo(
    () =>
      branchInvoices.filter((inv) => {
        if (filterType !== 'all' && inv.docType !== filterType) return false;
        return matchesInvoiceSearch(inv, invoiceSearchQuery, snapshot.parties);
      }),
    [branchInvoices, filterType, invoiceSearchQuery, snapshot.parties],
  );

  const branchParties = useMemo(
    () =>
      snapshot.parties.filter(
        (p) =>
          p.branchId === activeBranchId &&
          (docType === 'sale' || docType === 'sale_return' ? p.partyType === 'customer' : p.partyType === 'supplier'),
      ),
    [snapshot.parties, activeBranchId, docType],
  );

  const branchCustomers = useMemo(
    () => snapshot.parties.filter((p) => p.branchId === activeBranchId && p.partyType === 'customer'),
    [snapshot.parties, activeBranchId],
  );

  const customerHistoryMap = useMemo(() => {
    const map = new Map<string, { invoices: Invoice[]; summary: CustomerSalesSummary }>();
    for (const cust of branchCustomers) {
      const invoices = getCustomerInvoices(cust, branchInvoices, snapshot.parties);
      map.set(cust.id, { invoices, summary: getCustomerSalesSummary(invoices) });
    }
    return map;
  }, [branchCustomers, branchInvoices, snapshot.parties]);

  const phoneSimilarMatches = useMemo(() => {
    if (docType !== 'sale' && docType !== 'sale_return') return [];
    return findSimilarCustomersByPhone(branchCustomers, customerPhoneInput);
  }, [branchCustomers, customerPhoneInput, docType]);

  const exactPhoneMatch = useMemo(
    () => phoneSimilarMatches.find((m) => m.exact)?.customer ?? null,
    [phoneSimilarMatches],
  );

  const activeLinkedCustomer = useMemo(() => {
    if (partyId) return branchCustomers.find((c) => c.id === partyId) ?? null;
    return exactPhoneMatch;
  }, [branchCustomers, partyId, exactPhoneMatch]);

  const availableCustomerRewards = useMemo(() => {
    if (docType !== 'sale' || editingInvoice || !activeLinkedCustomer) return [];
    return (snapshot.customerRewards ?? []).filter(
      (r) => r.partyId === activeLinkedCustomer.id && r.status === 'available' && d(r.amountOMR).gt(0),
    );
  }, [snapshot.customerRewards, activeLinkedCustomer, docType, editingInvoice]);

  const selectedReward = useMemo(
    () => availableCustomerRewards.find((r) => r.id === selectedRewardId) ?? null,
    [availableCustomerRewards, selectedRewardId],
  );

  useEffect(() => {
    if (selectedRewardId && !availableCustomerRewards.some((r) => r.id === selectedRewardId)) {
      setSelectedRewardId('');
    }
  }, [availableCustomerRewards, selectedRewardId]);

  const branchGiftCards = useMemo(() => {
    return snapshot.giftCards ?? [];
  }, [snapshot.giftCards]);

  const linkedCustomerGiftCards = useMemo(() => {
    if (docType !== 'sale' || editingInvoice || !canRedeemGiftCards) return [];
    const lookupPhone = activeLinkedCustomer?.phone || customerPhoneInput.trim();
    if (!activeLinkedCustomer && !lookupPhone) return [];
    return findCustomerGiftCards(branchGiftCards, {
      id: activeLinkedCustomer?.id ?? '',
      phone: lookupPhone,
    }).filter((gc) => isGiftCardRedeemable(gc));
  }, [docType, editingInvoice, canRedeemGiftCards, branchGiftCards, activeLinkedCustomer, customerPhoneInput]);

  const selectedGiftCard = useMemo(
    () => (selectedGiftCardId ? branchGiftCards.find((gc) => gc.id === selectedGiftCardId) ?? null : null),
    [branchGiftCards, selectedGiftCardId],
  );

  const handleGiftCardLookup = () => {
    setGiftCardLookupError('');
    const q = giftCardLookupInput.trim();
    if (!q) return;
    const exact = findExactGiftCardByCodeOrQr(branchGiftCards, q);
    const match =
      exact ??
      branchGiftCards.find((gc) => isGiftCardRedeemable(gc) && matchesGiftCardQuery(gc, q)) ??
      branchGiftCards.find((gc) => matchesGiftCardQuery(gc, q)) ??
      null;
    if (!match) {
      setGiftCardLookupError('لم يتم العثور على بطاقة إهداء مطابقة.');
      return;
    }
    if (!isGiftCardRedeemable(match)) {
      setGiftCardLookupError(`البطاقة ${match.code} غير قابلة للخصم حالياً (موقوفة أو منتهية أو رصيدها نافذ).`);
      return;
    }
    setSelectedGiftCardId(match.id);
    setGiftCardRedeemInput(toOMR(match.balanceOMR));
    setGiftCardLookupInput('');
  };

  const filteredModalCustomers = useMemo(
    () => branchCustomers.filter((c) => matchesCustomerQuery(c, customerModalSearch)),
    [branchCustomers, customerModalSearch],
  );

  const selectedModalCustomer = useMemo(() => {
    if (filteredModalCustomers.length === 0) return null;
    if (selectedModalCustomerId) {
      const found = filteredModalCustomers.find((c) => c.id === selectedModalCustomerId);
      if (found) return found;
    }
    return filteredModalCustomers[0];
  }, [filteredModalCustomers, selectedModalCustomerId]);

  const applyCustomerToSale = (customer: Party) => {
    setPartyId(customer.id);
    setCustomerNameInput(customer.name);
    setCustomerPhoneInput(customer.phone ?? '');
    setSelectedRewardId('');
    setFeedback(null);
  };

  const openCustomersDirectoryModal = (focusCustomerId?: string | null, initialSearch = '') => {
    setCustomerModalSearch(initialSearch);
    setSelectedModalCustomerId(focusCustomerId ?? activeLinkedCustomer?.id ?? branchCustomers[0]?.id ?? null);
    setExpandedModalInvoiceId(null);
    setShowCustomersModal(true);
  };

  const activeCurrency = snapshot.currencies.find((c) => c.code === currencyCode) ?? snapshot.currencies[0];

  const targetReturnDocType: 'sale' | 'purchase' = docType === 'purchase_return' ? 'purchase' : 'sale';

  const returnCandidateInvoices = useMemo(
    () => filterInvoicesForReturn(branchInvoices, targetReturnDocType, returnInvoiceQuery),
    [branchInvoices, targetReturnDocType, returnInvoiceQuery],
  );

  const selectedOriginalInvoice = useMemo(
    () => (originalInvoiceId ? branchInvoices.find((i) => i.id === originalInvoiceId) ?? null : null),
    [branchInvoices, originalInvoiceId],
  );

  const mapOriginalUnitPriceForDraft = (orig: Invoice, unitPriceOMR: string): string => {
    const origCur = snapshot.currencies.find((c) => c.code === orig.currencyCode) ?? snapshot.currencies[0];
    return origCur && !origCur.isBase
      ? convertOMRToForeign(unitPriceOMR, origCur.rateToOMR, origCur.decimals)
      : unitPriceOMR;
  };

  const applyReturnSelectionToLines = (
    orig: Invoice,
    nextIndices: number[],
    nextQuantities: Record<number, string>,
  ) => {
    setSelectedReturnLineIndices(nextIndices);
    setReturnLineQuantities(nextQuantities);
    setLines(
      buildSelectedReturnLines({
        originalLines: orig.lines,
        selectedIndices: nextIndices,
        quantitiesByIndex: nextQuantities,
        mapUnitPrice: (priceOMR) => mapOriginalUnitPriceForDraft(orig, priceOMR),
      }),
    );
  };

  const handleSelectOriginalInvoice = (invId: string) => {
    setOriginalInvoiceId(invId);
    const orig = branchInvoices.find((i) => i.id === invId);
    if (orig) {
      setTaxMode(orig.taxMode);
      setCurrencyCode(orig.currencyCode);
      const allIndices = orig.lines.map((_, i) => i);
      const initialQuantities: Record<number, string> = {};
      orig.lines.forEach((l, i) => {
        initialQuantities[i] = l.quantity;
      });
      applyReturnSelectionToLines(orig, allIndices, initialQuantities);
    } else {
      setSelectedReturnLineIndices([]);
      setReturnLineQuantities({});
    }
  };

  const handleFindReturnInvoiceByQuery = () => {
    const exactMatch = findExactReturnInvoiceMatch(
      branchInvoices,
      targetReturnDocType,
      returnInvoiceQuery,
    );
    if (exactMatch) {
      handleSelectOriginalInvoice(exactMatch.id);
      setFeedback({
        type: 'ok',
        text: `تم اختيار الفاتورة الأصلية ${exactMatch.invoiceNumber} — حدد المنتجات المطلوب إرجاعها أو استخدم "تحديد الكل".`,
      });
      return;
    }
    if (returnCandidateInvoices.length === 0) {
      setFeedback({
        type: 'err',
        text: `لم يتم العثور على فاتورة مطابقة للرقم «${returnInvoiceQuery.trim()}» في هذا الفرع.`,
      });
    } else {
      setFeedback({
        type: 'ok',
        text: `تم العثور على ${returnCandidateInvoices.length} فواتير مطابقة — اختر الفاتورة المطلوبة من القائمة.`,
      });
    }
  };

  const handleToggleReturnLine = (lineIdx: number) => {
    if (!selectedOriginalInvoice) return;
    const isSelected = selectedReturnLineIndices.includes(lineIdx);
    const nextIndices = isSelected
      ? selectedReturnLineIndices.filter((i) => i !== lineIdx)
      : [...selectedReturnLineIndices, lineIdx].sort((a, b) => a - b);
    applyReturnSelectionToLines(selectedOriginalInvoice, nextIndices, returnLineQuantities);
  };

  const handleReturnLineQtyChange = (lineIdx: number, rawQty: string) => {
    if (!selectedOriginalInvoice) return;
    const nextQuantities = { ...returnLineQuantities, [lineIdx]: rawQty };
    const nextIndices = selectedReturnLineIndices.includes(lineIdx)
      ? selectedReturnLineIndices
      : [...selectedReturnLineIndices, lineIdx].sort((a, b) => a - b);
    applyReturnSelectionToLines(selectedOriginalInvoice, nextIndices, nextQuantities);
  };

  const handleSelectAllReturnLines = () => {
    if (!selectedOriginalInvoice) return;
    const allIndices = selectedOriginalInvoice.lines.map((_, i) => i);
    const fullQuantities: Record<number, string> = {};
    selectedOriginalInvoice.lines.forEach((l, i) => {
      fullQuantities[i] = returnLineQuantities[i] || l.quantity;
    });
    applyReturnSelectionToLines(selectedOriginalInvoice, allIndices, fullQuantities);
  };

  const handleClearAllReturnLines = () => {
    if (!selectedOriginalInvoice) return;
    applyReturnSelectionToLines(selectedOriginalInvoice, [], returnLineQuantities);
  };

  const effectiveInventoryLayers = useMemo(() => {
    if (!editingInvoice || editingInvoice.docType !== 'sale') return snapshot.inventoryLayers;
    const restored = [...snapshot.inventoryLayers];
    for (const oldLine of editingInvoice.lines) {
      for (const alloc of oldLine.fifoAllocations) {
        const lIdx = restored.findIndex((l) => l.id === alloc.layerId);
        if (lIdx >= 0) {
          restored[lIdx] = {
            ...restored[lIdx],
            remainingQty: toQty(d(restored[lIdx].remainingQty).plus(d(alloc.qtyConsumed))),
          };
        }
      }
    }
    return restored;
  }, [snapshot.inventoryLayers, editingInvoice]);

  const getAvailableQtyForVariant = (productId: string, color?: string, size?: string) =>
    getBranchProductStock(
      effectiveInventoryLayers,
      activeBranchId,
      productId,
      color || undefined,
      size || undefined,
    ).totalQty;

  const getRequestedQtyForVariant = (targetLines: DraftLine[], productId: string, color?: string, size?: string) =>
    targetLines
      .filter(
        (l) =>
          l.productId === productId &&
          (l.color ?? '') === (color ?? '') &&
          (l.size ?? '') === (size ?? ''),
      )
      .reduce((acc, l) => {
        try {
          const val = d(l.quantity || '0');
          return val.isFinite() && val.gt(0) ? acc.plus(val) : acc;
        } catch {
          return acc;
        }
      }, d(0));

  const stockValidationError = useMemo(() => {
    if (docType !== 'sale' || canSellOutOfStock) return null;
    const seen = new Set<string>();
    for (const line of lines) {
      const key = `${line.productId}::${line.color ?? ''}::${line.size ?? ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const prod = snapshot.products.find((p) => p.id === line.productId);
      if (!prod) continue;
      const requested = getRequestedQtyForVariant(lines, line.productId, line.color, line.size);
      const available = d(getAvailableQtyForVariant(line.productId, line.color, line.size));
      if (requested.gt(available)) {
        const variantLabel =
          line.color || line.size
            ? ` (${[line.color, line.size ? `مقاس ${line.size}` : ''].filter(Boolean).join(' - ')})`
            : '';
        return `لا يمكن بيع "${prod.name}"${variantLabel}: الكمية المطلوبة (${toQty(requested)}) تتجاوز المخزون المتاح (${toQty(available)}). يتطلب هذا الإجراء صلاحية «البيع بدون توفر مخزون».`;
      }
    }
    return null;
  }, [docType, canSellOutOfStock, lines, snapshot.products, effectiveInventoryLayers, activeBranchId]);

  const addProductToCart = (productId: string, preferredColor?: string, preferredSize?: string) => {
    const prod = snapshot.products.find((p) => p.id === productId);
    if (!prod) return;
    const prodTaxRule = snapshot.taxRules.find((r) => r.id === prod.taxRuleId);
    const shouldAlignTaxMode = docType === 'sale' && lines.length === 0 && !editingInvoice;
    const effectiveTaxMode: TaxMode = shouldAlignTaxMode
      ? prod.sellPriceIncludesTax
        ? 'inclusive'
        : 'exclusive'
      : taxMode;
    if (shouldAlignTaxMode && effectiveTaxMode !== taxMode) {
      setTaxMode(effectiveTaxMode);
    }
    const basePriceOMR =
      docType === 'sale'
        ? resolveProductPriceForTaxMode(
            prod.sellPriceOMR,
            prod.sellPriceIncludesTax,
            prodTaxRule,
            effectiveTaxMode,
          )
        : prod.sellPriceOMR;
    const priceInSelectedCur = activeCurrency.isBase
      ? basePriceOMR
      : convertOMRToForeign(basePriceOMR, activeCurrency.rateToOMR, activeCurrency.decimals);

    let targetColor = preferredColor ?? prod.colors?.[0];
    let targetSize = preferredSize ?? prod.sizes?.[0];

    // When clicking a product card without specifying a variant, pick the first variant with available stock
    if (docType === 'sale' && !canSellOutOfStock && !preferredColor && !preferredSize) {
      const currentAvail = d(getAvailableQtyForVariant(prod.id, targetColor, targetSize));
      if (currentAvail.lte(0)) {
        const inStockLayer = effectiveInventoryLayers.find(
          (l) => l.branchId === activeBranchId && l.productId === prod.id && d(l.remainingQty).gt(0),
        );
        if (inStockLayer) {
          targetColor = inStockLayer.color ?? targetColor;
          targetSize = inStockLayer.size ?? targetSize;
        }
      }
    }

    if (docType === 'sale' && !canSellOutOfStock) {
      const availDec = d(getAvailableQtyForVariant(prod.id, targetColor, targetSize));
      const inCartDec = getRequestedQtyForVariant(lines, prod.id, targetColor, targetSize);
      const variantLabel =
        targetColor || targetSize
          ? ` (${[targetColor, targetSize ? `مقاس ${targetSize}` : ''].filter(Boolean).join(' - ')})`
          : '';
      if (availDec.lte(0)) {
        setFeedback({
          type: 'err',
          text: `الصنف "${prod.name}"${variantLabel} غير متوفر في مخزون الفرع حالياً (المتاح: 0.000) — لا يمكن إضافته للبيع بدون صلاحية «البيع بدون توفر مخزون».`,
        });
        return;
      }
      if (inCartDec.plus(1).gt(availDec)) {
        setFeedback({
          type: 'err',
          text: `الكمية المطلوبة من "${prod.name}"${variantLabel} تتجاوز المخزون المتاح (${toQty(availDec)}).`,
        });
        return;
      }
    }

    setLines((prev) => {
      const existingIdx = prev.findIndex(
        (l) =>
          l.productId === prod.id &&
          (l.color ?? '') === (targetColor ?? '') &&
          (l.size ?? '') === (targetSize ?? ''),
      );
      if (existingIdx >= 0) {
        return prev.map((l, i) =>
          i === existingIdx ? { ...l, quantity: toQty(d(l.quantity || '0').plus(1)) } : l,
        );
      }
      return [
        ...prev,
        {
          productId: prod.id,
          color: targetColor,
          size: targetSize,
          quantity: '1.000',
          unitPriceForeignOrOMR: priceInSelectedCur,
          taxRuleId: prod.taxRuleId,
        },
      ];
    });
    setFeedback(null);
  };

  const handleScannerKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const match = findProductOrVariantByCode(snapshot.products, scannerQuery);
    if (match) {
      const beforeAvail =
        docType === 'sale' && !canSellOutOfStock
          ? d(getAvailableQtyForVariant(match.product.id, match.color ?? match.product.colors?.[0], match.size ?? match.product.sizes?.[0]))
          : d(1);
      const beforeInCart =
        docType === 'sale' && !canSellOutOfStock
          ? getRequestedQtyForVariant(lines, match.product.id, match.color ?? match.product.colors?.[0], match.size ?? match.product.sizes?.[0])
          : d(0);
      addProductToCart(match.product.id, match.color, match.size);
      setScannerQuery('');
      if (
        (docType !== 'sale' || canSellOutOfStock || beforeInCart.plus(1).lte(beforeAvail)) &&
        match.matchType === 'variant' &&
        match.color &&
        match.size
      ) {
        setFeedback({
          type: 'ok',
          text: `تمت إضافة "${match.product.name}" (${match.color} - مقاس ${match.size}) عبر الباركود ${match.matchedBarcode}.`,
        });
      }
    } else if (scannerQuery.trim()) {
      setFeedback({ type: 'err', text: `لم يتم العثور على صنف مطابق للباركود/الرمز: ${scannerQuery}` });
    }
  };

  const handleAddLine = () => {
    const prod =
      docType === 'sale' && !canSellOutOfStock
        ? snapshot.products.find((p) => d(getBranchProductStock(effectiveInventoryLayers, activeBranchId, p.id).totalQty).gt(0)) ??
          snapshot.products[0]
        : snapshot.products[0];
    if (!prod) return;
    const prodTaxRule = snapshot.taxRules.find((r) => r.id === prod.taxRuleId);
    const shouldAlignTaxMode = docType === 'sale' && lines.length === 0 && !editingInvoice;
    const effectiveTaxMode: TaxMode = shouldAlignTaxMode
      ? prod.sellPriceIncludesTax
        ? 'inclusive'
        : 'exclusive'
      : taxMode;
    if (shouldAlignTaxMode && effectiveTaxMode !== taxMode) {
      setTaxMode(effectiveTaxMode);
    }
    const basePriceOMR =
      docType === 'sale'
        ? resolveProductPriceForTaxMode(
            prod.sellPriceOMR,
            prod.sellPriceIncludesTax,
            prodTaxRule,
            effectiveTaxMode,
          )
        : prod.sellPriceOMR;
    setLines((prev) => [
      ...prev,
      {
        productId: prod.id,
        color: prod.colors?.[0],
        size: prod.sizes?.[0],
        quantity: '1.000',
        unitPriceForeignOrOMR: basePriceOMR,
        taxRuleId: prod.taxRuleId,
      },
    ]);
  };

  const handleProductChange = (idx: number, productId: string) => {
    const prod = snapshot.products.find((p) => p.id === productId);
    if (!prod) return;
    const prodTaxRule = snapshot.taxRules.find((r) => r.id === prod.taxRuleId);
    const basePriceOMR =
      docType === 'sale'
        ? resolveProductPriceForTaxMode(
            prod.sellPriceOMR,
            prod.sellPriceIncludesTax,
            prodTaxRule,
            taxMode,
          )
        : prod.sellPriceOMR;
    const priceInSelectedCur = activeCurrency.isBase
      ? basePriceOMR
      : convertOMRToForeign(basePriceOMR, activeCurrency.rateToOMR, activeCurrency.decimals);
    setLines((prev) =>
      prev.map((l, i) =>
        i === idx
          ? {
              ...l,
              productId,
              color: prod.colors?.[0],
              size: prod.sizes?.[0],
              unitPriceForeignOrOMR: priceInSelectedCur,
              taxRuleId: prod.taxRuleId,
            }
          : l,
      ),
    );
  };

  const handleHoldCart = () => {
    if (lines.length === 0) return;
    const held: HeldCart = {
      id: `hold-${Date.now()}`,
      label: `سلة معلّقة (${lines.length} أصناف)`,
      savedAt: new Date().toLocaleTimeString('ar-OM', { hour: '2-digit', minute: '2-digit' }),
      lines,
      partyId,
      customerName: customerNameInput,
      customerPhone: customerPhoneInput,
      taxMode,
    };
    setHeldCarts((prev) => [held, ...prev]);
    setLines([]);
    setPartyId('');
    setCustomerNameInput('');
    setCustomerPhoneInput('');
    setFeedback({ type: 'ok', text: 'تم تعليق الفاتورة الحالية بنجاح. يمكنك استرجاعها لاحقاً دون فقدان البيانات.' });
  };

  const handleResumeCart = (heldId: string) => {
    const found = heldCarts.find((c) => c.id === heldId);
    if (!found) return;
    setLines(found.lines);
    setPartyId(found.partyId);
    setCustomerNameInput(found.customerName);
    setCustomerPhoneInput(found.customerPhone);
    setTaxMode(found.taxMode);
    setHeldCarts((prev) => prev.filter((c) => c.id !== heldId));
  };

  const previewCalculations = useMemo(() => {
    try {
      const calculated = lines.map((line) => {
        const rule = snapshot.taxRules.find((r) => r.id === line.taxRuleId) ?? snapshot.taxRules[0];
        const unitOMR = activeCurrency.isBase
          ? toOMR(line.unitPriceForeignOrOMR || '0')
          : toOMR(d(line.unitPriceForeignOrOMR || '0').times(d(activeCurrency.rateToOMR)));
        return calculateLineVAT(line.quantity || '1', unitOMR, rule, taxMode);
      });
      const net = sumOMR(calculated.map((c) => c.netOMR));
      const vat = sumOMR(calculated.map((c) => c.vatOMR));
      const grossTotal = sumOMR(calculated.map((c) => c.totalOMR));
      const rewardDiscount =
        docType === 'sale' && !editingInvoice && selectedReward
          ? d(selectedReward.amountOMR).gt(d(grossTotal))
            ? grossTotal
            : toOMR(selectedReward.amountOMR)
          : '0.000';
      const remainingAfterReward = subOMR(grossTotal, rewardDiscount);
      let giftCardDiscount = '0.000';
      if (docType === 'sale' && !editingInvoice && canRedeemGiftCards && selectedGiftCard && isGiftCardRedeemable(selectedGiftCard)) {
        const rawReq = giftCardRedeemInput.trim();
        const parsedReq = rawReq && Number.isFinite(Number(rawReq)) && Number(rawReq) > 0
          ? toOMR(rawReq)
          : '0.000';
        const cappedByCard = d(parsedReq).gt(d(selectedGiftCard.balanceOMR))
          ? toOMR(selectedGiftCard.balanceOMR)
          : parsedReq;
        giftCardDiscount = d(cappedByCard).gt(d(remainingAfterReward))
          ? remainingAfterReward
          : cappedByCard;
      }
      const total = subOMR(remainingAfterReward, giftCardDiscount);
      return {
        net,
        vat,
        grossTotal,
        rewardDiscount,
        giftCardDiscount,
        total,
        lines: calculated,
      };
    } catch {
      return {
        net: '0.000',
        vat: '0.000',
        grossTotal: '0.000',
        rewardDiscount: '0.000',
        giftCardDiscount: '0.000',
        total: '0.000',
        lines: [],
      };
    }
  }, [
    lines,
    snapshot.taxRules,
    activeCurrency,
    taxMode,
    docType,
    editingInvoice,
    selectedReward,
    canRedeemGiftCards,
    selectedGiftCard,
    giftCardRedeemInput,
  ]);

  const estimatedEarnedRewardOMR = useMemo(() => {
    const cfg = snapshot.loyaltyConfig;
    if (
      docType !== 'sale' ||
      editingInvoice ||
      !activeLinkedCustomer ||
      !cfg?.enabled ||
      d(cfg.rewardPercent).lte(0)
    ) {
      return null;
    }
    try {
      if (d(previewCalculations.total).lt(d(cfg.minPurchaseOMR))) return null;
      const earned = toOMR(d(previewCalculations.total).times(d(cfg.rewardPercent)).dividedBy(100));
      return d(earned).gt(0) ? earned : null;
    } catch {
      return null;
    }
  }, [snapshot.loyaltyConfig, docType, editingInvoice, activeLinkedCustomer, previewCalculations.total]);

  const splitSumOMR = useMemo(
    () => addOMR(addOMR(splitCash || '0', splitBank || '0'), splitCredit || '0'),
    [splitCash, splitBank, splitCredit],
  );

  const cashChangeOMR = useMemo(() => {
    if (!cashTendered) return null;
    try {
      const diff = d(cashTendered).minus(d(previewCalculations.total));
      return diff.gte(0) ? toOMR(diff) : null;
    } catch {
      return null;
    }
  }, [cashTendered, previewCalculations.total]);

  const handleOpenShiftClick = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await onOpenShift(registerName.trim() || 'الكاشير الرئيسي - 01', openingCashInput || '0.000');
      setFeedback({ type: 'ok', text: 'تم فتح نقطة البيع بنجاح.' });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'تعذر فتح نقطة البيع' });
    }
  };

  const handleCloseShiftSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!openShift) return;
    try {
      await onCloseShift({
        idempotencyKey: `shclose-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        branchId: activeBranchId,
        shiftId: openShift.id,
        countedCashOMR: countedCashInput || openShift.expectedCashOMR,
        userId,
        timestamp: new Date().toISOString(),
      });
      setShowCloseShiftForm(false);
      setCountedCashInput('');
      setFeedback({ type: 'ok', text: 'تم إغلاق نقطة البيع ومطابقة الصندوق بنجاح.' });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'تعذر إغلاق نقطة البيع' });
    }
  };

  const handleWithdrawSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!openShift || !onShiftCashWithdrawal) return;
    if (!withdrawAmountInput.trim()) {
      setFeedback({ type: 'err', text: 'يرجى إدخال مبلغ السحب النقدي.' });
      return;
    }
    if (!withdrawReasonInput.trim()) {
      setFeedback({ type: 'err', text: 'يرجى كتابة سبب السحب النقدي.' });
      return;
    }
    setWithdrawingCash(true);
    try {
      await onShiftCashWithdrawal(openShift.id, withdrawAmountInput, withdrawReasonInput);
      setWithdrawAmountInput('');
      setWithdrawReasonInput('');
      setShowWithdrawForm(false);
      setFeedback({ type: 'ok', text: 'تم تسجيل عملية السحب النقدي من صندوق الكاش بنجاح.' });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'تعذر تسجيل السحب النقدي' });
    } finally {
      setWithdrawingCash(false);
    }
  };

  const startEditingInvoice = (inv: Invoice) => {
    const invCur = snapshot.currencies.find((c) => c.code === inv.currencyCode) ?? snapshot.currencies[0];
    setEditingInvoice(inv);
    setDocType(inv.docType);
    setCurrencyCode(inv.currencyCode);
    setTaxMode(inv.taxMode);
    setPaymentMethod(inv.paymentMethod);
    if (inv.paymentMethod === 'split' && inv.paymentBreakdown) {
      setSplitCash(inv.paymentBreakdown.cashOMR);
      setSplitBank(inv.paymentBreakdown.bankOMR);
      setSplitCredit(inv.paymentBreakdown.creditOMR);
    } else {
      setSplitCash('0.000');
      setSplitBank('0.000');
      setSplitCredit('0.000');
    }
    setPartyId(inv.partyId ?? '');
    setCustomerNameInput(inv.partyName ?? '');
    setCustomerPhoneInput(resolveInvoiceCustomerPhone(inv, snapshot.parties));
    setOriginalInvoiceId(inv.originalInvoiceId ?? '');
    setShippingFeeInput(inv.shippingFeeOMR && d(inv.shippingFeeOMR).gt(0) ? inv.shippingFeeOMR : '');
    setShippingPaymentMethod(inv.shippingPaymentMethod === 'bank' ? 'bank' : 'cash');
    setShippingTreasuryId(inv.shippingTreasuryId ?? '');
    setInvoiceNotes(inv.notes ?? '');
    setInvoiceCustomTitle(inv.customTitle ?? '');
    setSalesChannel(inv.salesChannel ?? (inv.shiftId ? 'pos' : d(inv.shippingFeeOMR ?? '0').gt(0) ? 'delivery' : 'direct'));
    setLines(
      inv.lines.map((l) => ({
        productId: l.productId,
        color: l.color,
        size: l.size,
        quantity: l.quantity,
        unitPriceForeignOrOMR: invCur.isBase
          ? l.unitPriceOMR
          : convertOMRToForeign(l.unitPriceOMR, invCur.rateToOMR, invCur.decimals),
        taxRuleId: l.taxRuleId,
      })),
    );
    setPosTab('pos');
    setShowCustomersModal(false);
    setReceiptInvoice(null);
    setAutoPrintReceipt(false);
    setFeedback({ type: 'ok', text: `تم تحميل الفاتورة ${inv.invoiceNumber} للتعديل. عدّل المطلوب ثم اضغط حفظ التعديلات.` });
    editorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const cancelEditingInvoice = () => {
    setEditingInvoice(null);
    setInvoiceNotes('');
    setInvoiceCustomTitle('');
    setSalesChannel('');
    setPartyId('');
    setCustomerNameInput('');
    setCustomerPhoneInput('');
    setOriginalInvoiceId('');
    setReturnInvoiceQuery('');
    setSelectedReturnLineIndices([]);
    setReturnLineQuantities({});
    setShippingFeeInput('');
    setShippingPaymentMethod('cash');
    setShippingTreasuryId('');
    setSplitCash('0.000');
    setSplitBank('0.000');
    setSplitCredit('0.000');
    setLines([]);
    setFeedback(null);
  };

  const handleQuickSaveCustomer = async () => {
    setFeedback(null);
    const cleanName = customerNameInput.trim();
    const cleanPhone = formatPhoneClean(customerPhoneInput);
    const normPhone = normalizePhoneForSearch(cleanPhone);
    if (!cleanName || normPhone.length < 6) {
      setFeedback({ type: 'err', text: 'يرجى كتابة اسم العميل ورقم هاتف صحيح لإضافته إلى قائمة العملاء' });
      return;
    }
    const existingByPhone = branchParties.find(
      (p) => p.phone && normalizePhoneForSearch(p.phone) === normPhone,
    );
    if (existingByPhone) {
      setPartyId(existingByPhone.id);
      setCustomerNameInput(existingByPhone.name);
      setCustomerPhoneInput(existingByPhone.phone ?? cleanPhone);
      setFeedback({ type: 'ok', text: `العميل "${existingByPhone.name}" مسجل مسبقاً وتم ربطه بالفاتورة.` });
      return;
    }
    const created = await onSaveCustomer({ name: cleanName, phone: cleanPhone });
    setPartyId(created.id);
    setCustomerNameInput(created.name);
    setCustomerPhoneInput(created.phone ?? cleanPhone);
    setFeedback({ type: 'ok', text: `تمت إضافة العميل "${created.name}" (${created.phone}) إلى قائمة العملاء.` });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (lines.length === 0) {
      setFeedback({ type: 'err', text: 'يرجى إضافة صنف واحد على الأقل' });
      return;
    }

    if (stockValidationError) {
      setFeedback({ type: 'err', text: stockValidationError });
      return;
    }

    let paymentBreakdown: SplitPaymentBreakdown | undefined;
    if (paymentMethod === 'split') {
      const bd: SplitPaymentBreakdown = {
        cashOMR: toOMR(splitCash || '0'),
        bankOMR: toOMR(splitBank || '0'),
        creditOMR: '0.000',
      };
      if (addOMR(bd.cashOMR, bd.bankOMR) !== previewCalculations.total) {
        setFeedback({
          type: 'err',
          text: `مجموع الدفع المتعدد (${splitSumOMR} ⃄) يجب أن يطابق إجمالي الفاتورة (${previewCalculations.total} ⃄)`,
        });
        return;
      }
      paymentBreakdown = bd;
    }

    const isCustomerDoc = docType === 'sale' || docType === 'sale_return';
    const typedCustName = customerNameInput.trim();
    const typedCustPhone = formatPhoneClean(customerPhoneInput);
    const normTypedPhone = normalizePhoneForSearch(typedCustPhone);

    if (paymentMethod === 'credit') {
      setFeedback({ type: 'err', text: 'طريقة السداد غير متاحة. يرجى اختيار نقدي أو بطاقة أو دفع متعدد.' });
      return;
    }

    let normalizedShippingFeeOMR: string | undefined;
    if (docType === 'sale' && shippingFeeInput.trim() !== '') {
      try {
        const parsedShip = d(shippingFeeInput.trim());
        if (parsedShip.lt(0)) {
          setFeedback({ type: 'err', text: 'لا يمكن أن تكون رسوم الشحن سالبة' });
          return;
        }
        if (parsedShip.gt(0)) {
          normalizedShippingFeeOMR = toOMR(parsedShip);
        }
      } catch {
        setFeedback({ type: 'err', text: 'يرجى إدخال مبلغ صحيح لرسوم الشحن بالريال العُماني' });
        return;
      }
    }

    setSubmitting(true);
    try {
      let selectedParty = branchParties.find((p) => p.id === partyId);

      // Auto-register/match customer when cashier types name & phone directly on POS sale screen
      if (isCustomerDoc && typedCustName && normTypedPhone.length >= 6) {
        const phoneMatched = branchParties.find(
          (p) => p.phone && normalizePhoneForSearch(p.phone) === normTypedPhone,
        );
        if (phoneMatched) {
          selectedParty = phoneMatched;
        } else if (!selectedParty) {
          selectedParty = await onSaveCustomer({
            name: typedCustName,
            phone: typedCustPhone,
          });
        }
      }

      const resolvedPartyId = selectedParty?.id;
      const resolvedPartyName = selectedParty?.name ?? (isCustomerDoc && typedCustName ? typedCustName : undefined);
      const resolvedPartyPhone =
        (isCustomerDoc && typedCustPhone ? typedCustPhone : undefined) ?? selectedParty?.phone;

      const branchTreasury = snapshot.treasuries.find(
        (t) => t.branchId === activeBranchId && t.treasuryType === (paymentMethod === 'bank' ? 'bank' : 'cash'),
      );

      const resolvedShippingTreasury =
        normalizedShippingFeeOMR
          ? snapshot.treasuries.find(
              (t) =>
                t.branchId === activeBranchId &&
                t.id === shippingTreasuryId &&
                t.treasuryType === shippingPaymentMethod,
            ) ??
            snapshot.treasuries.find(
              (t) => t.branchId === activeBranchId && t.treasuryType === shippingPaymentMethod,
            )
          : undefined;

      if (editingInvoice) {
        const editKey = `edit-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const updatedSnapshot = await onSubmitOperation('edit_invoice', {
          idempotencyKey: editKey,
          invoiceId: editingInvoice.id,
          branchId: activeBranchId,
          partyId: resolvedPartyId,
          partyName: resolvedPartyName,
          partyPhone: resolvedPartyPhone,
          currencyCode,
          taxMode,
          paymentMethod,
          paymentBreakdown,
          treasuryId: branchTreasury?.id,
          shippingFeeOMR: normalizedShippingFeeOMR,
          shippingPaymentMethod: normalizedShippingFeeOMR ? shippingPaymentMethod : undefined,
          shippingTreasuryId: normalizedShippingFeeOMR ? resolvedShippingTreasury?.id : undefined,
          notes: invoiceNotes.trim() || undefined,
          customTitle: invoiceCustomTitle.trim() || undefined,
          salesChannel:
            salesChannel && permittedSalesChannels.includes(salesChannel)
              ? salesChannel
              : editingInvoice.salesChannel ?? (permittedSalesChannels.length === 1 ? permittedSalesChannels[0] : undefined),
          items: lines,
          userId,
          performedByName: currentEmployeeName || undefined,
          timestamp: new Date().toISOString(),
        });

        const editedInv = updatedSnapshot?.invoices.find((i) => i.id === editingInvoice.id) ?? null;
        const editedNum = editingInvoice.invoiceNumber;
        setEditingInvoice(null);
        setInvoiceNotes('');
        setInvoiceCustomTitle('');
        setSalesChannel('');
        setShippingFeeInput('');
        setShippingPaymentMethod('cash');
        setShippingTreasuryId('');
        setLines([]);
        setPartyId('');
        setCustomerNameInput('');
        setCustomerPhoneInput('');
        setSplitCash('0.000');
        setSplitBank('0.000');
        setSplitCredit('0.000');
        setFeedback({
          type: 'ok',
          text: `تم حفظ تعديلات الفاتورة ${editedNum} وعكس القيود والمخزون السابق وإصدار القيد المعدّل بنجاح.`,
        });
        if (editedInv) {
          setAutoPrintReceipt(false);
          setReceiptInvoice(editedInv);
        }
        return;
      }

      const idempotencyKey = `${docType}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const opType =
        docType === 'sale'
          ? 'create_sale'
          : docType === 'purchase'
          ? 'create_purchase'
          : 'create_return';

      const updatedSnapshot = await onSubmitOperation(opType, {
        idempotencyKey,
        branchId: activeBranchId,
        shiftId: openShift?.id,
        docType,
        originalInvoiceId: originalInvoiceId || undefined,
        partyId: resolvedPartyId,
        partyName: resolvedPartyName,
        partyPhone: resolvedPartyPhone,
        currencyCode,
        taxMode,
        paymentMethod,
        paymentBreakdown,
        treasuryId: branchTreasury?.id,
        appliedRewardId: docType === 'sale' && selectedReward ? selectedReward.id : undefined,
        appliedGiftCardId:
          docType === 'sale' && selectedGiftCard && d(previewCalculations.giftCardDiscount).gt(0)
            ? selectedGiftCard.id
            : undefined,
        giftCardRedeemAmountOMR:
          docType === 'sale' && selectedGiftCard && d(previewCalculations.giftCardDiscount).gt(0)
            ? previewCalculations.giftCardDiscount
            : undefined,
        shippingFeeOMR: docType === 'sale' ? normalizedShippingFeeOMR : undefined,
        shippingPaymentMethod: docType === 'sale' && normalizedShippingFeeOMR ? shippingPaymentMethod : undefined,
        shippingTreasuryId: docType === 'sale' && normalizedShippingFeeOMR ? resolvedShippingTreasury?.id : undefined,
        notes: invoiceNotes.trim() || undefined,
        customTitle: invoiceCustomTitle.trim() || undefined,
        salesChannel:
          docType === 'sale' || docType === 'sale_return'
            ? salesChannel && permittedSalesChannels.includes(salesChannel)
              ? salesChannel
              : permittedSalesChannels.length === 1
              ? permittedSalesChannels[0]
              : permittedSalesChannels.length > 0
              ? openShift && permittedSalesChannels.includes('pos')
                ? 'pos'
                : normalizedShippingFeeOMR && permittedSalesChannels.includes('delivery')
                ? 'delivery'
                : permittedSalesChannels[0]
              : undefined
            : undefined,
        items: lines,
        userId,
        performedByName: currentEmployeeName || undefined,
        timestamp: new Date().toISOString(),
      });

      const createdInvoice = updatedSnapshot?.invoices.find((i) => i.idempotencyKey === idempotencyKey) ?? null;
      const earnedNote =
        createdInvoice?.earnedRewardOMR && d(createdInvoice.earnedRewardOMR).gt(0)
          ? ` · وحصل العميل على مكافأة ولاء بقيمة ${createdInvoice.earnedRewardOMR} \u20C4 للاستخدام لمرة واحدة.`
          : '';
      const redeemedNote =
        createdInvoice?.rewardDiscountOMR && d(createdInvoice.rewardDiscountOMR).gt(0)
          ? ` · تم خصم مكافأة لمرة واحدة (${createdInvoice.rewardDiscountOMR} \u20C4).`
          : '';
      const giftCardNote =
        createdInvoice?.giftCardDiscountOMR && d(createdInvoice.giftCardDiscountOMR).gt(0)
          ? ` · تم خصم بطاقة إهداء ${createdInvoice.appliedGiftCardCode ?? ''} (${createdInvoice.giftCardDiscountOMR} \u20C4).`
          : '';
      const shippingNote =
        createdInvoice?.shippingFeeOMR && d(createdInvoice.shippingFeeOMR).gt(0)
          ? ` · تم تسجيل رسوم شحن على الشركة (${createdInvoice.shippingFeeOMR} \u20C4) ضمن مدفوعات الشركة.`
          : '';

      setFeedback({
        type: 'ok',
        text: isOnline
          ? `تم حفظ المستند وإنشاء القيد المحاسبي وتحديث طبقات FIFO ومزامنتها${redeemedNote}${giftCardNote}${earnedNote}${shippingNote}`
          : `تم تسجيل العملية محلياً في IndexedDB وإضافتها لطابور المزامنة (بانتظار تأكيد الخادم)${redeemedNote}${giftCardNote}${earnedNote}${shippingNote}`,
      });
      setOriginalInvoiceId('');
      setReturnInvoiceQuery('');
      setSelectedReturnLineIndices([]);
      setReturnLineQuantities({});
      setCashTendered('');
      setInvoiceNotes('');
      setInvoiceCustomTitle('');
      setSalesChannel('');
      setSelectedRewardId('');
      setSelectedGiftCardId('');
      setGiftCardRedeemInput('');
      setGiftCardLookupInput('');
      setGiftCardLookupError('');
      setShippingFeeInput('');
      setShippingPaymentMethod('cash');
      setShippingTreasuryId('');

      if (docType === 'sale') {
        setLines([]);
        setPartyId('');
        setCustomerNameInput('');
        setCustomerPhoneInput('');
        setSplitCash('0.000');
        setSplitBank('0.000');
        setSplitCredit('0.000');
        if (autoPrintOnSale && createdInvoice) {
          setAutoPrintReceipt(true);
          setReceiptInvoice(createdInvoice);
        }
      }
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'تعذر تنفيذ العملية' });
    } finally {
      setSubmitting(false);
    }
  };

  const docTypeLabels: Record<DocType, string> = {
    sale: 'فاتورة بيع',
    purchase: 'فاتورة شراء',
    sale_return: 'مرتجع مبيعات',
    purchase_return: 'مرتجع مشتريات',
  };

  return (
    <div className="space-y-5">
      {/* Focused Sub-Navigation: POS Checkout vs Invoice History */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
          {[
            { id: 'pos' as const, label: editingInvoice ? `تعديل ${editingInvoice.invoiceNumber}` : 'شاشة البيع' },
            { id: 'invoices' as const, label: `الفواتير (${branchInvoices.length})` },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setPosTab(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                posTab === tab.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {snapshot.salesCommissionConfig?.enabled && (
            <button
              type="button"
              onClick={() => setShowMyRewardsModal(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-900 hover:bg-emerald-100 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Award className="w-3.5 h-3.5 text-emerald-700" />
              مكافآتي: <span className="font-mono-num">{myCurrentReward.monthly.rewardOMR} <OmrSymbol /></span>
            </button>
          )}
          <button
            type="button"
            onClick={() => openCustomersDirectoryModal()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Users className="w-3.5 h-3.5 text-slate-600" />
            العملاء ({branchCustomers.length})
          </button>
          {canEditInvoice && (
            <button
              type="button"
              onClick={() => setShowBrandingModal(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {companyProfile.logoDataUrl && isSafeImageSrc(companyProfile.logoDataUrl) ? (
                <img
                  src={companyProfile.logoDataUrl}
                  alt={companyProfile.companyName}
                  className="w-4 h-4 rounded object-contain"
                />
              ) : (
                <Building2 className="w-3.5 h-3.5 text-slate-600" />
              )}
              شعار وإعدادات الفاتورة
            </button>
          )}
        </div>
      </div>

      {posTab === 'pos' && (
      <div className="space-y-6">
      {/* Register Shift Strip (Rewaa Cashier Shift Control) */}
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        {openShift ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <span className="inline-flex items-center gap-1.5 font-bold text-emerald-700">
                  <Clock className="w-4 h-4" />
                  نقطة بيع مفتوحة: {openShift.registerName}
                </span>
                <span aria-hidden="true">·</span>
                <span className="text-slate-600">
                  الرصيد الافتتاحي: <strong className="font-mono-num text-slate-900">{openShift.openingCashOMR} <OmrSymbol /></strong>
                </span>
                <span aria-hidden="true">·</span>
                <span className="text-slate-600">
                  المبيعات (<span className="font-mono-num">{openShift.salesCount}</span>):{' '}
                  <strong className="font-mono-num text-slate-900">{openShift.totalSalesOMR} <OmrSymbol /></strong>
                </span>
                {d(openShift.totalWithdrawnOMR || '0').gt(0) && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-amber-800">
                      المسحوبات:{' '}
                      <strong className="font-mono-num">{toOMR(openShift.totalWithdrawnOMR || '0')} <OmrSymbol /></strong>
                    </span>
                  </>
                )}
                <span aria-hidden="true">·</span>
                <span className="text-slate-600">
                  المتوقع بالصندوق:{' '}
                  <strong className="font-mono-num text-emerald-700">{openShift.expectedCashOMR} <OmrSymbol /></strong>
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {onShiftCashWithdrawal && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowCloseShiftForm(false);
                      setShowWithdrawForm((v) => !v);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer"
                  >
                    <Banknote className="w-3.5 h-3.5" />
                    سحب نقدي
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowShiftReportModal(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer"
                >
                  <FileBarChart2 className="w-3.5 h-3.5" />
                  تقرير نقاط البيع
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowWithdrawForm(false);
                    setCountedCashInput(openShift.expectedCashOMR);
                    setShowCloseShiftForm((v) => !v);
                  }}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                >
                  إغلاق نقطة البيع
                </button>
              </div>
            </div>

            {showWithdrawForm && onShiftCashWithdrawal && (
              <form
                onSubmit={handleWithdrawSubmit}
                className="border-t border-amber-100 bg-amber-50/40 rounded-lg p-3 flex flex-wrap items-end gap-3 text-xs"
              >
                <div>
                  <label className="block text-amber-900 font-medium mb-1">
                    المبلغ المسحوب (<OmrSymbol />)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    required
                    placeholder="0.000"
                    value={withdrawAmountInput}
                    onChange={(e) => setWithdrawAmountInput(e.target.value)}
                    className="w-36 rounded-lg border border-amber-300 bg-white px-3 py-1.5 font-mono-num text-slate-900"
                  />
                </div>
                <div className="flex-1 min-w-0 w-full sm:w-auto sm:min-w-[200px]">
                  <label className="block text-amber-900 font-medium mb-1">
                    سبب السحب (إلزامي)
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={300}
                    placeholder="مثال: مصروفات نثرية / إيداع بنكي / عهدة..."
                    value={withdrawReasonInput}
                    onChange={(e) => setWithdrawReasonInput(e.target.value)}
                    className="w-full rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-slate-900"
                  />
                </div>
                <div className="text-[11px] text-amber-900 pb-1.5">
                  الموظف: <strong>{currentEmployeeName}</strong>
                </div>
                <button
                  type="submit"
                  disabled={withdrawingCash}
                  className="rounded-lg bg-amber-700 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-800 disabled:opacity-50 cursor-pointer"
                >
                  {withdrawingCash ? 'جاري التسجيل...' : 'تأكيد السحب'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowWithdrawForm(false)}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-600 cursor-pointer"
                >
                  إلغاء
                </button>
              </form>
            )}

            {(openShift.cashWithdrawals?.length ?? 0) > 0 && (
              <div className="border-t border-slate-100 pt-2.5 text-[11px] text-slate-600 space-y-1">
                <div className="font-semibold text-slate-700">مسحوبات هذه الوردية:</div>
                <div className="flex flex-wrap gap-2">
                  {openShift.cashWithdrawals!.map((w) => (
                    <span
                      key={w.id}
                      className="inline-flex items-center gap-1.5 rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-amber-900"
                    >
                      <strong className="font-mono-num">{toOMR(w.amountOMR)} <OmrSymbol /></strong>
                      <span>— {w.reason}</span>
                      <span className="text-amber-700/90">({w.withdrawnByName})</span>
                    </span>
                  ))}
                </div>
              </div>
            )}

            {showCloseShiftForm && (
              <form
                onSubmit={handleCloseShiftSubmit}
                className="border-t border-slate-100 pt-3 flex flex-wrap items-end gap-3 text-xs"
              >
                <div>
                  <label className="block text-slate-600 mb-1">النقد الفعلي المعدود بالدرج (<OmrSymbol />)</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    required
                    value={countedCashInput}
                    onChange={(e) => setCountedCashInput(e.target.value)}
                    className="w-44 rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono-num text-slate-900"
                  />
                </div>
                <div className="text-slate-600 pb-1.5">
                  الفرق المتوقع:{' '}
                  <strong className="font-mono-num text-slate-900">
                    {toOMR(d(countedCashInput || '0').minus(d(openShift.expectedCashOMR)))} <OmrSymbol />
                  </strong>
                </div>
                <button
                  type="submit"
                  className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
                >
                  تأكيد الإغلاق
                </button>
                <button
                  type="button"
                  onClick={() => setShowCloseShiftForm(false)}
                  className="rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-600 cursor-pointer"
                >
                  إلغاء
                </button>
              </form>
            )}
          </div>
        ) : (
          <form onSubmit={handleOpenShiftClick} className="flex flex-wrap items-end justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <div className="font-bold text-slate-900 mb-1">فتح نقطة بيع جديدة</div>
                <input
                  type="text"
                  value={registerName}
                  onChange={(e) => setRegisterName(e.target.value)}
                  className="w-48 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900"
                  placeholder="اسم نقطة البيع"
                />
              </div>
              <div>
                <label className="block text-slate-600 mb-1">الرصيد الافتتاحي (<OmrSymbol />)</label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={openingCashInput}
                  onChange={(e) => setOpeningCashInput(e.target.value)}
                  className="w-full sm:w-36 rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono-num text-slate-900"
                />
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              <button
                type="button"
                onClick={() => setShowShiftReportModal(true)}
                className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer"
              >
                <FileBarChart2 className="w-3.5 h-3.5" />
                تقرير نقاط البيع
              </button>
              <button
                type="submit"
                className="flex-1 sm:flex-initial rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer"
              >
                فتح نقطة البيع
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Barcode Search & Quick Product Grid */}
      <div className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
          <div className="relative flex-1 min-w-0 w-full sm:min-w-[240px]">
            <Barcode className="w-4 h-4 text-slate-400 absolute right-3 top-2.5" />
            <input
              type="text"
              value={scannerQuery}
              onChange={(e) => setScannerQuery(e.target.value)}
              onKeyDown={handleScannerKeyDown}
              placeholder="امسح الباركود أو اكتب رمز الصنف (SKU) أو الاسم واضغط Enter للإضافة الفورية..."
              className="w-full rounded-lg border border-slate-200 bg-slate-50 pr-9 pl-3 py-2 text-xs text-slate-900 focus:bg-white focus:outline-none focus:border-slate-400"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleHoldCart}
              disabled={lines.length === 0 || Boolean(editingInvoice)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
            >
              <PauseCircle className="w-3.5 h-3.5" />
              تعليق السلة
            </button>
            {heldCarts.map((hc) => (
              <button
                key={hc.id}
                type="button"
                onClick={() => handleResumeCart(hc.id)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900 hover:bg-amber-100 cursor-pointer"
              >
                <PlayCircle className="w-3.5 h-3.5" />
                استرجاع ({hc.savedAt})
              </button>
            ))}
          </div>
        </div>

        {docType === 'sale' && canSellOutOfStock && (
          <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-[11px] font-medium text-amber-900">
            مفعّل لهذا الموظف صلاحية «البيع بدون توفر مخزون» بتفويض من مدير النظام — سيتم تسجيل أي عجز مخزون كملاحظة مراجعة تلقائياً.
          </div>
        )}

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
          {snapshot.products.map((prod) => {
            const st = getBranchProductStock(effectiveInventoryLayers, activeBranchId, prod.id);
            const isOutOfStock = d(st.totalQty).lte(0);
            const blockedSale = docType === 'sale' && isOutOfStock && !canSellOutOfStock;
            const lowStock = prod.minStockAlert ? d(st.totalQty).lte(d(prod.minStockAlert)) : false;
            const thumb = prod.images?.[0];
            return (
              <button
                key={prod.id}
                type="button"
                disabled={blockedSale}
                title={blockedSale ? 'نفد المخزون — لا يمكن البيع بدون صلاحية «البيع بدون توفر مخزون»' : undefined}
                onClick={() => addProductToCart(prod.id)}
                className={`text-right rounded-lg border p-2.5 transition-colors space-y-1.5 ${
                  blockedSale
                    ? 'border-slate-200 bg-slate-100/80 opacity-60 cursor-not-allowed'
                    : 'border-slate-200 bg-slate-50/70 hover:bg-white hover:border-slate-300 cursor-pointer'
                }`}
              >
                <div className="flex items-start gap-2">
                  {thumb ? (
                    <img
                      src={thumb}
                      alt={prod.name}
                      className="w-10 h-10 rounded-md object-cover border border-slate-200 shrink-0 bg-white"
                    />
                  ) : (
                    <div className="w-10 h-10 rounded-md border border-dashed border-slate-300 bg-white flex items-center justify-center text-slate-300 shrink-0">
                      <ImageIcon className="w-4 h-4" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold text-slate-900 line-clamp-1">{prod.name}</div>
                    <div className="text-[10px] font-mono-num text-slate-500">
                      {prod.sku} {prod.category ? `· ${prod.category}` : ''}
                    </div>
                  </div>
                </div>
                {(prod.colors?.length || prod.sizes?.length) && (
                  <div className="text-[10px] text-slate-500 line-clamp-1">
                    {prod.colors?.length ? `ألوان: ${prod.colors.slice(0, 3).join('، ')}` : ''}
                    {prod.colors?.length && prod.sizes?.length ? ' · ' : ''}
                    {prod.sizes?.length ? `مقاسات: ${prod.sizes[0]}–${prod.sizes[prod.sizes.length - 1]}` : ''}
                  </div>
                )}
                <div className="flex items-center justify-between pt-0.5">
                  <span className="text-xs font-bold font-mono-num text-emerald-700">
                    {prod.sellPriceOMR} <OmrSymbol />
                    <span className="ms-1 text-[9px] font-sans font-normal text-slate-500">
                      ({prod.sellPriceIncludesTax ? 'شامل الضريبة' : 'غير شامل'})
                    </span>
                  </span>
                  {blockedSale ? (
                    <span className="text-[11px] text-red-700 font-semibold">غير متوفر</span>
                  ) : docType === 'sale' && isOutOfStock && canSellOutOfStock ? (
                    <span className="text-[10px] text-amber-700 font-semibold">نفد (مسموح)</span>
                  ) : (
                    <span className={`text-[11px] font-mono-num ${lowStock ? 'text-red-700 font-semibold' : 'text-slate-600'}`}>
                      متاح: {st.totalQty}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form
          ref={editorRef}
          onSubmit={handleSubmit}
          className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-5 space-y-4"
        >
          {editingInvoice && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="text-amber-900">
                <strong>وضع تعديل الفاتورة: {editingInvoice.invoiceNumber}</strong> — سيتم عكس الأثر المالي والمخزوني السابق واعتماد القيم الجديدة
              </div>
              <button
                type="button"
                onClick={cancelEditingInvoice}
                className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-white px-2.5 py-1 text-xs font-medium text-amber-900 hover:bg-amber-100 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                إلغاء التعديل
              </button>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                {editingInvoice ? `تعديل الفاتورة ${editingInvoice.invoiceNumber}` : 'إصدار مستند تشغيلي (المبيعات / المرتجع)'}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                حساب دقيق بالريال العُماني (3 خانات عشرية) · خصم/استلام FIFO فوري · قيد مزدوج آلي
              </p>
            </div>
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(['sale', 'sale_return'] as DocType[]).map((dt) => (
                <button
                  key={dt}
                  type="button"
                  disabled={Boolean(editingInvoice)}
                  onClick={() => {
                    setDocType(dt);
                    setFeedback(null);
                    if (dt !== 'sale_return') {
                      setOriginalInvoiceId('');
                      setReturnInvoiceQuery('');
                      setSelectedReturnLineIndices([]);
                      setReturnLineQuantities({});
                    }
                  }}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
                    docType === dt ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {dt === 'sale' ? 'المبيعات' : 'المرتجع'}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                العملة {!activeBranchCurrency.isBaseOMR && `(افتراضي: ${activeBranchCurrency.currencyCode})`}
              </label>
              <select
                value={currencyCode}
                onChange={(e) => setCurrencyCode(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
              >
                {snapshot.currencies.map((c) => (
                  <option key={c.id} value={c.code}>
                    {c.code} — {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">معالجة الضريبة</label>
              <select
                value={taxMode}
                onChange={(e) => setTaxMode(e.target.value as TaxMode)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
              >
                <option value="exclusive">غير شاملة للضريبة (+ VAT)</option>
                <option value="inclusive">شاملة للضريبة (Inclusive)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">طريقة السداد</label>
              <select
                value={paymentMethod}
                onChange={(e) => {
                  const pm = e.target.value as PaymentMethod;
                  setPaymentMethod(pm);
                  if (pm === 'split') {
                    setSplitCash(previewCalculations.total);
                    setSplitBank('0.000');
                    setSplitCredit('0.000');
                  }
                }}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
              >
                <option value="cash">نقدي (الصندوق)</option>
                <option value="bank">تحويل بنكي / بطاقة</option>
                <option value="split">دفع متعدد (نقد + بطاقة)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                {docType === 'sale' || docType === 'sale_return' ? 'عميل مسجل' : 'المورد'}
              </label>
              <select
                value={partyId}
                onChange={(e) => {
                  const val = e.target.value;
                  setPartyId(val);
                  const found = branchParties.find((p) => p.id === val);
                  if (found) {
                    setCustomerNameInput(found.name);
                    setCustomerPhoneInput(found.phone ?? '');
                  } else {
                    setCustomerNameInput('');
                    setCustomerPhoneInput('');
                  }
                }}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
              >
                <option value="">{docType === 'sale' || docType === 'sale_return' ? 'عميل عابر / إدخال مباشر' : 'نقدي / عام'}</option>
                {branchParties.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}{p.phone ? ` (${p.phone})` : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {(docType === 'sale' || docType === 'sale_return') && (
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-800">
                  بيانات العميل (تظهر على الفاتورة المطبوعة ويمكن البحث بها لاحقاً)
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => openCustomersDirectoryModal(activeLinkedCustomer?.id, '')}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-800 hover:bg-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Users className="w-3.5 h-3.5 text-slate-600" />
                    تصفح قائمة العملاء ({branchCustomers.length})
                  </button>
                  {!partyId && !exactPhoneMatch && customerNameInput.trim() && normalizePhoneForSearch(customerPhoneInput).length >= 6 && (
                    <button
                      type="button"
                      onClick={() => void handleQuickSaveCustomer()}
                      className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <UserPlus className="w-3 h-3" />
                      حفظ في قائمة العملاء الآن
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] text-slate-600 mb-1">اسم العميل</label>
                  <input
                    type="text"
                    value={customerNameInput}
                    onChange={(e) => {
                      setCustomerNameInput(e.target.value);
                      if (partyId) setPartyId('');
                    }}
                    placeholder="اكتب اسم العميل..."
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600 mb-1">رقم هاتف العميل (يُظهر العملاء المشابهين تلقائياً)</label>
                  <div className="relative">
                    <Phone className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-2" />
                    <input
                      type="tel"
                      dir="ltr"
                      value={customerPhoneInput}
                      onChange={(e) => {
                        const val = e.target.value;
                        setCustomerPhoneInput(val);
                        const matches = findSimilarCustomersByPhone(branchCustomers, val);
                        const exact = matches.find((m) => m.exact)?.customer;
                        if (exact) {
                          setPartyId(exact.id);
                          if (!customerNameInput.trim() || Boolean(partyId)) {
                            setCustomerNameInput(exact.name);
                          }
                        } else if (partyId) {
                          setPartyId('');
                        }
                      }}
                      placeholder="91234567"
                      className="w-full rounded-lg border border-slate-200 bg-white pr-8 pl-3 py-1.5 text-xs font-mono-num text-slate-900"
                    />
                  </div>
                </div>
              </div>

              {/* Linked / Exact-Matched Registered Customer Summary */}
              {activeLinkedCustomer && (() => {
                const hist = customerHistoryMap.get(activeLinkedCustomer.id);
                const summary = hist?.summary;
                const typedDiffers =
                  customerNameInput.trim() &&
                  customerNameInput.trim() !== activeLinkedCustomer.name;

                return (
                  <div className="rounded-md border border-emerald-200 bg-emerald-50/70 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-emerald-950">
                      <span className="font-bold">عميل مسجل: {activeLinkedCustomer.name}</span>
                      {activeLinkedCustomer.phone && (
                        <>
                          <span aria-hidden="true" className="text-emerald-400">·</span>
                          <span className="font-mono-num text-emerald-800" dir="ltr">
                            {activeLinkedCustomer.phone}
                          </span>
                        </>
                      )}
                      {summary && (
                        <>
                          <span aria-hidden="true" className="text-emerald-400">·</span>
                          <span className="text-emerald-800">
                            المبيعات السابقة: <strong className="font-mono-num">{summary.salesCount}</strong> فاتورة (<strong className="font-mono-num">{summary.totalSalesOMR} <OmrSymbol /></strong>)
                          </span>
                          {summary.lastPurchaseDate && (
                            <>
                              <span aria-hidden="true" className="text-emerald-400">·</span>
                              <span className="text-emerald-800">
                                آخر شراء: <span className="font-mono-num">{summary.lastPurchaseDate.slice(0, 10)}</span>
                              </span>
                            </>
                          )}
                        </>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {typedDiffers && (
                        <button
                          type="button"
                          onClick={() => applyCustomerToSale(activeLinkedCustomer)}
                          className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-white px-2 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <Check className="w-3 h-3" />
                          اعتماد الاسم المسجل
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => openCustomersDirectoryModal(activeLinkedCustomer.id, '')}
                        className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Receipt className="w-3 h-3" />
                        فواتير العميل السابقة ({summary?.totalInvoices ?? 0})
                      </button>
                    </div>
                  </div>
                );
              })()}

              {/* Partial / Similar Phone Matches While Typing */}
              {phoneSimilarMatches.length > 0 && (!activeLinkedCustomer || phoneSimilarMatches.length > 1) && (
                <div className="rounded-md border border-amber-200 bg-white divide-y divide-slate-100 overflow-hidden">
                  <div className="px-3 py-1.5 bg-amber-50/70 flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold text-amber-950">
                    <span>
                      تشابه في رقم الهاتف — عملاء مسجلون ({phoneSimilarMatches.length})
                    </span>
                    {phoneSimilarMatches.length > 5 && (
                      <button
                        type="button"
                        onClick={() => openCustomersDirectoryModal(phoneSimilarMatches[0]?.customer.id, customerPhoneInput)}
                        className="text-amber-800 hover:underline font-medium cursor-pointer"
                      >
                        عرض جميع المطابقين ({phoneSimilarMatches.length})
                      </button>
                    )}
                  </div>
                  {phoneSimilarMatches.slice(0, 5).map(({ customer, exact }) => {
                    const hist = customerHistoryMap.get(customer.id);
                    const summary = hist?.summary;
                    const isSelected = activeLinkedCustomer?.id === customer.id;
                    return (
                      <div
                        key={customer.id}
                        className={`px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs ${
                          isSelected ? 'bg-emerald-50/50' : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 min-w-0">
                          <span className="font-semibold text-slate-900">{customer.name}</span>
                          <span className="font-mono-num text-slate-600" dir="ltr">
                            {customer.phone}
                          </span>
                          {exact && (
                            <span className="text-[11px] font-semibold text-emerald-700">تطابق تام</span>
                          )}
                          {summary && (
                            <span className="text-[11px] text-slate-500">
                              · <span className="font-mono-num">{summary.salesCount}</span> مبيعات (<span className="font-mono-num">{summary.totalSalesOMR} <OmrSymbol /></span>)
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => openCustomersDirectoryModal(customer.id, '')}
                            className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                          >
                            <Receipt className="w-3 h-3" />
                            الفواتير ({summary?.totalInvoices ?? 0})
                          </button>
                          <button
                            type="button"
                            onClick={() => applyCustomerToSale(customer)}
                            className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                              isSelected
                                ? 'bg-emerald-700 text-white'
                                : 'bg-slate-900 text-white hover:bg-slate-800'
                            }`}
                          >
                            <Check className="w-3 h-3" />
                            {isSelected ? 'محدد' : 'اختيار'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {docType === 'sale' && !editingInvoice && activeLinkedCustomer && availableCustomerRewards.length > 0 && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 font-bold text-emerald-900">
                  <Gift className="w-4 h-4 text-emerald-700" />
                  مكافآت متاحة للعميل «{activeLinkedCustomer.name}» (استخدام لمرة واحدة)
                </span>
                {selectedReward && (
                  <button
                    type="button"
                    onClick={() => setSelectedRewardId('')}
                    className="text-[11px] font-medium text-emerald-800 underline cursor-pointer"
                  >
                    إلغاء الخصم
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {availableCustomerRewards.map((r) => {
                  const isActive = selectedReward?.id === r.id;
                  return (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => setSelectedRewardId(isActive ? '' : r.id)}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                        isActive
                          ? 'border-emerald-700 bg-emerald-700 text-white'
                          : 'border-emerald-300 bg-white text-emerald-900 hover:bg-emerald-100/70'
                      }`}
                    >
                      <Gift className="w-3.5 h-3.5" />
                      <span className="font-mono-num">{r.amountOMR} <OmrSymbol /></span>
                      <span className={`text-[10px] ${isActive ? 'text-emerald-100' : 'text-slate-500'}`}>
                        (من {r.sourceInvoiceNumber})
                      </span>
                    </button>
                  );
                })}
              </div>
              {selectedReward && d(selectedReward.amountOMR).gt(d(previewCalculations.grossTotal)) && (
                <p className="text-[11px] text-amber-800 font-medium">
                  ملاحظة: قيمة المكافأة ({selectedReward.amountOMR} <OmrSymbol />) أكبر من إجمالي الفاتورة الحالية، وسيتم اعتبارها مستخدمة بالكامل لمرة واحدة عند اعتماد البيع.
                </p>
              )}
            </div>
          )}

          {docType === 'sale' && !editingInvoice && canRedeemGiftCards && (
            <div className="rounded-lg border border-amber-200 bg-amber-50/50 p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 font-bold text-slate-900">
                  <CreditCard className="w-4 h-4 text-amber-700" />
                  بطاقة إهداء (خصم من الرصيد)
                </span>
                {selectedGiftCard && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedGiftCardId('');
                      setGiftCardRedeemInput('');
                      setGiftCardLookupError('');
                    }}
                    className="text-[11px] font-semibold text-rose-700 underline cursor-pointer"
                  >
                    إلغاء البطاقة
                  </button>
                )}
              </div>

              <div className="flex gap-2">
                <input
                  type="text"
                  value={giftCardLookupInput}
                  onChange={(e) => setGiftCardLookupInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleGiftCardLookup();
                    }
                  }}
                  placeholder="امسح QR أو أدخل كود بطاقة الإهداء أو رقم الهاتف..."
                  className="flex-1 rounded-lg border border-amber-200 bg-white px-3 py-1.5 text-xs text-slate-900 outline-none focus:border-amber-500"
                />
                <button
                  type="button"
                  onClick={handleGiftCardLookup}
                  className="rounded-lg bg-amber-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-amber-800 cursor-pointer shrink-0"
                >
                  تطبيق
                </button>
              </div>

              {giftCardLookupError && (
                <p className="text-[11px] font-semibold text-rose-700">{giftCardLookupError}</p>
              )}

              {linkedCustomerGiftCards.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {linkedCustomerGiftCards.map((gc) => {
                    const isActive = selectedGiftCard?.id === gc.id;
                    return (
                      <button
                        key={gc.id}
                        type="button"
                        onClick={() => {
                          if (isActive) {
                            setSelectedGiftCardId('');
                            setGiftCardRedeemInput('');
                          } else {
                            setSelectedGiftCardId(gc.id);
                            setGiftCardRedeemInput(toOMR(gc.balanceOMR));
                            setGiftCardLookupError('');
                          }
                        }}
                        className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-bold transition-colors cursor-pointer ${
                          isActive
                            ? 'border-emerald-800 bg-emerald-800 text-white'
                            : 'border-amber-300 bg-white text-slate-800 hover:bg-amber-100/60'
                        }`}
                      >
                        <CreditCard className="w-3 h-3" />
                        <span className="font-mono" dir="ltr">{gc.code}</span>
                        <span className="font-mono-num">
                          ({toOMR(gc.balanceOMR)} <OmrSymbol />)
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {selectedGiftCard && (
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end rounded-lg border border-emerald-200 bg-white p-2.5">
                  <div className="sm:col-span-6 text-[11px] space-y-0.5">
                    <div className="font-bold text-slate-900">
                      <span className="font-mono" dir="ltr">{selectedGiftCard.code}</span> — {selectedGiftCard.customerName}
                    </div>
                    <div className="text-slate-600">
                      المتاح: <strong className="font-mono-num text-emerald-800">{toOMR(selectedGiftCard.balanceOMR)} <OmrSymbol /></strong>
                      {' · '}تنتهي: <span className="font-mono-num" dir="ltr">{selectedGiftCard.expiresAt.slice(0, 10)}</span>
                    </div>
                  </div>
                  <div className="sm:col-span-4">
                    <label className="block text-[10px] font-semibold text-slate-600 mb-0.5">
                      مبلغ الخصم (<OmrSymbol />)
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      dir="ltr"
                      value={giftCardRedeemInput}
                      onChange={(e) => setGiftCardRedeemInput(e.target.value)}
                      placeholder={toOMR(selectedGiftCard.balanceOMR)}
                      className="w-full rounded border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-mono-num font-bold text-slate-900"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <button
                      type="button"
                      onClick={() => {
                        const rem = subOMR(previewCalculations.grossTotal, previewCalculations.rewardDiscount);
                        const cap = d(selectedGiftCard.balanceOMR).gt(d(rem))
                          ? rem
                          : toOMR(selectedGiftCard.balanceOMR);
                        setGiftCardRedeemInput(d(cap).gt(0) ? cap : '0.000');
                      }}
                      className="w-full rounded border border-emerald-300 bg-emerald-50 px-2 py-1 text-[10px] font-bold text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                    >
                      الأقصى
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {paymentMethod === 'split' && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-800">توزيع الدفع المتعدد (<OmrSymbol />)</span>
                <button
                  type="button"
                  onClick={() => {
                    const rem = toOMR(d(previewCalculations.total).minus(d(splitCash || '0')));
                    setSplitBank(d(rem).gte(0) ? rem : '0.000');
                    setSplitCredit('0.000');
                  }}
                  className="text-[11px] font-medium text-emerald-700 hover:underline cursor-pointer"
                >
                  إكمال المتبقي بالبطاقة تلقائياً
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">نقدي</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={splitCash}
                    onChange={(e) => setSplitCash(e.target.value)}
                    className="w-full rounded border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">بطاقة / بنك</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={splitBank}
                    onChange={(e) => setSplitBank(e.target.value)}
                    className="w-full rounded border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-mono-num"
                  />
                </div>
              </div>
              <div className="text-[11px] font-mono-num text-slate-600">
                المجموع المدخل: <strong>{splitSumOMR} <OmrSymbol /></strong> من أصل <strong>{previewCalculations.total} <OmrSymbol /></strong>
              </div>
            </div>
          )}

          {(docType === 'sale_return' || docType === 'purchase_return') && (
            <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-3 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="block text-xs font-semibold text-amber-900">
                  ربط بفاتورة أصلية (لاستعادة تكلفة FIFO واحتساب المرتجع على الموظف البائع الأول)
                </label>
                {returnInvoiceQuery.trim() && (
                  <span className="text-[11px] font-medium text-amber-800 font-mono-num">
                    المطابق: {returnCandidateInvoices.length}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap gap-2">
                <div className="relative flex-1 min-w-0 w-full sm:w-auto sm:min-w-[210px]">
                  <Search className="w-3.5 h-3.5 text-amber-700/70 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={returnInvoiceQuery}
                    onChange={(e) => setReturnInvoiceQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleFindReturnInvoiceByQuery();
                      }
                    }}
                    placeholder="اكتب رقم الفاتورة (مثل: INV-1001) أو اسم العميل..."
                    className="w-full rounded-lg border border-amber-200 bg-white pr-8 pl-8 py-2 text-xs text-slate-900 placeholder:text-slate-400"
                  />
                  {returnInvoiceQuery && (
                    <button
                      type="button"
                      onClick={() => setReturnInvoiceQuery('')}
                      className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                      aria-label="مسح البحث"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={handleFindReturnInvoiceByQuery}
                  disabled={!returnInvoiceQuery.trim()}
                  className="rounded-lg bg-amber-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-amber-800 disabled:opacity-40 cursor-pointer whitespace-nowrap"
                >
                  بحث واختيار
                </button>
              </div>

              <select
                value={originalInvoiceId}
                onChange={(e) => handleSelectOriginalInvoice(e.target.value)}
                className="w-full rounded-lg border border-amber-200 bg-white px-3 py-2 text-xs text-slate-900"
              >
                <option value="">
                  {returnInvoiceQuery.trim()
                    ? returnCandidateInvoices.length > 0
                      ? `اختر من الفواتير المطابقة (${returnCandidateInvoices.length})`
                      : 'لا توجد فواتير مطابقة لرقم البحث'
                    : 'اختر الفاتورة الأصلية (اختياري)'}
                </option>
                {returnCandidateInvoices.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.invoiceNumber} — {i.totalOMR} ⃄ ({i.createdAt.slice(0, 10)})
                    {i.partyName ? ` · ${i.partyName}` : ''}
                  </option>
                ))}
              </select>

              {selectedOriginalInvoice && selectedOriginalInvoice.lines.length > 0 && (
                <div className="rounded-lg border border-amber-200 bg-white p-3 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
                    <div className="text-xs font-bold text-slate-800">
                      منتجات الفاتورة <span className="font-mono-num" dir="ltr">{selectedOriginalInvoice.invoiceNumber}</span>{' '}
                      <span className="font-normal text-slate-500">
                        (المحدد: {selectedReturnLineIndices.length} من {selectedOriginalInvoice.lines.length})
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={handleSelectAllReturnLines}
                        className="rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                      >
                        تحديد كل المنتجات
                      </button>
                      <button
                        type="button"
                        onClick={handleClearAllReturnLines}
                        className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50 cursor-pointer"
                      >
                        إلغاء تحديد الكل
                      </button>
                    </div>
                  </div>

                  <div className="divide-y divide-slate-100 max-h-60 overflow-y-auto">
                    {selectedOriginalInvoice.lines.map((origLine, lineIdx) => {
                      const checked = selectedReturnLineIndices.includes(lineIdx);
                      const prod = snapshot.products.find((p) => p.id === origLine.productId);
                      const variantText = [origLine.color, origLine.size].filter(Boolean).join(' / ');
                      return (
                        <div
                          key={`${origLine.productId}-${lineIdx}`}
                          className={`py-2 flex flex-wrap items-center justify-between gap-2 text-xs ${
                            checked ? 'text-slate-900' : 'text-slate-400'
                          }`}
                        >
                          <label className="flex items-center gap-2.5 flex-1 min-w-0 w-full sm:w-auto sm:min-w-[200px] cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => handleToggleReturnLine(lineIdx)}
                              className="rounded border-slate-300 text-emerald-700"
                            />
                            <div className="min-w-0">
                              <div className={`font-semibold truncate ${checked ? 'text-slate-900' : 'text-slate-500'}`}>
                                {prod ? `${prod.name}` : origLine.productId}
                                {variantText ? (
                                  <span className="font-normal text-slate-500"> ({variantText})</span>
                                ) : null}
                              </div>
                              <div className="text-[11px] text-slate-500 font-mono-num">
                                الكمية الأصلية: <span dir="ltr">{origLine.quantity}</span> ·{' '}
                                <span dir="ltr">{origLine.unitPriceOMR}</span> <OmrSymbol />
                              </div>
                            </div>
                          </label>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className="text-[11px] text-slate-500">كمية الإرجاع:</span>
                            <input
                              type="text"
                              inputMode="decimal"
                              dir="ltr"
                              disabled={!checked}
                              value={returnLineQuantities[lineIdx] ?? origLine.quantity}
                              onChange={(e) => handleReturnLineQtyChange(lineIdx, e.target.value)}
                              className="w-16 rounded border border-slate-200 bg-white px-2 py-1 text-xs font-mono-num text-slate-900 disabled:bg-slate-50 disabled:text-slate-400"
                            />
                            <span className="text-[11px] text-slate-400 font-mono-num" dir="ltr">
                              / {origLine.quantity}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {selectedReturnLineIndices.length === 0 && (
                    <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] text-amber-800">
                      لم يتم تحديد أي منتج للاسترجاع بعد — حدد منتجاً أو اضغط «تحديد كل المنتجات».
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700">بنود الفاتورة</span>
              <button
                type="button"
                onClick={handleAddLine}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                إضافة صنف
              </button>
            </div>

            {lines.length === 0 && (
              <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50/70 px-4 py-6 text-center text-xs text-slate-500">
                قائمة المبيعات فارغة حالياً — امسح الباركود أو اضغط على «إضافة صنف» لإضافة المنتجات.
              </div>
            )}

            {lines.map((line, idx) => {
              const lineProd = snapshot.products.find((p) => p.id === line.productId);
              const colorOptions = lineProd?.colors ?? [];
              const sizeOptions = lineProd?.sizes ?? [];
              const stock = getBranchProductStock(
                effectiveInventoryLayers,
                activeBranchId,
                line.productId,
                line.color || undefined,
                line.size || undefined,
              );
              const totalProdStock = getBranchProductStock(effectiveInventoryLayers, activeBranchId, line.productId);
              const requestedForVariant = getRequestedQtyForVariant(lines, line.productId, line.color, line.size);
              const exceedsStock = docType === 'sale' && requestedForVariant.gt(d(stock.totalQty));
              const lineVariantBarcode = getVariantBarcode(lineProd, line.color, line.size) ?? lineProd?.barcode;
              const quota = snapshot.branchOfflineQuotas.find(
                (q) => q.branchId === activeBranchId && q.productId === line.productId,
              );
              const remQuota = quota ? toQty(d(quota.allocatedOfflineQty).minus(d(quota.consumedOfflineQty))) : null;

              return (
                <div key={idx} className="rounded-lg border border-slate-200 bg-slate-50/50 p-3 space-y-2">
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                    <div className="sm:col-span-4">
                      <label className="block text-[11px] text-slate-500 mb-1">موديل الحذاء</label>
                      <select
                        value={line.productId}
                        onChange={(e) => handleProductChange(idx, e.target.value)}
                        className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                      >
                        {snapshot.products.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.sku} — {p.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="sm:col-span-2">
                      <label className="block text-[11px] text-slate-500 mb-1">اللون</label>
                      {colorOptions.length > 0 ? (
                        <select
                          value={line.color ?? ''}
                          onChange={(e) =>
                            setLines((prev) =>
                              prev.map((l, i) => (i === idx ? { ...l, color: e.target.value || undefined } : l)),
                            )
                          }
                          className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-900"
                        >
                          <option value="">أي لون</option>
                          {colorOptions.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                          {line.color && !colorOptions.includes(line.color) && (
                            <option value={line.color}>{line.color}</option>
                          )}
                        </select>
                      ) : (
                        <input
                          type="text"
                          placeholder="اللون"
                          value={line.color ?? ''}
                          onChange={(e) =>
                            setLines((prev) =>
                              prev.map((l, i) => (i === idx ? { ...l, color: e.target.value || undefined } : l)),
                            )
                          }
                          className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-900"
                        />
                      )}
                    </div>

                    <div className="sm:col-span-1">
                      <label className="block text-[11px] text-slate-500 mb-1">المقاس</label>
                      {sizeOptions.length > 0 ? (
                        <select
                          value={line.size ?? ''}
                          onChange={(e) =>
                            setLines((prev) =>
                              prev.map((l, i) => (i === idx ? { ...l, size: e.target.value || undefined } : l)),
                            )
                          }
                          className="w-full rounded-lg border border-slate-200 bg-white px-1.5 py-1.5 text-xs font-mono-num text-slate-900"
                        >
                          <option value="">الكل</option>
                          {sizeOptions.map((sz) => (
                            <option key={sz} value={sz}>
                              {sz}
                            </option>
                          ))}
                          {line.size && !sizeOptions.includes(line.size) && (
                            <option value={line.size}>{line.size}</option>
                          )}
                        </select>
                      ) : (
                        <input
                          type="text"
                          placeholder="42"
                          value={line.size ?? ''}
                          onChange={(e) =>
                            setLines((prev) =>
                              prev.map((l, i) => (i === idx ? { ...l, size: e.target.value || undefined } : l)),
                            )
                          }
                          className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-mono-num text-slate-900"
                        />
                      )}
                    </div>

                    <div className="sm:col-span-1">
                      <label className="block text-[11px] text-slate-500 mb-1">الكمية</label>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={line.quantity}
                        onChange={(e) =>
                          setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, quantity: e.target.value } : l)))
                        }
                        className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-mono-num text-slate-900"
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label className="block text-[11px] text-slate-500 mb-1">
                        {docType === 'purchase' ? 'تكلفة الزوج' : `السعر (${currencyCode})`}
                      </label>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={line.unitPriceForeignOrOMR}
                        onChange={(e) =>
                          setLines((prev) =>
                            prev.map((l, i) => (i === idx ? { ...l, unitPriceForeignOrOMR: e.target.value } : l)),
                          )
                        }
                        className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-mono-num text-slate-900"
                      />
                    </div>

                    <div className="sm:col-span-1">
                      <label className="block text-[11px] text-slate-500 mb-1">الضريبة</label>
                      <select
                        value={line.taxRuleId}
                        onChange={(e) =>
                          setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, taxRuleId: e.target.value } : l)))
                        }
                        className="w-full rounded-lg border border-slate-200 bg-white px-1.5 py-1.5 text-xs text-slate-900"
                      >
                        {snapshot.taxRules
                          .filter((r) => r.isActive)
                          .map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.ratePercent}%
                            </option>
                          ))}
                      </select>
                    </div>

                    <div className="sm:col-span-1 flex justify-end">
                      <button
                        type="button"
                        onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                        className="p-2 text-slate-400 hover:text-red-600 cursor-pointer"
                        title="حذف السطر"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                    <span>
                      متاح ({[line.color || 'كل الألوان', line.size ? `مقاس ${line.size}` : 'كل المقاسات'].join(' / ')}):{' '}
                      <strong className="font-mono-num text-slate-800">{stock.totalQty}</strong>
                    </span>
                    {lineVariantBarcode && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>
                          باركود: <strong className="font-mono-num text-slate-700">{lineVariantBarcode}</strong>
                        </span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span>
                      إجمالي الموديل بالفرع: <strong className="font-mono-num text-slate-700">{totalProdStock.totalQty}</strong>
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      تقييم FIFO: <strong className="font-mono-num text-slate-800">{stock.totalValueOMR} <OmrSymbol /></strong>
                    </span>
                    {remQuota !== null && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>
                          حصة Offline المتبقية: <strong className="font-mono-num text-amber-700">{remQuota}</strong>
                        </span>
                      </>
                    )}
                    {exceedsStock && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span
                          className={`font-semibold ${
                            canSellOutOfStock ? 'text-amber-700' : 'text-red-700'
                          }`}
                        >
                          {canSellOutOfStock
                            ? 'تجاوز المخزون (مسموح بالصلاحية)'
                            : 'المخزون غير كافٍ — لا يمكن البيع'}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {docType === 'sale' && (() => {
            const branchShipTreasuries = snapshot.treasuries.filter(
              (t) => t.branchId === activeBranchId && t.treasuryType === shippingPaymentMethod,
            );
            return (
              <div className="rounded-lg border border-sky-200 bg-sky-50/50 p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                    <Truck className="w-4 h-4 text-sky-700 shrink-0" />
                    <span>رسوم الشحن والتوصيل (على حساب الشركة — لا تُحسب على العميل)</span>
                  </div>
                  <span className="text-[11px] text-sky-800">
                    تُخصم من مدفوعات الشركة ولا تُضاف على إجمالي العميل
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-1">مبلغ الشحن (<OmrSymbol />) — اختياري</label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={shippingFeeInput}
                      onChange={(e) => setShippingFeeInput(e.target.value)}
                      placeholder="0.000"
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-mono-num text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-1">جهة دفع الشحن من الشركة</label>
                    <select
                      value={shippingPaymentMethod}
                      onChange={(e) => {
                        const nextMethod = e.target.value === 'bank' ? 'bank' : 'cash';
                        setShippingPaymentMethod(nextMethod);
                        setShippingTreasuryId('');
                      }}
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                    >
                      <option value="cash">صندوق نقدي (الشركة)</option>
                      <option value="bank">حساب بنكي / بطاقة (الشركة)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-1">الخزينة / الحساب البنكي</label>
                    <select
                      value={shippingTreasuryId || branchShipTreasuries[0]?.id || ''}
                      onChange={(e) => setShippingTreasuryId(e.target.value)}
                      disabled={branchShipTreasuries.length === 0}
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 disabled:opacity-60"
                    >
                      {branchShipTreasuries.length === 0 ? (
                        <option value="">لا توجد خزينة مطابقة</option>
                      ) : (
                        branchShipTreasuries.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))
                      )}
                    </select>
                  </div>
                </div>
              </div>
            );
          })()}

          <div
            className={`grid grid-cols-1 gap-3 pt-1 ${
              permittedSalesChannels.length >= 2 ? 'sm:grid-cols-3' : 'sm:grid-cols-2'
            }`}
          >
            {permittedSalesChannels.length >= 2 && (
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">قناة البيع (للتقارير والتحليل)</label>
                <select
                  value={
                    salesChannel && permittedSalesChannels.includes(salesChannel)
                      ? salesChannel
                      : editingInvoice?.salesChannel && !permittedSalesChannels.includes(editingInvoice.salesChannel)
                      ? '__keep__'
                      : openShift && permittedSalesChannels.includes('pos')
                      ? 'pos'
                      : d(shippingFeeInput || '0').gt(0) && permittedSalesChannels.includes('delivery')
                      ? 'delivery'
                      : permittedSalesChannels[0]
                  }
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val === '__keep__') {
                      setSalesChannel(editingInvoice?.salesChannel ?? '');
                    } else {
                      setSalesChannel(val as SalesChannel);
                    }
                  }}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900"
                >
                  {editingInvoice?.salesChannel && !permittedSalesChannels.includes(editingInvoice.salesChannel) && (
                    <option value="__keep__">
                      {SALES_CHANNEL_META.find((m) => m.channel === editingInvoice.salesChannel)?.label ??
                        editingInvoice.salesChannel}{' '}
                      (الحالية)
                    </option>
                  )}
                  {SALES_CHANNEL_META.filter((m) => permittedSalesChannels.includes(m.channel)).map((m) => (
                    <option key={m.channel} value={m.channel}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">عنوان مخصص للفاتورة (اختياري)</label>
              <input
                type="text"
                value={invoiceCustomTitle}
                onChange={(e) => setInvoiceCustomTitle(e.target.value)}
                placeholder="مثال: فاتورة ضريبية مبسطة"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">ملاحظات الفاتورة (تظهر على الإيصال المطبوع)</label>
              <input
                type="text"
                value={invoiceNotes}
                onChange={(e) => setInvoiceNotes(e.target.value)}
                placeholder="ملاحظة للعميل أو تفاصيل الاستبدال..."
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900"
              />
            </div>
          </div>

          {feedback && (
            <div
              className={`rounded-lg border px-3.5 py-2.5 text-xs font-medium ${
                feedback.type === 'ok'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-red-200 bg-red-50 text-red-800'
              }`}
            >
              <OmrText text={feedback.text} />
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
            <div className="flex flex-wrap items-center gap-4">
              <span className="text-xs text-slate-500">{docTypeLabels[docType]}</span>
              {docType === 'sale' && !editingInvoice && (
                <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={autoPrintOnSale}
                    onChange={(e) => {
                      const val = e.target.checked;
                      setAutoPrintOnSale(val);
                      try {
                        localStorage.setItem('turtle_erp_auto_print_sale', String(val));
                      } catch {
                        // ignore storage errors
                      }
                    }}
                    className="rounded border-slate-300"
                  />
                  طباعة تلقائية للفاتورة بعد البيع
                </label>
              )}
            </div>
            <div className="flex items-center gap-2">
              {editingInvoice && (
                <>
                  {canDeleteInvoice && (
                    <button
                      type="button"
                      onClick={() => setDeletingInvoice(editingInvoice)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-800 hover:bg-rose-100 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      حذف الفاتورة
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={cancelEditingInvoice}
                    className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    إلغاء
                  </button>
                </>
              )}
              <button
                type="submit"
                disabled={submitting || Boolean(stockValidationError)}
                title={stockValidationError ?? undefined}
                className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer"
              >
                {editingInvoice ? (
                  <Pencil className="w-4 h-4" />
                ) : docType === 'sale_return' || docType === 'purchase_return' ? (
                  <RotateCcw className="w-4 h-4" />
                ) : (
                  <ShoppingCart className="w-4 h-4" />
                )}
                {submitting
                  ? 'جاري التنفيذ...'
                  : editingInvoice
                  ? 'حفظ تعديلات الفاتورة'
                  : 'اعتماد وترحيل المستند'}
              </button>
            </div>
          </div>
        </form>

        <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <h3 className="text-sm font-bold text-slate-900 border-b border-slate-100 pb-3">ملخص الضريبة والإجمالي بالريال العُماني</h3>

          <div className="space-y-2.5 text-sm">
            <div className="flex items-center justify-between text-slate-600">
              <span>الصافي قبل الضريبة</span>
              <span className="font-mono-num font-medium text-slate-900">{previewCalculations.net} <OmrSymbol /></span>
            </div>
            <div className="flex items-center justify-between text-slate-600">
              <span>الضريبة</span>
              <span className="font-mono-num font-medium text-slate-900">{previewCalculations.vat} <OmrSymbol /></span>
            </div>
            {d(previewCalculations.rewardDiscount).gt(0) && (
              <>
                <div className="flex items-center justify-between text-slate-500 text-xs">
                  <span>الإجمالي قبل خصم المكافأة</span>
                  <span className="font-mono-num">{previewCalculations.grossTotal} <OmrSymbol /></span>
                </div>
                <div className="flex items-center justify-between text-emerald-700 font-semibold">
                  <span>خصم مكافأة ولاء (لمرة واحدة)</span>
                  <span className="font-mono-num">-{previewCalculations.rewardDiscount} <OmrSymbol /></span>
                </div>
              </>
            )}
            {d(previewCalculations.giftCardDiscount).gt(0) && (
              <div className="flex items-center justify-between text-amber-800 font-semibold">
                <span>
                  خصم بطاقة إهداء{' '}
                  {selectedGiftCard ? <span className="font-mono text-xs" dir="ltr">({selectedGiftCard.code})</span> : null}
                </span>
                <span className="font-mono-num">-{previewCalculations.giftCardDiscount} <OmrSymbol /></span>
              </div>
            )}
            <div className="flex items-center justify-between border-t border-slate-200 pt-3 text-base font-bold text-slate-900">
              <span>الإجمالي النهائي</span>
              <span className="font-mono-num text-emerald-700">{previewCalculations.total} <OmrSymbol /></span>
            </div>
            {docType === 'sale' && (() => {
              let feeVal = '0.000';
              try {
                if (shippingFeeInput.trim() && d(shippingFeeInput.trim()).gt(0)) {
                  feeVal = toOMR(shippingFeeInput.trim());
                }
              } catch {
                return null;
              }
              if (!d(feeVal).gt(0)) return null;
              return (
                <div className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900 flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <Truck className="w-3.5 h-3.5 text-sky-700 shrink-0" />
                    رسوم شحن (مدفوعة من الشركة — ليست على العميل)
                  </span>
                  <span className="font-mono-num font-bold shrink-0" dir="ltr">
                    {feeVal} <OmrSymbol />
                  </span>
                </div>
              );
            })()}
            {estimatedEarnedRewardOMR && (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900 flex items-center gap-2">
                <Gift className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>
                  سيحصل العميل على مكافأة ولاء بقيمة{' '}
                  <strong className="font-mono-num">{estimatedEarnedRewardOMR} <OmrSymbol /></strong> تُستخدم لمرة واحدة في فاتورة قادمة.
                </span>
              </div>
            )}
            {!activeCurrency.isBase && (
              <div className="flex items-center justify-between text-xs text-slate-500 pt-1">
                <span>المعادل بالعملة المختارة ({activeCurrency.code})</span>
                <span className="font-mono-num">
                  {convertOMRToForeign(previewCalculations.total, activeCurrency.rateToOMR, activeCurrency.decimals)}{' '}
                  {activeCurrency.code}
                </span>
              </div>
            )}
          </div>

          {paymentMethod === 'cash' && docType === 'sale' && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <label className="text-slate-600 font-medium">المبلغ المستلم من العميل (<OmrSymbol />)</label>
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder={previewCalculations.total}
                  value={cashTendered}
                  onChange={(e) => setCashTendered(e.target.value)}
                  className="w-32 rounded border border-slate-200 bg-white px-2.5 py-1 font-mono-num text-slate-900"
                />
              </div>
              {cashChangeOMR !== null && (
                <div className="flex items-center justify-between font-bold text-emerald-700">
                  <span>المبلغ المتبقي للعميل (الباقي)</span>
                  <span className="font-mono-num">{cashChangeOMR} <OmrSymbol /></span>
                </div>
              )}
            </div>
          )}

          <div className="border-t border-slate-100 pt-4 space-y-2 text-xs text-slate-600">
            <p className="font-semibold text-slate-800">ضمانات التشغيل في هذا المستند:</p>
            <p>1. حساب ضريبة القيمة المضافة يتم من جدول القواعد النشط ويُحفظ تاريخياً داخل سطور الفاتورة.</p>
            <p>2. لا يتم استهلاك مخزون أي فرع آخر أثناء البيع المتصل أو المنقطع.</p>
            <p>
              3.{' '}
              {isOnline
                ? 'الاتصال متاح: سيُعتمد المستند مركزياً عبر معرف منع التكرار الفريد.'
                : 'وضع عدم الاتصال: سيبقى المستند محلياً بحالة "بانتظار المزامنة" حتى تأكيد الخادم.'}
            </p>
          </div>
        </div>
      </div>
      </div>
      )}

      {posTab === 'invoices' && (
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-slate-200">
          <div>
            <h3 className="text-sm font-bold text-slate-900">سجل الفواتير والمستندات (معزول حسب الفرع)</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              إجمالي مستندات الفرع: <span className="font-mono-num font-semibold">{branchInvoices.length}</span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 sm:flex-initial min-w-0 w-full sm:w-auto sm:min-w-[230px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-2.5" />
              <input
                type="text"
                value={invoiceSearchQuery}
                onChange={(e) => setInvoiceSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return;
                  const raw = invoiceSearchQuery.trim();
                  if (!raw) return;
                  const matched =
                    findInvoiceByQrPayload(raw, branchInvoices) ??
                    (canDeleteInvoice ? findInvoiceByQrPayload(raw, snapshot.invoices) : null);
                  if (matched) {
                    e.preventDefault();
                    setAutoPrintReceipt(false);
                    setReceiptInvoice(matched);
                    setExpandedInvoiceId(matched.id);
                    setFeedback({ type: 'ok', text: `تم استدعاء الفاتورة ${matched.invoiceNumber} بنجاح.` });
                  }
                }}
                placeholder="بحث برقم الهاتف، العميل، رقم الفاتورة، أو مسح QR..."
                className="w-full rounded-lg border border-slate-200 bg-slate-50 pr-8 pl-7 py-1.5 text-xs text-slate-900 focus:bg-white focus:outline-none focus:border-slate-400"
              />
              {invoiceSearchQuery && (
                <button
                  type="button"
                  onClick={() => setInvoiceSearchQuery('')}
                  className="absolute left-2 top-2 text-slate-400 hover:text-slate-700 cursor-pointer"
                  aria-label="مسح البحث"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(['all', 'sale', 'purchase', 'sale_return', 'purchase_return'] as const).map((ft) => (
                <button
                  key={ft}
                  type="button"
                  onClick={() => setFilterType(ft)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    filterType === ft ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {ft === 'all' ? 'الكل' : ft === 'sale' ? 'مبيعات' : ft === 'purchase' ? 'مشتريات' : ft === 'sale_return' ? 'مرتجع بيع' : 'مرتجع شراء'}
                </button>
              ))}
            </div>
          </div>
        </div>

        {filteredInvoices.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            {branchInvoices.length === 0
              ? 'لا توجد مستندات مسجلة في هذا الفرع بعد. استخدم النموذج أعلاه لإصدار أول فاتورة.'
              : 'لا توجد فواتير مطابقة للبحث المحدد.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-semibold">رقم المستند</th>
                  <th className="px-4 py-3 font-semibold">النوع</th>
                  <th className="px-4 py-3 font-semibold">العميل / الهاتف</th>
                  <th className="px-4 py-3 font-semibold">التاريخ</th>
                  <th className="px-4 py-3 font-semibold">الصافي (<OmrSymbol />)</th>
                  <th className="px-4 py-3 font-semibold">الضريبة (<OmrSymbol />)</th>
                  <th className="px-4 py-3 font-semibold">الإجمالي (<OmrSymbol />)</th>
                  <th className="px-4 py-3 font-semibold">التكلفة (<OmrSymbol />)</th>
                  <th className="px-4 py-3 font-semibold">حالة الاعتماد</th>
                  <th className="px-4 py-3 font-semibold">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredInvoices.map((inv: Invoice) => {
                  const isExpanded = expandedInvoiceId === inv.id;
                  const invPhone = resolveInvoiceCustomerPhone(inv, snapshot.parties);
                  return (
                    <React.Fragment key={inv.id}>
                      <tr className="hover:bg-slate-50/70">
                        <td className="px-4 py-3 font-mono-num font-semibold text-slate-900">
                          <div>{inv.invoiceNumber}</div>
                          {(inv.editCount ?? 0) > 0 && (
                            <div className="text-[10px] font-sans text-amber-700 font-medium">معدّلة ({inv.editCount})</div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-slate-700">{docTypeLabels[inv.docType]}</td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-slate-900">{inv.partyName || 'نقدي / عام'}</div>
                          {invPhone && (
                            <div className="text-[11px] font-mono-num text-slate-500" dir="ltr">
                              {invPhone}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 font-mono-num text-slate-500">{inv.createdAt.slice(0, 16).replace('T', ' ')}</td>
                        <td className="px-4 py-3 font-mono-num text-slate-900">{inv.subtotalOMR}</td>
                        <td className="px-4 py-3 font-mono-num text-slate-700">{inv.vatAmountOMR}</td>
                        <td className="px-4 py-3 font-mono-num font-semibold text-slate-900">
                          <div>{inv.totalOMR}</div>
                          {inv.shippingFeeOMR && d(inv.shippingFeeOMR).gt(0) && (
                            <div className="text-[10px] font-sans text-sky-700 font-medium">
                              شحن شركة: <span className="font-mono-num">{inv.shippingFeeOMR}</span>
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 font-mono-num text-slate-700">{inv.cogsOMR}</td>
                        <td className="px-4 py-3">
                          {inv.status === 'confirmed' ? (
                            <span className="text-emerald-700 font-medium">معتمد مركزياً</span>
                          ) : inv.status === 'conflict_adjusted' ? (
                            <span className="text-amber-700 font-medium">مزامنة بتعارض مخزون</span>
                          ) : (
                            <span className="text-amber-700 font-medium">محلي · بانتظار المزامنة</span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-3">
                            {canEditInvoice && (
                              <button
                                type="button"
                                onClick={() => startEditingInvoice(inv)}
                                className="inline-flex items-center gap-1 text-slate-700 hover:text-slate-950 font-medium cursor-pointer"
                                title="تعديل الفاتورة"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                                تعديل
                              </button>
                            )}
                            {canDeleteInvoice && (
                              <button
                                type="button"
                                onClick={() => setDeletingInvoice(inv)}
                                className="inline-flex items-center gap-1 text-rose-700 hover:text-rose-900 font-medium cursor-pointer"
                                title="حذف الفاتورة (مدير النظام فقط)"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                حذف
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setAutoPrintReceipt(false);
                                setReceiptInvoice(inv);
                              }}
                              className="inline-flex items-center gap-1 text-emerald-700 hover:text-emerald-900 font-medium cursor-pointer"
                              title="عرض الإيصال الضريبي ورمز QR"
                            >
                              <Printer className="w-3.5 h-3.5" />
                              إيصال QR
                            </button>
                            <button
                              type="button"
                              onClick={() => setExpandedInvoiceId(isExpanded ? null : inv.id)}
                              className="inline-flex items-center gap-1 text-slate-600 hover:text-slate-900 cursor-pointer"
                            >
                              {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                              FIFO
                            </button>
                          </div>
                        </td>
                      </tr>
                      {isExpanded && (
                        <tr className="bg-slate-50/70">
                          <td colSpan={10} className="px-5 py-3">
                            <div className="space-y-2">
                              <div className="text-[11px] text-slate-500">
                                معرف منع التكرار: <span className="font-mono-num text-slate-700">{inv.idempotencyKey}</span> · نمط الضريبة:{' '}
                                {inv.taxMode === 'inclusive' ? 'شامل' : 'غير شامل'} · العملة: {inv.currencyCode}
                                {invPhone ? ` · هاتف العميل: ${invPhone}` : ''}
                                {inv.notes ? ` · ملاحظات: ${inv.notes}` : ''}
                              </div>
                              {inv.lines.map((line) => (
                                <div key={line.id} className="rounded border border-slate-200 bg-white p-2.5 text-xs">
                                  <div className="flex flex-wrap justify-between gap-2 font-medium text-slate-900">
                                    <span>
                                      {line.productName}
                                      {(line.color || line.size) && (
                                        <span className="text-slate-600 font-normal">
                                          {' '}
                                          ({[line.color, line.size ? `مقاس ${line.size}` : ''].filter(Boolean).join(' / ')})
                                        </span>
                                      )}{' '}
                                      × <span className="font-mono-num">{line.quantity}</span>
                                    </span>
                                    <span className="font-mono-num">
                                      صافي: {line.netOMR} · ضريبة ({line.taxRatePercent}%): {line.vatOMR} · تكلفة FIFO: {line.fifoCostOMR} <OmrSymbol />
                                    </span>
                                  </div>
                                  {line.fifoAllocations.length > 0 && (
                                    <div className="mt-1.5 text-[11px] text-slate-600 space-y-0.5">
                                      {line.fifoAllocations.map((alloc, aIdx) => (
                                        <div key={aIdx}>
                                          دفعة <span className="font-mono-num font-medium">{alloc.batchNumber}</span>: كمية{' '}
                                          <span className="font-mono-num">{alloc.qtyConsumed}</span> × تكلفة{' '}
                                          <span className="font-mono-num">{alloc.unitCostOMR}</span> ={' '}
                                          <span className="font-mono-num font-semibold">{alloc.lineCostOMR} <OmrSymbol /></span>
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      )}

      {/* Foreground Customers Browser & Previous Sales/Invoices Modal */}
      {showCustomersModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-2 sm:p-4"
          onClick={() => setShowCustomersModal(false)}
        >
          <div
            className="w-full max-w-5xl h-[92dvh] sm:h-[85vh] rounded-xl border border-slate-200 bg-white shadow-2xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-labelledby="pos-customers-modal-title"
          >
            {/* Modal Header & Name/Phone Search */}
            <div className="px-4 sm:px-5 py-3 sm:py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2.5 sm:gap-3 bg-white shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <Users className="w-4 h-4 text-slate-700 shrink-0" />
                <div className="min-w-0">
                  <h3 id="pos-customers-modal-title" className="text-sm font-bold text-slate-900 truncate">
                    قائمة العملاء والمبيعات والفواتير السابقة
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {activeBranch.name} · إجمالي العملاء: <span className="font-mono-num font-semibold">{branchCustomers.length}</span>
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 w-full sm:w-auto sm:flex-1 sm:max-w-md justify-end">
                <div className="relative flex-1 min-w-0 sm:min-w-[210px]">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-2.5" />
                  <input
                    type="text"
                    autoFocus
                    value={customerModalSearch}
                    onChange={(e) => setCustomerModalSearch(e.target.value)}
                    placeholder="ابحث باسم العميل أو رقم الهاتف..."
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 pr-8 pl-7 py-1.5 text-xs text-slate-900 focus:bg-white focus:outline-none focus:border-slate-400"
                  />
                  {customerModalSearch && (
                    <button
                      type="button"
                      onClick={() => setCustomerModalSearch('')}
                      className="absolute left-2 top-2 text-slate-400 hover:text-slate-700 cursor-pointer"
                      aria-label="مسح بحث العملاء"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setShowCustomersModal(false)}
                  className="p-1.5 rounded-lg border border-slate-200 text-slate-500 hover:text-slate-900 hover:bg-slate-50 cursor-pointer"
                  aria-label="إغلاق نافذة العملاء"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Split Master/Detail View */}
            <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 overflow-hidden">
              {/* Left Pane: Customers List */}
              <div className="lg:col-span-5 border-b lg:border-b-0 lg:border-l border-slate-200 flex flex-col min-h-0 max-h-[38vh] lg:max-h-none">
                <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-[11px] font-semibold text-slate-600">
                  <span>العملاء المطابقون ({filteredModalCustomers.length})</span>
                  <span>اضغط على العميل لعرض فواتيره</span>
                </div>
                <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
                  {filteredModalCustomers.length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-500">
                      {branchCustomers.length === 0
                        ? 'لا يوجد عملاء مسجلون في هذا الفرع بعد.'
                        : 'لا توجد نتائج مطابقة للاسم أو رقم الهاتف.'}
                    </div>
                  ) : (
                    filteredModalCustomers.map((cust) => {
                      const hist = customerHistoryMap.get(cust.id);
                      const summary = hist?.summary;
                      const isFocused = selectedModalCustomer?.id === cust.id;
                      const isInCart = partyId === cust.id;

                      return (
                        <div
                          key={cust.id}
                          onClick={() => {
                            setSelectedModalCustomerId(cust.id);
                            setExpandedModalInvoiceId(null);
                          }}
                          className={`px-4 py-3 cursor-pointer transition-colors ${
                            isFocused ? 'bg-slate-100/90' : 'hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="font-semibold text-xs text-slate-900 truncate">{cust.name}</div>
                              <div className="text-[11px] font-mono-num text-slate-600 mt-0.5" dir="ltr">
                                {cust.phone || 'بدون رقم هاتف'}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                applyCustomerToSale(cust);
                                setPosTab('pos');
                                setShowCustomersModal(false);
                              }}
                              className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                                isInCart
                                  ? 'bg-emerald-700 text-white'
                                  : 'bg-slate-900 text-white hover:bg-slate-800'
                              }`}
                            >
                              <Check className="w-3 h-3" />
                              {isInCart ? 'مختار حالياً' : 'اختيار للبيع'}
                            </button>
                          </div>

                          {summary && (
                            <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-slate-500">
                              <span>
                                المبيعات: <strong className="font-mono-num text-slate-800">{summary.salesCount}</strong>
                              </span>
                              <span aria-hidden="true">·</span>
                              <span>
                                الإجمالي: <strong className="font-mono-num text-slate-800">{summary.totalSalesOMR} <OmrSymbol /></strong>
                              </span>
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Right Pane: Organized Previous Sales & Invoices for Selected Customer */}
              <div className="lg:col-span-7 flex flex-col min-h-0 bg-slate-50/40">
                {!selectedModalCustomer ? (
                  <div className="flex-1 flex items-center justify-center p-8 text-xs text-slate-500">
                    اختر عميلاً من القائمة لعرض مبيعاته وفواتيره السابقة.
                  </div>
                ) : (() => {
                  const hist = customerHistoryMap.get(selectedModalCustomer.id);
                  const custInvoices = hist?.invoices ?? [];
                  const summary = hist?.summary ?? getCustomerSalesSummary([]);

                  return (
                    <>
                      <div className="px-5 py-3.5 bg-white border-b border-slate-200 space-y-2.5">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <h4 className="text-sm font-bold text-slate-900">{selectedModalCustomer.name}</h4>
                              {selectedModalCustomer.phone && (
                                <>
                                  <span aria-hidden="true" className="text-slate-300">·</span>
                                  <span className="text-xs font-mono-num text-slate-700" dir="ltr">
                                    {selectedModalCustomer.phone}
                                  </span>
                                </>
                              )}
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-600">
                              <span>
                                فواتير البيع: <strong className="font-mono-num text-slate-900">{summary.salesCount}</strong>
                              </span>
                              <span aria-hidden="true">·</span>
                              <span>
                                المرتجعات: <strong className="font-mono-num text-slate-900">{summary.returnsCount}</strong>
                              </span>
                              <span aria-hidden="true">·</span>
                              <span>
                                إجمالي المبيعات: <strong className="font-mono-num text-emerald-700">{summary.totalSalesOMR} <OmrSymbol /></strong>
                              </span>
                              {summary.lastPurchaseDate && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>
                                    آخر عملية: <span className="font-mono-num text-slate-800">{summary.lastPurchaseDate.slice(0, 10)}</span>
                                  </span>
                                </>
                              )}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                setPosTab('invoices');
                                setFilterType('all');
                                setInvoiceSearchQuery(selectedModalCustomer.phone || selectedModalCustomer.name);
                                setShowCustomersModal(false);
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                            >
                              <Receipt className="w-3.5 h-3.5" />
                              فتح في سجل الفواتير
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                applyCustomerToSale(selectedModalCustomer);
                                setPosTab('pos');
                                setShowCustomersModal(false);
                              }}
                              className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-slate-800 cursor-pointer"
                            >
                              <Check className="w-3.5 h-3.5" />
                              إدراج في الفاتورة الحالية
                            </button>
                          </div>
                        </div>
                      </div>

                      <div className="flex-1 min-h-0 overflow-x-auto overflow-y-auto">
                        {custInvoices.length === 0 ? (
                          <div className="p-8 text-center text-xs text-slate-500">
                            لا توجد مبيعات أو فواتير سابقة مسجلة لهذا العميل في هذا الفرع بعد.
                          </div>
                        ) : (
                          <table className="w-full text-right text-xs">
                            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 sticky top-0">
                              <tr>
                                <th className="px-4 py-2.5 font-semibold">رقم الفاتورة</th>
                                <th className="px-3 py-2.5 font-semibold">النوع</th>
                                <th className="px-3 py-2.5 font-semibold">التاريخ</th>
                                <th className="px-3 py-2.5 font-semibold">الأصناف</th>
                                <th className="px-3 py-2.5 font-semibold">الإجمالي (<OmrSymbol />)</th>
                                <th className="px-4 py-2.5 font-semibold">إجراءات</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 bg-white">
                              {custInvoices.map((inv) => {
                                const isInvExpanded = expandedModalInvoiceId === inv.id;
                                const paymentLabel =
                                  inv.paymentMethod === 'cash'
                                    ? 'نقدي'
                                    : inv.paymentMethod === 'bank'
                                    ? 'بطاقة/تحويل'
                                    : inv.paymentMethod === 'split'
                                    ? 'متعدد'
                                    : '—';

                                return (
                                  <React.Fragment key={inv.id}>
                                    <tr className="hover:bg-slate-50/70">
                                      <td className="px-4 py-2.5 font-mono-num font-semibold text-slate-900">
                                        <div>{inv.invoiceNumber}</div>
                                        <div className="text-[10px] font-sans font-normal text-slate-500">{paymentLabel}</div>
                                      </td>
                                      <td className="px-3 py-2.5 text-slate-700">
                                        {inv.docType === 'sale_return' ? 'مرتجع بيع' : 'مبيعات'}
                                      </td>
                                      <td className="px-3 py-2.5 font-mono-num text-slate-500">
                                        {inv.createdAt.slice(0, 16).replace('T', ' ')}
                                      </td>
                                      <td className="px-3 py-2.5 text-slate-700">
                                        <span className="font-mono-num font-medium">{inv.lines.length}</span> بند
                                      </td>
                                      <td className="px-3 py-2.5 font-mono-num font-semibold text-slate-900">
                                        {inv.totalOMR}
                                      </td>
                                      <td className="px-4 py-2.5">
                                        <div className="flex items-center gap-2.5">
                                          <button
                                            type="button"
                                            onClick={() => setExpandedModalInvoiceId(isInvExpanded ? null : inv.id)}
                                            className="inline-flex items-center gap-1 text-slate-600 hover:text-slate-900 cursor-pointer"
                                          >
                                            {isInvExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                                            التفاصيل
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setAutoPrintReceipt(false);
                                              setReceiptInvoice(inv);
                                            }}
                                            className="inline-flex items-center gap-1 text-emerald-700 hover:text-emerald-900 font-medium cursor-pointer"
                                          >
                                            <Printer className="w-3.5 h-3.5" />
                                            إيصال
                                          </button>
                                        </div>
                                      </td>
                                    </tr>
                                    {isInvExpanded && (
                                      <tr className="bg-slate-50/80">
                                        <td colSpan={6} className="px-4 py-2.5">
                                          <div className="space-y-1.5 text-[11px] text-slate-700">
                                            {inv.lines.map((ln) => (
                                              <div
                                                key={ln.id}
                                                className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-200 bg-white px-2.5 py-1.5"
                                              >
                                                <span>
                                                  <strong>{ln.productName}</strong>
                                                  {(ln.color || ln.size) && (
                                                    <span className="text-slate-500">
                                                      {' '}
                                                      ({[ln.color, ln.size ? `مقاس ${ln.size}` : ''].filter(Boolean).join(' / ')})
                                                    </span>
                                                  )}
                                                  {' '}× <span className="font-mono-num">{ln.quantity}</span>
                                                </span>
                                                <span className="font-mono-num font-semibold text-slate-900">
                                                  {ln.totalOMR} <OmrSymbol />
                                                </span>
                                              </div>
                                            ))}
                                            {inv.notes && (
                                              <div className="text-slate-500 pt-0.5">ملاحظات: {inv.notes}</div>
                                            )}
                                          </div>
                                        </td>
                                      </tr>
                                    )}
                                  </React.Fragment>
                                );
                              })}
                            </tbody>
                          </table>
                        )}
                      </div>
                    </>
                  );
                })()}
              </div>
            </div>
          </div>
        </div>
      )}

      <TaxReceiptModal
        invoice={receiptInvoice}
        branch={
          receiptInvoice
            ? snapshot.branches.find((b) => b.id === receiptInvoice.branchId) ?? activeBranch
            : activeBranch
        }
        currencies={snapshot.currencies}
        companyProfile={companyProfile}
        parties={snapshot.parties}
        autoPrint={autoPrintReceipt}
        onEditInvoice={canEditInvoice ? (inv) => startEditingInvoice(inv) : undefined}
        onOpenBrandingSettings={canEditInvoice ? () => setShowBrandingModal(true) : undefined}
        onClose={() => {
          setReceiptInvoice(null);
          setAutoPrintReceipt(false);
        }}
      />

      <CompanyInvoiceSettingsModal
        open={showBrandingModal}
        profile={companyProfile}
        onSave={onUpdateCompanyProfile}
        onClose={() => setShowBrandingModal(false)}
      />
      {canDeleteInvoice && (
        <DeleteInvoiceModal
          invoice={deletingInvoice}
          inventoryLayers={snapshot.inventoryLayers}
          onConfirm={async ({ invoiceId, applyFinancialImpact, applyInventoryImpact, reason }) => {
            const target = snapshot.invoices.find((i) => i.id === invoiceId);
            if (!target) return;
            await onSubmitOperation('delete_invoice', {
              idempotencyKey: `del-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
              invoiceId: target.id,
              branchId: target.branchId,
              applyFinancialImpact,
              applyInventoryImpact,
              reason: reason || undefined,
              userId,
              performedByName: currentEmployeeName || undefined,
              timestamp: new Date().toISOString(),
            });
            if (editingInvoice?.id === target.id) {
              cancelEditingInvoice();
            }
            if (receiptInvoice?.id === target.id) {
              setReceiptInvoice(null);
            }
            const effects: string[] = [];
            if (applyFinancialImpact) effects.push('تم عكس الأثر المالي والقيود');
            if (applyInventoryImpact) effects.push('تم تعديل المخزون');
            setFeedback({
              type: 'ok',
              text: `تم حذف الفاتورة ${target.invoiceNumber}${effects.length ? ` (${effects.join(' · ')})` : ''}.`,
            });
          }}
          onClose={() => setDeletingInvoice(null)}
        />
      )}
      <EmployeeRewardModal
        open={showMyRewardsModal}
        onClose={() => setShowMyRewardsModal(false)}
        snapshot={snapshot}
        employeeId={resolvedEmployeeId}
        employeeName={currentEmployeeName}
      />
      <PosShiftsReportModal
        open={showShiftReportModal}
        onClose={() => setShowShiftReportModal(false)}
        snapshot={snapshot}
        activeBranchId={activeBranchId}
        accessibleBranches={accessibleBranches && accessibleBranches.length > 0 ? accessibleBranches : [activeBranch]}
        companyName={companyProfile.companyName}
        companyProfile={companyProfile}
      />
    </div>
  );
};

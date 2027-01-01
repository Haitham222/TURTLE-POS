import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { collection, deleteDoc, doc, getDoc, getDocs, limit, query, setDoc, updateDoc, where, writeBatch, type QueryDocumentSnapshot } from 'firebase/firestore';
import {
  BarChart3,
  Building2,
  Calculator,
  Contact,
  CreditCard,
  FileSpreadsheet,
  Home,
  Landmark,
  Layers,
  LogIn,
  LogOut,
  Menu,
  ShoppingCart,
  Users,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { LanguageSwitcher } from './components/LanguageSwitcher.tsx';
import { OmrSymbol } from './components/OmrSymbol.tsx';
import { useI18n } from './i18n/I18nContext.tsx';
import {
  auditDatabaseIntegrity,
  chunkArray,
  COLLECTIONS,
  FIRESTORE_LIMITS,
  normalizeSnapshot,
  SETTINGS_DOCS,
  stripUndefined,
  SUBCOLLECTIONS,
} from './lib/dbSchema.ts';
import { DEFAULT_CHART_OF_ACCOUNTS } from './core/accountingEngine.ts';
import { getAssignmentKey, getUserLoginIdentifier, isSessionAuthorized, usernameToAuthEmail } from './core/authCredentials.ts';
import { DEFAULT_COMPANY_LOGO_URL, resolveCompanyLogoUrl } from './core/branding.ts';
import { formatPhoneClean, normalizePhoneForSearch } from './core/customerUtils.ts';
import { addOMR, d, subOMR, toOMR, toQty, toRate } from './core/decimal.ts';
import {
  addMonthsToIso,
  GIFT_CARD_DEFAULT_VALIDITY_MONTHS,
  generateGiftCardCode,
  generateNextGiftCardSerial,
  GLOBAL_GIFT_CARD_BRANCH_ID,
  isGiftCardRedeemable,
  parseGiftCardQrScan,
} from './core/giftCardEngine.ts';
import {
  ensureGccCurrencies,
  GCC_COUNTRY_LIST,
  getGccCountryMeta,
  resolveBranchCurrency,
  type GccCountryCode,
} from './core/gccCountries.ts';
import {
  canManageDatabaseConnection,
  DEFAULT_ROLE_PERMISSIONS,
  emailToAssignmentId,
  getAllowedSalesChannels,
  getEffectivePermissions,
  getUserAllowedBranchIds,
  hasAnyPermission,
  hasPermission,
  normalizeAllowedBranchIds,
  PRIMARY_ADMIN_EMAIL,
  ROLE_LABELS,
  ROLE_LABELS_EN,
  SALES_CHANNEL_META,
} from './core/permissions.ts';
import { generateUniqueBarcode, syncVariantBarcodes } from './core/productCodes.ts';
import type {
  Account,
  Branch,
  BranchTransfer,
  CompanyProfile,
  CurrencyRate,
  CustomerReward,
  Expense,
  FixedAsset,
  InventoryLayer,
  Invoice,
  InvoiceLine,
  JournalEntry,
  JournalLine,
  GiftCard,
  GiftCardTransaction,
  LoyaltyRewardConfig,
  Party,
  PermissionKey,
  Product,
  RegisterShift,
  SalesCommissionConfig,
  ShiftCashWithdrawal,
  StockReceiptLine,
  StockReceiptVoucher,
  StocktakeRecord,
  SyncQueueItem,
  TaxRule,
  Treasury,
  UserProfile,
  UserRole,
} from './core/types.ts';
import { HomeDashboardView, type AppSectionId } from './components/views/HomeDashboardView.tsx';
const AnalyticsView = lazy(() =>
  import('./components/views/AnalyticsView.tsx').then((m) => ({ default: m.AnalyticsView })),
);
const BranchesSyncView = lazy(() =>
  import('./components/views/BranchesSyncView.tsx').then((m) => ({ default: m.BranchesSyncView })),
);
const CustomersView = lazy(() =>
  import('./components/views/CustomersView.tsx').then((m) => ({ default: m.CustomersView })),
);
const GiftCardsView = lazy(() =>
  import('./components/views/GiftCardsView.tsx').then((m) => ({ default: m.GiftCardsView })),
);
const InventoryFifoView = lazy(() =>
  import('./components/views/InventoryFifoView.tsx').then((m) => ({ default: m.InventoryFifoView })),
);
const PosInvoicesView = lazy(() =>
  import('./components/views/PosInvoicesView.tsx').then((m) => ({ default: m.PosInvoicesView })),
);
const TreasuryExpensesView = lazy(() =>
  import('./components/views/TreasuryExpensesView.tsx').then((m) => ({ default: m.TreasuryExpensesView })),
);
const UsersPermissionsView = lazy(() =>
  import('./components/views/UsersPermissionsView.tsx').then((m) => ({ default: m.UsersPermissionsView })),
);
const VatOmanView = lazy(() =>
  import('./components/views/VatOmanView.tsx').then((m) => ({ default: m.VatOmanView })),
);
const AccountingView = lazy(() =>
  import('./components/views/AccountingView.tsx').then((m) => ({ default: m.AccountingView })),
);
import { OperatorLoginModal } from './components/OperatorLoginModal.tsx';
import { PrintPreviewHost } from './components/PrintPreviewModal.tsx';
import { PWAInstallButton } from './components/PWAInstallButton.tsx';
import { useOnlineStatus } from './hooks/useOnlineStatus.ts';
import {
  auth,
  db,
  handleFirestoreError,
  isFirestoreUnavailableError,
  logOut,
  OperationType,
  provisionCloudOperatorAuth,
  signInWithGoogle,
  testFirestoreConnection,
} from './lib/firebase.ts';
import { filterCloudSyncImages, isSafeImageSrc } from './lib/imageUtils.ts';
import { parseInvoiceQrScan } from './lib/invoiceQr.ts';
import {
  canonicalCustomerPhoneKey,
  type ImportCustomerPayload,
  type ImportCustomersResult,
} from './lib/customersExcel.ts';
import { closePrintPreview } from './lib/pdfEngine.ts';
import { createStorageAdapter, type ERPStateSnapshot } from './offline/indexedDbStore.ts';
import { startLiveCloudSync } from './offline/liveSync.ts';
import { buildInitialSeedSnapshot } from './offline/seedData.ts';
import {
  FirestoreRemoteCommitProvider,
  reconcileConfirmedQueueStatuses,
  SyncEngine,
  type CloseShiftInput,
  type DeleteInvoiceInput,
  type DepreciationInput,
  type EditInvoiceInput,
  type ExpenseInput,
  type PartySettlementInput,
  type ReversalInput,
  type SaleOrPurchaseInput,
  type StockReceiptInput,
  AUTO_CONFLICT_RESOLUTION_NOTE,
  type StocktakeInput,
  type TransferInput,
} from './offline/syncEngine.ts';

type ActiveSection = AppSectionId;

type QueuePayload =
  | SaleOrPurchaseInput
  | EditInvoiceInput
  | DeleteInvoiceInput
  | ExpenseInput
  | TransferInput
  | ReversalInput
  | StocktakeInput
  | StockReceiptInput
  | PartySettlementInput
  | DepreciationInput
  | CloseShiftInput;

const LEGACY_SEED_PRODUCT_IDS = new Set(['prod-coffee-beans', 'prod-olive-oil', 'prod-hardware-kit']);
const CURRENT_SNAPSHOT_VERSION = 3;

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const workerCount = Math.min(Math.max(1, limit), items.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (true) {
        const current = nextIndex;
        nextIndex += 1;
        if (current >= items.length) break;
        results[current] = await worker(items[current]);
      }
    }),
  );
  return results;
}

const LEGACY_INVALID_SEED_BARCODES: Record<string, string> = {
  '6291041501011': '6291041501012',
  '6291041502049': '6291041502040',
  '6291041503091': '6291041503092',
  '6291041504120': '6291041504129',
  '6291041505002': '6291041505003',
};

function needsLegacyMigration(loaded: ERPStateSnapshot): boolean {
  if ((loaded.version ?? 1) < CURRENT_SNAPSHOT_VERSION) return true;
  if (!loaded.registerShifts || !loaded.stocktakes || !loaded.stockReceipts || !loaded.fixedAssets) {
    return true;
  }
  if (!loaded.companyProfile?.logoDataUrl?.trim()) return true;
  if (loaded.products.some((p) => LEGACY_SEED_PRODUCT_IDS.has(p.id))) return true;
  if (!loaded.users || loaded.users.length === 0) return true;
  if (
    loaded.products.some(
      (p) => !p.barcode?.trim() || !p.colors || !p.sizes || !p.variantBarcodes || !p.images,
    )
  ) {
    return true;
  }
  if (
    loaded.products.some((p) => {
      const code = p.barcode?.trim();
      return Boolean(code && LEGACY_INVALID_SEED_BARCODES[code]);
    })
  ) {
    return true;
  }
  if (loaded.users.some((u) => !u.username?.trim() || !u.permissions)) return true;
  for (const sysAcc of DEFAULT_CHART_OF_ACCOUNTS) {
    if (!loaded.accounts.some((a) => a.id === sysAcc.id)) return true;
  }
  const currencyCodes = new Set(loaded.currencies.map((c) => c.code.toUpperCase()));
  if (GCC_COUNTRY_LIST.some((c) => !currencyCodes.has(c.currencyCode))) return true;
  return false;
}

function migrateLegacySnapshot(loaded: ERPStateSnapshot): {
  snapshot: ERPStateSnapshot;
  changed: boolean;
} {
  if (!needsLegacyMigration(loaded)) {
    return { snapshot: loaded, changed: false };
  }
  const seed = buildInitialSeedSnapshot();
  const next = structuredClone(loaded);
  next.currencies = ensureGccCurrencies(next.currencies);
  next.registerShifts = next.registerShifts ?? [];
  next.stocktakes = next.stocktakes ?? [];
  next.stockReceipts = next.stockReceipts ?? [];
  next.fixedAssets = next.fixedAssets ?? seed.fixedAssets;
  const baseCompanyProfile = next.companyProfile ?? seed.companyProfile!;
  next.companyProfile = baseCompanyProfile.logoDataUrl?.trim()
    ? baseCompanyProfile
    : {
        ...baseCompanyProfile,
        logoDataUrl: DEFAULT_COMPANY_LOGO_URL,
      };

  // Upgrade legacy v1 food/hardware seed catalog to the footwear catalog with colors & sizes
  const legacySeedIds = new Set(['prod-coffee-beans', 'prod-olive-oil', 'prod-hardware-kit']);
  const hasLegacySeed = next.products.some((p) => legacySeedIds.has(p.id));
  if (hasLegacySeed) {
    const customUserProducts = next.products.filter((p) => !legacySeedIds.has(p.id));
    next.products = [...seed.products, ...customUserProducts];

    const legacyLayerIds = new Set(['lyr-mct-1', 'lyr-mct-2', 'lyr-mct-oil', 'lyr-sll-1', 'lyr-ohs-1']);
    const remainingLayers = next.inventoryLayers.filter((l) => !legacyLayerIds.has(l.id));
    const existingLayerIds = new Set(remainingLayers.map((l) => l.id));
    next.inventoryLayers = [
      ...seed.inventoryLayers.filter((l) => !existingLayerIds.has(l.id)),
      ...remainingLayers,
    ];

    const legacyQuotaIds = new Set(['quota-mct-coffee', 'quota-mct-oil', 'quota-sll-coffee']);
    const remainingQuotas = next.branchOfflineQuotas.filter((q) => !legacyQuotaIds.has(q.id));
    const existingQuotaIds = new Set(remainingQuotas.map((q) => q.id));
    next.branchOfflineQuotas = [
      ...seed.branchOfflineQuotas.filter((q) => !existingQuotaIds.has(q.id)),
      ...remainingQuotas,
    ];
    next.version = seed.version;
  }

  // Ensure every product carries normalized colors, sizes, images, and unique per-variant barcodes
  const existingAllCodes = new Set<string>();
  for (const prod of next.products) {
    const mc = prod.barcode?.trim().toLowerCase();
    if (mc) existingAllCodes.add(mc);
    for (const vb of prod.variantBarcodes ?? []) {
      const vc = vb.barcode?.trim().toLowerCase();
      if (vc) existingAllCodes.add(vc);
    }
  }
  const seenGlobalBarcodes = new Set<string>();
  next.products = next.products.map((p, idx) => {
    const colors = p.colors ?? [];
    const sizes = p.sizes ?? [];
    const rawTrimmed = p.barcode?.trim();
    const fixedSeedCode = rawTrimmed ? LEGACY_INVALID_SEED_BARCODES[rawTrimmed] : undefined;
    const rawModelCode =
      fixedSeedCode &&
      !existingAllCodes.has(fixedSeedCode.toLowerCase()) &&
      !seenGlobalBarcodes.has(fixedSeedCode.toLowerCase())
        ? fixedSeedCode
        : rawTrimmed;
    let barcode: string;
    if (rawModelCode && !seenGlobalBarcodes.has(rawModelCode.toLowerCase())) {
      barcode = rawModelCode;
      seenGlobalBarcodes.add(rawModelCode.toLowerCase());
      if (fixedSeedCode && rawModelCode === fixedSeedCode) {
        existingAllCodes.add(fixedSeedCode.toLowerCase());
      }
    } else {
      barcode = generateUniqueBarcode(seenGlobalBarcodes, 520000 + idx * 100);
    }
    const variantBarcodes = syncVariantBarcodes({
      baseSku: p.sku,
      colors,
      sizes,
      existingVariants: p.variantBarcodes,
      occupiedBarcodes: seenGlobalBarcodes,
      seedOffset: 530000 + idx * 500,
    });
    return {
      ...p,
      barcode,
      colors,
      sizes,
      variantBarcodes,
      images: p.images ?? [],
    };
  });

  // Ensure users list exists, carries login usernames, and grants customers_manage on v3 upgrade
  const needsV3Upgrade = (next.version ?? 1) < 3;
  next.users = (next.users && next.users.length > 0 ? next.users : seed.users).map((u) => {
    const basePerms = u.permissions ? [...u.permissions] : getEffectivePermissions(u);
    if (
      needsV3Upgrade &&
      !basePerms.includes('customers_manage') &&
      (u.role === 'central_admin' || basePerms.includes('pos_sell') || basePerms.includes('treasury_manage'))
    ) {
      basePerms.push('customers_manage');
    }
    const resolvedUsername = (u.username?.trim() || u.email?.trim() || '').toLowerCase();
    return {
      ...u,
      ...(resolvedUsername ? { username: resolvedUsername } : {}),
      permissions: basePerms,
    };
  });
  next.version = seed.version;

  // Ensure newer system chart of accounts entries exist on upgraded IndexedDB snapshots
  for (const sysAcc of DEFAULT_CHART_OF_ACCOUNTS) {
    if (!next.accounts.some((a) => a.id === sysAcc.id)) {
      next.accounts.push(sysAcc);
    }
  }
  return { snapshot: next, changed: true };
}

const AUTO_SYNC_BACKOFF_MS = [3000, 8000, 15000, 30000, 60000];
const AUTO_SYNC_PERMANENT_COOLDOWN_MS = 60000;
const AUTO_RESOLVE_CONFLICTS_STORAGE_KEY = 'turtle_erp_auto_resolve_conflicts';

function isQuotaExceededError(message?: string): boolean {
  if (!message) return false;
  const lower = message.toLowerCase();
  return lower.includes('resource-exhausted') || lower.includes('quota exceeded');
}

function isItemLevelBlockedError(message?: string): boolean {
  if (!message) return false;
  const lower = message.toLowerCase();
  return (
    lower.includes('invalid-argument') ||
    lower.includes('failed-precondition') ||
    lower.includes('not-found')
  );
}

function isPermanentSyncError(message?: string): boolean {
  if (!message) return false;
  const lower = message.toLowerCase();
  return (
    lower.includes('permission-denied') ||
    lower.includes('missing or insufficient permissions') ||
    lower.includes('insufficient permissions') ||
    lower.includes('unauthenticated') ||
    lower.includes('not authenticated') ||
    lower.includes('invalid-argument') ||
    lower.includes('resource-exhausted') ||
    lower.includes('quota exceeded')
  );
}

export default function App() {
  const { dir, isEn, t, pickName } = useI18n();
  const { isOnline, browserOnline, simulatedOffline, setSimulatedOffline } = useOnlineStatus();

  const storageRef = useRef(createStorageAdapter());
  const syncEngineRef = useRef(new SyncEngine(storageRef.current, null));
  const cloudHydratedUidRef = useRef<string | null>(null);
  const hydrateInFlightRef = useRef(false);
  const prevBrowserOnlineRef = useRef(browserOnline);
  const autoRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoRetryAttemptRef = useRef(0);
  const autoResolveInFlightRef = useRef(false);
  const [autoResolveConflicts, setAutoResolveConflicts] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(AUTO_RESOLVE_CONFLICTS_STORAGE_KEY);
      if (saved === 'false') return false;
    } catch {
      // Ignore storage access errors in restricted browsers
    }
    return true;
  });
  const autoResolveConflictsRef = useRef(autoResolveConflicts);
  useEffect(() => {
    autoResolveConflictsRef.current = autoResolveConflicts;
  }, [autoResolveConflicts]);

  const handleToggleAutoResolveConflicts = useCallback((enabled: boolean) => {
    setAutoResolveConflicts(enabled);
    autoResolveConflictsRef.current = enabled;
    try {
      localStorage.setItem(AUTO_RESOLVE_CONFLICTS_STORAGE_KEY, enabled ? 'true' : 'false');
    } catch {
      // Ignore storage access errors
    }
  }, []);

  const [snapshot, setSnapshot] = useState<ERPStateSnapshot | null>(null);
  const snapshotRef = useRef<ERPStateSnapshot | null>(null);
  const [queue, setQueue] = useState<SyncQueueItem[]>([]);
  const queueRef = useRef<SyncQueueItem[]>([]);
  const liveSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const liveQuotaPausedRef = useRef(false);
  const [hydratedSession, setHydratedSession] = useState<{
    uid: string;
    isPrimaryAdmin: boolean;
    branchIdsKey: string;
  } | null>(null);
  const [activeSection, setActiveSection] = useState<ActiveSection>('home');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [authReady, setAuthReady] = useState(false);
  const [authProfileReady, setAuthProfileReady] = useState(false);
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [loggedInOperatorId, setLoggedInOperatorId] = useState<string | null>(null);
  const loggedInOperatorIdRef = useRef<string | null>(null);
  const [showLoginModal, setShowLoginModal] = useState(false);
  const [sessionLocked, setSessionLocked] = useState(true);
  const [accountDisabledError, setAccountDisabledError] = useState<string | null>(null);
  const [loginErrorMessage, setLoginErrorMessage] = useState<string | null>(null);
  const [activeRole, setActiveRole] = useState<UserRole>('cashier');
  const [activeBranchId, setActiveBranchId] = useState<string>('branch-muscat');
  const [activePermissions, setActivePermissions] = useState<PermissionKey[]>([]);
  const [previewUserId, setPreviewUserId] = useState<string | null>(null);
  const [consolidatedView, setConsolidatedView] = useState<boolean>(false);
  const [posInvoiceSearch, setPosInvoiceSearch] = useState<{
    query: string;
    nonce: number;
    openReceipt?: boolean;
  } | null>(null);
  const [pendingQrInvoice, setPendingQrInvoice] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      const sp = new URLSearchParams(window.location.search);
      const fromQuery = sp.get('invoice') || sp.get('inv');
      if (fromQuery?.trim()) return fromQuery.trim();
      if (window.location.hash && window.location.hash.includes('invoice=')) {
        const parsed = parseInvoiceQrScan(window.location.href);
        return parsed.invoiceNumber ?? null;
      }
    } catch {
      // Ignore malformed URLs
    }
    return null;
  });
  const [giftCardInitialSearch, setGiftCardInitialSearch] = useState<string>('');
  const [pendingQrGiftCard, setPendingQrGiftCard] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      const sp = new URLSearchParams(window.location.search);
      const fromQuery = sp.get('giftcard') || sp.get('gc');
      if (fromQuery?.trim()) return fromQuery.trim();
      if (window.location.hash && window.location.hash.includes('giftcard=')) {
        const parsed = parseGiftCardQrScan(window.location.href);
        return parsed.code ?? null;
      }
    } catch {
      // Ignore malformed URLs
    }
    return null;
  });
  const [bannerMessage, setBannerMessage] = useState<string | null>(null);

  useEffect(() => {
    loggedInOperatorIdRef.current = loggedInOperatorId;
  }, [loggedInOperatorId]);

  useEffect(() => {
    snapshotRef.current = snapshot;
  }, [snapshot]);

  useEffect(() => {
    queueRef.current = queue;
  }, [queue]);

  const resetSessionState = useCallback(() => {
    loggedInOperatorIdRef.current = null;
    setLoggedInOperatorId(null);
    setPreviewUserId(null);
    setConsolidatedView(false);
    setActiveRole('cashier');
    setActivePermissions([]);
    setActiveSection('home');
    setMobileMenuOpen(false);
    setPosInvoiceSearch(null);
    setShowLoginModal(false);
    setBannerMessage(null);
    closePrintPreview();
  }, []);

  // Initialize IndexedDB state immediately on boot (Offline-First, parallel read, skip no-op writes)
  useEffect(() => {
    let mounted = true;
    (async () => {
      const storage = storageRef.current;
      const [rawLoaded, q] = await Promise.all([
        storage.loadSnapshot(),
        storage.getQueueItems(),
      ]);
      let finalSnapshot: ERPStateSnapshot;
      if (!rawLoaded) {
        finalSnapshot = buildInitialSeedSnapshot();
        void storage.saveSnapshot(finalSnapshot);
      } else {
        const migrated = migrateLegacySnapshot(rawLoaded);
        finalSnapshot = migrated.snapshot;
        if (migrated.changed) {
          void storage.saveSnapshot(finalSnapshot);
        }
      }
      snapshotRef.current = finalSnapshot;
      if (mounted) {
        setSnapshot(finalSnapshot);
        setQueue(q);
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  // Auth readiness & RBAC profile sync (fast parallel lookup) + non-blocking background cloud hydration
  useEffect(() => {
    let cancelled = false;

    const hydrateFromCloud = async (
      user: User,
      resolvedRole: UserRole,
      resolvedBranch: string,
      resolvedAllowedBranchIds?: string[],
    ) => {
      if (hydrateInFlightRef.current) return;
      hydrateInFlightRef.current = true;
      try {
        const isAdmin = resolvedRole === 'central_admin';
        const isPrimaryAdmin =
          (user.email ?? '').trim().toLowerCase() === PRIMARY_ADMIN_EMAIL &&
          user.emailVerified === true;
        const explicitBranchIds = Array.from(
          new Set(
            [
              ...(Array.isArray(resolvedAllowedBranchIds) ? resolvedAllowedBranchIds : []),
              resolvedBranch,
            ].filter(Boolean),
          ),
        );
        const hasRestrictedScope = !isPrimaryAdmin;
        const queryBranchIds =
          explicitBranchIds.length > 0 ? explicitBranchIds : [resolvedBranch];

        const labelRead = <T,>(label: string, promise: Promise<T>): Promise<T> =>
          promise.catch((err) => {
            const msg = err instanceof Error ? err.message : String(err);
            throw new Error(`[${label}] ${msg}`);
          });

        const warnOptionalRead = (label: string) => (err: unknown) => {
          console.warn(`Optional Firestore read skipped (${label}):`, err instanceof Error ? err.message : err);
          return null;
        };

        const queryByBranchIds = async (
          colName: string,
          fieldName: string,
          branchIds: string[],
          maxDocs: number = FIRESTORE_LIMITS.operationalCollectionLimit,
        ): Promise<{ docs: QueryDocumentSnapshot[] }> => {
          const uniqueIds = Array.from(new Set(branchIds.filter(Boolean)));
          if (uniqueIds.length === 0) return { docs: [] };
          if (uniqueIds.length === 1) {
            return getDocs(
              query(collection(db, colName), where(fieldName, '==', uniqueIds[0]), limit(maxDocs)),
            );
          }
          const chunks = chunkArray(uniqueIds, FIRESTORE_LIMITS.inQueryChunkSize);
          const snaps = await Promise.all(
            chunks.map((chunk) =>
              getDocs(query(collection(db, colName), where(fieldName, 'in', chunk), limit(maxDocs))),
            ),
          );
          const byId = new Map<string, QueryDocumentSnapshot>();
          for (const s of snaps) {
            for (const d of s.docs) byId.set(d.id, d);
          }
          return { docs: Array.from(byId.values()) };
        };

        const readMaster = (colName: string) =>
          getDocs(query(collection(db, colName), limit(FIRESTORE_LIMITS.masterCollectionLimit)));

        const byBranch = (colName: string) =>
          !hasRestrictedScope
            ? getDocs(query(collection(db, colName), limit(FIRESTORE_LIMITS.operationalCollectionLimit)))
            : queryByBranchIds(colName, 'branchId', queryBranchIds);

        const [
          allBranchesSnap,
          allTaxRulesSnap,
          allCurrenciesSnap,
          allProductsSnap,
          allUsersSnap,
          scopedPartiesSnap,
          allAccountsSnap,
          scopedTreasuriesSnap,
          scopedQuotasSnap,
          scopedReceiptsSnap,
          scopedInvoicesSnap,
          scopedJournalsSnap,
          scopedLayersSnap,
          scopedExpensesSnap,
          transfersFromSnap,
          transfersToSnap,
          loyaltyConfigSnap,
          salesCommissionSnap,
          scopedRewardsSnap,
          companyProfileSnap,
          scopedShiftsSnap,
          scopedStocktakesSnap,
          scopedFixedAssetsSnap,
          scopedGiftCardsSnap,
          localQueueItems,
        ] = await Promise.all([
          labelRead(COLLECTIONS.branches, readMaster(COLLECTIONS.branches)),
          labelRead(COLLECTIONS.taxRules, readMaster(COLLECTIONS.taxRules)),
          labelRead(COLLECTIONS.currencies, readMaster(COLLECTIONS.currencies)),
          labelRead(COLLECTIONS.products, readMaster(COLLECTIONS.products)),
          isAdmin
            ? (isPrimaryAdmin
                ? labelRead(COLLECTIONS.users, readMaster(COLLECTIONS.users))
                : readMaster(COLLECTIONS.users).catch(warnOptionalRead('users')))
            : Promise.resolve(null),
          labelRead(COLLECTIONS.parties, byBranch(COLLECTIONS.parties)),
          labelRead(COLLECTIONS.accounts, readMaster(COLLECTIONS.accounts)),
          labelRead(COLLECTIONS.treasuries, byBranch(COLLECTIONS.treasuries)),
          labelRead(COLLECTIONS.branchOfflineQuotas, byBranch(COLLECTIONS.branchOfflineQuotas)),
          labelRead(COLLECTIONS.stockReceipts, byBranch(COLLECTIONS.stockReceipts)),
          labelRead(COLLECTIONS.invoices, byBranch(COLLECTIONS.invoices)),
          labelRead(COLLECTIONS.journalEntries, byBranch(COLLECTIONS.journalEntries)),
          labelRead(COLLECTIONS.inventoryLayers, byBranch(COLLECTIONS.inventoryLayers)),
          labelRead(COLLECTIONS.expenses, byBranch(COLLECTIONS.expenses)),
          !hasRestrictedScope
            ? labelRead(
                COLLECTIONS.branchTransfers,
                getDocs(query(collection(db, COLLECTIONS.branchTransfers), limit(FIRESTORE_LIMITS.operationalCollectionLimit))),
              )
            : queryByBranchIds(COLLECTIONS.branchTransfers, 'fromBranchId', queryBranchIds).catch(
                warnOptionalRead('branchTransfers:from'),
              ),
          !hasRestrictedScope
            ? Promise.resolve(null)
            : queryByBranchIds(COLLECTIONS.branchTransfers, 'toBranchId', queryBranchIds).catch(
                warnOptionalRead('branchTransfers:to'),
              ),
          getDoc(doc(db, COLLECTIONS.settings, SETTINGS_DOCS.loyalty)).catch(warnOptionalRead('settings/loyalty')),
          getDoc(doc(db, COLLECTIONS.settings, SETTINGS_DOCS.salesCommission)).catch(warnOptionalRead('settings/salesCommission')),
          byBranch(COLLECTIONS.customerRewards).catch(warnOptionalRead('customerRewards')),
          getDoc(doc(db, COLLECTIONS.settings, SETTINGS_DOCS.companyProfile)).catch(warnOptionalRead('settings/companyProfile')),
          byBranch(COLLECTIONS.registerShifts).catch(warnOptionalRead('registerShifts')),
          byBranch(COLLECTIONS.stocktakes).catch(warnOptionalRead('stocktakes')),
          byBranch(COLLECTIONS.fixedAssets).catch(warnOptionalRead('fixedAssets')),
          getDocs(
            query(
              collection(db, COLLECTIONS.giftCards),
              limit(FIRESTORE_LIMITS.operationalCollectionLimit),
            ),
          ).catch(warnOptionalRead('giftCards')),
          storageRef.current.getQueueItems(),
        ]);

        if (cancelled) return;

        const cloudBranches = allBranchesSnap.docs.map((d) => d.data() as Branch);
        const cloudTaxRules = allTaxRulesSnap.docs.map((d) => d.data() as TaxRule);
        const cloudCurrencies = allCurrenciesSnap.docs.map(
          (d) => d.data() as ERPStateSnapshot['currencies'][number],
        );
        const cloudProducts = allProductsSnap.docs.map((d) => d.data() as Product);
        const cloudUsers = allUsersSnap ? allUsersSnap.docs.map((d) => d.data() as UserProfile) : [];
        const cloudParties = scopedPartiesSnap.docs.map((d) => d.data() as Party);
        const cloudAccounts = allAccountsSnap.docs.map((d) => d.data() as Account);
        const cloudTreasuries = scopedTreasuriesSnap.docs.map((d) => d.data() as Treasury);
        const cloudQuotas = scopedQuotasSnap.docs.map(
          (d) => d.data() as ERPStateSnapshot['branchOfflineQuotas'][number],
        );
        const cloudLayers = scopedLayersSnap.docs.map((d) => d.data() as InventoryLayer);
        const cloudExpenses = scopedExpensesSnap.docs.map((d) => ({
          ...(d.data() as Expense),
          status: 'confirmed' as const,
        }));
        const cloudLoyaltyConfig =
          loyaltyConfigSnap && loyaltyConfigSnap.exists()
            ? (loyaltyConfigSnap.data() as LoyaltyRewardConfig)
            : undefined;
        const cloudSalesCommissionConfig =
          salesCommissionSnap && salesCommissionSnap.exists()
            ? (salesCommissionSnap.data() as SalesCommissionConfig)
            : undefined;
        const cloudCustomerRewards = scopedRewardsSnap
          ? scopedRewardsSnap.docs.map((d) => d.data() as CustomerReward)
          : [];
        const cloudCompanyProfile =
          companyProfileSnap && companyProfileSnap.exists()
            ? (companyProfileSnap.data() as CompanyProfile)
            : undefined;
        const cloudShifts = scopedShiftsSnap
          ? scopedShiftsSnap.docs.map((d) => d.data() as RegisterShift)
          : [];
        const cloudStocktakes = scopedStocktakesSnap
          ? scopedStocktakesSnap.docs.map((d) => d.data() as StocktakeRecord)
          : [];
        const cloudFixedAssets = scopedFixedAssetsSnap
          ? scopedFixedAssetsSnap.docs.map((d) => d.data() as FixedAsset)
          : [];
        const cloudGiftCards: GiftCard[] = scopedGiftCardsSnap
          ? await mapWithConcurrency(scopedGiftCardsSnap.docs, 10, async (gcDoc) => {
              const header = gcDoc.data() as Omit<GiftCard, 'transactions'>;
              const txSnap = await getDocs(
                query(
                  collection(db, COLLECTIONS.giftCards, gcDoc.id, SUBCOLLECTIONS.transactions),
                  limit(FIRESTORE_LIMITS.subcollectionLinesLimit),
                ),
              ).catch(() => null);
              const transactions = txSnap
                ? txSnap.docs
                    .map((tDoc) => tDoc.data() as GiftCardTransaction)
                    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
                : [];
              return { ...header, transactions } as GiftCard;
            })
          : [];

        const transferMap = new Map<string, Omit<BranchTransfer, 'allocations'>>();
        if (transfersFromSnap) {
          for (const tDoc of transfersFromSnap.docs) {
            transferMap.set(tDoc.id, tDoc.data() as Omit<BranchTransfer, 'allocations'>);
          }
        }
        if (transfersToSnap) {
          for (const tDoc of transfersToSnap.docs) {
            transferMap.set(tDoc.id, tDoc.data() as Omit<BranchTransfer, 'allocations'>);
          }
        }
        const cloudTransfers = Array.from(transferMap.values());

        // Reuse already-hydrated local lines for immutable / unchanged documents to avoid N+1 Firestore reads
        const localSnap = snapshotRef.current;
        const localReceiptsById = new Map((localSnap?.stockReceipts ?? []).map((r) => [r.id, r]));
        const localInvoicesById = new Map((localSnap?.invoices ?? []).map((i) => [i.id, i]));
        const localJournalsById = new Map((localSnap?.journalEntries ?? []).map((j) => [j.id, j]));

        const [cloudReceipts, cloudInvoices, cloudJournals] = await Promise.all([
          mapWithConcurrency(scopedReceiptsSnap.docs, 12, async (rDoc) => {
            const header = rDoc.data() as Omit<StockReceiptVoucher, 'lines'>;
            const localR = localReceiptsById.get(header.id);
            if (
              localR &&
              localR.lines.length > 0 &&
              header.status !== 'draft' &&
              localR.updatedAt === header.updatedAt
            ) {
              return { ...header, lines: localR.lines };
            }
            const linesSnap = await getDocs(
              query(
                collection(db, COLLECTIONS.stockReceipts, rDoc.id, SUBCOLLECTIONS.lines),
                limit(FIRESTORE_LIMITS.subcollectionLinesLimit),
              ),
            );
            const lines = linesSnap.docs.map((lDoc) => lDoc.data() as StockReceiptLine);
            return { ...header, lines };
          }),
          mapWithConcurrency(scopedInvoicesSnap.docs, 12, async (iDoc) => {
            const header = iDoc.data() as Omit<Invoice, 'lines'>;
            const localInv = localInvoicesById.get(header.id);
            if (
              localInv &&
              localInv.lines.length > 0 &&
              (localInv.editCount ?? 0) === (header.editCount ?? 0) &&
              (localInv.lastEditKey ?? '') === (header.lastEditKey ?? '')
            ) {
              return { ...header, lines: localInv.lines } as Invoice;
            }
            const linesSnap = await getDocs(
              query(
                collection(db, COLLECTIONS.invoices, iDoc.id, SUBCOLLECTIONS.lines),
                limit(FIRESTORE_LIMITS.subcollectionLinesLimit),
              ),
            );
            const lines = linesSnap.docs.map((lDoc) => ({
              ...(lDoc.data() as Omit<InvoiceLine, 'fifoAllocations'>),
              fifoAllocations: [],
            })) as InvoiceLine[];
            lines.sort((a, b) => a.id.localeCompare(b.id));
            return { ...header, lines } as Invoice;
          }),
          mapWithConcurrency(scopedJournalsSnap.docs, 12, async (jDoc) => {
            const header = jDoc.data() as Omit<JournalEntry, 'lines'>;
            const localJ = localJournalsById.get(header.id);
            if (localJ && localJ.lines.length > 0) {
              return { ...header, lines: localJ.lines } as JournalEntry;
            }
            const linesSnap = await getDocs(
              query(
                collection(db, COLLECTIONS.journalEntries, jDoc.id, SUBCOLLECTIONS.lines),
                limit(FIRESTORE_LIMITS.subcollectionLinesLimit),
              ),
            );
            const lines = linesSnap.docs.map((lDoc) => lDoc.data() as JournalLine);
            lines.sort((a, b) => a.id.localeCompare(b.id));
            return { ...header, lines } as JournalEntry;
          }),
        ]);

        if (cancelled) return;

        const pendingItems = localQueueItems.filter(
          (q) => q.status === 'pending' || q.status === 'conflict',
        );
        const pendingKeys = new Set(pendingItems.map((q) => q.idempotencyKey));
        const pendingInvoiceIds = new Set<string>();
        for (const q of pendingItems) {
          const invId = (q.payload as { invoiceId?: string } | null)?.invoiceId;
          if (typeof invId === 'string' && invId) pendingInvoiceIds.add(invId);
        }

        setSnapshot((prev) => {
          if (!prev) return prev;
          const mergePreserveLocal = <T,>(
            local: T[],
            cloud: T[],
            getId: (x: T) => string,
          ): T[] => {
            const map = new Map<string, T>();
            for (const item of local) map.set(getId(item), item);
            for (const item of cloud) {
              if (!map.has(getId(item))) map.set(getId(item), item);
            }
            return Array.from(map.values());
          };

          const mergeProducts = (local: Product[], cloud: Product[]): Product[] => {
            const map = new Map<string, Product>();
            for (const lp of local) map.set(lp.id, lp);
            for (const cp of cloud) {
              const existing = map.get(cp.id);
              if (!existing) {
                map.set(cp.id, cp);
                continue;
              }
              const cloudTime = cp.updatedAt ?? cp.createdAt ?? '';
              const localTime = existing.updatedAt ?? existing.createdAt ?? '';
              const cloudHasImages = Boolean(cp.images && cp.images.length > 0);
              const localHasImages = Boolean(existing.images && existing.images.length > 0);
              if (
                (cp.updatedAt && (!existing.updatedAt || cloudTime >= localTime)) ||
                (!existing.updatedAt && !cp.updatedAt && cloudHasImages && !localHasImages)
              ) {
                map.set(cp.id, {
                  ...existing,
                  ...cp,
                  images: cp.images ?? [],
                });
              }
            }
            return Array.from(map.values());
          };

          const mergedInvoicesMap = new Map<string, Invoice>();
          for (const li of prev.invoices) mergedInvoicesMap.set(li.id, li);
          for (const ci of cloudInvoices) {
            const localInv = mergedInvoicesMap.get(ci.id);
            if (
              localInv &&
              (localInv.status === 'pending_sync' ||
                pendingKeys.has(localInv.idempotencyKey) ||
                pendingInvoiceIds.has(localInv.id))
            ) {
              continue;
            }
            if (localInv) {
              const localLinesById = new Map(localInv.lines.map((l) => [l.id, l]));
              mergedInvoicesMap.set(ci.id, {
                ...ci,
                paymentBreakdown: ci.paymentBreakdown ?? localInv.paymentBreakdown,
                discountOMR: ci.discountOMR ?? localInv.discountOMR,
                lines: ci.lines.map((cl) => {
                  const ll = localLinesById.get(cl.id);
                  return {
                    ...cl,
                    discountOMR: cl.discountOMR ?? ll?.discountOMR,
                    fifoAllocations:
                      cl.fifoAllocations.length > 0
                        ? cl.fifoAllocations
                        : ll?.fifoAllocations ?? [],
                  };
                }),
              });
            } else {
              mergedInvoicesMap.set(ci.id, ci);
            }
          }
          const mergedInvoices = Array.from(mergedInvoicesMap.values()).sort((a, b) =>
            b.createdAt.localeCompare(a.createdAt),
          );

          const mergedJournalsMap = new Map<string, JournalEntry>();
          for (const lj of prev.journalEntries) mergedJournalsMap.set(lj.id, lj);
          for (const cj of cloudJournals) {
            const localJ = mergedJournalsMap.get(cj.id);
            if (localJ && localJ.status === 'pending_sync') continue;
            mergedJournalsMap.set(cj.id, cj);
          }
          const mergedJournals = Array.from(mergedJournalsMap.values()).sort((a, b) =>
            b.createdAt.localeCompare(a.createdAt),
          );

          const mergedLayersMap = new Map<string, InventoryLayer>();
          for (const ll of prev.inventoryLayers) mergedLayersMap.set(ll.id, ll);
          for (const cl of cloudLayers) {
            if (!mergedLayersMap.has(cl.id) || pendingItems.length === 0) {
              mergedLayersMap.set(cl.id, cl);
            }
          }

          const mergedExpensesMap = new Map<string, Expense>();
          for (const le of prev.expenses) mergedExpensesMap.set(le.id, le);
          for (const ce of cloudExpenses) {
            const localE = mergedExpensesMap.get(ce.id);
            if (
              localE &&
              (localE.status === 'pending_sync' || pendingKeys.has(localE.idempotencyKey))
            ) {
              continue;
            }
            mergedExpensesMap.set(ce.id, ce);
          }
          const mergedExpenses = Array.from(mergedExpensesMap.values()).sort((a, b) =>
            b.createdAt.localeCompare(a.createdAt),
          );

          const mergedTransfersMap = new Map<string, BranchTransfer>();
          for (const lt of prev.branchTransfers) mergedTransfersMap.set(lt.id, lt);
          for (const ct of cloudTransfers) {
            if (!mergedTransfersMap.has(ct.id)) {
              mergedTransfersMap.set(ct.id, { ...ct, allocations: [] });
            }
          }
          const mergedTransfers = Array.from(mergedTransfersMap.values()).sort((a, b) =>
            b.createdAt.localeCompare(a.createdAt),
          );

          const mergedUsersMap = new Map<string, UserProfile>();
          for (const lu of prev.users) mergedUsersMap.set(lu.uid, lu);
          for (const cu of cloudUsers) mergedUsersMap.set(cu.uid, cu);

          const mergedAccountsMap = new Map<string, Account>();
          for (const la of prev.accounts) mergedAccountsMap.set(la.id, la);
          for (const ca of cloudAccounts) mergedAccountsMap.set(ca.id, ca);

          const mergedTreasuriesMap = new Map<string, Treasury>();
          for (const lt of prev.treasuries) mergedTreasuriesMap.set(lt.id, lt);
          for (const ct of cloudTreasuries) mergedTreasuriesMap.set(ct.id, ct);

          const mergedRewardsMap = new Map<string, CustomerReward>();
          for (const lr of prev.customerRewards ?? []) mergedRewardsMap.set(lr.id, lr);
          for (const cr of cloudCustomerRewards) {
            const localR = mergedRewardsMap.get(cr.id);
            if (localR && pendingItems.length > 0 && (localR.status !== cr.status || localR.redeemedInvoiceId)) {
              continue;
            }
            mergedRewardsMap.set(cr.id, cr);
          }
          const mergedRewards = Array.from(mergedRewardsMap.values()).sort((a, b) =>
            b.createdAt.localeCompare(a.createdAt),
          );

          const resolvedLoyaltyConfig =
            cloudLoyaltyConfig &&
            (!prev.loyaltyConfig?.updatedAt || cloudLoyaltyConfig.updatedAt >= prev.loyaltyConfig.updatedAt)
              ? cloudLoyaltyConfig
              : prev.loyaltyConfig;

          const resolvedSalesCommissionConfig =
            cloudSalesCommissionConfig &&
            (!prev.salesCommissionConfig?.updatedAt ||
              cloudSalesCommissionConfig.updatedAt >= prev.salesCommissionConfig.updatedAt)
              ? cloudSalesCommissionConfig
              : prev.salesCommissionConfig;

          const resolvedCompanyProfile =
            cloudCompanyProfile &&
            (!prev.companyProfile?.updatedAt ||
              (cloudCompanyProfile.updatedAt ?? '') >= prev.companyProfile.updatedAt)
              ? {
                  ...prev.companyProfile,
                  ...cloudCompanyProfile,
                  logoDataUrl: cloudCompanyProfile.logoDataUrl?.trim()
                    ? cloudCompanyProfile.logoDataUrl
                    : prev.companyProfile?.logoDataUrl || DEFAULT_COMPANY_LOGO_URL,
                }
              : prev.companyProfile;

          const mergedShiftsMap = new Map<string, RegisterShift>();
          for (const ls of prev.registerShifts ?? []) mergedShiftsMap.set(ls.id, ls);
          for (const cs of cloudShifts) {
            const localS = mergedShiftsMap.get(cs.id);
            if (!localS) {
              mergedShiftsMap.set(cs.id, cs);
              continue;
            }
            if (pendingItems.length > 0 && localS.status === 'closed' && cs.status === 'open') {
              continue;
            }
            if (
              (cs.status === 'closed' && localS.status === 'open') ||
              (cs.status === localS.status && cs.salesCount >= localS.salesCount)
            ) {
              mergedShiftsMap.set(cs.id, cs);
            }
          }
          const mergedShifts = Array.from(mergedShiftsMap.values()).sort((a, b) =>
            b.openedAt.localeCompare(a.openedAt),
          );

          const mergedStocktakes = mergePreserveLocal(
            prev.stocktakes ?? [],
            cloudStocktakes,
            (x) => x.id,
          ).sort((a, b) => b.createdAt.localeCompare(a.createdAt));

          const mergedAssetsMap = new Map<string, FixedAsset>();
          for (const la of prev.fixedAssets ?? []) mergedAssetsMap.set(la.id, la);
          for (const ca of cloudFixedAssets) {
            const localA = mergedAssetsMap.get(ca.id);
            if (!localA) {
              mergedAssetsMap.set(ca.id, ca);
              continue;
            }
            if (Number(ca.accumulatedDepOMR) >= Number(localA.accumulatedDepOMR)) {
              mergedAssetsMap.set(ca.id, ca);
            }
          }
          const mergedFixedAssets = Array.from(mergedAssetsMap.values()).sort((a, b) =>
            b.createdAt.localeCompare(a.createdAt),
          );

          const mergedGiftCardsMap = new Map<string, GiftCard>();
          for (const lgc of prev.giftCards ?? []) mergedGiftCardsMap.set(lgc.id, lgc);
          for (const cgc of cloudGiftCards) {
            const localGc = mergedGiftCardsMap.get(cgc.id);
            if (localGc && pendingItems.length > 0 && (localGc.updatedAt ?? '') > (cgc.updatedAt ?? '')) {
              continue;
            }
            mergedGiftCardsMap.set(cgc.id, cgc);
          }
          const mergedGiftCards = Array.from(mergedGiftCardsMap.values()).sort((a, b) =>
            b.issuedAt.localeCompare(a.issuedAt),
          );

          const nextSnap: ERPStateSnapshot = {
            ...prev,
            companyProfile: resolvedCompanyProfile,
            loyaltyConfig: resolvedLoyaltyConfig,
            salesCommissionConfig: resolvedSalesCommissionConfig,
            branches:
              cloudBranches.length > 0
                ? [...cloudBranches].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
                : prev.branches,
            taxRules: mergePreserveLocal(prev.taxRules, cloudTaxRules, (x) => x.id),
            currencies: ensureGccCurrencies(
              mergePreserveLocal(prev.currencies, cloudCurrencies, (x) => x.id),
            ),
            products: mergeProducts(prev.products, cloudProducts),
            users: isAdmin ? Array.from(mergedUsersMap.values()) : prev.users,
            parties: mergePreserveLocal(prev.parties, cloudParties, (x) => x.id),
            customerRewards: mergedRewards,
            accounts: Array.from(mergedAccountsMap.values()),
            treasuries: Array.from(mergedTreasuriesMap.values()),
            branchOfflineQuotas: mergePreserveLocal(
              prev.branchOfflineQuotas,
              cloudQuotas,
              (x) => x.id,
            ),
            stockReceipts: mergePreserveLocal(
              prev.stockReceipts ?? [],
              cloudReceipts,
              (x) => x.id,
            ),
            registerShifts: mergedShifts,
            stocktakes: mergedStocktakes,
            fixedAssets: mergedFixedAssets,
            giftCards: mergedGiftCards,
            invoices: mergedInvoices,
            journalEntries: mergedJournals,
            inventoryLayers: Array.from(mergedLayersMap.values()),
            expenses: mergedExpenses,
            branchTransfers: mergedTransfers,
            lastSyncedAt: new Date().toISOString(),
          };
          snapshotRef.current = nextSnap;
          void storageRef.current.saveSnapshot(nextSnap);
          return nextSnap;
        });
        cloudHydratedUidRef.current = user.uid;
        if (!cancelled) {
          setHydratedSession({
            uid: user.uid,
            isPrimaryAdmin,
            branchIdsKey: [...queryBranchIds].sort().join(','),
          });
        }
      } catch (hydrationErr) {
        console.warn('Cloud hydration failed:', hydrationErr);
        if (resolvedRole === 'central_admin') {
          setBannerMessage(
            `تعذر تحديث البيانات من قاعدة Firestore السحابية (${hydrationErr instanceof Error ? hydrationErr.message : 'خطأ اتصال'}). يتم عرض البيانات المحلية مؤقتاً.`,
          );
        }
      } finally {
        hydrateInFlightRef.current = false;
      }
    };

    const unsub = onAuthStateChanged(auth, async (user) => {
      setAuthUser(user);

      if (user) {
        setAuthProfileReady(false);
        setLoginErrorMessage(null);
        setAccountDisabledError(null);
        syncEngineRef.current.setRemoteProvider(new FirestoreRemoteCommitProvider());
        const userEmail = (user.email ?? '').trim().toLowerCase();
        const isBootstrapAdmin = userEmail === 'almqbali-2006@hotmail.com' && user.emailVerified === true;
        const isBrowserOnline = typeof navigator === 'undefined' ? true : navigator.onLine;

        // Immediately fall back offline without waiting on network timeouts
        if (!isBrowserOnline) {
          if (isBootstrapAdmin) {
            setActiveRole('central_admin');
            setActivePermissions([...DEFAULT_ROLE_PERMISSIONS.central_admin]);
            loggedInOperatorIdRef.current = null;
            setLoggedInOperatorId(null);
            setPreviewUserId(null);
            setSessionLocked(false);
            setShowLoginModal(false);
            setBannerMessage(
              'الجهاز غير متصل بالإنترنت حالياً. يعمل النظام بالبيانات المحلية وسيتم التحديث تلقائياً فور عودة الاتصال.',
            );
          } else {
            resetSessionState();
            setAccountDisabledError(
              'تعذر التحقق من صلاحيات هذا الحساب حالياً لعدم توفر اتصال بالخادم. يرجى المحاولة لاحقاً أو تسجيل الدخول باسم المستخدم وكلمة المرور.',
            );
            setSessionLocked(true);
          }
          setAuthProfileReady(true);
          setAuthReady(true);
          return;
        }

        // Run connectivity check in background (non-blocking) for diagnostics
        void testFirestoreConnection();

        try {
          const assignId = userEmail ? emailToAssignmentId(userEmail) : null;
          type UserAssignmentDoc = {
            role?: UserRole;
            branchId?: string;
            allowedBranchIds?: string[];
            permissions?: PermissionKey[];
            active?: boolean;
            displayName?: string;
          };

          const userRef = doc(db, 'users', user.uid);
          // Fetch assignment and user profile in parallel (cuts auth latency in half)
          const [assignSnap, userSnap] = await Promise.all([
            assignId
              ? getDoc(doc(db, 'userAssignments', assignId)).catch(() => null)
              : Promise.resolve(null),
            getDoc(userRef),
          ]);

          const assignmentData: UserAssignmentDoc | null =
            assignSnap && assignSnap.exists() ? (assignSnap.data() as UserAssignmentDoc) : null;

          let resolvedRole: UserRole;
          let resolvedBranch: string;
          let resolvedAllowedBranchIds: string[] | undefined;
          let resolvedPerms: PermissionKey[];

          if (!userSnap.exists()) {
            if (!isBootstrapAdmin && !assignmentData) {
              resetSessionState();
              setAccountDisabledError(
                'هذا الحساب غير مصرح له بالدخول إلى النظام. يرجى التواصل مع مدير النظام لإضافة بريدك الإلكتروني ومنحك الصلاحيات.',
              );
              setSessionLocked(true);
              return;
            }
            if (!isBootstrapAdmin && assignmentData?.active === false) {
              resetSessionState();
              setAccountDisabledError(
                'هذا الحساب موقوف حالياً من قبل مدير النظام. يرجى مراجعة الإدارة أو تسجيل الدخول بحساب آخر.',
              );
              setSessionLocked(true);
              return;
            }
            resolvedRole = isBootstrapAdmin
              ? 'central_admin'
              : assignmentData?.role ?? 'cashier';
            resolvedBranch = assignmentData?.branchId ?? 'branch-muscat';
            resolvedAllowedBranchIds = isBootstrapAdmin
              ? undefined
              : assignmentData?.allowedBranchIds;
            resolvedPerms = isBootstrapAdmin
              ? DEFAULT_ROLE_PERMISSIONS.central_admin
              : assignmentData?.permissions ?? DEFAULT_ROLE_PERMISSIONS[resolvedRole];

            await setDoc(userRef, {
              uid: user.uid,
              email: userEmail,
              displayName: assignmentData?.displayName || user.displayName || 'مستخدم TURTLE ERP',
              role: resolvedRole,
              branchId: resolvedBranch,
              ...(resolvedAllowedBranchIds ? { allowedBranchIds: resolvedAllowedBranchIds } : {}),
              permissions: resolvedPerms,
              ...(assignId && assignmentData && !isBootstrapAdmin ? { assignmentDocId: assignId } : {}),
              active: assignmentData?.active ?? true,
              createdAt: new Date().toISOString(),
            });
          } else {
            const data = userSnap.data() as UserProfile;
            if (!isBootstrapAdmin && (assignmentData?.active === false || data.active === false)) {
              resetSessionState();
              setAccountDisabledError(
                'هذا الحساب موقوف حالياً من قبل مدير النظام. يرجى مراجعة الإدارة أو تسجيل الدخول بحساب آخر.',
              );
              setSessionLocked(true);
              return;
            }
            resolvedRole = assignmentData?.role ?? data.role ?? 'cashier';
            resolvedBranch = assignmentData?.branchId ?? data.branchId ?? 'branch-muscat';
            resolvedAllowedBranchIds = isBootstrapAdmin
              ? undefined
              : assignmentData?.allowedBranchIds ?? data.allowedBranchIds;
            resolvedPerms =
              assignmentData?.permissions ??
              data.permissions ??
              DEFAULT_ROLE_PERMISSIONS[resolvedRole] ??
              DEFAULT_ROLE_PERMISSIONS.cashier;
          }

          setActiveRole(resolvedRole);
          setActiveBranchId(resolvedBranch);
          setActivePermissions(resolvedPerms);
          loggedInOperatorIdRef.current = null;
          setLoggedInOperatorId(null);
          setPreviewUserId(null);
          setSessionLocked(false);
          setShowLoginModal(false);

          // Unlock UI immediately; sync cloud collections smoothly in the background
          setAuthProfileReady(true);
          setAuthReady(true);
          void hydrateFromCloud(user, resolvedRole, resolvedBranch, resolvedAllowedBranchIds);
          return;
        } catch (authErr) {
          const unavailable = isFirestoreUnavailableError(authErr);
          if (isBootstrapAdmin) {
            setActiveRole('central_admin');
            setActivePermissions([...DEFAULT_ROLE_PERMISSIONS.central_admin]);
            loggedInOperatorIdRef.current = null;
            setLoggedInOperatorId(null);
            setPreviewUserId(null);
            setSessionLocked(false);
            setShowLoginModal(false);
            if (unavailable) {
              setBannerMessage(
                'تعذر الوصول إلى قاعدة Firestore السحابية مؤقتاً. يعمل النظام بالبيانات المحلية وسيتم التحديث تلقائياً فور استقرار الاتصال.',
              );
            }
          } else {
            resetSessionState();
            setAccountDisabledError(
              unavailable
                ? 'تعذر التحقق من صلاحيات هذا الحساب حالياً لعدم توفر اتصال بالخادم. يرجى المحاولة لاحقاً أو تسجيل الدخول باسم المستخدم وكلمة المرور.'
                : 'تعذر التحقق من صلاحيات هذا الحساب في قاعدة البيانات. يرجى المحاولة لاحقاً أو تسجيل الدخول باسم المستخدم وكلمة المرور.',
            );
            setSessionLocked(true);
          }
        } finally {
          setAuthProfileReady(true);
          setAuthReady(true);
        }
      } else {
        cloudHydratedUidRef.current = null;
        liveQuotaPausedRef.current = false;
        setHydratedSession(null);
        syncEngineRef.current.setRemoteProvider(null);
        setAccountDisabledError(null);
        if (!loggedInOperatorIdRef.current) {
          resetSessionState();
          setSessionLocked(true);
        }
        setAuthProfileReady(true);
        setAuthReady(true);
      }
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, [resetSessionState]);

  // Force automatic database connection for non-admin users (only central_admin may simulate disconnect)
  useEffect(() => {
    if ((activeRole !== 'central_admin' || Boolean(previewUserId)) && simulatedOffline) {
      setSimulatedOffline(false);
    }
  }, [activeRole, previewUserId, simulatedOffline, setSimulatedOffline]);

  // Automatically verify & restore Firestore connection whenever online and authenticated
  useEffect(() => {
    const cameBackOnline = !prevBrowserOnlineRef.current && browserOnline;
    prevBrowserOnlineRef.current = browserOnline;
    if (browserOnline && !simulatedOffline && authUser) {
      syncEngineRef.current.setRemoteProvider(new FirestoreRemoteCommitProvider());
      if (cameBackOnline && cloudHydratedUidRef.current !== authUser.uid) {
        void testFirestoreConnection(true);
      }
    }
  }, [browserOnline, simulatedOffline, authUser]);

  const authUserUid = authUser?.uid ?? null;
  const hydratedUid = hydratedSession?.uid ?? null;
  const hydratedIsPrimaryAdmin = hydratedSession?.isPrimaryAdmin ?? false;
  const hydratedBranchIdsKey = hydratedSession?.branchIdsKey ?? '';
  const canViewGiftCardsLive =
    hydratedIsPrimaryAdmin ||
    activeRole === 'central_admin' ||
    activePermissions.includes('gift_cards_view') ||
    activePermissions.includes('gift_cards_redeem') ||
    activePermissions.includes('gift_cards_manage') ||
    activePermissions.includes('gift_cards_reports');

  // Live real-time Firestore sync across devices for all users & permissions (skips initial snapshot burst)
  useEffect(() => {
    if (
      !authReady ||
      !authProfileReady ||
      !authUserUid ||
      !isOnline ||
      hydratedUid !== authUserUid ||
      liveQuotaPausedRef.current
    ) {
      return;
    }

    const branchIds = hydratedBranchIdsKey
      ? hydratedBranchIdsKey.split(',').filter(Boolean)
      : [];

    const scheduleLivePersist = (nextSnap: ERPStateSnapshot) => {
      if (liveSaveTimerRef.current) {
        clearTimeout(liveSaveTimerRef.current);
      }
      liveSaveTimerRef.current = setTimeout(() => {
        liveSaveTimerRef.current = null;
        void storageRef.current.saveSnapshot(nextSnap);
      }, 800);
    };

    const unsub = startLiveCloudSync({
      isPrimaryAdmin: hydratedIsPrimaryAdmin,
      authUserUid,
      branchIds,
      canViewGiftCards: canViewGiftCardsLive,
      getPendingKeys: () => {
        const keys = new Set<string>();
        for (const item of queueRef.current) {
          if (item.status !== 'confirmed') {
            if (item.idempotencyKey) keys.add(item.idempotencyKey);
          }
        }
        return keys;
      },
      getPendingInvoiceIds: () => {
        const ids = new Set<string>();
        for (const item of queueRef.current) {
          if (item.status === 'confirmed') continue;
          if (item.opType === 'edit_invoice' || item.opType === 'delete_invoice') {
            const payload = item.payload as { invoiceId?: string } | null | undefined;
            if (payload?.invoiceId) ids.add(payload.invoiceId);
          }
        }
        return ids;
      },
      onUpdateSnapshot: (updater) => {
        setSnapshot((prev) => {
          if (!prev) return prev;
          const nextSnap = updater(prev);
          if (!nextSnap) return prev;
          snapshotRef.current = nextSnap;
          scheduleLivePersist(nextSnap);
          return nextSnap;
        });
      },
      onUserProfileUpdated: (profile) => {
        if (!hydratedIsPrimaryAdmin && profile.active === false) {
          resetSessionState();
          setAccountDisabledError(
            'هذا الحساب موقوف حالياً من قبل مدير النظام. يرجى مراجعة الإدارة أو تسجيل الدخول بحساب آخر.',
          );
          setSessionLocked(true);
          void logOut();
          return;
        }
        const nextRole = profile.role ?? 'cashier';
        const nextPerms =
          profile.permissions ??
          DEFAULT_ROLE_PERMISSIONS[nextRole] ??
          DEFAULT_ROLE_PERMISSIONS.cashier;
        const nextAllowed = Array.from(
          new Set(
            [
              ...(Array.isArray(profile.allowedBranchIds) ? profile.allowedBranchIds : []),
              profile.branchId,
            ].filter(Boolean),
          ),
        );
        const nextBranchIdsKey = [...nextAllowed].sort().join(',');

        setActiveRole(nextRole);
        setActivePermissions(nextPerms);
        setActiveBranchId((prevBranch) =>
          nextAllowed.length > 0 && !nextAllowed.includes(prevBranch)
            ? profile.branchId || nextAllowed[0]
            : prevBranch,
        );
        if (nextRole !== 'central_admin') {
          setConsolidatedView(false);
        }
        setHydratedSession((prev) =>
          prev && prev.uid === authUserUid && prev.branchIdsKey !== nextBranchIdsKey
            ? { ...prev, branchIdsKey: nextBranchIdsKey }
            : prev,
        );
      },
      onQuotaExceeded: (msg) => {
        liveQuotaPausedRef.current = true;
        setBannerMessage(
          `تم إيقاف المزامنة الحية مؤقتاً بسبب تجاوز حصة قاعدة البيانات (${msg || 'Quota exceeded'}). سيتم إعادة التفعيل عند الترقية أو في اليوم التالي.`,
        );
      },
    });

    return () => {
      unsub();
      if (liveSaveTimerRef.current) {
        clearTimeout(liveSaveTimerRef.current);
        liveSaveTimerRef.current = null;
      }
    };
  }, [
    authReady,
    authProfileReady,
    authUserUid,
    isOnline,
    hydratedUid,
    hydratedIsPrimaryAdmin,
    hydratedBranchIdsKey,
    canViewGiftCardsLive,
    resetSessionState,
  ]);

  const handleFlushSync = useCallback(async (options?: { silent?: boolean }) => {
    const currentSnapshot = snapshotRef.current ?? snapshot;
    if (!currentSnapshot) return;
    const isSilent = Boolean(options?.silent);
    const allowAdminSyncBanner = !isSilent && activeRole === 'central_admin' && !previewUserId;
    if (!isOnline) {
      if (allowAdminSyncBanner) {
        setBannerMessage('تعذر المزامنة: الجهاز في وضع عدم الاتصال حالياً. سيتم الرفع تلقائياً فور عودة الاتصال.');
      }
      return;
    }
    if (!authUser) {
      if (allowAdminSyncBanner) {
        setBannerMessage('يرجى تسجيل الدخول بحساب Google لمزامنة العمليات المحلية مع القاعدة المركزية.');
      }
      return;
    }

    if (!syncEngineRef.current.hasRemoteProvider()) {
      syncEngineRef.current.setRemoteProvider(new FirestoreRemoteCommitProvider());
    }

    const res = await syncEngineRef.current.flushSyncQueue(currentSnapshot, isOnline, {
      autoResolveConflicts: autoResolveConflictsRef.current,
      continueOnBlockedError: isItemLevelBlockedError,
    });
    setQueue(res.queue);
    if (res.resolvedConflictInvoiceIds.length > 0 && isOnline && authUser) {
      void Promise.allSettled(
        res.resolvedConflictInvoiceIds.map((invId) =>
          updateDoc(doc(db, 'invoices', invId), { status: 'confirmed' }),
        ),
      );
    }
    if (res.syncedCount > 0 || res.conflictCount > 0) {
      autoRetryAttemptRef.current = 0;
      setSnapshot((prev) => {
        if (!prev) return res.snapshot;
        const reconciled = reconcileConfirmedQueueStatuses(prev, res.queue, res.snapshot.lastSyncedAt);
        if (reconciled.changed) {
          snapshotRef.current = reconciled.snapshot;
          void storageRef.current.saveSnapshot(reconciled.snapshot);
          return reconciled.snapshot;
        }
        return prev;
      });
    }
    if (res.failedCount > 0 && isQuotaExceededError(res.lastErrorMessage) && activeRole === 'central_admin' && !previewUserId) {
      setBannerMessage(
        `تم إيقاف المزامنة التلقائية مؤقتاً بسبب تجاوز حصة قاعدة البيانات (${res.lastErrorMessage ?? 'Quota exceeded'}). سيتم إعادة التفعيل عند الترقية أو في اليوم التالي.`,
      );
      return;
    }
    if (res.failedCount > 0 && isPermanentSyncError(res.lastErrorMessage) && activeRole === 'central_admin' && !previewUserId) {
      setBannerMessage(
        `تعذر رفع العملية إلى قاعدة البيانات السحابية: ${res.lastErrorMessage ?? 'خطأ صلاحيات'}. ستستمر المحاولة التلقائية بهدوء في الخلفية.`,
      );
      return;
    }
    if (allowAdminSyncBanner && (res.syncedCount > 0 || res.conflictCount > 0 || res.failedCount > 0)) {
      const parts: string[] = [];
      if (res.syncedCount > 0) parts.push(`${res.syncedCount} عمليات مؤكدة مركزياً`);
      if (res.resolvedConflictCount > 0) {
        parts.push(`منها ${res.resolvedConflictCount} تعارض عولج تلقائياً`);
      }
      if (res.conflictCount > 0) parts.push(`${res.conflictCount} تعارض مخزون بانتظار المراجعة`);
      if (res.failedCount > 0) {
        parts.push(
          `${res.failedCount} عمليات فشلت${res.lastErrorMessage ? ` (${res.lastErrorMessage})` : ''} — ستستمر إعادة المحاولة تلقائياً`,
        );
      }
      setBannerMessage(`نتيجة المزامنة: ${parts.join(' · ')}.`);
    }
  }, [snapshot, isOnline, authUser, activeRole, previewUserId]);

  const handleResolveConflict = useCallback(
    async (
      queueItemId: string,
      resolutionNote: string,
    ): Promise<{ resolved: boolean; errorMessage?: string }> => {
      if (!snapshot) return { resolved: false, errorMessage: 'قاعدة البيانات غير جاهزة' };
      const res = await syncEngineRef.current.resolveConflictItem(
        snapshot,
        queueItemId,
        resolutionNote,
        isOnline && Boolean(authUser),
      );
      setSnapshot(res.snapshot);
      setQueue(res.queue);
      if (res.resolved && res.resolvedInvoiceId && isOnline && authUser) {
        try {
          await updateDoc(doc(db, 'invoices', res.resolvedInvoiceId), { status: 'confirmed' });
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `invoices/${res.resolvedInvoiceId}`);
        }
      }
      return { resolved: res.resolved, errorMessage: res.errorMessage };
    },
    [snapshot, isOnline, authUser],
  );

  const handleResolveAllConflicts = useCallback(
    async (
      resolutionNote: string,
    ): Promise<{ resolvedCount: number; failedCount: number; errorMessage?: string }> => {
      if (!snapshot) return { resolvedCount: 0, failedCount: 0 };
      const conflictIds = queue.filter((q) => q.status === 'conflict').map((q) => q.id);
      let workingSnapshot = snapshot;
      let latestQueue = queue;
      let resolvedCount = 0;
      let failedCount = 0;
      let lastErr: string | undefined;

      for (const id of conflictIds) {
        const res = await syncEngineRef.current.resolveConflictItem(
          workingSnapshot,
          id,
          resolutionNote,
          isOnline && Boolean(authUser),
        );
        workingSnapshot = res.snapshot;
        latestQueue = res.queue;
        if (res.resolved) {
          resolvedCount++;
          if (res.resolvedInvoiceId && isOnline && authUser) {
            try {
              await updateDoc(doc(db, 'invoices', res.resolvedInvoiceId), { status: 'confirmed' });
            } catch (err) {
              handleFirestoreError(err, OperationType.UPDATE, `invoices/${res.resolvedInvoiceId}`);
            }
          }
        } else {
          failedCount++;
          lastErr = res.errorMessage;
        }
      }

      setSnapshot(workingSnapshot);
      setQueue(latestQueue);
      return { resolvedCount, failedCount, errorMessage: lastErr };
    },
    [snapshot, queue, isOnline, authUser],
  );

  const handleRetryQueueItem = useCallback(
    async (queueItemId: string) => {
      if (!snapshot) return;
      const allowAdminSyncBanner = activeRole === 'central_admin' && !previewUserId;
      if (!isOnline || !authUser) {
        if (allowAdminSyncBanner) {
          setBannerMessage('يرجى الاتصال بالإنترنت وتسجيل الدخول لإعادة محاولة المزامنة.');
        }
        return;
      }
      const res = await syncEngineRef.current.retryQueueItem(snapshot, queueItemId, true, {
        autoResolveConflicts: autoResolveConflictsRef.current,
        continueOnBlockedError: isItemLevelBlockedError,
      });
      setSnapshot(res.snapshot);
      setQueue(res.queue);
      if (res.resolvedConflictInvoiceIds.length > 0 && isOnline && authUser) {
        void Promise.allSettled(
          res.resolvedConflictInvoiceIds.map((invId) =>
            updateDoc(doc(db, 'invoices', invId), { status: 'confirmed' }),
          ),
        );
      }
      if (allowAdminSyncBanner) {
        if (res.failedCount > 0) {
          setBannerMessage(`تعذرت إعادة المحاولة: ${res.lastErrorMessage ?? 'خطأ في الاتصال بالخادم'}.`);
        } else if (res.syncedCount > 0 || res.conflictCount > 0) {
          setBannerMessage(
            `اكتملت إعادة المحاولة: ${res.syncedCount} مؤكدة${res.resolvedConflictCount > 0 ? ` (منها ${res.resolvedConflictCount} تعارض عولج تلقائياً)` : ''}${res.conflictCount > 0 ? ` · ${res.conflictCount} تعارض بانتظار المراجعة` : ''}.`,
          );
        }
      }
    },
    [snapshot, isOnline, authUser, activeRole, previewUserId],
  );

  // Automatic non-stop queue flush & continuous capped exponential backoff retry
  useEffect(() => {
    if (autoRetryTimerRef.current) {
      clearTimeout(autoRetryTimerRef.current);
      autoRetryTimerRef.current = null;
    }

    const pendingItems = queue.filter(
      (q) =>
        q.status === 'pending' ||
        q.status === 'syncing' ||
        (q.status === 'conflict' && !q.confirmedAt),
    );
    const confirmedConflictItems = queue.filter(
      (q) => q.status === 'conflict' && Boolean(q.confirmedAt),
    );

    if (
      autoResolveConflicts &&
      confirmedConflictItems.length > 0 &&
      !autoResolveInFlightRef.current &&
      snapshot
    ) {
      autoResolveInFlightRef.current = true;
      void handleResolveAllConflicts(AUTO_CONFLICT_RESOLUTION_NOTE).finally(() => {
        autoResolveInFlightRef.current = false;
      });
    }

    if (pendingItems.length === 0) {
      autoRetryAttemptRef.current = 0;
      return;
    }
    if (!isOnline || !authUser || !snapshot) {
      return;
    }

    const hasFreshPending = pendingItems.some((q) => q.retryCount === 0);
    if (hasFreshPending) {
      void handleFlushSync({ silent: true });
      return;
    }

    // Stop automatic retries only when Firestore daily quota is exhausted
    const hasQuotaError = pendingItems.some((q) => isQuotaExceededError(q.errorMessage));
    if (hasQuotaError) {
      return;
    }

    const hasSlowCooldownError = pendingItems.some((q) => isPermanentSyncError(q.errorMessage));
    const cappedIdx = Math.min(autoRetryAttemptRef.current, AUTO_SYNC_BACKOFF_MS.length - 1);
    const delayMs = hasSlowCooldownError
      ? AUTO_SYNC_PERMANENT_COOLDOWN_MS
      : AUTO_SYNC_BACKOFF_MS[cappedIdx];

    autoRetryTimerRef.current = setTimeout(() => {
      autoRetryTimerRef.current = null;
      autoRetryAttemptRef.current = Math.min(
        autoRetryAttemptRef.current + 1,
        AUTO_SYNC_BACKOFF_MS.length - 1,
      );
      void handleFlushSync({ silent: true });
    }, delayMs);

    return () => {
      if (autoRetryTimerRef.current) {
        clearTimeout(autoRetryTimerRef.current);
        autoRetryTimerRef.current = null;
      }
    };
  }, [isOnline, authUser, queue, snapshot, autoResolveConflicts, handleFlushSync, handleResolveAllConflicts]);

  // Reset retry budget and immediately flush when network reconnects or user returns to the tab
  useEffect(() => {
    if (!isOnline || !authUser) return;
    const flushNow = () => {
      autoRetryAttemptRef.current = 0;
      void handleFlushSync({ silent: true });
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        flushNow();
      }
    };
    window.addEventListener('online', flushNow);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('online', flushNow);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [isOnline, authUser, handleFlushSync]);

  const handleEnqueueAndApply = async (
    opType: SyncQueueItem['opType'],
    payload: QueuePayload,
    baseSnapshot?: ERPStateSnapshot,
    options?: { allowOutOfStockSale?: boolean; isCentralAdmin?: boolean },
  ): Promise<ERPStateSnapshot | undefined> => {
    const sourceSnapshot = baseSnapshot ?? snapshotRef.current ?? snapshot;
    if (!sourceSnapshot) return undefined;
    const { snapshot: updatedSnapshot, queueItem } = await syncEngineRef.current.enqueueAndApplyLocal(
      sourceSnapshot,
      {
        idempotencyKey: payload.idempotencyKey,
        branchId: activeBranchId,
        userId: authUser?.uid ?? 'local-operator',
        opType,
        payload,
        isOfflineMode: !isOnline,
        allowOutOfStockSale: options?.allowOutOfStockSale,
        isCentralAdmin: options?.isCentralAdmin,
      },
    );

    // Update UI immediately after durable IndexedDB write (zero perceived network lag)
    snapshotRef.current = updatedSnapshot;
    setSnapshot(updatedSnapshot);
    setQueue((prev) =>
      prev.some((q) => q.id === queueItem.id) ? prev : [...prev, queueItem],
    );

    if (isOnline && authUser) {
      if (!syncEngineRef.current.hasRemoteProvider()) {
        syncEngineRef.current.setRemoteProvider(new FirestoreRemoteCommitProvider());
      }
      // Flush directly to Firestore in background without blocking checkout/entry UI
      void syncEngineRef.current
        .flushSyncQueue(updatedSnapshot, true, {
          autoResolveConflicts: autoResolveConflictsRef.current,
          continueOnBlockedError: isItemLevelBlockedError,
        })
        .then((flushRes) => {
          setQueue(flushRes.queue);
          if (flushRes.resolvedConflictInvoiceIds.length > 0 && isOnline && authUser) {
            void Promise.allSettled(
              flushRes.resolvedConflictInvoiceIds.map((invId) =>
                updateDoc(doc(db, 'invoices', invId), { status: 'confirmed' }),
              ),
            );
          }
          if (flushRes.syncedCount > 0 || flushRes.conflictCount > 0) {
            autoRetryAttemptRef.current = 0;
            setSnapshot((prev) => {
              if (!prev) return flushRes.snapshot;
              const reconciled = reconcileConfirmedQueueStatuses(
                prev,
                flushRes.queue,
                flushRes.snapshot.lastSyncedAt,
              );
              if (reconciled.changed) {
                snapshotRef.current = reconciled.snapshot;
                void storageRef.current.saveSnapshot(reconciled.snapshot);
                return reconciled.snapshot;
              }
              return prev;
            });
          }
          if (flushRes.failedCount > 0) {
            const quotaHit = isQuotaExceededError(flushRes.lastErrorMessage);
            const permanent = isPermanentSyncError(flushRes.lastErrorMessage);
            setBannerMessage(
              quotaHit
                ? `تم الحفظ محلياً وتوقفت المزامنة التلقائية مؤقتاً بسبب تجاوز حصة قاعدة البيانات (${flushRes.lastErrorMessage ?? 'Quota exceeded'}).`
                : permanent
                  ? `تنبيه: تم الحفظ محلياً فقط، وتعذر رفع العملية إلى قاعدة Firestore (${flushRes.lastErrorMessage ?? 'خطأ صلاحيات'}). ستستمر المحاولة التلقائية بهدوء.`
                  : `تم الحفظ محلياً وجاري إعادة الرفع تلقائياً إلى قاعدة البيانات السحابية${flushRes.lastErrorMessage ? ` (${flushRes.lastErrorMessage})` : ''}.`,
            );
          }
        })
        .catch((err) => {
          console.warn('Background sync flush failed:', err);
        });
    } else if (!authUser) {
      setBannerMessage(
        'تم حفظ العملية محلياً على هذا الجهاز فقط. يرجى تسجيل الدخول بحساب Google المعتمد لمزامنتها مع قاعدة البيانات السحابية.',
      );
    }

    return updatedSnapshot;
  };

  const loggedInOperator = useMemo(
    () =>
      loggedInOperatorId && snapshot
        ? snapshot.users.find((u) => u.uid === loggedInOperatorId && u.active) ?? null
        : null,
    [loggedInOperatorId, snapshot],
  );

  useEffect(() => {
    if (!pendingQrInvoice || !snapshot || snapshot.invoices.length === 0) return;
    const isAuthReady = isSessionAuthorized({
      hasGoogleUser: Boolean(authUser),
      hasActiveOperator: Boolean(loggedInOperator),
      sessionLocked,
      accountDisabled: Boolean(accountDisabledError),
    });
    if (!isAuthReady) return;

    const code = pendingQrInvoice;
    setPendingQrInvoice(null);
    setPosInvoiceSearch({ query: code, nonce: Date.now(), openReceipt: true });
    setActiveSection('pos');

    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('invoice');
      url.searchParams.delete('inv');
      window.history.replaceState({}, '', url.pathname + (url.search || '') + (url.hash || ''));
    } catch {
      // Ignore history API restrictions in embedded frames
    }
  }, [pendingQrInvoice, authUser, loggedInOperator, sessionLocked, accountDisabledError, snapshot]);

  useEffect(() => {
    if (!pendingQrGiftCard || !snapshot) return;
    const isAuthReady = isSessionAuthorized({
      hasGoogleUser: Boolean(authUser),
      hasActiveOperator: Boolean(loggedInOperator),
      sessionLocked,
      accountDisabled: Boolean(accountDisabledError),
    });
    if (!isAuthReady) return;

    const code = pendingQrGiftCard;
    setPendingQrGiftCard(null);
    setGiftCardInitialSearch(code);
    setActiveSection('gift_cards');

    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('giftcard');
      url.searchParams.delete('gc');
      window.history.replaceState({}, '', url.pathname + (url.search || '') + (url.hash || ''));
    } catch {
      // Ignore history API restrictions in embedded frames
    }
  }, [pendingQrGiftCard, authUser, loggedInOperator, sessionLocked, accountDisabledError, snapshot]);

  const handleOpenShift = async (registerName: string, openingCashOMR: string): Promise<RegisterShift> => {
    if (!snapshot) throw new Error('قاعدة البيانات غير جاهزة');
    const existingOpen = (snapshot.registerShifts ?? []).find(
      (s) => s.branchId === activeBranchId && s.status === 'open',
    );
    if (existingOpen) return existingOpen;

    const shift: RegisterShift = {
      id: `sh-${Date.now()}`,
      branchId: activeBranchId,
      registerName,
      cashierId: loggedInOperator?.uid ?? authUser?.uid ?? 'local-operator',
      cashierName: loggedInOperator?.displayName ?? authUser?.displayName ?? 'أمين الصندوق',
      openedAt: new Date().toISOString(),
      openingCashOMR: toOMR(openingCashOMR || '0'),
      expectedCashOMR: toOMR(openingCashOMR || '0'),
      totalSalesOMR: '0.000',
      totalReturnsOMR: '0.000',
      salesCount: 0,
      status: 'open',
    };
    const next = structuredClone(snapshot);
    next.registerShifts = [shift, ...(next.registerShifts ?? [])];
    snapshotRef.current = next;
    await storageRef.current.saveSnapshot(next);
    setSnapshot(next);
    if (isOnline && authUser) {
      try {
        const cleanShift = Object.fromEntries(Object.entries(shift).filter(([, v]) => v !== undefined));
        await setDoc(doc(db, 'registerShifts', shift.id), cleanShift);
      } catch (err) {
        setBannerMessage(
          `تم فتح نقطة البيع محلياً، لكن تعذر حفظها سحابياً: ${err instanceof Error ? err.message : 'خطأ في الاتصال'}.`,
        );
        handleFirestoreError(err, OperationType.CREATE, `registerShifts/${shift.id}`);
      }
    } else {
      setBannerMessage('تم فتح نقطة البيع محلياً فقط. يرجى الاتصال وتسجيل الدخول لحفظها في السحابة.');
    }
    return shift;
  };

  const handleShiftCashWithdrawal = async (
    shiftId: string,
    amountInput: string,
    reasonInput: string,
  ): Promise<void> => {
    const current = snapshotRef.current ?? snapshot;
    if (!current) throw new Error('قاعدة البيانات غير جاهزة');
    const shift = (current.registerShifts ?? []).find(
      (s) => s.id === shiftId && s.branchId === activeBranchId && s.status === 'open',
    );
    if (!shift) throw new Error('لا توجد نقطة بيع مفتوحة لإتمام السحب النقدي.');

    let amountOMR: string;
    try {
      const parsed = d(amountInput.trim());
      if (!parsed.isFinite() || parsed.lte(0)) {
        throw new Error('invalid');
      }
      amountOMR = toOMR(parsed);
    } catch {
      throw new Error('يرجى إدخال مبلغ سحب صحيح أكبر من صفر.');
    }

    const reason = reasonInput.trim().slice(0, 300);
    if (!reason) {
      throw new Error('يرجى كتابة سبب السحب النقدي.');
    }

    const existingWithdrawals = shift.cashWithdrawals ?? [];
    if (existingWithdrawals.length >= 100) {
      throw new Error('تم الوصول إلى الحد الأقصى لعمليات السحب النقدي في هذه الوردية.');
    }

    const nowIso = new Date().toISOString();
    const withdrawal: ShiftCashWithdrawal = {
      id: `wd-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      amountOMR,
      reason,
      withdrawnBy: effectiveEmployeeId,
      withdrawnByName: effectiveEmployeeName || 'موظف نقطة البيع',
      createdAt: nowIso,
    };

    const nextWithdrawals = [...existingWithdrawals, withdrawal];
    const nextTotalWithdrawn = addOMR(shift.totalWithdrawnOMR ?? '0.000', amountOMR);
    const nextExpectedCash = subOMR(shift.expectedCashOMR, amountOMR);

    const updatedShift: RegisterShift = {
      ...shift,
      totalWithdrawnOMR: nextTotalWithdrawn,
      cashWithdrawals: nextWithdrawals,
      expectedCashOMR: nextExpectedCash,
    };

    const next = structuredClone(current);
    next.registerShifts = (next.registerShifts ?? []).map((s) =>
      s.id === updatedShift.id ? updatedShift : s,
    );

    const cashTreasury = next.treasuries.find(
      (t) => t.branchId === shift.branchId && t.treasuryType === 'cash',
    );
    let updatedTreasuryBalance: string | undefined;
    if (cashTreasury) {
      updatedTreasuryBalance = subOMR(cashTreasury.balanceOMR, amountOMR);
      cashTreasury.balanceOMR = updatedTreasuryBalance;
      cashTreasury.updatedAt = nowIso;
    }

    snapshotRef.current = next;
    await storageRef.current.saveSnapshot(next);
    setSnapshot(next);

    if (isOnline && authUser) {
      try {
        const batch = writeBatch(db);
        batch.update(doc(db, 'registerShifts', updatedShift.id), {
          totalWithdrawnOMR: nextTotalWithdrawn,
          cashWithdrawals: nextWithdrawals,
          expectedCashOMR: nextExpectedCash,
        });
        if (cashTreasury && updatedTreasuryBalance !== undefined) {
          batch.update(doc(db, 'treasuries', cashTreasury.id), {
            balanceOMR: updatedTreasuryBalance,
            updatedAt: nowIso,
          });
        }
        await batch.commit();
      } catch (err) {
        setBannerMessage(
          `تم تسجيل السحب النقدي محلياً، لكن تعذر حفظه سحابياً: ${err instanceof Error ? err.message : 'خطأ في الاتصال'}.`,
        );
        handleFirestoreError(err, OperationType.UPDATE, `registerShifts/${updatedShift.id}`);
      }
    } else {
      setBannerMessage('تم تسجيل السحب النقدي محلياً فقط. يرجى الاتصال لمزامنته سحابياً.');
    }
  };

  const handleAddProduct = async (product: Product) => {
    if (!snapshot) return;
    const stampedProduct: Product = {
      ...product,
      updatedAt: new Date().toISOString(),
    };
    const next = structuredClone(snapshot);
    next.products.push(stampedProduct);
    await storageRef.current.saveSnapshot(next);
    setSnapshot(next);
    if (isOnline && authUser && activeRole === 'central_admin') {
      try {
        const syncProduct = { ...stampedProduct, images: filterCloudSyncImages(stampedProduct.images) };
        const cleanProd = Object.fromEntries(Object.entries(syncProduct).filter(([, v]) => v !== undefined));
        await setDoc(doc(db, 'products', stampedProduct.id), cleanProd);
      } catch (err) {
        setBannerMessage(
          `تم حفظ المنتج محلياً، لكن تعذر رفعه إلى Firestore: ${err instanceof Error ? err.message : 'خطأ في الحفظ السحابي'}.`,
        );
        handleFirestoreError(err, OperationType.CREATE, `products/${stampedProduct.id}`);
      }
    } else {
      setBannerMessage(
        !authUser
          ? 'تم حفظ المنتج وصوره محلياً فقط. يرجى تسجيل الدخول بحساب Google لمزامنته سحابياً.'
          : !isOnline
          ? 'تم حفظ المنتج وصوره محلياً لعدم توفر اتصال بالإنترنت حالياً.'
          : 'تم حفظ المنتج محلياً. يتطلب الرفع السحابي لبيانات المنتجات صلاحية مدير النظام.',
      );
    }
  };

  const handleUpdateProduct = async (product: Product) => {
    if (!snapshot) return;
    const stampedProduct: Product = {
      ...product,
      updatedAt: new Date().toISOString(),
    };
    const next = structuredClone(snapshot);
    next.products = next.products.map((p) => (p.id === stampedProduct.id ? stampedProduct : p));
    await storageRef.current.saveSnapshot(next);
    setSnapshot(next);
    if (isOnline && authUser && activeRole === 'central_admin') {
      try {
        const syncProduct = { ...stampedProduct, images: filterCloudSyncImages(stampedProduct.images) };
        const cleanProd = Object.fromEntries(Object.entries(syncProduct).filter(([, v]) => v !== undefined));
        await setDoc(doc(db, 'products', stampedProduct.id), cleanProd);
      } catch (err) {
        setBannerMessage(
          `تم حفظ التعديل محلياً، لكن تعذر رفعه إلى Firestore: ${err instanceof Error ? err.message : 'خطأ في الحفظ السحابي'}.`,
        );
        handleFirestoreError(err, OperationType.UPDATE, `products/${stampedProduct.id}`);
      }
    } else {
      setBannerMessage(
        !authUser
          ? 'تم حفظ تعديلات وصور المنتج محلياً فقط. يرجى تسجيل الدخول بحساب Google لمزامنتها سحابياً.'
          : !isOnline
          ? 'تم حفظ تعديلات وصور المنتج محلياً لعدم توفر اتصال بالإنترنت حالياً.'
          : 'تم حفظ التعديلات محلياً. يتطلب الرفع السحابي لبيانات المنتجات صلاحية مدير النظام.',
      );
    }
  };

  const handleDeleteProduct = async (productId: string) => {
    if (!snapshot) return;
    const removedLayers = snapshot.inventoryLayers.filter((l) => l.productId === productId);
    const removedQuotas = snapshot.branchOfflineQuotas.filter((q) => q.productId === productId);

    const next = structuredClone(snapshot);
    next.products = next.products.filter((p) => p.id !== productId);
    next.inventoryLayers = next.inventoryLayers.filter((l) => l.productId !== productId);
    next.branchOfflineQuotas = next.branchOfflineQuotas.filter((q) => q.productId !== productId);

    await storageRef.current.saveSnapshot(next);
    setSnapshot(next);

    if (isOnline && authUser && (activeRole === 'central_admin' || authUser.email?.toLowerCase() === 'almqbali-2006@hotmail.com')) {
      const batch = writeBatch(db);
      batch.delete(doc(db, 'products', productId));
      for (const layer of removedLayers) {
        batch.delete(doc(db, 'inventoryLayers', layer.id));
      }
      for (const quota of removedQuotas) {
        batch.delete(doc(db, 'branchOfflineQuotas', quota.id));
      }
      await batch.commit();
    }
  };

  const handleSaveStockReceiptDraft = async (voucher: StockReceiptVoucher) => {
    if (!snapshot) return;
    const existing = (snapshot.stockReceipts ?? []).find((r) => r.id === voucher.id);
    if (existing && existing.status === 'delivered') {
      throw new Error('لا يمكن تعديل سند تم تسليمه واعتماده مسبقاً');
    }

    const normalizedDraft: StockReceiptVoucher = {
      ...voucher,
      status: 'draft',
    };

    const next = structuredClone(snapshot);
    next.stockReceipts = [
      normalizedDraft,
      ...(next.stockReceipts ?? []).filter((r) => r.id !== normalizedDraft.id),
    ];
    await storageRef.current.saveSnapshot(next);
    setSnapshot(next);

    if (isOnline && authUser) {
      const receiptRef = doc(db, 'stockReceipts', normalizedDraft.id);
      const existingRemoteSnap = await getDoc(receiptRef);
      const remoteCreatedBy = existingRemoteSnap.exists()
        ? ((existingRemoteSnap.data() as { createdBy?: string }).createdBy ?? authUser.uid)
        : authUser.uid;

      const { lines, ...headerFields } = normalizedDraft;
      const cleanHeader = Object.fromEntries(
        Object.entries({ ...headerFields, createdBy: remoteCreatedBy }).filter(([, v]) => v !== undefined),
      );

      const batch = writeBatch(db);
      batch.set(receiptRef, cleanHeader);

      if (existingRemoteSnap.exists()) {
        const oldLinesSnap = await getDocs(collection(db, 'stockReceipts', normalizedDraft.id, 'lines'));
        const newLineIds = new Set(lines.map((l) => l.id));
        for (const oldLineDoc of oldLinesSnap.docs) {
          if (!newLineIds.has(oldLineDoc.id)) {
            batch.delete(oldLineDoc.ref);
          }
        }
      }

      for (const line of lines) {
        const cleanLine = Object.fromEntries(Object.entries(line).filter(([, v]) => v !== undefined));
        batch.set(doc(db, 'stockReceipts', normalizedDraft.id, 'lines', line.id), cleanLine);
      }

      await batch.commit();
    }
  };

  const handleDeleteStockReceiptDraft = async (voucherId: string) => {
    if (!snapshot) return;
    const target = (snapshot.stockReceipts ?? []).find((r) => r.id === voucherId);
    if (target && target.status !== 'draft') {
      throw new Error('لا يمكن حذف سند إضافة مخزون بعد تسليمه واعتماده');
    }

    const next = structuredClone(snapshot);
    next.stockReceipts = (next.stockReceipts ?? []).filter((r) => r.id !== voucherId);
    await storageRef.current.saveSnapshot(next);
    setSnapshot(next);

    if (isOnline && authUser) {
      const receiptRef = doc(db, 'stockReceipts', voucherId);
      const existingRemoteSnap = await getDoc(receiptRef);
      if (existingRemoteSnap.exists()) {
        const linesSnap = await getDocs(collection(db, 'stockReceipts', voucherId, 'lines'));
        const batch = writeBatch(db);
        for (const lDoc of linesSnap.docs) {
          batch.delete(lDoc.ref);
        }
        batch.delete(receiptRef);
        await batch.commit();
      }
    }
  };

  const handleDeliverStockReceipt = async (payload: StockReceiptInput) => {
    await handleEnqueueAndApply('deliver_stock_receipt', payload);
  };

  const handleUpdateCompanyProfile = async (profile: CompanyProfile) => {
    if (!snapshot) return;
    const stampedProfile: CompanyProfile = {
      companyName: profile.companyName.trim().slice(0, 140),
      ...(profile.headerNote?.trim() ? { headerNote: profile.headerNote.trim().slice(0, 240) } : {}),
      ...(profile.logoDataUrl?.trim() ? { logoDataUrl: profile.logoDataUrl.trim() } : {}),
      ...(profile.vatNumber?.trim() ? { vatNumber: profile.vatNumber.trim().slice(0, 40) } : {}),
      ...(profile.phone?.trim() ? { phone: profile.phone.trim().slice(0, 40) } : {}),
      ...(profile.footerNote?.trim() ? { footerNote: profile.footerNote.trim().slice(0, 300) } : {}),
      showLogoOnReceipt: Boolean(profile.showLogoOnReceipt),
      updatedAt: new Date().toISOString(),
      updatedBy: userId,
    };
    if (stampedProfile.logoDataUrl && stampedProfile.logoDataUrl.length > 200000) {
      throw new Error('حجم الشعار كبير جداً للحفظ السحابي. يرجى رفع صورة أصغر حجماً.');
    }
    const next = structuredClone(snapshot);
    next.companyProfile = stampedProfile;
    snapshotRef.current = next;
    await storageRef.current.saveSnapshot(next);
    setSnapshot(next);

    if (isOnline && authUser && activeRole === 'central_admin' && !previewUserId) {
      try {
        const cleanProfile = Object.fromEntries(
          Object.entries(stampedProfile).filter(([, v]) => v !== undefined),
        );
        await setDoc(doc(db, 'settings', 'companyProfile'), cleanProfile);
      } catch (err) {
        setBannerMessage(
          `تم حفظ بيانات الشركة محلياً، لكن تعذر رفعها إلى السحابة: ${err instanceof Error ? err.message : 'خطأ في الحفظ السحابي'}.`,
        );
        handleFirestoreError(err, OperationType.UPDATE, 'settings/companyProfile');
      }
    } else {
      setBannerMessage(
        !authUser
          ? 'تم حفظ بيانات الشركة محلياً فقط. يرجى تسجيل الدخول بحساب Google لمزامنتها سحابياً.'
          : !isOnline
          ? 'تم حفظ بيانات الشركة محلياً لعدم توفر اتصال بالإنترنت حالياً.'
          : 'تم حفظ بيانات الشركة محلياً. يتطلب تحديث ملف الشركة السحابي صلاحية مدير النظام.',
      );
    }
  };

  const handleAddFixedAsset = async (asset: FixedAsset) => {
    if (!snapshot) return;
    const next = structuredClone(snapshot);
    next.fixedAssets = [asset, ...(next.fixedAssets ?? [])];
    snapshotRef.current = next;
    await storageRef.current.saveSnapshot(next);
    setSnapshot(next);

    if (isOnline && authUser && activeRole === 'central_admin' && !previewUserId) {
      try {
        const cleanAsset = Object.fromEntries(Object.entries(asset).filter(([, v]) => v !== undefined));
        await setDoc(doc(db, 'fixedAssets', asset.id), cleanAsset);
      } catch (err) {
        setBannerMessage(
          `تم حفظ الأصل الثابت محلياً، لكن تعذر رفعه إلى السحابة: ${err instanceof Error ? err.message : 'خطأ في الحفظ السحابي'}.`,
        );
        handleFirestoreError(err, OperationType.CREATE, `fixedAssets/${asset.id}`);
      }
    } else {
      setBannerMessage(
        !authUser
          ? 'تم حفظ الأصل الثابت محلياً فقط. يرجى تسجيل الدخول بحساب Google لمزامنته سحابياً.'
          : !isOnline
          ? 'تم حفظ الأصل الثابت محلياً لعدم توفر اتصال بالإنترنت حالياً.'
          : 'تم حفظ الأصل الثابت محلياً. يتطلب رفع الأصول الثابتة سحابياً صلاحية مدير النظام.',
      );
    }
  };

  const handleUpdateQuota = async (branchId: string, productId: string, allocatedQty: string) => {
    if (!snapshot) return;
    const next = structuredClone(snapshot);
    const idx = next.branchOfflineQuotas.findIndex((q) => q.branchId === branchId && q.productId === productId);
    const now = new Date().toISOString();
    let savedQuota: ERPStateSnapshot['branchOfflineQuotas'][number];
    let isNew = false;
    if (idx >= 0) {
      next.branchOfflineQuotas[idx].allocatedOfflineQty = toQty(allocatedQty);
      next.branchOfflineQuotas[idx].updatedAt = now;
      savedQuota = next.branchOfflineQuotas[idx];
    } else {
      isNew = true;
      savedQuota = {
        id: `quota-${branchId}-${productId}`,
        branchId,
        productId,
        allocatedOfflineQty: toQty(allocatedQty),
        consumedOfflineQty: '0.000',
        updatedAt: now,
      };
      next.branchOfflineQuotas.push(savedQuota);
    }
    await storageRef.current.saveSnapshot(next);
    setSnapshot(next);
    if (isOnline && authUser) {
      try {
        await setDoc(doc(db, 'branchOfflineQuotas', savedQuota.id), savedQuota);
      } catch (err) {
        handleFirestoreError(
          err,
          isNew ? OperationType.CREATE : OperationType.UPDATE,
          `branchOfflineQuotas/${savedQuota.id}`,
        );
      }
    }
  };

  const handleAddTaxRule = async (rule: TaxRule) => {
    if (!snapshot) return;
    const next = structuredClone(snapshot);
    next.taxRules.push(rule);
    await storageRef.current.saveSnapshot(next);
    setSnapshot(next);
    if (isOnline && authUser) {
      try {
        await setDoc(doc(db, 'taxRules', rule.id), rule);
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `taxRules/${rule.id}`);
      }
    }
  };

  const handleToggleTaxRule = async (ruleId: string) => {
    if (!snapshot) return;
    const next = structuredClone(snapshot);
    const rule = next.taxRules.find((r) => r.id === ruleId);
    if (!rule) return;
    rule.isActive = !rule.isActive;
    await storageRef.current.saveSnapshot(next);
    setSnapshot(next);
    if (isOnline && authUser) {
      try {
        await setDoc(doc(db, 'taxRules', rule.id), rule);
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `taxRules/${rule.id}`);
      }
    }
  };

  const buildGccTaxRuleIfMissing = (
    existingRules: TaxRule[],
    branch: Pick<Branch, 'countryCode' | 'defaultVatRate' | 'createdAt'>,
  ): TaxRule | null => {
    if (!branch.countryCode || branch.countryCode === 'OM') return null;
    const country = getGccCountryMeta(branch.countryCode);
    const rate = branch.defaultVatRate ?? country.defaultVatRate;
    if (existingRules.some((r) => r.ratePercent === rate && (r.taxType === 'standard' ? Number(rate) > 0 : Number(rate) === 0))) {
      return null;
    }
    const codeSuffix = Number(rate) > 0 ? `${Math.round(Number(rate))}` : '0';
    const ruleCode = `${country.vatPrefix}-VAT-${codeSuffix}`;
    if (existingRules.some((r) => r.code.toUpperCase() === ruleCode.toUpperCase())) return null;
    return {
      id: `tax-${country.code.toLowerCase()}-${codeSuffix}`,
      code: ruleCode,
      name: `${country.vatLabelAr} (${rate}%)`,
      ratePercent: rate,
      taxType: Number(rate) > 0 ? 'standard' : 'zero_rated',
      isDefault: false,
      isActive: true,
      createdAt: branch.createdAt || new Date().toISOString(),
    };
  };

  const handleAddBranch = async (branch: Branch) => {
    if (!snapshot) return;
    const next = structuredClone(snapshot);
    next.branches.push(branch);
    const defaultCashTreasury: Treasury = {
      id: `trs-${branch.id}-cash`,
      branchId: branch.id,
      treasuryType: 'cash',
      name: `صندوق نقدية ${branch.name}`,
      accountId: 'acc-cash',
      balanceOMR: '0.000',
      updatedAt: branch.createdAt,
    };
    next.treasuries.push(defaultCashTreasury);
    const autoTaxRule = buildGccTaxRuleIfMissing(next.taxRules, branch);
    if (autoTaxRule) {
      next.taxRules.push(autoTaxRule);
    }
    next.currencies = ensureGccCurrencies(next.currencies, branch.createdAt);
    snapshotRef.current = next;
    await storageRef.current.saveSnapshot(next);
    setSnapshot(next);
    if (isOnline && authUser) {
      try {
        const cleanBranch = Object.fromEntries(Object.entries(branch).filter(([, v]) => v !== undefined));
        const batch = writeBatch(db);
        batch.set(doc(db, 'branches', branch.id), cleanBranch);
        batch.set(doc(db, 'treasuries', defaultCashTreasury.id), defaultCashTreasury);
        if (autoTaxRule) {
          batch.set(doc(db, 'taxRules', autoTaxRule.id), autoTaxRule);
        }
        await batch.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `branches/${branch.id}`);
      }
    }
  };

  const handleUpdateBranch = async (input: {
    id: string;
    code: string;
    name: string;
    nameEn?: string;
    location: string;
    vatNumber?: string;
    countryCode?: GccCountryCode;
    currencyCode?: string;
    defaultVatRate?: string;
    isActive: boolean;
  }): Promise<void> => {
    if (!snapshot) throw new Error('قاعدة البيانات غير جاهزة');
    if (activeRole !== 'central_admin' || previewUserId) {
      throw new Error('تعديل الفروع متاح لمدير النظام فقط');
    }
    const cleanCode = input.code.trim().toUpperCase().slice(0, 20);
    const cleanName = input.name.trim().slice(0, 120);
    const cleanNameEn = input.nameEn?.trim().slice(0, 120) || undefined;
    const countryMeta = getGccCountryMeta(input.countryCode ?? 'OM');
    const cleanLocation = input.location.trim().slice(0, 200) || countryMeta.defaultLocationAr;
    const cleanVat = input.vatNumber?.trim().slice(0, 40) || undefined;
    const cleanCurrencyCode = (input.currencyCode || countryMeta.currencyCode).trim().toUpperCase().slice(0, 6);
    const cleanDefaultVatRate = toOMR(input.defaultVatRate ?? countryMeta.defaultVatRate);
    if (!cleanCode || !cleanName) {
      throw new Error('يرجى إدخال رمز الفرع واسم الفرع');
    }
    const existing = snapshot.branches.find((b) => b.id === input.id);
    if (!existing) throw new Error('الفرع غير موجود');
    const dup = snapshot.branches.find(
      (b) => b.id !== input.id && b.code.trim().toLowerCase() === cleanCode.toLowerCase(),
    );
    if (dup) {
      throw new Error(`رمز الفرع (${cleanCode}) مستخدم مسبقاً للفرع "${dup.name}"`);
    }

    const updated: Branch = {
      id: existing.id,
      code: cleanCode,
      name: cleanName,
      ...(cleanNameEn ? { nameEn: cleanNameEn } : {}),
      location: cleanLocation,
      ...(cleanVat ? { vatNumber: cleanVat } : {}),
      countryCode: countryMeta.code,
      currencyCode: cleanCurrencyCode,
      defaultVatRate: cleanDefaultVatRate,
      isActive: Boolean(input.isActive),
      createdAt: existing.createdAt,
    };

    const next = structuredClone(snapshot);
    next.branches = next.branches.map((b) => (b.id === updated.id ? updated : b));
    const autoTaxRule = buildGccTaxRuleIfMissing(next.taxRules, updated);
    if (autoTaxRule) {
      next.taxRules.push(autoTaxRule);
    }
    next.currencies = ensureGccCurrencies(next.currencies);
    snapshotRef.current = next;
    await storageRef.current.saveSnapshot(next);
    setSnapshot(next);

    if (isOnline && authUser) {
      try {
        const batch = writeBatch(db);
        batch.set(doc(db, COLLECTIONS.branches, updated.id), stripUndefined(updated));
        if (autoTaxRule) {
          batch.set(doc(db, COLLECTIONS.taxRules, autoTaxRule.id), stripUndefined(autoTaxRule));
        }
        await batch.commit();
      } catch (err) {
        setBannerMessage(
          `تم تعديل الفرع محلياً، لكن تعذر تحديثه سحابياً: ${err instanceof Error ? err.message : 'خطأ في الحفظ السحابي'}.`,
        );
        handleFirestoreError(err, OperationType.UPDATE, `branches/${updated.id}`);
      }
    } else {
      setBannerMessage('تم تعديل الفرع محلياً فقط. يرجى الاتصال وتسجيل الدخول لحفظ التعديل في السحابة.');
    }
  };

  const handleSaveCurrencyRate = async (currencyId: string, rateInput: string): Promise<void> => {
    if (!snapshot) throw new Error('قاعدة البيانات غير جاهزة');
    if (activeRole !== 'central_admin' || previewUserId) {
      throw new Error('تعديل أسعار الصرف متاح لمدير النظام فقط');
    }
    const existing = snapshot.currencies.find((c) => c.id === currencyId);
    if (!existing) throw new Error('العملة غير موجودة');
    if (existing.isBase || existing.code === 'OMR') {
      throw new Error('الريال العُماني هو عملة الأساس ولا يمكن تغيير سعر صرفه');
    }
    const numeric = Number(rateInput);
    if (!Number.isFinite(numeric) || numeric <= 0) {
      throw new Error('يرجى إدخال سعر صرف صحيح أكبر من الصفر');
    }
    const formattedRate = toRate(numeric);
    const updatedCurrency: CurrencyRate = {
      ...existing,
      rateToOMR: formattedRate,
      updatedAt: new Date().toISOString(),
    };
    const next = structuredClone(snapshot);
    next.currencies = next.currencies.map((c) => (c.id === currencyId ? updatedCurrency : c));
    snapshotRef.current = next;
    await storageRef.current.saveSnapshot(next);
    setSnapshot(next);
    if (isOnline && authUser) {
      try {
        await setDoc(doc(db, 'currencies', updatedCurrency.id), updatedCurrency);
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `currencies/${updatedCurrency.id}`);
      }
    }
  };

  const handleDeleteBranch = async (branchId: string): Promise<void> => {
    if (!snapshot) throw new Error('قاعدة البيانات غير جاهزة');
    if (activeRole !== 'central_admin' || previewUserId) {
      throw new Error('حذف الفروع متاح لمدير النظام فقط');
    }
    const target = snapshot.branches.find((b) => b.id === branchId);
    if (!target) throw new Error('الفرع غير موجود');
    if (snapshot.branches.length <= 1) {
      throw new Error('لا يمكن حذف آخر فرع متبقٍ في النظام');
    }

    const blockers: string[] = [];
    if (snapshot.invoices.some((i) => i.branchId === branchId)) blockers.push('فواتير');
    if (snapshot.expenses.some((e) => e.branchId === branchId)) blockers.push('مصروفات');
    if (snapshot.journalEntries.some((j) => j.branchId === branchId)) blockers.push('قيود محاسبية');
    if (snapshot.inventoryLayers.some((l) => l.branchId === branchId && Number(l.remainingQty) > 0)) {
      blockers.push('مخزون متاح');
    }
    if (snapshot.branchTransfers.some((t) => t.fromBranchId === branchId || t.toBranchId === branchId)) {
      blockers.push('تحويلات مخزنية');
    }
    if ((snapshot.stockReceipts ?? []).some((r) => r.branchId === branchId)) blockers.push('سندات إضافة مخزون');
    if ((snapshot.stocktakes ?? []).some((s) => s.branchId === branchId)) blockers.push('سجلات جرد');
    if ((snapshot.registerShifts ?? []).some((s) => s.branchId === branchId)) blockers.push('سجلات نقاط البيع');
    if ((snapshot.fixedAssets ?? []).some((a) => a.branchId === branchId)) blockers.push('أصول ثابتة');
    if (snapshot.parties.some((p) => p.branchId === branchId)) blockers.push('عملاء/موردون');
    if (snapshot.users.some((u) => u.branchId === branchId)) blockers.push('مستخدمون معيّنون على الفرع');
    if (snapshot.treasuries.some((t) => t.branchId === branchId && Number(t.balanceOMR) !== 0)) {
      blockers.push('خزائن/حسابات ذات رصيد غير صفري');
    }
    if (blockers.length > 0) {
      throw new Error(
        `لا يمكن حذف فرع "${target.name}" لوجود بيانات مرتبطة به (${blockers.join('، ')}). يمكنك إيقاف تفعيله بدلاً من الحذف.`,
      );
    }

    const removedZeroLayers = snapshot.inventoryLayers.filter((l) => l.branchId === branchId);
    const removedTreasuries = snapshot.treasuries.filter((t) => t.branchId === branchId);
    const removedQuotas = snapshot.branchOfflineQuotas.filter((q) => q.branchId === branchId);
    const usersToPrune = snapshot.users.filter(
      (u) => Array.isArray(u.allowedBranchIds) && u.allowedBranchIds.includes(branchId),
    );

    const next = structuredClone(snapshot);
    next.branches = next.branches.filter((b) => b.id !== branchId);
    next.inventoryLayers = next.inventoryLayers.filter((l) => l.branchId !== branchId);
    next.treasuries = next.treasuries.filter((t) => t.branchId !== branchId);
    next.branchOfflineQuotas = next.branchOfflineQuotas.filter((q) => q.branchId !== branchId);
    const remainingBranchIds = next.branches.map((b) => b.id);
    next.users = next.users.map((u) => {
      if (!Array.isArray(u.allowedBranchIds) || !u.allowedBranchIds.includes(branchId)) return u;
      return {
        ...u,
        allowedBranchIds: normalizeAllowedBranchIds(
          u.branchId,
          u.allowedBranchIds.filter((id) => id !== branchId),
          remainingBranchIds,
        ),
      };
    });

    const fallbackBranchId = next.branches[0]?.id;
    snapshotRef.current = next;
    await storageRef.current.saveSnapshot(next);
    setSnapshot(next);
    if (activeBranchId === branchId && fallbackBranchId) {
      setActiveBranchId(fallbackBranchId);
    }

    if (isOnline && authUser) {
      try {
        const batch = writeBatch(db);
        batch.delete(doc(db, 'branches', branchId));
        for (const l of removedZeroLayers) batch.delete(doc(db, 'inventoryLayers', l.id));
        for (const t of removedTreasuries) batch.delete(doc(db, 'treasuries', t.id));
        for (const q of removedQuotas) batch.delete(doc(db, 'branchOfflineQuotas', q.id));
        await batch.commit();

        if (usersToPrune.length > 0) {
          const nowIso = new Date().toISOString();
          await Promise.allSettled(
            usersToPrune.flatMap((oldUser) => {
              const updatedUser = next.users.find((u) => u.uid === oldUser.uid);
              if (!updatedUser) return [];
              const prunedIds = updatedUser.allowedBranchIds ?? [updatedUser.branchId];
              const assignId = emailToAssignmentId(getAssignmentKey(updatedUser));
              return [
                updateDoc(doc(db, 'users', updatedUser.uid), { allowedBranchIds: prunedIds }),
                updateDoc(doc(db, 'userAssignments', assignId), {
                  allowedBranchIds: prunedIds,
                  updatedAt: nowIso,
                }),
              ];
            }),
          );
        }
      } catch (err) {
        setBannerMessage(
          `تم حذف الفرع محلياً، لكن تعذر حذفه سحابياً: ${err instanceof Error ? err.message : 'خطأ في الحفظ السحابي'}.`,
        );
        handleFirestoreError(err, OperationType.DELETE, `branches/${branchId}`);
      }
    } else {
      setBannerMessage('تم حذف الفرع محلياً فقط. يرجى الاتصال وتسجيل الدخول لحذفه من السحابة.');
    }
  };

  const handleSeedToFirestore = async () => {
    if (!snapshot || !authUser || !isOnline) return;
    const writes: { collection: string; id: string; data: Record<string, unknown> }[] = [];

    for (const b of snapshot.branches) writes.push({ collection: COLLECTIONS.branches, id: b.id, data: stripUndefined(b) });
    for (const r of snapshot.taxRules) writes.push({ collection: COLLECTIONS.taxRules, id: r.id, data: stripUndefined(r) });
    for (const c of snapshot.currencies) writes.push({ collection: COLLECTIONS.currencies, id: c.id, data: stripUndefined(c) });
    for (const p of snapshot.products) {
      const syncP = { ...p, images: filterCloudSyncImages(p.images) };
      writes.push({ collection: COLLECTIONS.products, id: p.id, data: stripUndefined(syncP) });
    }
    for (const a of snapshot.accounts) writes.push({ collection: COLLECTIONS.accounts, id: a.id, data: stripUndefined(a) });
    for (const l of snapshot.inventoryLayers) writes.push({ collection: COLLECTIONS.inventoryLayers, id: l.id, data: stripUndefined(l) });
    for (const t of snapshot.treasuries) writes.push({ collection: COLLECTIONS.treasuries, id: t.id, data: stripUndefined(t) });
    for (const pt of snapshot.parties) writes.push({ collection: COLLECTIONS.parties, id: pt.id, data: stripUndefined(pt) });
    for (const q of snapshot.branchOfflineQuotas) writes.push({ collection: COLLECTIONS.branchOfflineQuotas, id: q.id, data: stripUndefined(q) });
    for (const fa of snapshot.fixedAssets ?? []) writes.push({ collection: COLLECTIONS.fixedAssets, id: fa.id, data: stripUndefined(fa) });

    const [existingStocktakesSnap, existingShiftsSnap] = await Promise.all([
      getDocs(query(collection(db, COLLECTIONS.stocktakes), limit(FIRESTORE_LIMITS.operationalCollectionLimit))).catch((err) => {
        console.warn('Seed pre-check skipped (stocktakes):', err instanceof Error ? err.message : err);
        return null;
      }),
      getDocs(query(collection(db, COLLECTIONS.registerShifts), limit(FIRESTORE_LIMITS.operationalCollectionLimit))).catch((err) => {
        console.warn('Seed pre-check skipped (registerShifts):', err instanceof Error ? err.message : err);
        return null;
      }),
    ]);
    const existingStocktakeIds = new Set(existingStocktakesSnap?.docs.map((d) => d.id) ?? []);
    const closedRemoteShiftIds = new Set(
      (existingShiftsSnap?.docs ?? [])
        .filter((d) => (d.data() as { status?: string }).status === 'closed')
        .map((d) => d.id),
    );
    for (const sh of snapshot.registerShifts ?? []) {
      if (closedRemoteShiftIds.has(sh.id)) continue;
      writes.push({ collection: COLLECTIONS.registerShifts, id: sh.id, data: stripUndefined(sh) });
    }
    for (const st of snapshot.stocktakes ?? []) {
      if (existingStocktakeIds.has(st.id)) continue;
      writes.push({
        collection: COLLECTIONS.stocktakes,
        id: st.id,
        data: stripUndefined({ ...st, createdBy: authUser.uid, ...(st.notes ? { notes: st.notes.slice(0, 300) } : {}) }),
      });
    }
    if (snapshot.companyProfile && (!snapshot.companyProfile.logoDataUrl || snapshot.companyProfile.logoDataUrl.length <= 200000)) {
      writes.push({
        collection: COLLECTIONS.settings,
        id: SETTINGS_DOCS.companyProfile,
        data: stripUndefined({
          ...snapshot.companyProfile,
          updatedAt: snapshot.companyProfile.updatedAt ?? new Date().toISOString(),
          updatedBy: snapshot.companyProfile.updatedBy ?? authUser.uid,
        }),
      });
    }

    for (const chunk of chunkArray(writes, FIRESTORE_LIMITS.batchChunkSize)) {
      const batch = writeBatch(db);
      for (const w of chunk) {
        batch.set(doc(db, w.collection, w.id), w.data);
      }
      await batch.commit();
    }
    setBannerMessage(`تم رفع جميع البيانات الأساسية والأصول والورديات والجرد وملف الشركة (${writes.length} سجل) إلى قاعدة Firestore السحابية بنجاح.`);
  };

  const handleOrganizeDatabase = async () => {
    if (!snapshot) return;
    const beforeAudit = auditDatabaseIntegrity(snapshot);
    const organized = normalizeSnapshot(snapshot);
    await storageRef.current.saveSnapshot(organized);
    const prunedCount = await storageRef.current.pruneConfirmedQueueItems(
      FIRESTORE_LIMITS.keepConfirmedQueueItems,
    );
    const updatedQueue = await storageRef.current.getQueueItems();
    const afterAudit = auditDatabaseIntegrity(organized);
    snapshotRef.current = organized;
    setSnapshot(organized);
    setQueue(updatedQueue);

    const issuesCount =
      afterAudit.orphanedRefs.length + afterAudit.unbalancedJournals.length;
    const fixedDupes = Math.max(0, beforeAudit.duplicateIds.length - afterAudit.duplicateIds.length);
    if (issuesCount === 0) {
      setBannerMessage(
        `تم تنظيم وترتيب قاعدة البيانات بنجاح (${afterAudit.totalRecords} سجل، إزالة ${fixedDupes} مكرر، تنظيف ${prunedCount} عملية متزامنة قديمة). جميع السجلات والقيود سليمة.`,
      );
    } else {
      setBannerMessage(
        `تم تنظيم وترتيب قاعدة البيانات (${afterAudit.totalRecords} سجل، تنظيف ${prunedCount} عملية قديمة). تنبيه: تم رصد ${afterAudit.orphanedRefs.length} مرجع غير مرتبط و${afterAudit.unbalancedJournals.length} قيد غير متوازن.`,
      );
    }
  };

  const handleSwitchPersona = (role: UserRole, branchId: string) => {
    setPreviewUserId(null);
    setActiveRole(role);
    setActiveBranchId(branchId);
    setActivePermissions([...DEFAULT_ROLE_PERMISSIONS[role]]);
    if (role !== 'central_admin') {
      setConsolidatedView(false);
    }
  };

  const persistGiftCardToCloud = async (card: GiftCard, newTx?: GiftCardTransaction) => {
    if (!isOnline || !authUser) return;
    const { transactions: _txs, ...header } = card;
    const batch = writeBatch(db);
    batch.set(doc(db, COLLECTIONS.giftCards, card.id), stripUndefined(header));
    if (newTx) {
      batch.set(
        doc(db, COLLECTIONS.giftCards, card.id, SUBCOLLECTIONS.transactions, newTx.id),
        stripUndefined({ ...newTx, performedBy: authUser.uid }),
      );
    }
    await batch.commit();
  };

  const handleIssueGiftCard = async (input: {
    code?: string;
    branchId?: string;
    customerId?: string;
    customerName: string;
    customerPhone: string;
    initialBalanceOMR: string;
    message?: string;
    note?: string;
    validityMonths?: number;
  }): Promise<GiftCard> => {
    if (!snapshot) throw new Error('قاعدة البيانات غير جاهزة');
    const now = new Date().toISOString();
    const existingCards = snapshot.giftCards ?? [];
    const requestedCode = input.code?.trim().toUpperCase();
    const code =
      requestedCode && !existingCards.some((c) => c.code.toUpperCase() === requestedCode)
        ? requestedCode
        : generateGiftCardCode(existingCards.map((c) => c.code));
    const cleanPhone = formatPhoneClean(input.customerPhone);
    const normPhone = normalizePhoneForSearch(cleanPhone);
    const cardBranchId = GLOBAL_GIFT_CARD_BRANCH_ID;
    const initBal = toOMR(input.initialBalanceOMR);
    const cardId = `gc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const performedBy = authUser?.uid ?? userId;
    const performedByName = effectiveEmployeeName || undefined;

    const tx: GiftCardTransaction = {
      id: `gctx-iss-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      cardId,
      branchId: activeBranchId || cardBranchId,
      type: 'issue',
      amountOMR: initBal,
      balanceAfterOMR: initBal,
      ...(input.note?.trim() ? { note: input.note.trim() } : {}),
      performedBy,
      ...(performedByName ? { performedByName } : {}),
      createdAt: now,
    };

    const serialNumber = generateNextGiftCardSerial(existingCards);

    const newCard: GiftCard = {
      id: cardId,
      code,
      serialNumber,
      branchId: cardBranchId,
      ...(input.customerId ? { customerId: input.customerId } : {}),
      customerName: input.customerName.trim(),
      customerPhone: cleanPhone,
      normalizedPhone: normPhone,
      currencyCode: 'OMR',
      initialBalanceOMR: initBal,
      totalToppedUpOMR: '0.000',
      totalRedeemedOMR: '0.000',
      balanceOMR: initBal,
      status: 'active',
      issuedAt: now,
      expiresAt: addMonthsToIso(now, input.validityMonths ?? GIFT_CARD_DEFAULT_VALIDITY_MONTHS),
      ...(input.note?.trim() ? { note: input.note.trim() } : {}),
      ...(input.message?.trim() ? { message: input.message.trim() } : {}),
      transactions: [tx],
      createdBy: performedBy,
      ...(performedByName ? { createdByName: performedByName } : {}),
      createdAt: now,
      updatedAt: now,
    };

    const next = structuredClone(snapshot);
    next.giftCards = [newCard, ...(next.giftCards ?? [])];
    await storageRef.current.saveSnapshot(next);
    setSnapshot(next);
    await persistGiftCardToCloud(newCard, tx);
    return newCard;
  };

  const handleTopUpGiftCard = async (cardId: string, amountOMR: string, note?: string): Promise<GiftCard> => {
    if (!snapshot) throw new Error('قاعدة البيانات غير جاهزة');
    const next = structuredClone(snapshot);
    const cards = next.giftCards ?? [];
    const idx = cards.findIndex((c) => c.id === cardId);
    if (idx < 0) throw new Error('بطاقة الإهداء غير موجودة');
    const card = cards[idx];
    const amt = toOMR(amountOMR);
    if (d(amt).lte(0)) throw new Error('يجب أن يكون مبلغ الإضافة أكبر من صفر');
    const now = new Date().toISOString();
    card.balanceOMR = addOMR(card.balanceOMR, amt);
    card.totalToppedUpOMR = addOMR(card.totalToppedUpOMR, amt);
    if (card.status === 'depleted') card.status = 'active';
    card.updatedAt = now;
    const tx: GiftCardTransaction = {
      id: `gctx-top-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      cardId: card.id,
      branchId: activeBranchId || card.branchId,
      type: 'topup',
      amountOMR: amt,
      balanceAfterOMR: card.balanceOMR,
      ...(note?.trim() ? { note: note.trim() } : {}),
      performedBy: authUser?.uid ?? userId,
      ...(effectiveEmployeeName ? { performedByName: effectiveEmployeeName } : {}),
      createdAt: now,
    };
    card.transactions = [tx, ...(card.transactions ?? [])];
    next.giftCards = cards;
    await storageRef.current.saveSnapshot(next);
    setSnapshot(next);
    await persistGiftCardToCloud(card, tx);
    return card;
  };

  const handleRedeemGiftCard = async (cardId: string, amountOMR: string, note?: string): Promise<GiftCard> => {
    if (!snapshot) throw new Error('قاعدة البيانات غير جاهزة');
    const next = structuredClone(snapshot);
    const cards = next.giftCards ?? [];
    const idx = cards.findIndex((c) => c.id === cardId);
    if (idx < 0) throw new Error('بطاقة الإهداء غير موجودة');
    const card = cards[idx];
    const now = new Date().toISOString();
    if (!isGiftCardRedeemable(card, now)) {
      throw new Error('البطاقة غير قابلة للخصم حالياً (موقوفة أو منتهية الصلاحية أو رصيدها نافذ)');
    }
    const amt = toOMR(amountOMR);
    if (d(amt).lte(0) || d(amt).gt(d(card.balanceOMR))) {
      throw new Error('مبلغ الخصم غير صالح أو يتجاوز الرصيد المتاح');
    }
    card.balanceOMR = subOMR(card.balanceOMR, amt);
    card.totalRedeemedOMR = addOMR(card.totalRedeemedOMR, amt);
    card.status = d(card.balanceOMR).lte(0) ? 'depleted' : 'active';
    card.updatedAt = now;
    const tx: GiftCardTransaction = {
      id: `gctx-red-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      cardId: card.id,
      branchId: activeBranchId || card.branchId,
      type: 'redeem',
      amountOMR: amt,
      balanceAfterOMR: card.balanceOMR,
      ...(note?.trim() ? { note: note.trim() } : {}),
      performedBy: authUser?.uid ?? userId,
      ...(effectiveEmployeeName ? { performedByName: effectiveEmployeeName } : {}),
      createdAt: now,
    };
    card.transactions = [tx, ...(card.transactions ?? [])];
    next.giftCards = cards;
    await storageRef.current.saveSnapshot(next);
    setSnapshot(next);
    await persistGiftCardToCloud(card, tx);
    return card;
  };

  const handleExtendGiftCard = async (cardId: string, newExpiresAt: string, note?: string): Promise<GiftCard> => {
    if (!snapshot) throw new Error('قاعدة البيانات غير جاهزة');
    const next = structuredClone(snapshot);
    const cards = next.giftCards ?? [];
    const idx = cards.findIndex((c) => c.id === cardId);
    if (idx < 0) throw new Error('بطاقة الإهداء غير موجودة');
    const card = cards[idx];
    const now = new Date().toISOString();
    card.expiresAt = newExpiresAt;
    card.updatedAt = now;
    const tx: GiftCardTransaction = {
      id: `gctx-ext-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      cardId: card.id,
      branchId: activeBranchId || card.branchId,
      type: 'extend',
      amountOMR: '0.000',
      balanceAfterOMR: card.balanceOMR,
      note: note?.trim() || `تمديد حتى ${newExpiresAt.slice(0, 10)}`,
      performedBy: authUser?.uid ?? userId,
      ...(effectiveEmployeeName ? { performedByName: effectiveEmployeeName } : {}),
      createdAt: now,
    };
    card.transactions = [tx, ...(card.transactions ?? [])];
    next.giftCards = cards;
    await storageRef.current.saveSnapshot(next);
    setSnapshot(next);
    await persistGiftCardToCloud(card, tx);
    return card;
  };

  const handleToggleGiftCardStatus = async (cardId: string, disable: boolean, note?: string): Promise<GiftCard> => {
    if (!snapshot) throw new Error('قاعدة البيانات غير جاهزة');
    const next = structuredClone(snapshot);
    const cards = next.giftCards ?? [];
    const idx = cards.findIndex((c) => c.id === cardId);
    if (idx < 0) throw new Error('بطاقة الإهداء غير موجودة');
    const card = cards[idx];
    const now = new Date().toISOString();
    card.status = disable ? 'disabled' : d(card.balanceOMR).lte(0) ? 'depleted' : 'active';
    card.updatedAt = now;
    const tx: GiftCardTransaction = {
      id: `gctx-${disable ? 'dis' : 'ena'}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      cardId: card.id,
      branchId: activeBranchId || card.branchId,
      type: disable ? 'disable' : 'enable',
      amountOMR: '0.000',
      balanceAfterOMR: card.balanceOMR,
      ...(note?.trim() ? { note: note.trim() } : {}),
      performedBy: authUser?.uid ?? userId,
      ...(effectiveEmployeeName ? { performedByName: effectiveEmployeeName } : {}),
      createdAt: now,
    };
    card.transactions = [tx, ...(card.transactions ?? [])];
    next.giftCards = cards;
    await storageRef.current.saveSnapshot(next);
    setSnapshot(next);
    await persistGiftCardToCloud(card, tx);
    return card;
  };

  const handleDeleteGiftCard = async (cardId: string): Promise<void> => {
    if (!snapshot) throw new Error('قاعدة البيانات غير جاهزة');
    const target = (snapshot.giftCards ?? []).find((c) => c.id === cardId);
    const next = structuredClone(snapshot);
    next.giftCards = (next.giftCards ?? []).filter((c) => c.id !== cardId);
    await storageRef.current.saveSnapshot(next);
    setSnapshot(next);

    if (isOnline && authUser && target) {
      const batch = writeBatch(db);
      for (const tx of target.transactions ?? []) {
        batch.delete(doc(db, COLLECTIONS.giftCards, cardId, SUBCOLLECTIONS.transactions, tx.id));
      }
      batch.delete(doc(db, COLLECTIONS.giftCards, cardId));
      await batch.commit();
    }
  };

  const handleSaveCustomer = async (input: {
    id?: string;
    name: string;
    phone: string;
    taxNumber?: string;
  }): Promise<Party> => {
    if (!snapshot) throw new Error('قاعدة البيانات غير جاهزة');
    const next = structuredClone(snapshot);
    const now = new Date().toISOString();
    const cleanName = input.name.trim();
    const cleanPhone = formatPhoneClean(input.phone);
    const cleanTax = input.taxNumber?.trim() || undefined;

    let savedParty: Party;
    if (input.id) {
      const idx = next.parties.findIndex((p) => p.id === input.id);
      if (idx >= 0) {
        savedParty = {
          ...next.parties[idx],
          name: cleanName,
          phone: cleanPhone,
          ...(cleanTax ? { taxNumber: cleanTax } : {}),
        };
        if (!cleanTax) delete savedParty.taxNumber;
        next.parties[idx] = savedParty;
      } else {
        savedParty = {
          id: input.id,
          branchId: activeBranchId,
          partyType: 'customer',
          name: cleanName,
          phone: cleanPhone,
          ...(cleanTax ? { taxNumber: cleanTax } : {}),
          balanceOMR: '0.000',
          createdAt: now,
        };
        next.parties.unshift(savedParty);
      }
    } else {
      savedParty = {
        id: `pty-cust-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        branchId: activeBranchId,
        partyType: 'customer',
        name: cleanName,
        phone: cleanPhone,
        ...(cleanTax ? { taxNumber: cleanTax } : {}),
        balanceOMR: '0.000',
        createdAt: now,
      };
      next.parties.unshift(savedParty);
    }

    await storageRef.current.saveSnapshot(next);
    setSnapshot(next);

    if (isOnline && authUser) {
      const cleanParty = Object.fromEntries(Object.entries(savedParty).filter(([, v]) => v !== undefined));
      await setDoc(doc(db, 'parties', savedParty.id), cleanParty);
    }

    return savedParty;
  };

  const handleImportCustomers = async (
    rows: ImportCustomerPayload[],
    options: { updateExisting: boolean },
  ): Promise<ImportCustomersResult> => {
    if (!snapshot) throw new Error('قاعدة البيانات غير جاهزة');
    const allowedToImport =
      (isCentralAdmin && !previewUser) ||
      hasPermission(effectivePermissions, 'customers_import');
    if (!allowedToImport) {
      throw new Error('ليس لديك صلاحية استيراد قائمة العملاء (Excel).');
    }
    const next = structuredClone(snapshot);
    const now = new Date().toISOString();

    const existingByPhone = new Map<string, number>();
    next.parties.forEach((p, idx) => {
      if (p.branchId === activeBranchId && p.partyType === 'customer' && p.phone) {
        const norm = canonicalCustomerPhoneKey(p.phone);
        if (norm) existingByPhone.set(norm, idx);
      }
    });

    const newParties: Party[] = [];
    const toWrite: Party[] = [];
    let createdCount = 0;
    let updatedCount = 0;
    let skippedCount = 0;

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const cleanName = row.name.trim().slice(0, 140);
      const cleanPhone = formatPhoneClean(row.phone).slice(0, 30);
      const normPhone = canonicalCustomerPhoneKey(cleanPhone);
      const cleanTax = row.taxNumber?.trim().slice(0, 40) || undefined;
      if (!cleanName || !normPhone || normPhone.length < 6) {
        skippedCount++;
        continue;
      }

      const existingIdx = existingByPhone.get(normPhone);
      if (existingIdx !== undefined) {
        if (existingIdx < 0 || !options.updateExisting) {
          skippedCount++;
          continue;
        }
        const existing = next.parties[existingIdx];
        const updated: Party = {
          ...existing,
          name: cleanName,
          phone: cleanPhone,
          ...(cleanTax ? { taxNumber: cleanTax } : existing.taxNumber ? { taxNumber: existing.taxNumber } : {}),
        };
        next.parties[existingIdx] = updated;
        toWrite.push(updated);
        updatedCount++;
      } else {
        const newParty: Party = {
          id: `pty-cust-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
          branchId: activeBranchId,
          partyType: 'customer',
          name: cleanName,
          phone: cleanPhone,
          ...(cleanTax ? { taxNumber: cleanTax } : {}),
          balanceOMR: '0.000',
          createdAt: now,
        };
        newParties.push(newParty);
        existingByPhone.set(normPhone, -1);
        toWrite.push(newParty);
        createdCount++;
      }
    }

    if (newParties.length > 0) {
      next.parties.unshift(...newParties);
    }

    if (toWrite.length > 0) {
      snapshotRef.current = next;
      await storageRef.current.saveSnapshot(next);
      setSnapshot(next);

      if (isOnline && authUser) {
        const batches = chunkArray(toWrite, 400);
        for (const chunk of batches) {
          const batch = writeBatch(db);
          for (const party of chunk) {
            batch.set(doc(db, 'parties', party.id), stripUndefined(party));
          }
          await batch.commit();
        }
      }
    }

    return { createdCount, updatedCount, skippedCount };
  };

  const handleSaveLoyaltyConfig = async (input: {
    enabled: boolean;
    minPurchaseOMR: string;
    rewardPercent: string;
  }): Promise<LoyaltyRewardConfig> => {
    if (!snapshot) throw new Error('قاعدة البيانات غير جاهزة');
    if (!isCentralAdmin || previewUser) {
      throw new Error('إعدادات مكافآت العملاء متاحة لمدير النظام فقط');
    }
    const minPurchaseNum = Number(input.minPurchaseOMR);
    const percentNum = Number(input.rewardPercent);
    if (!Number.isFinite(minPurchaseNum) || minPurchaseNum < 0) {
      throw new Error('يرجى إدخال حد أدنى صحيح لقيمة الشراء');
    }
    if (!Number.isFinite(percentNum) || percentNum < 0 || percentNum > 100) {
      throw new Error('نسبة المكافأة يجب أن تكون بين 0% و 100%');
    }
    const config: LoyaltyRewardConfig = {
      enabled: Boolean(input.enabled),
      minPurchaseOMR: toOMR(input.minPurchaseOMR || '0'),
      rewardPercent: toOMR(input.rewardPercent || '0'),
      updatedAt: new Date().toISOString(),
      updatedBy: userId,
    };
    const next: ERPStateSnapshot = { ...snapshot, loyaltyConfig: config };
    await storageRef.current.saveSnapshot(next);
    setSnapshot(next);

    if (isOnline && authUser) {
      try {
        await setDoc(doc(db, 'settings', 'loyalty'), config);
      } catch (err) {
        console.warn('Could not sync loyalty settings to Firestore:', err);
        throw new Error(
          `تم الحفظ محلياً، لكن تعذر رفع إعدادات المكافآت للسحابة: ${err instanceof Error ? err.message : 'خطأ اتصال'}`,
        );
      }
    }
    return config;
  };

  const handleSaveSalesCommissionConfig = async (input: {
    enabled: boolean;
    defaultPercent: string;
    monthlyTargetOMR: string;
    yearlyTargetOMR: string;
    employeeOverrides?: Record<string, string>;
  }): Promise<SalesCommissionConfig> => {
    if (!snapshot) throw new Error('قاعدة البيانات غير جاهزة');
    if (!isCentralAdmin || previewUser) {
      throw new Error('إعدادات عمولات ومكافآت موظفي المبيعات متاحة لمدير النظام فقط');
    }
    const defaultPctNum = Number(input.defaultPercent);
    const monthlyTargetNum = Number(input.monthlyTargetOMR || '0');
    const yearlyTargetNum = Number(input.yearlyTargetOMR || '0');
    if (!Number.isFinite(defaultPctNum) || defaultPctNum < 0 || defaultPctNum > 100) {
      throw new Error('نسبة العمولة العامة يجب أن تكون بين 0% و 100%');
    }
    if (!Number.isFinite(monthlyTargetNum) || monthlyTargetNum < 0) {
      throw new Error('يرجى إدخال هدف شهري صحيح (0 أو أكثر)');
    }
    if (!Number.isFinite(yearlyTargetNum) || yearlyTargetNum < 0) {
      throw new Error('يرجى إدخال هدف سنوي صحيح (0 أو أكثر)');
    }
    const cleanOverrides: Record<string, string> = {};
    if (input.employeeOverrides) {
      for (const [uid, raw] of Object.entries(input.employeeOverrides)) {
        const trimmed = raw.trim();
        if (!trimmed) continue;
        const n = Number(trimmed);
        if (!Number.isFinite(n) || n < 0 || n > 100) {
          throw new Error('النسبة المخصصة لكل موظف يجب أن تكون بين 0% و 100%');
        }
        cleanOverrides[uid] = toOMR(trimmed);
      }
    }
    const config: SalesCommissionConfig = {
      enabled: Boolean(input.enabled),
      defaultPercent: toOMR(input.defaultPercent || '0'),
      monthlyTargetOMR: toOMR(input.monthlyTargetOMR || '0'),
      yearlyTargetOMR: toOMR(input.yearlyTargetOMR || '0'),
      employeeOverrides: cleanOverrides,
      updatedAt: new Date().toISOString(),
      updatedBy: userId,
    };
    const next: ERPStateSnapshot = { ...snapshot, salesCommissionConfig: config };
    await storageRef.current.saveSnapshot(next);
    setSnapshot(next);

    if (isOnline && authUser) {
      try {
        await setDoc(doc(db, 'settings', 'salesCommission'), config);
      } catch (err) {
        console.warn('Could not sync sales commission settings to Firestore:', err);
        throw new Error(
          `تم الحفظ محلياً، لكن تعذر رفع إعدادات العمولات للسحابة: ${err instanceof Error ? err.message : 'خطأ اتصال'}`,
        );
      }
    }
    return config;
  };

  const handleSaveAccount = async (input: {
    id?: string;
    code: string;
    name: string;
    nameEn?: string;
    accountType: Account['accountType'];
    subType: string;
    normalBalance: Account['normalBalance'];
  }): Promise<Account> => {
    if (!snapshot) throw new Error('قاعدة البيانات غير جاهزة');
    const cleanCode = input.code.trim().slice(0, 20);
    const cleanName = input.name.trim().slice(0, 140);
    const cleanNameEn = input.nameEn?.trim().slice(0, 140) || undefined;
    const cleanSubType = input.subType.trim().slice(0, 40) || 'other';
    if (!cleanCode || !cleanName) {
      throw new Error('يرجى إدخال رقم الحساب واسم الحساب');
    }

    const dup = snapshot.accounts.find(
      (a) => a.code.trim().toLowerCase() === cleanCode.toLowerCase() && a.id !== input.id,
    );
    if (dup) {
      throw new Error(`رقم الحساب (${cleanCode}) مستخدم مسبقاً للحساب "${dup.name}"`);
    }

    const next = structuredClone(snapshot);
    const now = new Date().toISOString();
    let saved: Account;
    let isNew = false;

    if (input.id) {
      const idx = next.accounts.findIndex((a) => a.id === input.id);
      if (idx < 0) throw new Error('الحساب المطلوب غير موجود');
      const prev = next.accounts[idx];
      saved = {
        ...prev,
        code: cleanCode,
        name: cleanName,
        ...(cleanNameEn ? { nameEn: cleanNameEn } : {}),
        accountType: prev.isSystem ? prev.accountType : input.accountType,
        subType: prev.isSystem ? prev.subType : cleanSubType,
        normalBalance: prev.isSystem ? prev.normalBalance : input.normalBalance,
      };
      if (!cleanNameEn) delete saved.nameEn;
      next.accounts[idx] = saved;
    } else {
      isNew = true;
      saved = {
        id: `acc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        code: cleanCode,
        name: cleanName,
        ...(cleanNameEn ? { nameEn: cleanNameEn } : {}),
        accountType: input.accountType,
        subType: cleanSubType,
        normalBalance: input.normalBalance,
        isSystem: false,
        createdAt: now,
      };
      next.accounts.push(saved);
    }

    await storageRef.current.saveSnapshot(next);
    setSnapshot(next);

    if (isOnline && authUser && activeRole === 'central_admin' && !previewUserId) {
      const path = `accounts/${saved.id}`;
      try {
        await setDoc(doc(db, COLLECTIONS.accounts, saved.id), stripUndefined(saved));
      } catch (err) {
        handleFirestoreError(err, isNew ? OperationType.CREATE : OperationType.UPDATE, path);
      }
    }
    return saved;
  };

  const handleDeleteAccount = async (accountId: string): Promise<void> => {
    if (!snapshot) throw new Error('قاعدة البيانات غير جاهزة');
    const target = snapshot.accounts.find((a) => a.id === accountId);
    if (!target) throw new Error('الحساب غير موجود');
    if (target.isSystem) {
      throw new Error('لا يمكن حذف الحسابات الأساسية للنظام حفاظاً على تكامل القيود المحاسبية');
    }
    const linkedTreasury = snapshot.treasuries.find((t) => t.accountId === accountId);
    if (linkedTreasury) {
      throw new Error(`لا يمكن حذف الحساب لأنه مرتبط بالخزينة/البنك "${linkedTreasury.name}"`);
    }
    const linkedExpense = snapshot.expenses.find((e) => e.expenseAccountId === accountId);
    if (linkedExpense) {
      throw new Error('لا يمكن حذف الحساب لوجود مصروفات مسجلة عليه');
    }
    const linkedJournal = snapshot.journalEntries.find((je) => je.lines.some((l) => l.accountId === accountId));
    if (linkedJournal) {
      throw new Error(`لا يمكن حذف الحساب لوجود قيود يومية مرحّلة عليه (${linkedJournal.entryNumber})`);
    }

    const next = structuredClone(snapshot);
    next.accounts = next.accounts.filter((a) => a.id !== accountId);
    await storageRef.current.saveSnapshot(next);
    setSnapshot(next);

    if (isOnline && authUser && activeRole === 'central_admin' && !previewUserId) {
      try {
        await deleteDoc(doc(db, 'accounts', accountId));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `accounts/${accountId}`);
      }
    }
  };

  const handleSaveTreasury = async (input: {
    id?: string;
    branchId: string;
    treasuryType: 'cash' | 'bank';
    name: string;
    bankName?: string;
    accountNumber?: string;
    iban?: string;
    notes?: string;
    accountId: string;
    balanceOMR: string;
  }): Promise<Treasury> => {
    if (!snapshot) throw new Error('قاعدة البيانات غير جاهزة');
    const cleanName = input.name.trim().slice(0, 120);
    if (!cleanName) throw new Error('يرجى إدخال اسم الخزينة أو الحساب البنكي');
    const cleanBankName = input.bankName?.trim().slice(0, 120) || undefined;
    const cleanAccNum = input.accountNumber?.trim().slice(0, 60) || undefined;
    const cleanIban = input.iban?.trim().toUpperCase().slice(0, 60) || undefined;
    const cleanNotes = input.notes?.trim().slice(0, 300) || undefined;
    const safeBalance = toOMR(input.balanceOMR || '0');

    const next = structuredClone(snapshot);
    const now = new Date().toISOString();
    let saved: Treasury;
    let isNew = false;

    if (input.id) {
      const idx = next.treasuries.findIndex((t) => t.id === input.id);
      if (idx < 0) throw new Error('الخزينة / الحساب البنكي غير موجود');
      saved = {
        ...next.treasuries[idx],
        branchId: input.branchId,
        treasuryType: input.treasuryType,
        name: cleanName,
        accountId: input.accountId,
        balanceOMR: safeBalance,
        updatedAt: now,
        ...(cleanBankName ? { bankName: cleanBankName } : {}),
        ...(cleanAccNum ? { accountNumber: cleanAccNum } : {}),
        ...(cleanIban ? { iban: cleanIban } : {}),
        ...(cleanNotes ? { notes: cleanNotes } : {}),
      };
      if (!cleanBankName) delete saved.bankName;
      if (!cleanAccNum) delete saved.accountNumber;
      if (!cleanIban) delete saved.iban;
      if (!cleanNotes) delete saved.notes;
      next.treasuries[idx] = saved;
    } else {
      isNew = true;
      saved = {
        id: `trs-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        branchId: input.branchId,
        treasuryType: input.treasuryType,
        name: cleanName,
        accountId: input.accountId,
        balanceOMR: safeBalance,
        updatedAt: now,
        ...(cleanBankName ? { bankName: cleanBankName } : {}),
        ...(cleanAccNum ? { accountNumber: cleanAccNum } : {}),
        ...(cleanIban ? { iban: cleanIban } : {}),
        ...(cleanNotes ? { notes: cleanNotes } : {}),
      };
      next.treasuries.push(saved);
    }

    await storageRef.current.saveSnapshot(next);
    setSnapshot(next);

    if (isOnline && authUser && activeRole === 'central_admin' && !previewUserId) {
      try {
        await setDoc(doc(db, COLLECTIONS.treasuries, saved.id), stripUndefined(saved));
      } catch (err) {
        handleFirestoreError(err, isNew ? OperationType.CREATE : OperationType.UPDATE, `treasuries/${saved.id}`);
      }
    }
    return saved;
  };

  const handleDeleteTreasury = async (treasuryId: string): Promise<void> => {
    if (!snapshot) throw new Error('قاعدة البيانات غير جاهزة');
    const target = snapshot.treasuries.find((t) => t.id === treasuryId);
    if (!target) throw new Error('الخزينة / الحساب البنكي غير موجود');

    const linkedExp = snapshot.expenses.find((e) => e.treasuryId === treasuryId);
    if (linkedExp) {
      throw new Error('لا يمكن حذف هذه الخزينة/الحساب لوجود مصروفات مسجلة مرتبطة به');
    }
    const linkedInv = snapshot.invoices.find((i) => i.treasuryId === treasuryId);
    if (linkedInv) {
      throw new Error(`لا يمكن حذف هذه الخزينة/الحساب لوجود فواتير مرتبطة به (${linkedInv.invoiceNumber})`);
    }

    const next = structuredClone(snapshot);
    next.treasuries = next.treasuries.filter((t) => t.id !== treasuryId);
    await storageRef.current.saveSnapshot(next);
    setSnapshot(next);

    if (isOnline && authUser && activeRole === 'central_admin' && !previewUserId) {
      try {
        await deleteDoc(doc(db, 'treasuries', treasuryId));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `treasuries/${treasuryId}`);
      }
    }
  };

  const handleSaveParty = async (input: {
    id?: string;
    branchId: string;
    partyType: 'customer' | 'supplier';
    name: string;
    phone?: string;
    taxNumber?: string;
    balanceOMR?: string;
  }): Promise<Party> => {
    if (!snapshot) throw new Error('قاعدة البيانات غير جاهزة');
    const cleanName = input.name.trim().slice(0, 140);
    if (!cleanName) throw new Error('يرجى إدخال اسم العميل أو المورد');
    const cleanPhone = input.phone?.trim() ? formatPhoneClean(input.phone).slice(0, 30) : undefined;
    const cleanTax = input.taxNumber?.trim().slice(0, 40) || undefined;
    const safeBalance = toOMR(input.balanceOMR || '0');

    const next = structuredClone(snapshot);
    const now = new Date().toISOString();
    let saved: Party;
    let isNew = false;

    if (input.id) {
      const idx = next.parties.findIndex((p) => p.id === input.id);
      if (idx < 0) throw new Error('الطرف غير موجود');
      saved = {
        ...next.parties[idx],
        name: cleanName,
        balanceOMR: safeBalance,
        ...(cleanPhone ? { phone: cleanPhone } : {}),
        ...(cleanTax ? { taxNumber: cleanTax } : {}),
      };
      if (!cleanPhone) delete saved.phone;
      if (!cleanTax) delete saved.taxNumber;
      next.parties[idx] = saved;
    } else {
      isNew = true;
      saved = {
        id: `pty-${input.partyType === 'supplier' ? 'sup' : 'cust'}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        branchId: input.branchId,
        partyType: input.partyType,
        name: cleanName,
        balanceOMR: safeBalance,
        createdAt: now,
        ...(cleanPhone ? { phone: cleanPhone } : {}),
        ...(cleanTax ? { taxNumber: cleanTax } : {}),
      };
      next.parties.unshift(saved);
    }

    await storageRef.current.saveSnapshot(next);
    setSnapshot(next);

    if (isOnline && authUser) {
      try {
        await setDoc(doc(db, COLLECTIONS.parties, saved.id), stripUndefined(saved));
      } catch (err) {
        handleFirestoreError(err, isNew ? OperationType.CREATE : OperationType.UPDATE, `parties/${saved.id}`);
      }
    }
    return saved;
  };

  const handleDeleteParty = async (partyId: string): Promise<void> => {
    if (!snapshot) throw new Error('قاعدة البيانات غير جاهزة');
    const target = snapshot.parties.find((p) => p.id === partyId);
    if (!target) throw new Error('الطرف غير موجود');
    const linkedInv = snapshot.invoices.find((i) => i.partyId === partyId);
    if (linkedInv) {
      throw new Error(`لا يمكن حذف "${target.name}" لوجود فواتير مرتبطة به (${linkedInv.invoiceNumber})`);
    }

    const next = structuredClone(snapshot);
    next.parties = next.parties.filter((p) => p.id !== partyId);
    await storageRef.current.saveSnapshot(next);
    setSnapshot(next);

    if (isOnline && authUser && activeRole === 'central_admin' && !previewUserId) {
      try {
        await deleteDoc(doc(db, 'parties', partyId));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `parties/${partyId}`);
      }
    }
  };

  const handleSaveUser = async (
    userProfile: UserProfile,
    isNew: boolean,
    plainPassword?: string,
  ): Promise<{
    cloudAuthStatus: 'created' | 'verified' | 'skipped_no_password' | 'offline';
    authEmail?: string;
    authUid?: string;
  }> => {
    if (!snapshot) {
      return { cloudAuthStatus: 'offline' };
    }
    if (activeRole !== 'central_admin' || previewUserId) {
      throw new Error('إنشاء وتعديل حسابات المستخدمين وكلمات المرور متاح لمدير النظام فقط');
    }

    const allBranchIds = snapshot.branches.map((b) => b.id);
    const isProtectedUser = userProfile.email.trim().toLowerCase() === PRIMARY_ADMIN_EMAIL;
    const normalizedAllowedBranchIds = isProtectedUser
      ? allBranchIds
      : normalizeAllowedBranchIds(
          userProfile.branchId,
          userProfile.allowedBranchIds,
          allBranchIds,
        );
    const normalizedUser: UserProfile = {
      ...userProfile,
      branchId: normalizedAllowedBranchIds.includes(userProfile.branchId)
        ? userProfile.branchId
        : normalizedAllowedBranchIds[0] ?? userProfile.branchId,
      allowedBranchIds: normalizedAllowedBranchIds,
    };

    const prevUser = snapshot.users.find((u) => u.uid === normalizedUser.uid);
    const prevAssignIds = new Set<string>();
    if (prevUser) {
      prevAssignIds.add(emailToAssignmentId(getAssignmentKey(prevUser)));
      prevAssignIds.add(emailToAssignmentId(getUserLoginIdentifier(prevUser)));
      prevAssignIds.add(emailToAssignmentId(usernameToAuthEmail(getUserLoginIdentifier(prevUser))));
    }

    let cloudAuthStatus: 'created' | 'verified' | 'skipped_no_password' | 'offline' = 'offline';
    let provisionedAuthEmail: string | undefined;
    let provisionedAuthUid: string | undefined;

    if (isOnline && authUser) {
      const loginId = getUserLoginIdentifier(normalizedUser);
      const realEmail = normalizedUser.email.trim().toLowerCase();
      const authEmail = realEmail || usernameToAuthEmail(loginId);
      provisionedAuthEmail = authEmail;

      // Provision/verify Firebase Auth account BEFORE persisting so failures surface immediately
      if (plainPassword) {
        const provRes = await provisionCloudOperatorAuth(authEmail, plainPassword);
        if (!provRes.ok) {
          throw new Error(provRes.errorMessage || 'تعذر إنشاء حساب المستخدم في Firebase Authentication.');
        }
        cloudAuthStatus = provRes.alreadyExists ? 'verified' : 'created';
        provisionedAuthEmail = provRes.authEmail;
        provisionedAuthUid = provRes.authUid;
      } else {
        cloudAuthStatus = 'skipped_no_password';
      }

      const targetAssignDocs: Array<{ id: string; email: string }> = [
        { id: emailToAssignmentId(authEmail), email: authEmail },
      ];
      const targetIds = new Set(targetAssignDocs.map((d) => d.id));

      const nowIso = new Date().toISOString();
      const baseAssignFields = {
        username: normalizedUser.username,
        passwordHash: normalizedUser.passwordHash,
        passwordSalt: normalizedUser.passwordSalt,
        passwordUpdatedAt: normalizedUser.passwordUpdatedAt,
        displayName: normalizedUser.displayName,
        role: normalizedUser.role,
        branchId: normalizedUser.branchId,
        allowedBranchIds: normalizedUser.allowedBranchIds,
        permissions: getEffectivePermissions(normalizedUser),
        active: normalizedUser.active,
        updatedAt: nowIso,
      };
      const userDoc = Object.fromEntries(
        Object.entries({
          uid: normalizedUser.uid,
          username: normalizedUser.username,
          email: realEmail,
          passwordHash: normalizedUser.passwordHash,
          passwordSalt: normalizedUser.passwordSalt,
          passwordUpdatedAt: normalizedUser.passwordUpdatedAt,
          displayName: normalizedUser.displayName,
          role: normalizedUser.role,
          branchId: normalizedUser.branchId,
          allowedBranchIds: normalizedUser.allowedBranchIds,
          permissions: getEffectivePermissions(normalizedUser),
          active: normalizedUser.active,
          createdAt: normalizedUser.createdAt,
        }).filter(([, v]) => v !== undefined),
      );
      await Promise.all([
        ...targetAssignDocs.map((target) => {
          const docData = Object.fromEntries(
            Object.entries({ id: target.id, email: target.email, ...baseAssignFields }).filter(
              ([, v]) => v !== undefined,
            ),
          );
          return setDoc(doc(db, 'userAssignments', target.id), docData);
        }),
        setDoc(doc(db, 'users', normalizedUser.uid), userDoc),
      ]);

      for (const staleId of prevAssignIds) {
        if (!targetIds.has(staleId)) {
          try {
            await deleteDoc(doc(db, 'userAssignments', staleId));
          } catch {
            // Ignore cleanup failure if doc did not exist
          }
        }
      }
    } else if (plainPassword) {
      throw new Error(
        'تم إيقاف الحفظ لأنك غير مسجّل دخول بحساب Google كمدير أو غير متصل بالإنترنت. سجّل الدخول بحساب Google كمدير ثم أعد حفظ المستخدم ليُضاف إلى Firebase Authentication.',
      );
    }

    const next = structuredClone(snapshot);
    if (isNew) {
      next.users.unshift(normalizedUser);
    } else {
      next.users = next.users.map((u) => (u.uid === normalizedUser.uid ? normalizedUser : u));
    }
    await storageRef.current.saveSnapshot(next);
    setSnapshot(next);

    if (previewUserId === normalizedUser.uid || loggedInOperatorId === normalizedUser.uid) {
      setActiveRole(normalizedUser.role);
      setActiveBranchId(normalizedUser.branchId);
      setActivePermissions(getEffectivePermissions(normalizedUser));
    }

    return {
      cloudAuthStatus,
      authEmail: provisionedAuthEmail,
      authUid: provisionedAuthUid,
    };
  };

  const handleDeleteUser = async (uid: string) => {
    if (!snapshot) return;
    if (activeRole !== 'central_admin' || previewUserId) {
      throw new Error('حذف حسابات المستخدمين متاح لمدير النظام فقط');
    }
    const target = snapshot.users.find((u) => u.uid === uid);
    if (!target) return;
    if (
      target.email.toLowerCase() === 'almqbali-2006@hotmail.com' ||
      target.uid === authUser?.uid ||
      target.uid === loggedInOperatorId
    ) {
      throw new Error('لا يمكن حذف حساب مدير النظام الرئيسي أو الجلسة النشطة حالياً');
    }

    const next = structuredClone(snapshot);
    next.users = next.users.filter((u) => u.uid !== uid);
    await storageRef.current.saveSnapshot(next);
    setSnapshot(next);

    if (previewUserId === uid) {
      setPreviewUserId(null);
      setActiveRole('central_admin');
      setActivePermissions([...DEFAULT_ROLE_PERMISSIONS.central_admin]);
    }

    if (isOnline && authUser) {
      const assignIds = new Set<string>([
        emailToAssignmentId(getAssignmentKey(target)),
        emailToAssignmentId(getUserLoginIdentifier(target)),
        emailToAssignmentId(usernameToAuthEmail(getUserLoginIdentifier(target))),
      ]);
      await Promise.all([
        ...Array.from(assignIds).map((id) => deleteDoc(doc(db, 'userAssignments', id)).catch(() => {})),
        deleteDoc(doc(db, 'users', uid)),
      ]);
    }
  };

  const handleOperatorLoginSuccess = (
    user: UserProfile,
    upgradedCredential?: { passwordHash: string; passwordSalt: string; passwordUpdatedAt: string },
  ) => {
    if (!user.active) {
      setLoginErrorMessage('هذا الحساب موقوف حالياً من قبل مدير النظام.');
      return;
    }
    if (upgradedCredential && snapshot) {
      const upgradedUser: UserProfile = {
        ...user,
        passwordHash: upgradedCredential.passwordHash,
        passwordSalt: upgradedCredential.passwordSalt,
        passwordUpdatedAt: upgradedCredential.passwordUpdatedAt,
      };
      const nextSnap = structuredClone(snapshot);
      nextSnap.users = nextSnap.users.map((u) => (u.uid === user.uid ? upgradedUser : u));
      void storageRef.current.saveSnapshot(nextSnap);
      setSnapshot(nextSnap);
      if (isOnline && authUser && activeRole === 'central_admin' && !previewUserId) {
        const assignId = emailToAssignmentId(getAssignmentKey(upgradedUser));
        void setDoc(
          doc(db, 'userAssignments', assignId),
          {
            passwordHash: upgradedCredential.passwordHash,
            passwordSalt: upgradedCredential.passwordSalt,
            passwordUpdatedAt: upgradedCredential.passwordUpdatedAt,
            updatedAt: upgradedCredential.passwordUpdatedAt,
          },
          { merge: true },
        ).catch(() => {});
        void setDoc(
          doc(db, 'users', upgradedUser.uid),
          {
            passwordHash: upgradedCredential.passwordHash,
            passwordSalt: upgradedCredential.passwordSalt,
            passwordUpdatedAt: upgradedCredential.passwordUpdatedAt,
          },
          { merge: true },
        ).catch(() => {});
      }
    }
    loggedInOperatorIdRef.current = user.uid;
    if (accountDisabledError && authUser) {
      void logOut();
    }
    setAccountDisabledError(null);
    setLoginErrorMessage(null);
    setPreviewUserId(null);
    setLoggedInOperatorId(user.uid);
    setActiveRole(user.role);
    setActiveBranchId(user.branchId);
    setActivePermissions(getEffectivePermissions(user));
    if (user.role !== 'central_admin') {
      setConsolidatedView(false);
    }
    setSessionLocked(false);
    setShowLoginModal(false);
    setActiveSection('home');
    setBannerMessage(`مرحباً ${user.displayName} — تم تسجيل الدخول بصلاحيات (${ROLE_LABELS[user.role]}).`);
  };

  const handleFullSignOut = async () => {
    resetSessionState();
    setSessionLocked(true);
    setAccountDisabledError(null);
    setLoginErrorMessage(null);
    if (authUser) {
      await logOut();
    }
  };

  const handleGoogleSignInFromGate = async () => {
    setLoginErrorMessage(null);
    const res = await signInWithGoogle();
    if (!res.success && !res.cancelled && res.errorMessage) {
      setLoginErrorMessage(res.errorMessage);
    }
  };

  const handlePreviewUserSession = (user: UserProfile | null) => {
    if (!user) {
      setPreviewUserId(null);
      if (loggedInOperator) {
        setActiveRole(loggedInOperator.role);
        setActiveBranchId(loggedInOperator.branchId);
        setActivePermissions(getEffectivePermissions(loggedInOperator));
      } else {
        setActiveRole('central_admin');
        setActivePermissions([...DEFAULT_ROLE_PERMISSIONS.central_admin]);
      }
      setBannerMessage('تمت استعادة جلسة مدير النظام بالكامل.');
      return;
    }
    if (!user.active) {
      setBannerMessage(`المستخدم "${user.displayName}" موقوف حالياً ولا يمكن تفعيل جلسته.`);
      return;
    }
    setPreviewUserId(user.uid);
    setActiveRole(user.role);
    setActiveBranchId(user.branchId);
    setActivePermissions(getEffectivePermissions(user));
    if (user.role !== 'central_admin') {
      setConsolidatedView(false);
    }
    setBannerMessage(`أنت تعاين الآن النظام بصلاحيات: ${user.displayName} (${ROLE_LABELS[user.role]}).`);
  };

  const pendingQueueCount = useMemo(
    () => queue.filter((q) => q.status === 'pending' || q.status === 'syncing').length,
    [queue],
  );

  const previewUser = useMemo(
    () => (previewUserId && snapshot ? snapshot.users.find((u) => u.uid === previewUserId) ?? null : null),
    [previewUserId, snapshot],
  );
  const effectivePermissions = useMemo(
    () => (previewUser ? getEffectivePermissions(previewUser) : activePermissions),
    [previewUser, activePermissions],
  );

  if (!authReady || !authProfileReady || !snapshot) {
    return (
      <div
        className="min-h-screen bg-slate-900 flex flex-col items-center justify-center gap-4 text-slate-200 p-6"
        dir={dir}
      >
        <div className="w-20 h-20 rounded-2xl bg-white p-2.5 shadow-lg flex items-center justify-center overflow-hidden">
          <img
            src={DEFAULT_COMPANY_LOGO_URL}
            alt="TURTLE ERP"
            className="w-full h-full object-contain"
          />
        </div>
        <div className="text-sm font-semibold tracking-tight">
          {t('جاري التحقق من الجلسة وتحميل النظام...', 'Verifying session and loading system...')}
        </div>
      </div>
    );
  }

  const isAuthenticatedSession = isSessionAuthorized({
    hasGoogleUser: Boolean(authUser),
    hasActiveOperator: Boolean(loggedInOperator),
    sessionLocked,
    accountDisabled: Boolean(accountDisabledError),
  });

  if (!isAuthenticatedSession) {
    return (
      <OperatorLoginModal
        open
        fullScreen
        lockMode
        users={snapshot.users}
        activeOperator={null}
        companyName={snapshot.companyProfile?.companyName}
        companyLogoUrl={resolveCompanyLogoUrl(snapshot.companyProfile?.logoDataUrl)}
        authError={accountDisabledError ?? loginErrorMessage}
        blockedAccountEmail={accountDisabledError && authUser?.email ? authUser.email : null}
        onSignOutBlocked={accountDisabledError && authUser ? handleFullSignOut : undefined}
        onLoginSuccess={handleOperatorLoginSuccess}
        onGoogleAdminUnlock={accountDisabledError && authUser ? undefined : handleGoogleSignInFromGate}
        onClose={() => {}}
      />
    );
  }

  const effectiveUserRecord =
    previewUser ??
    loggedInOperator ??
    (authUser
      ? snapshot.users.find(
          (u) =>
            u.uid === authUser.uid ||
            (authUser.email && u.email.toLowerCase() === authUser.email.toLowerCase()),
        ) ?? null
      : null);
  const allBranchIds = snapshot.branches.map((b) => b.id);
  const allowedBranchIdsForSession = effectiveUserRecord
    ? getUserAllowedBranchIds(effectiveUserRecord, allBranchIds)
    : activeRole === 'central_admin'
      ? allBranchIds
      : [activeBranchId].filter((id) => allBranchIds.includes(id));
  const accessibleBranches = snapshot.branches.filter((b) =>
    allowedBranchIdsForSession.includes(b.id),
  );
  const safeAccessibleBranches =
    accessibleBranches.length > 0 ? accessibleBranches : snapshot.branches.slice(0, 1);
  const canSwitchBranches = safeAccessibleBranches.length > 1;
  const activeBranch =
    safeAccessibleBranches.find((b) => b.id === activeBranchId) ?? safeAccessibleBranches[0];
  const activeBranchCurrency = resolveBranchCurrency(activeBranch, snapshot.currencies);
  const isCentralAdmin = activeRole === 'central_admin';
  const isAdminControlsVisible = canManageDatabaseConnection(activeRole, Boolean(previewUser));
  const isConsolidatedAdminView =
    canSwitchBranches && consolidatedView && isCentralAdmin && safeAccessibleBranches.length === snapshot.branches.length;

  const allNavItems: {
    id: ActiveSection;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    visible: boolean;
  }[] = [
    {
      id: 'home',
      label: t('الرئيسية', 'Home'),
      icon: Home,
      visible: true,
    },
    {
      id: 'pos',
      label: t('نقاط البيع', 'Point of Sale'),
      icon: ShoppingCart,
      visible: hasAnyPermission(effectivePermissions, [
        'pos_sell',
        'pos_returns',
        'pos_edit_invoice',
        'pos_shifts_manage',
        'pos_receipt_branding',
      ]),
    },
    {
      id: 'customers',
      label: t('العملاء', 'Customers'),
      icon: Contact,
      visible: hasAnyPermission(effectivePermissions, [
        'customers_view',
        'customers_manage',
        'customers_settle',
        'pos_sell',
      ]),
    },
    {
      id: 'gift_cards',
      label: t('بطاقات الهدايا', 'Gift Cards'),
      icon: CreditCard,
      visible: hasAnyPermission(effectivePermissions, [
        'gift_cards_view',
        'gift_cards_redeem',
        'gift_cards_manage',
        'gift_cards_reports',
      ]),
    },
    {
      id: 'inventory',
      label: t('المخزون والمنتجات', 'Inventory & Products'),
      icon: Layers,
      visible: hasAnyPermission(effectivePermissions, [
        'inventory_view',
        'inventory_manage',
        'inventory_delete',
        'inventory_barcode_print',
        'inventory_stock_receipt',
        'inventory_stocktake',
        'inventory_transfer',
        'inventory_quotas_manage',
      ]),
    },
    {
      id: 'accounting',
      label: t('الحسابات', 'Accounting'),
      icon: Calculator,
      visible: hasAnyPermission(effectivePermissions, [
        'accounting_view',
        'accounting_manage',
        'fixed_assets_manage',
      ]),
    },
    {
      id: 'vat',
      label: t('الضرائب', 'Taxes'),
      icon: FileSpreadsheet,
      visible: hasAnyPermission(effectivePermissions, ['vat_view', 'vat_manage']),
    },
    {
      id: 'treasury',
      label: t('المصروفات والصندوق', 'Expenses & Cash'),
      icon: Landmark,
      visible: hasAnyPermission(effectivePermissions, [
        'treasury_view',
        'treasury_manage',
        'treasury_attachments_view',
        'suppliers_settle',
        'customers_settle',
        'reports_sales_expenses',
      ]),
    },
    {
      id: 'analytics',
      label: t('التقارير', 'Reports'),
      icon: BarChart3,
      visible: hasAnyPermission(effectivePermissions, [
        'analytics_view',
        'reports_sales_expenses',
        'reports_export',
      ]),
    },
    {
      id: 'branches',
      label: t('الفروع والمزامنة', 'Branches & Sync'),
      icon: Building2,
      visible: isAdminControlsVisible && hasAnyPermission(effectivePermissions, ['branches_sync', 'branches_manage']),
    },
    {
      id: 'users',
      label: t('المستخدمون', 'Users'),
      icon: Users,
      visible: hasAnyPermission(effectivePermissions, ['users_manage', 'users_preview']),
    },
  ];

  const navItems = allNavItems.filter((n) => n.visible);
  const safeNavItems = navItems.length > 0 ? navItems : [allNavItems[0]];
  const resolvedSection = safeNavItems.some((n) => n.id === activeSection) ? activeSection : safeNavItems[0].id;

  const userId = authUser?.uid ?? loggedInOperator?.uid ?? 'local-operator';
  const effectiveEmployeeId = previewUser?.uid ?? userId;
  const effectiveEmployeeName =
    previewUser?.displayName ??
    loggedInOperator?.displayName ??
    snapshot.users.find((u) => u.uid === effectiveEmployeeId)?.displayName ??
    authUser?.displayName ??
    authUser?.email?.split('@')[0] ??
    t('موظف المبيعات', 'Sales Rep');

  const activeBranchDisplayName = pickName(activeBranch.name, activeBranch.nameEn);
  const sidebarPositionCls = isEn
    ? `left-0 ${mobileMenuOpen ? 'translate-x-0 shadow-2xl' : '-translate-x-full'}`
    : `right-0 ${mobileMenuOpen ? 'translate-x-0 shadow-2xl' : 'translate-x-full'}`;

  return (
    <div className="min-h-[100dvh] bg-slate-50 text-slate-900 flex flex-col lg:flex-row" dir={dir}>
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-900/50 backdrop-blur-[1px] lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Sidebar Navigation */}
      <aside
        className={`fixed inset-y-0 z-40 h-[100dvh] w-[min(17rem,84vw)] overflow-y-auto bg-slate-900 text-slate-100 flex flex-col justify-between transition-transform duration-200 ease-out pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] lg:static lg:h-auto lg:min-h-screen lg:w-64 lg:overflow-visible lg:pt-0 lg:pb-0 lg:translate-x-0 ${sidebarPositionCls}`}
      >
        <div>
          <div className="px-5 py-4 lg:py-5 border-b border-slate-800 relative flex flex-col items-center text-center gap-2.5">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="lg:hidden absolute top-3 end-3 p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
              aria-label={t('إغلاق القائمة', 'Close menu')}
            >
              <X className="w-5 h-5" />
            </button>
            <div className="w-20 h-20 lg:w-24 lg:h-24 rounded-xl bg-white p-2 shadow-sm flex items-center justify-center overflow-hidden">
              <img
                src={
                  isSafeImageSrc(resolveCompanyLogoUrl(snapshot.companyProfile?.logoDataUrl))
                    ? resolveCompanyLogoUrl(snapshot.companyProfile?.logoDataUrl)
                    : DEFAULT_COMPANY_LOGO_URL
                }
                alt={snapshot.companyProfile?.companyName || 'TURTLE ERP'}
                className="w-full h-full object-contain"
              />
            </div>
            <div className="min-w-0">
              <div className="font-display text-base font-bold tracking-tight text-white leading-snug">
                {snapshot.companyProfile?.companyName || 'TURTLE ERP'}
              </div>
              <div className="text-[10px] tracking-widest text-slate-400 uppercase mt-0.5">
                TURTLE ERP
              </div>
            </div>
          </div>

          <div className="px-4 py-3 border-b border-slate-800 text-xs space-y-2">
            <div className="text-slate-400">{t('الفرع النشط', 'Active Branch')}</div>
            <select
              value={activeBranch.id}
              disabled={!canSwitchBranches}
              onChange={(e) => setActiveBranchId(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-2 text-xs text-white disabled:opacity-75"
            >
              {safeAccessibleBranches.map((b) => {
                const bc = resolveBranchCurrency(b, snapshot.currencies);
                return (
                  <option key={b.id} value={b.id}>
                    {pickName(b.name, b.nameEn)} ({bc.currencyCode})
                  </option>
                );
              })}
            </select>
            {canSwitchBranches && (
              <label className="flex items-center gap-2 pt-1 text-[11px] text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={consolidatedView}
                  onChange={(e) => setConsolidatedView(e.target.checked)}
                  className="rounded border-slate-600"
                />
                {safeAccessibleBranches.length === snapshot.branches.length
                  ? t('عرض التقارير المركزية الموحدة', 'View consolidated central reports')
                  : t('عرض ملخص الفروع المسموحة', 'View allowed branches summary')}
              </label>
            )}
          </div>

          <nav className="p-3 space-y-1">
            {safeNavItems.map((item) => {
              const Icon = item.icon;
              const active = resolvedSection === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveSection(item.id);
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active ? 'bg-emerald-600 text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="p-4 border-t border-slate-800 text-[11px] text-slate-400 space-y-2">
          <div className="flex items-center justify-between gap-2 pb-1">
            <span>{t('اللغة', 'Language')}</span>
            <LanguageSwitcher variant="segmented" tone="dark" />
          </div>
          <div className="flex items-center gap-1">
            <span>{t('العملة الأساسية:', 'Base Currency:')}</span>
            <OmrSymbol className="h-[0.95em]" />
            <span>{t('(3 خانات)', '(3 decimals)')}</span>
          </div>
          <div>
            {t('الصلاحية:', 'Role:')}{' '}
            <span className="text-slate-200 font-medium">
              {isEn ? ROLE_LABELS_EN[activeRole] : ROLE_LABELS[activeRole]}
            </span>
          </div>
          {previewUser && (
            <button
              type="button"
              onClick={() => handlePreviewUserSession(null)}
              className="mt-1 w-full rounded bg-amber-500/20 px-2 py-1 text-center text-[11px] font-medium text-amber-200 hover:bg-amber-500/30 cursor-pointer"
            >
              {t('إنهاء معاينة', 'Exit Preview')} ({previewUser.displayName})
            </button>
          )}
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar Contract */}
        <header className="sticky top-0 z-20 bg-white/95 backdrop-blur border-b border-slate-200 px-3 sm:px-4 lg:px-6 pt-[max(0.625rem,env(safe-area-inset-top))] pb-2.5 sm:py-3 flex items-center justify-between gap-2 sm:gap-4 min-w-0">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 shrink-0 cursor-pointer"
              aria-label={t('فتح القائمة', 'Open menu')}
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 min-w-0">
              <div className="text-xs sm:text-sm font-semibold text-slate-900 truncate">
                <span className="hidden sm:inline">{activeBranchDisplayName} · </span>
                <span>{safeNavItems.find((n) => n.id === resolvedSection)?.label}</span>
              </div>
              {!isConsolidatedAdminView && !activeBranchCurrency.isBaseOMR && (
                <span className="hidden md:inline-flex items-center gap-1 rounded-md border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-sky-900 shrink-0 font-mono-num">
                  {activeBranchCurrency.currencyCode} · {activeBranchCurrency.shortSymbol}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            <LanguageSwitcher variant="compact" tone="light" />

            {isAdminControlsVisible && (
              <button
                type="button"
                onClick={() => setSimulatedOffline(!simulatedOffline)}
                className={`inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 min-h-[38px] text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                  isOnline
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : 'border-amber-300 bg-amber-50 text-amber-900'
                }`}
                title={t('اضغط للتبديل بين وضع الاتصال والمحاكاة دون إنترنت', 'Click to toggle Online / Simulated Offline mode')}
                aria-label={isOnline ? t('متصل', 'Online') : t('دون إنترنت', 'Offline')}
              >
                {isOnline ? <Wifi className="w-3.5 h-3.5 shrink-0" /> : <WifiOff className="w-3.5 h-3.5 shrink-0" />}
                <span className="hidden sm:inline">{isOnline ? t('متصل', 'Online') : t('دون إنترنت', 'Offline')}</span>
                {pendingQueueCount > 0 && (
                  <span className="font-mono-num font-bold">({pendingQueueCount})</span>
                )}
              </button>
            )}

            <PWAInstallButton />

            {isAdminControlsVisible && !authUser && (
              <button
                type="button"
                onClick={async () => {
                  const res = await signInWithGoogle();
                  if (!res.success && !res.cancelled && res.errorMessage) {
                    setBannerMessage(res.errorMessage);
                  }
                }}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-2.5 sm:px-3.5 min-h-[38px] text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <LogIn className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden sm:inline">{t('دخول للمزامنة', 'Sign in to Sync')}</span>
                <span className="sm:hidden">{t('مزامنة', 'Sync')}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void handleFullSignOut()}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 sm:px-3 min-h-[38px] text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
              title={t('تسجيل الخروج وإغلاق النظام', 'Sign out and lock the system')}
              aria-label={t('خروج', 'Sign Out')}
            >
              <LogOut className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden min-[400px]:inline">{t('خروج', 'Sign Out')}</span>
              {authUser?.email && (
                <span className="hidden md:inline">({authUser.email.split('@')[0]})</span>
              )}
            </button>
          </div>
        </header>

        {isAdminControlsVisible && !isOnline && (
          <div className="bg-amber-50 border-b border-amber-200 px-3 sm:px-6 py-2 text-xs text-amber-900 flex items-center justify-between gap-2">
            <span>
              {t(
                'وضع التشغيل دون إنترنت (Offline-First): يتم حفظ العمليات في IndexedDB وطابور المزامنة ولا تُعتمد مركزياً قبل تأكيد الخادم.',
                'Offline-First Mode: Operations are saved locally in IndexedDB and synced centrally once connected.',
              )}
            </span>
          </div>
        )}

        {bannerMessage && (
          <div className="bg-emerald-50 border-b border-emerald-200 px-3 sm:px-6 py-2 text-xs text-emerald-900 flex items-start sm:items-center justify-between gap-3">
            <span className="min-w-0">{bannerMessage}</span>
            <button type="button" onClick={() => setBannerMessage(null)} className="text-emerald-700 font-bold shrink-0 cursor-pointer">
              {t('إغلاق', 'Close')}
            </button>
          </div>
        )}

        {/* Active Module Viewport */}
        <main className="flex-1 min-w-0 max-w-full p-3 sm:p-4 lg:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
          {resolvedSection === 'home' && (
            <HomeDashboardView
              snapshot={snapshot}
              activeBranchId={activeBranch.id}
              accessibleBranches={safeAccessibleBranches}
              isConsolidatedAdminView={canSwitchBranches && consolidatedView}
              canSelectAllBranches={canSwitchBranches}
              pendingQueueCount={pendingQueueCount}
              isOnline={isOnline}
              isAuthenticated={!!authUser}
              showSyncControls={isAdminControlsVisible}
              effectivePermissions={effectivePermissions}
              currentUserId={effectiveEmployeeId}
              currentUserName={effectiveEmployeeName}
              onNavigate={setActiveSection}
              onFlushSync={handleFlushSync}
            />
          )}

          <Suspense
            fallback={
              <div className="flex min-h-[240px] items-center justify-center rounded-xl border border-slate-200 bg-white p-8 text-xs font-medium text-slate-500">
                جاري تحميل القسم...
              </div>
            }
          >
            {resolvedSection === 'pos' && (
              <PosInvoicesView
                snapshot={snapshot}
                activeBranchId={activeBranchId}
                userId={userId}
                currentEmployeeId={effectiveEmployeeId}
                currentEmployeeName={effectiveEmployeeName}
                isOnline={isOnline}
                canEditInvoice={hasPermission(effectivePermissions, 'pos_edit_invoice')}
                canDeleteInvoice={isCentralAdmin && !previewUser}
                canSellOutOfStock={hasPermission(effectivePermissions, 'pos_sell_out_of_stock')}
                canRedeemGiftCards={
                  (isCentralAdmin && !previewUser) ||
                  hasPermission(effectivePermissions, 'gift_cards_redeem') ||
                  hasPermission(effectivePermissions, 'gift_cards_manage')
                }
                allowedSalesChannels={
                  isCentralAdmin && !previewUser && authUser?.email?.trim().toLowerCase() === PRIMARY_ADMIN_EMAIL
                    ? SALES_CHANNEL_META.map((m) => m.channel)
                    : getAllowedSalesChannels(effectivePermissions)
                }
                initialInvoiceSearch={posInvoiceSearch}
                onSubmitOperation={(opType, payload) =>
                  handleEnqueueAndApply(opType, payload, undefined, {
                    allowOutOfStockSale: hasPermission(effectivePermissions, 'pos_sell_out_of_stock'),
                    isCentralAdmin: isCentralAdmin && !previewUser,
                  })
                }
                onSaveCustomer={handleSaveCustomer}
                onUpdateCompanyProfile={handleUpdateCompanyProfile}
                onOpenShift={handleOpenShift}
                onCloseShift={async (payload) => { await handleEnqueueAndApply('close_shift', payload); }}
                onShiftCashWithdrawal={handleShiftCashWithdrawal}
                accessibleBranches={safeAccessibleBranches}
              />
            )}

            {resolvedSection === 'customers' && (
              <CustomersView
                snapshot={snapshot}
                activeBranchId={activeBranchId}
                canManageLoyalty={isCentralAdmin && !previewUser}
                canExportCustomers={
                  (isCentralAdmin && !previewUser) ||
                  hasPermission(effectivePermissions, 'customers_export')
                }
                canImportCustomers={
                  (isCentralAdmin && !previewUser) ||
                  hasPermission(effectivePermissions, 'customers_import')
                }
                onSaveLoyaltyConfig={handleSaveLoyaltyConfig}
                onSaveCustomer={handleSaveCustomer}
                onImportCustomers={handleImportCustomers}
                onViewCustomerInvoices={(phoneOrName) => {
                  setPosInvoiceSearch({ query: phoneOrName, nonce: Date.now() });
                  setActiveSection('pos');
                }}
                onViewCustomerGiftCards={(phoneOrCode) => {
                  setGiftCardInitialSearch(phoneOrCode);
                  setActiveSection('gift_cards');
                }}
              />
            )}

            {resolvedSection === 'gift_cards' && (
              <GiftCardsView
                snapshot={snapshot}
                activeBranchId={activeBranchId}
                allowedBranches={accessibleBranches}
                isCentralAdmin={isCentralAdmin && !previewUser}
                canManageGiftCards={
                  (isCentralAdmin && !previewUser) ||
                  hasPermission(effectivePermissions, 'gift_cards_manage')
                }
                canRedeemGiftCards={
                  (isCentralAdmin && !previewUser) ||
                  hasPermission(effectivePermissions, 'gift_cards_redeem') ||
                  hasPermission(effectivePermissions, 'gift_cards_manage')
                }
                canViewReports={
                  (isCentralAdmin && !previewUser) ||
                  hasPermission(effectivePermissions, 'gift_cards_reports') ||
                  hasPermission(effectivePermissions, 'gift_cards_manage')
                }
                initialSearchQuery={giftCardInitialSearch}
                onClearInitialSearch={() => setGiftCardInitialSearch('')}
                onIssueGiftCard={handleIssueGiftCard}
                onTopUpGiftCard={handleTopUpGiftCard}
                onRedeemGiftCard={handleRedeemGiftCard}
                onExtendGiftCard={handleExtendGiftCard}
                onToggleGiftCardStatus={handleToggleGiftCardStatus}
                onDeleteGiftCard={handleDeleteGiftCard}
              />
            )}

            {resolvedSection === 'inventory' && (
              <InventoryFifoView
                snapshot={snapshot}
                activeBranchId={activeBranchId}
                userId={userId}
                isOnline={isOnline}
                isCentralAdmin={isCentralAdmin || hasPermission(effectivePermissions, 'inventory_manage')}
                onTransfer={async (payload) => { await handleEnqueueAndApply('create_transfer', payload); }}
                onTransferBatch={async (payloads) => {
                  let curr = snapshotRef.current ?? snapshot;
                  for (const payload of payloads) {
                    curr = (await handleEnqueueAndApply('create_transfer', payload, curr)) ?? curr;
                  }
                }}
                onUpdateQuota={handleUpdateQuota}
                onAddProduct={handleAddProduct}
                onUpdateProduct={handleUpdateProduct}
                onDeleteProduct={handleDeleteProduct}
                onStocktake={async (payload) => { await handleEnqueueAndApply('create_stocktake', payload); }}
                onStocktakeBatch={async (payloads) => {
                  let curr = snapshotRef.current ?? snapshot;
                  for (const payload of payloads) {
                    curr = (await handleEnqueueAndApply('create_stocktake', payload, curr)) ?? curr;
                  }
                }}
                onSaveStockReceiptDraft={handleSaveStockReceiptDraft}
                onDeleteStockReceiptDraft={handleDeleteStockReceiptDraft}
                onDeliverStockReceipt={handleDeliverStockReceipt}
                currentEmployeeName={effectiveEmployeeName}
                onSubmitPurchaseInvoice={async (payload) => {
                  await handleEnqueueAndApply(
                    payload.docType === 'purchase' ? 'create_purchase' : 'create_return',
                    payload,
                  );
                }}
              />
            )}

            {resolvedSection === 'accounting' && (
              <AccountingView
                snapshot={snapshot}
                activeBranchId={activeBranchId}
                userId={userId}
                isConsolidatedAdminView={isConsolidatedAdminView}
                onReverseJournal={async (payload) => { await handleEnqueueAndApply('reverse_journal', payload); }}
                onPostDepreciation={async (payload) => { await handleEnqueueAndApply('post_depreciation', payload); }}
                onAddFixedAsset={handleAddFixedAsset}
              />
            )}

            {resolvedSection === 'vat' && (
              <VatOmanView
                snapshot={snapshot}
                activeBranchId={activeBranchId}
                isConsolidatedAdminView={isConsolidatedAdminView}
                isCentralAdmin={isCentralAdmin || hasPermission(effectivePermissions, 'vat_manage')}
                onAddTaxRule={handleAddTaxRule}
                onToggleTaxRule={handleToggleTaxRule}
              />
            )}

            {resolvedSection === 'treasury' && (
              <TreasuryExpensesView
                snapshot={snapshot}
                activeBranchId={activeBranchId}
                userId={userId}
                isConsolidatedAdminView={isConsolidatedAdminView}
                isCentralAdmin={isCentralAdmin && !previewUser}
                onAddExpense={async (payload) => { await handleEnqueueAndApply('create_expense', payload); }}
                onSettleParty={async (payload) => { await handleEnqueueAndApply('party_settlement', payload); }}
                onSaveAccount={handleSaveAccount}
                onDeleteAccount={handleDeleteAccount}
                onSaveTreasury={handleSaveTreasury}
                onDeleteTreasury={handleDeleteTreasury}
                onSaveParty={handleSaveParty}
                onDeleteParty={handleDeleteParty}
              />
            )}

            {resolvedSection === 'analytics' && (
              <AnalyticsView
                snapshot={snapshot}
                activeBranchId={activeBranchId}
                isConsolidatedAdminView={isConsolidatedAdminView}
              />
            )}

            {resolvedSection === 'branches' && (
              <BranchesSyncView
                snapshot={snapshot}
                queue={queue}
                activeRole={activeRole}
                activeBranchId={activeBranchId}
                isOnline={isOnline}
                simulatedOffline={simulatedOffline}
                onToggleSimulatedOffline={setSimulatedOffline}
                onFlushSync={handleFlushSync}
                onResolveConflict={handleResolveConflict}
                onResolveAllConflicts={handleResolveAllConflicts}
                onRetryQueueItem={handleRetryQueueItem}
                onSwitchPersona={handleSwitchPersona}
                canManageBranches={activeRole === 'central_admin' && !previewUserId}
                onAddBranch={handleAddBranch}
                onUpdateBranch={handleUpdateBranch}
                onDeleteBranch={handleDeleteBranch}
                onSaveCurrencyRate={handleSaveCurrencyRate}
                onSeedToFirestore={handleSeedToFirestore}
                onOrganizeDatabase={handleOrganizeDatabase}
                isAuthenticated={!!authUser}
                autoResolveConflicts={autoResolveConflicts}
                onToggleAutoResolveConflicts={handleToggleAutoResolveConflicts}
              />
            )}

            {resolvedSection === 'users' && (
              <UsersPermissionsView
                snapshot={snapshot}
                currentUserId={loggedInOperator?.uid ?? authUser?.uid ?? 'local-operator'}
                currentUserEmail={loggedInOperator?.email ?? authUser?.email ?? undefined}
                activePreviewUserId={previewUserId}
                isCentralAdmin={isCentralAdmin && !previewUser}
                canManageUsers={hasPermission(effectivePermissions, 'users_manage')}
                onSaveUser={handleSaveUser}
                onDeleteUser={handleDeleteUser}
                onPreviewUserSession={handlePreviewUserSession}
                onSaveSalesCommissionConfig={handleSaveSalesCommissionConfig}
              />
            )}
          </Suspense>
        </main>
      </div>

      <OperatorLoginModal
        open={showLoginModal}
        lockMode={false}
        users={snapshot.users}
        activeOperator={loggedInOperator}
        companyName={snapshot.companyProfile?.companyName}
        companyLogoUrl={resolveCompanyLogoUrl(snapshot.companyProfile?.logoDataUrl)}
        onLoginSuccess={handleOperatorLoginSuccess}
        onClose={() => setShowLoginModal(false)}
      />

      <PrintPreviewHost />
    </div>
  );
}

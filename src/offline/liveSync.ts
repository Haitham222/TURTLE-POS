import {
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  query,
  where,
  type DocumentSnapshot,
  type Query,
  type QuerySnapshot,
  type Unsubscribe,
} from 'firebase/firestore';
import { ensureGccCurrencies } from '../core/gccCountries.ts';
import {
  chunkArray,
  COLLECTIONS,
  FIRESTORE_LIMITS,
  SETTINGS_DOCS,
  SUBCOLLECTIONS,
} from '../lib/dbSchema.ts';
import { db } from '../lib/firebase.ts';
import type {
  Account,
  Branch,
  BranchOfflineQuota,
  BranchTransfer,
  CompanyProfile,
  CurrencyRate,
  CustomerReward,
  Expense,
  FixedAsset,
  GiftCard,
  GiftCardTransaction,
  InventoryLayer,
  Invoice,
  InvoiceLine,
  JournalEntry,
  JournalLine,
  LoyaltyRewardConfig,
  Party,
  Product,
  RegisterShift,
  SalesCommissionConfig,
  StockReceiptLine,
  StockReceiptVoucher,
  StocktakeRecord,
  TaxRule,
  Treasury,
  UserProfile,
} from '../core/types.ts';
import type { ERPStateSnapshot } from './indexedDbStore.ts';

export interface LiveCloudSyncParams {
  isPrimaryAdmin: boolean;
  authUserUid: string;
  branchIds: string[];
  canViewGiftCards: boolean;
  getPendingKeys: () => Set<string>;
  getPendingInvoiceIds: () => Set<string>;
  onUpdateSnapshot: (updater: (prev: ERPStateSnapshot) => ERPStateSnapshot | null) => void;
  onUserProfileUpdated?: (profile: UserProfile) => void;
  onQuotaExceeded?: (message: string) => void;
}

function isQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  const lower = msg.toLowerCase();
  return lower.includes('resource-exhausted') || lower.includes('quota exceeded');
}

function buildBranchQueries(
  colName: string,
  branchIds: string[],
  isPrimaryAdmin: boolean,
  fieldName: string = 'branchId',
  maxDocs: number = FIRESTORE_LIMITS.operationalCollectionLimit,
): Query[] {
  if (isPrimaryAdmin) {
    return [query(collection(db, colName), limit(maxDocs))];
  }
  const uniqueIds = Array.from(new Set(branchIds.filter(Boolean)));
  if (uniqueIds.length === 0) return [];
  if (uniqueIds.length === 1) {
    return [query(collection(db, colName), where(fieldName, '==', uniqueIds[0]), limit(maxDocs))];
  }
  return chunkArray(uniqueIds, FIRESTORE_LIMITS.inQueryChunkSize).map((chunk) =>
    query(collection(db, colName), where(fieldName, 'in', chunk), limit(maxDocs)),
  );
}

/**
 * Attaches lightweight real-time Firestore `onSnapshot` listeners after initial cloud hydration.
 * Works for all user roles and permissions by scoping every query to match `firestore.rules`.
 * - Skips each listener's initial snapshot burst to avoid redundant reads/re-renders.
 * - Processes only incremental `docChanges()` (fetching subcollection lines only on added/modified).
 * - Never overwrites unsynced local `pending_sync` operations held in the sync queue.
 * - Strictly bounds every query with `limit(...)`.
 * - Never performs writes inside `onSnapshot`.
 */
export function startLiveCloudSync(params: LiveCloudSyncParams): Unsubscribe {
  const {
    isPrimaryAdmin,
    authUserUid,
    branchIds,
    canViewGiftCards,
    getPendingKeys,
    getPendingInvoiceIds,
    onUpdateSnapshot,
    onUserProfileUpdated,
    onQuotaExceeded,
  } = params;

  let disposed = false;
  const unsubs: Unsubscribe[] = [];

  const handleError = (label: string) => (err: unknown) => {
    if (disposed) return;
    if (isQuotaError(err)) {
      const msg = err instanceof Error ? err.message : String(err);
      onQuotaExceeded?.(msg);
      return;
    }
    console.warn(`Live sync listener paused (${label}):`, err instanceof Error ? err.message : err);
  };

  const subscribeIncremental = (
    label: string,
    q: Query,
    onChanges: (snap: QuerySnapshot) => void | Promise<void>,
  ) => {
    let initialDone = false;
    const unsub = onSnapshot(
      q,
      (snap) => {
        if (disposed) return;
        if (!initialDone) {
          initialDone = true;
          return;
        }
        if (snap.docChanges().length === 0) return;
        void onChanges(snap);
      },
      handleError(label),
    );
    unsubs.push(unsub);
  };

  const subscribeDocIncremental = (
    label: string,
    path: [string, string],
    onChange: (snap: DocumentSnapshot) => void,
  ) => {
    let initialDone = false;
    const unsub = onSnapshot(
      doc(db, path[0], path[1]),
      (snap) => {
        if (disposed) return;
        if (!initialDone) {
          initialDone = true;
          return;
        }
        onChange(snap);
      },
      handleError(label),
    );
    unsubs.push(unsub);
  };

  const mergeSimpleById = <T extends { id: string }>(
    list: T[],
    addedOrModified: T[],
    removedIds: string[],
    protectedIds?: Set<string>,
    sortFn?: (a: T, b: T) => number,
  ): T[] => {
    const map = new Map<string, T>();
    for (const item of list) map.set(item.id, item);
    for (const id of removedIds) {
      if (protectedIds?.has(id)) continue;
      map.delete(id);
    }
    for (const item of addedOrModified) {
      if (protectedIds?.has(item.id)) continue;
      map.set(item.id, item);
    }
    const next = Array.from(map.values());
    if (sortFn) next.sort(sortFn);
    return next;
  };

  // 0. Live current user profile (role, branches, permissions, active status) for ALL users
  if (authUserUid) {
    subscribeDocIncremental(`users/${authUserUid}`, [COLLECTIONS.users, authUserUid], (snap) => {
      if (!snap.exists()) return;
      const profile = snap.data() as UserProfile;
      onUserProfileUpdated?.(profile);
      onUpdateSnapshot((prev) => {
        const exists = prev.users.some((u) => u.uid === profile.uid);
        const nextUsers = exists
          ? prev.users.map((u) => (u.uid === profile.uid ? { ...u, ...profile } : u))
          : [...prev.users, profile];
        return {
          ...prev,
          users: nextUsers,
          lastSyncedAt: new Date().toISOString(),
        };
      });
    });
  }

  // 1. Live Invoices (fetch `lines` subcollection ONLY for newly added/modified docs)
  for (const q of buildBranchQueries(COLLECTIONS.invoices, branchIds, isPrimaryAdmin)) {
    subscribeIncremental(COLLECTIONS.invoices, q, async (snap) => {
      const changes = snap.docChanges();
      const pendingKeys = getPendingKeys();
      const pendingInvIds = getPendingInvoiceIds();

      const removedIds: string[] = [];
      const upserts: Invoice[] = [];

      await Promise.all(
        changes.map(async (change) => {
          const docId = change.doc.id;
          if (change.type === 'removed') {
            removedIds.push(docId);
            return;
          }
          const header = change.doc.data() as Omit<Invoice, 'lines'>;
          if (
            pendingInvIds.has(docId) ||
            pendingKeys.has(header.idempotencyKey) ||
            (header.lastEditKey && pendingKeys.has(header.lastEditKey))
          ) {
            return;
          }
          try {
            const linesSnap = await getDocs(
              query(
                collection(db, COLLECTIONS.invoices, docId, SUBCOLLECTIONS.lines),
                limit(FIRESTORE_LIMITS.subcollectionLinesLimit),
              ),
            );
            const lines = linesSnap.docs
              .map((lDoc) => ({
                ...(lDoc.data() as Omit<InvoiceLine, 'fifoAllocations'>),
                fifoAllocations: [],
              }))
              .sort((a, b) => a.id.localeCompare(b.id)) as InvoiceLine[];
            upserts.push({ ...header, lines } as Invoice);
          } catch (err) {
            handleError(`invoices/${docId}/lines`)(err);
          }
        }),
      );

      if (disposed || (upserts.length === 0 && removedIds.length === 0)) return;
      onUpdateSnapshot((prev) => {
        const livePendingKeys = getPendingKeys();
        const livePendingInvIds = getPendingInvoiceIds();
        const map = new Map<string, Invoice>();
        for (const inv of prev.invoices) map.set(inv.id, inv);

        let changed = false;
        for (const id of removedIds) {
          const existing = map.get(id);
          if (!existing) continue;
          if (
            existing.status === 'pending_sync' ||
            livePendingInvIds.has(id) ||
            livePendingKeys.has(existing.idempotencyKey)
          ) {
            continue;
          }
          map.delete(id);
          changed = true;
        }
        for (const inv of upserts) {
          const existing = map.get(inv.id);
          if (
            existing &&
            (existing.status === 'pending_sync' ||
              livePendingInvIds.has(inv.id) ||
              livePendingKeys.has(existing.idempotencyKey) ||
              (existing.lastEditKey && livePendingKeys.has(existing.lastEditKey)))
          ) {
            continue;
          }
          map.set(inv.id, inv);
          changed = true;
        }
        if (!changed) return null;
        return {
          ...prev,
          invoices: Array.from(map.values()).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
          lastSyncedAt: new Date().toISOString(),
        };
      });
    });
  }

  // 2. Live Journal Entries (fetch `lines` only on added/modified)
  for (const q of buildBranchQueries(COLLECTIONS.journalEntries, branchIds, isPrimaryAdmin)) {
    subscribeIncremental(COLLECTIONS.journalEntries, q, async (snap) => {
      const changes = snap.docChanges();
      const removedIds: string[] = [];
      const upserts: JournalEntry[] = [];

      await Promise.all(
        changes.map(async (change) => {
          const docId = change.doc.id;
          if (change.type === 'removed') {
            removedIds.push(docId);
            return;
          }
          const header = change.doc.data() as Omit<JournalEntry, 'lines'>;
          try {
            const linesSnap = await getDocs(
              query(
                collection(db, COLLECTIONS.journalEntries, docId, SUBCOLLECTIONS.lines),
                limit(FIRESTORE_LIMITS.subcollectionLinesLimit),
              ),
            );
            const lines = linesSnap.docs
              .map((lDoc) => lDoc.data() as JournalLine)
              .sort((a, b) => a.id.localeCompare(b.id));
            upserts.push({ ...header, lines } as JournalEntry);
          } catch (err) {
            handleError(`journalEntries/${docId}/lines`)(err);
          }
        }),
      );

      if (disposed || (upserts.length === 0 && removedIds.length === 0)) return;
      onUpdateSnapshot((prev) => {
        const map = new Map<string, JournalEntry>();
        for (const je of prev.journalEntries) map.set(je.id, je);
        let changed = false;
        for (const id of removedIds) {
          const existing = map.get(id);
          if (!existing || existing.status === 'pending_sync') continue;
          map.delete(id);
          changed = true;
        }
        for (const je of upserts) {
          const existing = map.get(je.id);
          if (existing && existing.status === 'pending_sync') continue;
          map.set(je.id, je);
          changed = true;
        }
        if (!changed) return null;
        return {
          ...prev,
          journalEntries: Array.from(map.values()).sort((a, b) => b.entryDate.localeCompare(a.entryDate)),
          lastSyncedAt: new Date().toISOString(),
        };
      });
    });
  }

  // 3. Live Inventory Layers (real-time stock levels)
  for (const q of buildBranchQueries(COLLECTIONS.inventoryLayers, branchIds, isPrimaryAdmin)) {
    subscribeIncremental(COLLECTIONS.inventoryLayers, q, (snap) => {
      const removedIds: string[] = [];
      const upserts: InventoryLayer[] = [];
      for (const change of snap.docChanges()) {
        if (change.type === 'removed') removedIds.push(change.doc.id);
        else upserts.push(change.doc.data() as InventoryLayer);
      }
      onUpdateSnapshot((prev) => ({
        ...prev,
        inventoryLayers: mergeSimpleById(prev.inventoryLayers, upserts, removedIds),
        lastSyncedAt: new Date().toISOString(),
      }));
    });
  }

  // 4. Live Treasuries (real-time cash & bank balances)
  for (const q of buildBranchQueries(COLLECTIONS.treasuries, branchIds, isPrimaryAdmin)) {
    subscribeIncremental(COLLECTIONS.treasuries, q, (snap) => {
      const removedIds: string[] = [];
      const upserts: Treasury[] = [];
      for (const change of snap.docChanges()) {
        if (change.type === 'removed') removedIds.push(change.doc.id);
        else upserts.push(change.doc.data() as Treasury);
      }
      onUpdateSnapshot((prev) => ({
        ...prev,
        treasuries: mergeSimpleById(prev.treasuries, upserts, removedIds),
        lastSyncedAt: new Date().toISOString(),
      }));
    });
  }

  // 5. Live Expenses
  for (const q of buildBranchQueries(COLLECTIONS.expenses, branchIds, isPrimaryAdmin)) {
    subscribeIncremental(COLLECTIONS.expenses, q, (snap) => {
      const removedIds: string[] = [];
      const upserts: Expense[] = [];
      for (const change of snap.docChanges()) {
        if (change.type === 'removed') removedIds.push(change.doc.id);
        else upserts.push({ ...(change.doc.data() as Expense), status: 'confirmed' });
      }
      onUpdateSnapshot((prev) => {
        const protectedIds = new Set(
          prev.expenses.filter((e) => e.status === 'pending_sync').map((e) => e.id),
        );
        return {
          ...prev,
          expenses: mergeSimpleById(
            prev.expenses,
            upserts,
            removedIds,
            protectedIds,
            (a, b) => b.createdAt.localeCompare(a.createdAt),
          ),
          lastSyncedAt: new Date().toISOString(),
        };
      });
    });
  }

  // 6. Live Parties (customers & suppliers balances)
  for (const q of buildBranchQueries(COLLECTIONS.parties, branchIds, isPrimaryAdmin)) {
    subscribeIncremental(COLLECTIONS.parties, q, (snap) => {
      const removedIds: string[] = [];
      const upserts: Party[] = [];
      for (const change of snap.docChanges()) {
        if (change.type === 'removed') removedIds.push(change.doc.id);
        else upserts.push(change.doc.data() as Party);
      }
      onUpdateSnapshot((prev) => ({
        ...prev,
        parties: mergeSimpleById(prev.parties, upserts, removedIds),
        lastSyncedAt: new Date().toISOString(),
      }));
    });
  }

  // 7. Live POS Register Shifts (open / closed points of sale)
  for (const q of buildBranchQueries(COLLECTIONS.registerShifts, branchIds, isPrimaryAdmin)) {
    subscribeIncremental(COLLECTIONS.registerShifts, q, (snap) => {
      const removedIds: string[] = [];
      const upserts: RegisterShift[] = [];
      for (const change of snap.docChanges()) {
        if (change.type === 'removed') removedIds.push(change.doc.id);
        else upserts.push(change.doc.data() as RegisterShift);
      }
      onUpdateSnapshot((prev) => ({
        ...prev,
        registerShifts: mergeSimpleById(
          prev.registerShifts ?? [],
          upserts,
          removedIds,
          undefined,
          (a, b) => b.openedAt.localeCompare(a.openedAt),
        ),
        lastSyncedAt: new Date().toISOString(),
      }));
    });
  }

  // 8. Live Customer Rewards (loyalty)
  for (const q of buildBranchQueries(COLLECTIONS.customerRewards, branchIds, isPrimaryAdmin)) {
    subscribeIncremental(COLLECTIONS.customerRewards, q, (snap) => {
      const removedIds: string[] = [];
      const upserts: CustomerReward[] = [];
      for (const change of snap.docChanges()) {
        if (change.type === 'removed') removedIds.push(change.doc.id);
        else upserts.push(change.doc.data() as CustomerReward);
      }
      onUpdateSnapshot((prev) => ({
        ...prev,
        customerRewards: mergeSimpleById(
          prev.customerRewards ?? [],
          upserts,
          removedIds,
          undefined,
          (a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''),
        ),
        lastSyncedAt: new Date().toISOString(),
      }));
    });
  }

  // 9. Live Branch Offline Quotas
  for (const q of buildBranchQueries(COLLECTIONS.branchOfflineQuotas, branchIds, isPrimaryAdmin)) {
    subscribeIncremental(COLLECTIONS.branchOfflineQuotas, q, (snap) => {
      const removedIds: string[] = [];
      const upserts: BranchOfflineQuota[] = [];
      for (const change of snap.docChanges()) {
        if (change.type === 'removed') removedIds.push(change.doc.id);
        else upserts.push(change.doc.data() as BranchOfflineQuota);
      }
      onUpdateSnapshot((prev) => ({
        ...prev,
        branchOfflineQuotas: mergeSimpleById(prev.branchOfflineQuotas, upserts, removedIds),
        lastSyncedAt: new Date().toISOString(),
      }));
    });
  }

  // 10. Live Stock Receipts (fetch `lines` subcollection ONLY on added/modified)
  for (const q of buildBranchQueries(COLLECTIONS.stockReceipts, branchIds, isPrimaryAdmin)) {
    subscribeIncremental(COLLECTIONS.stockReceipts, q, async (snap) => {
      const removedIds: string[] = [];
      const upserts: StockReceiptVoucher[] = [];
      await Promise.all(
        snap.docChanges().map(async (change) => {
          const docId = change.doc.id;
          if (change.type === 'removed') {
            removedIds.push(docId);
            return;
          }
          const header = change.doc.data() as Omit<StockReceiptVoucher, 'lines'>;
          try {
            const linesSnap = await getDocs(
              query(
                collection(db, COLLECTIONS.stockReceipts, docId, SUBCOLLECTIONS.lines),
                limit(FIRESTORE_LIMITS.subcollectionLinesLimit),
              ),
            );
            const lines = linesSnap.docs.map((lDoc) => lDoc.data() as StockReceiptLine);
            upserts.push({ ...header, lines });
          } catch (err) {
            handleError(`stockReceipts/${docId}/lines`)(err);
          }
        }),
      );
      if (disposed || (upserts.length === 0 && removedIds.length === 0)) return;
      onUpdateSnapshot((prev) => ({
        ...prev,
        stockReceipts: mergeSimpleById(
          prev.stockReceipts ?? [],
          upserts,
          removedIds,
          undefined,
          (a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''),
        ),
        lastSyncedAt: new Date().toISOString(),
      }));
    });
  }

  // 11. Live Stocktakes
  for (const q of buildBranchQueries(COLLECTIONS.stocktakes, branchIds, isPrimaryAdmin)) {
    subscribeIncremental(COLLECTIONS.stocktakes, q, (snap) => {
      const removedIds: string[] = [];
      const upserts: StocktakeRecord[] = [];
      for (const change of snap.docChanges()) {
        if (change.type === 'removed') removedIds.push(change.doc.id);
        else upserts.push(change.doc.data() as StocktakeRecord);
      }
      onUpdateSnapshot((prev) => ({
        ...prev,
        stocktakes: mergeSimpleById(
          prev.stocktakes ?? [],
          upserts,
          removedIds,
          undefined,
          (a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''),
        ),
        lastSyncedAt: new Date().toISOString(),
      }));
    });
  }

  // 12. Live Fixed Assets
  for (const q of buildBranchQueries(COLLECTIONS.fixedAssets, branchIds, isPrimaryAdmin)) {
    subscribeIncremental(COLLECTIONS.fixedAssets, q, (snap) => {
      const removedIds: string[] = [];
      const upserts: FixedAsset[] = [];
      for (const change of snap.docChanges()) {
        if (change.type === 'removed') removedIds.push(change.doc.id);
        else upserts.push(change.doc.data() as FixedAsset);
      }
      onUpdateSnapshot((prev) => ({
        ...prev,
        fixedAssets: mergeSimpleById(prev.fixedAssets ?? [], upserts, removedIds),
        lastSyncedAt: new Date().toISOString(),
      }));
    });
  }

  // 13. Live Branch Transfers (matches firestore.rules fromBranchId / toBranchId)
  const transferQueries = isPrimaryAdmin
    ? [query(collection(db, COLLECTIONS.branchTransfers), limit(FIRESTORE_LIMITS.operationalCollectionLimit))]
    : [
        ...buildBranchQueries(COLLECTIONS.branchTransfers, branchIds, false, 'fromBranchId'),
        ...buildBranchQueries(COLLECTIONS.branchTransfers, branchIds, false, 'toBranchId'),
      ];
  for (const q of transferQueries) {
    subscribeIncremental(COLLECTIONS.branchTransfers, q, (snap) => {
      const removedIds: string[] = [];
      const upserts: BranchTransfer[] = [];
      for (const change of snap.docChanges()) {
        if (change.type === 'removed') removedIds.push(change.doc.id);
        else {
          const raw = change.doc.data() as Partial<BranchTransfer>;
          upserts.push({
            ...(raw as BranchTransfer),
            allocations: Array.isArray(raw.allocations) ? raw.allocations : [],
          });
        }
      }
      onUpdateSnapshot((prev) => ({
        ...prev,
        branchTransfers: mergeSimpleById(
          prev.branchTransfers,
          upserts,
          removedIds,
          undefined,
          (a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''),
        ),
        lastSyncedAt: new Date().toISOString(),
      }));
    });
  }

  // 14. Live Master Catalog Data (allowed for ALL active members)
  subscribeIncremental(
    COLLECTIONS.products,
    query(collection(db, COLLECTIONS.products), limit(FIRESTORE_LIMITS.masterCollectionLimit)),
    (snap) => {
      const removedIds: string[] = [];
      const upserts: Product[] = [];
      for (const change of snap.docChanges()) {
        if (change.type === 'removed') removedIds.push(change.doc.id);
        else upserts.push(change.doc.data() as Product);
      }
      onUpdateSnapshot((prev) => ({
        ...prev,
        products: mergeSimpleById(
          prev.products,
          upserts,
          removedIds,
          undefined,
          (a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''),
        ),
        lastSyncedAt: new Date().toISOString(),
      }));
    },
  );

  subscribeIncremental(
    COLLECTIONS.branches,
    query(collection(db, COLLECTIONS.branches), limit(FIRESTORE_LIMITS.masterCollectionLimit)),
    (snap) => {
      const removedIds: string[] = [];
      const upserts: Branch[] = [];
      for (const change of snap.docChanges()) {
        if (change.type === 'removed') removedIds.push(change.doc.id);
        else upserts.push(change.doc.data() as Branch);
      }
      onUpdateSnapshot((prev) => ({
        ...prev,
        branches: mergeSimpleById(
          prev.branches,
          upserts,
          removedIds,
          undefined,
          (a, b) => a.createdAt.localeCompare(b.createdAt),
        ),
        lastSyncedAt: new Date().toISOString(),
      }));
    },
  );

  subscribeIncremental(
    COLLECTIONS.accounts,
    query(collection(db, COLLECTIONS.accounts), limit(FIRESTORE_LIMITS.masterCollectionLimit)),
    (snap) => {
      const removedIds: string[] = [];
      const upserts: Account[] = [];
      for (const change of snap.docChanges()) {
        if (change.type === 'removed') removedIds.push(change.doc.id);
        else upserts.push(change.doc.data() as Account);
      }
      onUpdateSnapshot((prev) => ({
        ...prev,
        accounts: mergeSimpleById(prev.accounts, upserts, removedIds),
        lastSyncedAt: new Date().toISOString(),
      }));
    },
  );

  subscribeIncremental(
    COLLECTIONS.taxRules,
    query(collection(db, COLLECTIONS.taxRules), limit(FIRESTORE_LIMITS.masterCollectionLimit)),
    (snap) => {
      const removedIds: string[] = [];
      const upserts: TaxRule[] = [];
      for (const change of snap.docChanges()) {
        if (change.type === 'removed') removedIds.push(change.doc.id);
        else upserts.push(change.doc.data() as TaxRule);
      }
      onUpdateSnapshot((prev) => ({
        ...prev,
        taxRules: mergeSimpleById(prev.taxRules, upserts, removedIds),
        lastSyncedAt: new Date().toISOString(),
      }));
    },
  );

  subscribeIncremental(
    COLLECTIONS.currencies,
    query(collection(db, COLLECTIONS.currencies), limit(FIRESTORE_LIMITS.masterCollectionLimit)),
    (snap) => {
      const removedIds: string[] = [];
      const upserts: CurrencyRate[] = [];
      for (const change of snap.docChanges()) {
        if (change.type === 'removed') removedIds.push(change.doc.id);
        else upserts.push(change.doc.data() as CurrencyRate);
      }
      onUpdateSnapshot((prev) => ({
        ...prev,
        currencies: ensureGccCurrencies(mergeSimpleById(prev.currencies, upserts, removedIds)),
        lastSyncedAt: new Date().toISOString(),
      }));
    },
  );

  // 15. Live System Settings (single-doc listeners allowed for ALL active members)
  subscribeDocIncremental(
    `settings/${SETTINGS_DOCS.companyProfile}`,
    [COLLECTIONS.settings, SETTINGS_DOCS.companyProfile],
    (snap) => {
      if (!snap.exists()) return;
      const profile = snap.data() as CompanyProfile;
      onUpdateSnapshot((prev) => ({
        ...prev,
        companyProfile: profile,
        lastSyncedAt: new Date().toISOString(),
      }));
    },
  );

  subscribeDocIncremental(
    `settings/${SETTINGS_DOCS.loyalty}`,
    [COLLECTIONS.settings, SETTINGS_DOCS.loyalty],
    (snap) => {
      if (!snap.exists()) return;
      const loyaltyConfig = snap.data() as LoyaltyRewardConfig;
      onUpdateSnapshot((prev) => ({
        ...prev,
        loyaltyConfig,
        lastSyncedAt: new Date().toISOString(),
      }));
    },
  );

  subscribeDocIncremental(
    `settings/${SETTINGS_DOCS.salesCommission}`,
    [COLLECTIONS.settings, SETTINGS_DOCS.salesCommission],
    (snap) => {
      if (!snap.exists()) return;
      const salesCommissionConfig = snap.data() as SalesCommissionConfig;
      onUpdateSnapshot((prev) => ({
        ...prev,
        salesCommissionConfig,
        lastSyncedAt: new Date().toISOString(),
      }));
    },
  );

  // 16. Live Gift Cards (ONLY when user has gift card permission, matching firestore.rules)
  if (canViewGiftCards) {
    subscribeIncremental(
      COLLECTIONS.giftCards,
      query(collection(db, COLLECTIONS.giftCards), limit(FIRESTORE_LIMITS.operationalCollectionLimit)),
      async (snap) => {
        const removedIds: string[] = [];
        const upserts: GiftCard[] = [];
        await Promise.all(
          snap.docChanges().map(async (change) => {
            const docId = change.doc.id;
            if (change.type === 'removed') {
              removedIds.push(docId);
              return;
            }
            const header = change.doc.data() as Omit<GiftCard, 'transactions'>;
            try {
              const txSnap = await getDocs(
                query(
                  collection(db, COLLECTIONS.giftCards, docId, SUBCOLLECTIONS.transactions),
                  limit(FIRESTORE_LIMITS.subcollectionLinesLimit),
                ),
              );
              const transactions = txSnap.docs
                .map((tDoc) => tDoc.data() as GiftCardTransaction)
                .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
              upserts.push({ ...header, transactions } as GiftCard);
            } catch (err) {
              handleError(`giftCards/${docId}/transactions`)(err);
            }
          }),
        );
        if (disposed || (upserts.length === 0 && removedIds.length === 0)) return;
        onUpdateSnapshot((prev) => ({
          ...prev,
          giftCards: mergeSimpleById(
            prev.giftCards ?? [],
            upserts,
            removedIds,
            undefined,
            (a, b) => b.issuedAt.localeCompare(a.issuedAt),
          ),
          lastSyncedAt: new Date().toISOString(),
        }));
      },
    );
  }

  // 17. Live Users directory (ONLY for central admin, matching `allow list: if isCentralAdmin()`)
  if (isPrimaryAdmin) {
    subscribeIncremental(
      COLLECTIONS.users,
      query(collection(db, COLLECTIONS.users), limit(FIRESTORE_LIMITS.masterCollectionLimit)),
      (snap) => {
        const removedIds: string[] = [];
        const upserts: UserProfile[] = [];
        for (const change of snap.docChanges()) {
          if (change.type === 'removed') removedIds.push(change.doc.id);
          else upserts.push(change.doc.data() as UserProfile);
        }
        onUpdateSnapshot((prev) => {
          const map = new Map<string, UserProfile>();
          for (const u of prev.users) map.set(u.uid, u);
          for (const id of removedIds) map.delete(id);
          for (const u of upserts) {
            const existing = map.get(u.uid);
            map.set(u.uid, existing ? { ...existing, ...u } : u);
          }
          return {
            ...prev,
            users: Array.from(map.values()),
            lastSyncedAt: new Date().toISOString(),
          };
        });
      },
    );
  }

  return () => {
    disposed = true;
    for (const unsub of unsubs) {
      try {
        unsub();
      } catch {
        // Ignore teardown errors
      }
    }
  };
}

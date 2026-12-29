import type { ERPStateSnapshot } from '../offline/indexedDbStore.ts';
import type { SyncQueueItem } from '../core/types.ts';

/**
 * Single source of truth for Cloud Firestore collection names,
 * subcollections, settings singletons, and query/batch safety bounds.
 * Kept strictly in sync with `firebase-blueprint.json` and `firestore.rules`.
 */
export const COLLECTIONS = {
  // System & Access Control
  admins: 'admins',
  test: 'test',
  users: 'users',
  userAssignments: 'userAssignments',
  settings: 'settings',

  // Central Master Data
  branches: 'branches',
  currencies: 'currencies',
  products: 'products',
  taxRules: 'taxRules',
  accounts: 'accounts',

  // Branch-Scoped Operational & Financial
  inventoryLayers: 'inventoryLayers',
  invoices: 'invoices',
  journalEntries: 'journalEntries',
  expenses: 'expenses',
  treasuries: 'treasuries',
  parties: 'parties',
  branchOfflineQuotas: 'branchOfflineQuotas',
  branchTransfers: 'branchTransfers',
  stockReceipts: 'stockReceipts',
  customerRewards: 'customerRewards',
  registerShifts: 'registerShifts',
  stocktakes: 'stocktakes',
  fixedAssets: 'fixedAssets',
  giftCards: 'giftCards',

  // Idempotent Sync Ledger
  syncOperations: 'syncOperations',
} as const;

export const SUBCOLLECTIONS = {
  lines: 'lines',
  transactions: 'transactions',
} as const;

export const SETTINGS_DOCS = {
  loyalty: 'loyalty',
  salesCommission: 'salesCommission',
  companyProfile: 'companyProfile',
} as const;

export const SYSTEM_DOCS = {
  connectionProbe: 'connection',
} as const;

export type CollectionName = (typeof COLLECTIONS)[keyof typeof COLLECTIONS];

/** Logical grouping of Firestore collections for auditing and maintenance. */
export const COLLECTION_GROUPS = {
  system: [COLLECTIONS.admins, COLLECTIONS.test, COLLECTIONS.users, COLLECTIONS.userAssignments],
  settings: [
    `${COLLECTIONS.settings}/${SETTINGS_DOCS.loyalty}`,
    `${COLLECTIONS.settings}/${SETTINGS_DOCS.salesCommission}`,
    `${COLLECTIONS.settings}/${SETTINGS_DOCS.companyProfile}`,
  ],
  masterData: [
    COLLECTIONS.branches,
    COLLECTIONS.currencies,
    COLLECTIONS.products,
    COLLECTIONS.taxRules,
    COLLECTIONS.accounts,
  ],
  branchOperational: [
    COLLECTIONS.inventoryLayers,
    COLLECTIONS.invoices,
    COLLECTIONS.journalEntries,
    COLLECTIONS.expenses,
    COLLECTIONS.treasuries,
    COLLECTIONS.parties,
    COLLECTIONS.branchOfflineQuotas,
    COLLECTIONS.branchTransfers,
    COLLECTIONS.stockReceipts,
    COLLECTIONS.customerRewards,
    COLLECTIONS.registerShifts,
    COLLECTIONS.stocktakes,
    COLLECTIONS.fixedAssets,
    COLLECTIONS.giftCards,
  ],
  ledgers: [COLLECTIONS.syncOperations],
} as const;

/** Safe bounds preventing unbounded reads or oversized Firestore write batches. */
export const FIRESTORE_LIMITS = {
  batchChunkSize: 400,
  inQueryChunkSize: 30,
  masterCollectionLimit: 2_000,
  operationalCollectionLimit: 5_000,
  subcollectionLinesLimit: 500,
  keepConfirmedQueueItems: 100,
} as const;

export const SNAPSHOT_SCHEMA_VERSION = 3;

/** Removes keys whose value is `undefined` so Firestore never rejects writes. */
export function stripUndefined<T extends object>(obj: T): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(obj).filter(([, value]) => value !== undefined),
  );
}

/** Splits an array into fixed-size chunks (e.g., max 30 for `in` queries, max 400 for batches). */
export function chunkArray<T>(items: readonly T[], chunkSize: number): T[][] {
  if (chunkSize <= 0) {
    throw new Error('chunkSize must be greater than 0');
  }
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += chunkSize) {
    chunks.push(items.slice(i, i + chunkSize));
  }
  return chunks;
}

function dedupeByKey<T>(items: readonly T[] | undefined, getKey: (item: T) => string): T[] {
  if (!Array.isArray(items) || items.length === 0) return [];
  const map = new Map<string, T>();
  for (const item of items) {
    const key = getKey(item);
    if (!key) continue;
    map.set(key, item);
  }
  return Array.from(map.values());
}

function compareDesc(a?: string, b?: string): number {
  return (b ?? '').localeCompare(a ?? '');
}

function compareAsc(a?: string, b?: string): number {
  return (a ?? '').localeCompare(b ?? '');
}

/**
 * Organizes, deduplicates, and deterministically sorts an ERP state snapshot.
 * Safe to run on both legacy IndexedDB snapshots and freshly hydrated cloud states.
 */
export function normalizeSnapshot(snapshot: ERPStateSnapshot): ERPStateSnapshot {
  return {
    ...snapshot,
    version: Math.max(snapshot.version ?? 0, SNAPSHOT_SCHEMA_VERSION),
    initialized: Boolean(snapshot.initialized),
    sequenceCounter: Math.max(1, Number.isFinite(snapshot.sequenceCounter) ? Math.floor(snapshot.sequenceCounter) : 1),

    branches: dedupeByKey(snapshot.branches, (x) => x.id).sort((a, b) => compareAsc(a.createdAt, b.createdAt)),
    taxRules: dedupeByKey(snapshot.taxRules, (x) => x.id).sort((a, b) => compareAsc(a.code, b.code)),
    currencies: dedupeByKey(snapshot.currencies, (x) => x.id).sort((a, b) => {
      if (a.isBase !== b.isBase) return a.isBase ? -1 : 1;
      return compareAsc(a.code, b.code);
    }),
    products: dedupeByKey(snapshot.products, (x) => x.id).sort((a, b) => compareAsc(a.sku, b.sku)),
    accounts: dedupeByKey(snapshot.accounts, (x) => x.id).sort((a, b) => compareAsc(a.code, b.code)),
    users: dedupeByKey(snapshot.users, (x) => x.uid).sort((a, b) => compareAsc(a.email, b.email)),

    inventoryLayers: dedupeByKey(snapshot.inventoryLayers, (x) => x.id).sort(
      (a, b) => compareAsc(a.receivedAt, b.receivedAt) || compareAsc(a.id, b.id),
    ),
    invoices: dedupeByKey(snapshot.invoices, (x) => x.id)
      .map((inv) => ({
        ...inv,
        lines: dedupeByKey(inv.lines, (l) => l.id).sort((a, b) => compareAsc(a.id, b.id)),
      }))
      .sort((a, b) => compareDesc(a.createdAt, b.createdAt) || compareAsc(a.id, b.id)),
    journalEntries: dedupeByKey(snapshot.journalEntries, (x) => x.id)
      .map((entry) => ({
        ...entry,
        lines: dedupeByKey(entry.lines, (l) => l.id).sort((a, b) => compareAsc(a.id, b.id)),
      }))
      .sort((a, b) => compareDesc(a.createdAt, b.createdAt) || compareAsc(a.id, b.id)),
    expenses: dedupeByKey(snapshot.expenses, (x) => x.id).sort(
      (a, b) => compareDesc(a.createdAt, b.createdAt) || compareAsc(a.id, b.id),
    ),
    treasuries: dedupeByKey(snapshot.treasuries, (x) => x.id).sort(
      (a, b) => compareAsc(a.branchId, b.branchId) || compareAsc(a.treasuryType, b.treasuryType) || compareAsc(a.id, b.id),
    ),
    parties: dedupeByKey(snapshot.parties, (x) => x.id).sort(
      (a, b) => compareDesc(a.createdAt, b.createdAt) || compareAsc(a.id, b.id),
    ),
    customerRewards: dedupeByKey(snapshot.customerRewards, (x) => x.id).sort(
      (a, b) => compareDesc(a.createdAt, b.createdAt) || compareAsc(a.id, b.id),
    ),
    branchOfflineQuotas: dedupeByKey(snapshot.branchOfflineQuotas, (x) => x.id).sort(
      (a, b) => compareAsc(a.branchId, b.branchId) || compareAsc(a.productId, b.productId),
    ),
    branchTransfers: dedupeByKey(snapshot.branchTransfers, (x) => x.id).sort(
      (a, b) => compareDesc(a.createdAt, b.createdAt) || compareAsc(a.id, b.id),
    ),
    registerShifts: dedupeByKey(snapshot.registerShifts, (x) => x.id).sort(
      (a, b) => compareDesc(a.openedAt, b.openedAt) || compareAsc(a.id, b.id),
    ),
    stocktakes: dedupeByKey(snapshot.stocktakes, (x) => x.id).sort(
      (a, b) => compareDesc(a.createdAt, b.createdAt) || compareAsc(a.id, b.id),
    ),
    stockReceipts: dedupeByKey(snapshot.stockReceipts, (x) => x.id)
      .map((receipt) => ({
        ...receipt,
        lines: dedupeByKey(receipt.lines, (l) => l.id).sort((a, b) => compareAsc(a.id, b.id)),
      }))
      .sort((a, b) => compareDesc(a.createdAt, b.createdAt) || compareAsc(a.id, b.id)),
    fixedAssets: dedupeByKey(snapshot.fixedAssets, (x) => x.id).sort(
      (a, b) => compareDesc(a.createdAt, b.createdAt) || compareAsc(a.id, b.id),
    ),
    giftCards: dedupeByKey(snapshot.giftCards, (x) => x.id)
      .map((card) => ({
        ...card,
        transactions: dedupeByKey(card.transactions, (t) => t.id).sort(
          (a, b) => compareDesc(a.createdAt, b.createdAt) || compareAsc(a.id, b.id),
        ),
      }))
      .sort((a, b) => compareDesc(a.issuedAt, b.issuedAt) || compareAsc(a.id, b.id)),
  };
}

export interface DatabaseIntegrityReport {
  isHealthy: boolean;
  totalRecords: number;
  duplicateIds: { collection: string; id: string }[];
  orphanedRefs: { collection: string; id: string; field: string; missingId: string }[];
  unbalancedJournals: { id: string; entryNumber: string; debit: string; credit: string }[];
  counts: Record<string, number>;
}

function findDuplicateIds<T>(
  collectionName: string,
  items: readonly T[] | undefined,
  getKey: (item: T) => string,
  out: { collection: string; id: string }[],
): void {
  if (!items) return;
  const seen = new Set<string>();
  for (const item of items) {
    const id = getKey(item);
    if (seen.has(id)) {
      out.push({ collection: collectionName, id });
    } else {
      seen.add(id);
    }
  }
}

function toBaisaInt(val: string | undefined): number {
  const num = Number(val ?? '0');
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 1000);
}

/**
 * Pure read-only database integrity audit across all master, operational,
 * and accounting collections inside an ERP snapshot.
 */
export function auditDatabaseIntegrity(snapshot: ERPStateSnapshot): DatabaseIntegrityReport {
  const duplicateIds: DatabaseIntegrityReport['duplicateIds'] = [];
  const orphanedRefs: DatabaseIntegrityReport['orphanedRefs'] = [];
  const unbalancedJournals: DatabaseIntegrityReport['unbalancedJournals'] = [];

  findDuplicateIds(COLLECTIONS.branches, snapshot.branches, (x) => x.id, duplicateIds);
  findDuplicateIds(COLLECTIONS.taxRules, snapshot.taxRules, (x) => x.id, duplicateIds);
  findDuplicateIds(COLLECTIONS.currencies, snapshot.currencies, (x) => x.id, duplicateIds);
  findDuplicateIds(COLLECTIONS.products, snapshot.products, (x) => x.id, duplicateIds);
  findDuplicateIds(COLLECTIONS.accounts, snapshot.accounts, (x) => x.id, duplicateIds);
  findDuplicateIds(COLLECTIONS.users, snapshot.users, (x) => x.uid, duplicateIds);
  findDuplicateIds(COLLECTIONS.inventoryLayers, snapshot.inventoryLayers, (x) => x.id, duplicateIds);
  findDuplicateIds(COLLECTIONS.invoices, snapshot.invoices, (x) => x.id, duplicateIds);
  findDuplicateIds(COLLECTIONS.journalEntries, snapshot.journalEntries, (x) => x.id, duplicateIds);
  findDuplicateIds(COLLECTIONS.expenses, snapshot.expenses, (x) => x.id, duplicateIds);
  findDuplicateIds(COLLECTIONS.treasuries, snapshot.treasuries, (x) => x.id, duplicateIds);
  findDuplicateIds(COLLECTIONS.parties, snapshot.parties, (x) => x.id, duplicateIds);
  findDuplicateIds(COLLECTIONS.customerRewards, snapshot.customerRewards, (x) => x.id, duplicateIds);
  findDuplicateIds(COLLECTIONS.branchOfflineQuotas, snapshot.branchOfflineQuotas, (x) => x.id, duplicateIds);
  findDuplicateIds(COLLECTIONS.branchTransfers, snapshot.branchTransfers, (x) => x.id, duplicateIds);
  findDuplicateIds(COLLECTIONS.registerShifts, snapshot.registerShifts, (x) => x.id, duplicateIds);
  findDuplicateIds(COLLECTIONS.stocktakes, snapshot.stocktakes, (x) => x.id, duplicateIds);
  findDuplicateIds(COLLECTIONS.stockReceipts, snapshot.stockReceipts, (x) => x.id, duplicateIds);
  findDuplicateIds(COLLECTIONS.fixedAssets, snapshot.fixedAssets, (x) => x.id, duplicateIds);
  findDuplicateIds(COLLECTIONS.giftCards, snapshot.giftCards, (x) => x.id, duplicateIds);

  const branchIds = new Set(snapshot.branches.map((b) => b.id));
  const productIds = new Set(snapshot.products.map((p) => p.id));
  const taxRuleIds = new Set(snapshot.taxRules.map((t) => t.id));
  const accountIds = new Set(snapshot.accounts.map((a) => a.id));

  for (const p of snapshot.products) {
    if (p.taxRuleId && !taxRuleIds.has(p.taxRuleId)) {
      orphanedRefs.push({ collection: COLLECTIONS.products, id: p.id, field: 'taxRuleId', missingId: p.taxRuleId });
    }
  }
  for (const t of snapshot.treasuries) {
    if (!branchIds.has(t.branchId)) {
      orphanedRefs.push({ collection: COLLECTIONS.treasuries, id: t.id, field: 'branchId', missingId: t.branchId });
    }
    if (t.accountId && !accountIds.has(t.accountId)) {
      orphanedRefs.push({ collection: COLLECTIONS.treasuries, id: t.id, field: 'accountId', missingId: t.accountId });
    }
  }
  for (const l of snapshot.inventoryLayers) {
    if (!branchIds.has(l.branchId)) {
      orphanedRefs.push({ collection: COLLECTIONS.inventoryLayers, id: l.id, field: 'branchId', missingId: l.branchId });
    }
    if (!productIds.has(l.productId)) {
      orphanedRefs.push({ collection: COLLECTIONS.inventoryLayers, id: l.id, field: 'productId', missingId: l.productId });
    }
  }
  for (const inv of snapshot.invoices) {
    if (!branchIds.has(inv.branchId)) {
      orphanedRefs.push({ collection: COLLECTIONS.invoices, id: inv.id, field: 'branchId', missingId: inv.branchId });
    }
  }
  for (const j of snapshot.journalEntries) {
    if (!branchIds.has(j.branchId)) {
      orphanedRefs.push({ collection: COLLECTIONS.journalEntries, id: j.id, field: 'branchId', missingId: j.branchId });
    }
    if (toBaisaInt(j.totalDebitOMR) !== toBaisaInt(j.totalCreditOMR)) {
      unbalancedJournals.push({
        id: j.id,
        entryNumber: j.entryNumber,
        debit: j.totalDebitOMR,
        credit: j.totalCreditOMR,
      });
    }
  }
  for (const e of snapshot.expenses) {
    if (!branchIds.has(e.branchId)) {
      orphanedRefs.push({ collection: COLLECTIONS.expenses, id: e.id, field: 'branchId', missingId: e.branchId });
    }
  }
  for (const party of snapshot.parties) {
    if (!branchIds.has(party.branchId)) {
      orphanedRefs.push({ collection: COLLECTIONS.parties, id: party.id, field: 'branchId', missingId: party.branchId });
    }
  }
  for (const fa of snapshot.fixedAssets ?? []) {
    if (!branchIds.has(fa.branchId)) {
      orphanedRefs.push({ collection: COLLECTIONS.fixedAssets, id: fa.id, field: 'branchId', missingId: fa.branchId });
    }
  }
  for (const gc of snapshot.giftCards ?? []) {
    if (gc.branchId && gc.branchId !== 'global' && !branchIds.has(gc.branchId)) {
      orphanedRefs.push({ collection: COLLECTIONS.giftCards, id: gc.id, field: 'branchId', missingId: gc.branchId });
    }
  }

  const counts: Record<string, number> = {
    [COLLECTIONS.branches]: snapshot.branches.length,
    [COLLECTIONS.taxRules]: snapshot.taxRules.length,
    [COLLECTIONS.currencies]: snapshot.currencies.length,
    [COLLECTIONS.products]: snapshot.products.length,
    [COLLECTIONS.accounts]: snapshot.accounts.length,
    [COLLECTIONS.users]: snapshot.users.length,
    [COLLECTIONS.inventoryLayers]: snapshot.inventoryLayers.length,
    [COLLECTIONS.invoices]: snapshot.invoices.length,
    [COLLECTIONS.journalEntries]: snapshot.journalEntries.length,
    [COLLECTIONS.expenses]: snapshot.expenses.length,
    [COLLECTIONS.treasuries]: snapshot.treasuries.length,
    [COLLECTIONS.parties]: snapshot.parties.length,
    [COLLECTIONS.customerRewards]: (snapshot.customerRewards ?? []).length,
    [COLLECTIONS.branchOfflineQuotas]: snapshot.branchOfflineQuotas.length,
    [COLLECTIONS.branchTransfers]: snapshot.branchTransfers.length,
    [COLLECTIONS.registerShifts]: (snapshot.registerShifts ?? []).length,
    [COLLECTIONS.stocktakes]: (snapshot.stocktakes ?? []).length,
    [COLLECTIONS.stockReceipts]: (snapshot.stockReceipts ?? []).length,
    [COLLECTIONS.fixedAssets]: (snapshot.fixedAssets ?? []).length,
    [COLLECTIONS.giftCards]: (snapshot.giftCards ?? []).length,
  };
  const totalRecords = Object.values(counts).reduce((sum, n) => sum + n, 0);

  return {
    isHealthy: duplicateIds.length === 0 && orphanedRefs.length === 0 && unbalancedJournals.length === 0,
    totalRecords,
    duplicateIds,
    orphanedRefs,
    unbalancedJournals,
    counts,
  };
}

/** Returns IDs of old confirmed sync queue items safe to delete while keeping the most recent N. */
export function selectPrunableQueueIds(
  items: readonly SyncQueueItem[],
  keepRecent: number = FIRESTORE_LIMITS.keepConfirmedQueueItems,
): string[] {
  const confirmed = items
    .filter((item) => item.status === 'confirmed')
    .sort((a, b) => b.sequenceNumber - a.sequenceNumber);
  if (confirmed.length <= keepRecent) return [];
  return confirmed.slice(Math.max(0, keepRecent)).map((item) => item.id);
}

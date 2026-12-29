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
  InventoryLayer,
  Invoice,
  JournalEntry,
  LoyaltyRewardConfig,
  Party,
  Product,
  RegisterShift,
  SalesCommissionConfig,
  StockReceiptVoucher,
  StocktakeRecord,
  SyncQueueItem,
  TaxRule,
  Treasury,
  UserProfile,
} from '../core/types.ts';
import { FIRESTORE_LIMITS, normalizeSnapshot, selectPrunableQueueIds } from '../lib/dbSchema.ts';

export interface ERPStateSnapshot {
  version: number;
  initialized: boolean;
  sequenceCounter: number;
  companyProfile?: CompanyProfile;
  loyaltyConfig?: LoyaltyRewardConfig;
  salesCommissionConfig?: SalesCommissionConfig;
  branches: Branch[];
  taxRules: TaxRule[];
  currencies: CurrencyRate[];
  products: Product[];
  accounts: Account[];
  inventoryLayers: InventoryLayer[];
  invoices: Invoice[];
  journalEntries: JournalEntry[];
  expenses: Expense[];
  treasuries: Treasury[];
  parties: Party[];
  customerRewards?: CustomerReward[];
  branchOfflineQuotas: BranchOfflineQuota[];
  branchTransfers: BranchTransfer[];
  registerShifts: RegisterShift[];
  stocktakes: StocktakeRecord[];
  stockReceipts?: StockReceiptVoucher[];
  fixedAssets: FixedAsset[];
  giftCards?: GiftCard[];
  users: UserProfile[];
  lastSyncedAt?: string;
}

export interface StorageStats {
  dbVersion: number;
  totalQueueItems: number;
  pendingQueueItems: number;
  confirmedQueueItems: number;
  conflictQueueItems: number;
  lastOrganizedAt?: string;
}

const DB_NAME = 'turtle_erp_offline_db';
const DB_VERSION = 2;
const STATE_STORE = 'erp_state';
const QUEUE_STORE = 'sync_queue';
const META_STORE = 'db_meta';
const STATE_KEY = 'snapshot';
const META_LAST_ORGANIZED_KEY = 'lastOrganizedAt';

export interface OfflineStorageAdapter {
  loadSnapshot(): Promise<ERPStateSnapshot | null>;
  saveSnapshot(snapshot: ERPStateSnapshot): Promise<void>;
  enqueueOperation(item: SyncQueueItem): Promise<void>;
  getQueueItems(): Promise<SyncQueueItem[]>;
  updateQueueItem(item: SyncQueueItem): Promise<void>;
  pruneConfirmedQueueItems(keepRecent?: number): Promise<number>;
  getStorageStats(): Promise<StorageStats>;
  clearAll(): Promise<void>;
}

let cachedDbPromise: Promise<IDBDatabase> | null = null;

function openIDB(): Promise<IDBDatabase> {
  if (cachedDbPromise) {
    return cachedDbPromise;
  }
  cachedDbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      const tx = req.transaction;

      if (!db.objectStoreNames.contains(STATE_STORE)) {
        db.createObjectStore(STATE_STORE);
      }

      let queueStore: IDBObjectStore;
      if (!db.objectStoreNames.contains(QUEUE_STORE)) {
        queueStore = db.createObjectStore(QUEUE_STORE, { keyPath: 'id' });
      } else {
        queueStore = tx!.objectStore(QUEUE_STORE);
      }
      if (!queueStore.indexNames.contains('sequenceNumber')) {
        queueStore.createIndex('sequenceNumber', 'sequenceNumber', { unique: false });
      }
      if (!queueStore.indexNames.contains('status')) {
        queueStore.createIndex('status', 'status', { unique: false });
      }
      if (!queueStore.indexNames.contains('branchId')) {
        queueStore.createIndex('branchId', 'branchId', { unique: false });
      }
      if (!queueStore.indexNames.contains('opType')) {
        queueStore.createIndex('opType', 'opType', { unique: false });
      }
      if (!queueStore.indexNames.contains('createdAt')) {
        queueStore.createIndex('createdAt', 'createdAt', { unique: false });
      }

      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE);
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => {
        cachedDbPromise = null;
      };
      db.onversionchange = () => {
        db.close();
        cachedDbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      cachedDbPromise = null;
      reject(req.error);
    };
    req.onblocked = () => {
      cachedDbPromise = null;
    };
  });
  return cachedDbPromise;
}

function summarizeQueue(items: SyncQueueItem[], lastOrganizedAt?: string): StorageStats {
  let pendingQueueItems = 0;
  let confirmedQueueItems = 0;
  let conflictQueueItems = 0;
  for (const item of items) {
    if (item.status === 'confirmed') confirmedQueueItems++;
    else if (item.status === 'conflict') conflictQueueItems++;
    else pendingQueueItems++;
  }
  return {
    dbVersion: DB_VERSION,
    totalQueueItems: items.length,
    pendingQueueItems,
    confirmedQueueItems,
    conflictQueueItems,
    lastOrganizedAt,
  };
}

export class IndexedDBAdapter implements OfflineStorageAdapter {
  async loadSnapshot(): Promise<ERPStateSnapshot | null> {
    const db = await openIDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STATE_STORE, 'readonly');
      const store = tx.objectStore(STATE_STORE);
      const req = store.get(STATE_KEY);
      req.onsuccess = () => {
        const raw = req.result as ERPStateSnapshot | undefined;
        resolve(raw ? normalizeSnapshot(raw) : null);
      };
      req.onerror = () => reject(req.error);
    });
  }

  async saveSnapshot(snapshot: ERPStateSnapshot): Promise<void> {
    const db = await openIDB();
    const normalized = normalizeSnapshot(snapshot);
    const organizedAt = new Date().toISOString();
    return new Promise((resolve, reject) => {
      const tx = db.transaction([STATE_STORE, META_STORE], 'readwrite');
      tx.objectStore(STATE_STORE).put(normalized, STATE_KEY);
      tx.objectStore(META_STORE).put(organizedAt, META_LAST_ORGANIZED_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async enqueueOperation(item: SyncQueueItem): Promise<void> {
    const db = await openIDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(QUEUE_STORE, 'readwrite');
      const store = tx.objectStore(QUEUE_STORE);
      // Enforce uniqueness by idempotencyKey/id
      const existingReq = store.get(item.id);
      existingReq.onsuccess = () => {
        if (!existingReq.result) {
          store.put(item);
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async getQueueItems(): Promise<SyncQueueItem[]> {
    const db = await openIDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(QUEUE_STORE, 'readonly');
      const req = tx.objectStore(QUEUE_STORE).getAll();
      req.onsuccess = () => {
        const items = (req.result as SyncQueueItem[]) ?? [];
        items.sort((a, b) => a.sequenceNumber - b.sequenceNumber);
        resolve(items);
      };
      req.onerror = () => reject(req.error);
    });
  }

  async updateQueueItem(item: SyncQueueItem): Promise<void> {
    const db = await openIDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(QUEUE_STORE, 'readwrite');
      tx.objectStore(QUEUE_STORE).put(item);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async pruneConfirmedQueueItems(
    keepRecent: number = FIRESTORE_LIMITS.keepConfirmedQueueItems,
  ): Promise<number> {
    const items = await this.getQueueItems();
    const prunableIds = selectPrunableQueueIds(items, keepRecent);
    if (prunableIds.length === 0) return 0;

    const db = await openIDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction([QUEUE_STORE, META_STORE], 'readwrite');
      const store = tx.objectStore(QUEUE_STORE);
      for (const id of prunableIds) {
        store.delete(id);
      }
      tx.objectStore(META_STORE).put(new Date().toISOString(), META_LAST_ORGANIZED_KEY);
      tx.oncomplete = () => resolve(prunableIds.length);
      tx.onerror = () => reject(tx.error);
    });
  }

  async getStorageStats(): Promise<StorageStats> {
    const db = await openIDB();
    const items = await this.getQueueItems();
    const lastOrganizedAt = await new Promise<string | undefined>((resolve, reject) => {
      const tx = db.transaction(META_STORE, 'readonly');
      const req = tx.objectStore(META_STORE).get(META_LAST_ORGANIZED_KEY);
      req.onsuccess = () => resolve(typeof req.result === 'string' ? req.result : undefined);
      req.onerror = () => reject(req.error);
    });
    return summarizeQueue(items, lastOrganizedAt);
  }

  async clearAll(): Promise<void> {
    const db = await openIDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction([STATE_STORE, QUEUE_STORE, META_STORE], 'readwrite');
      tx.objectStore(STATE_STORE).clear();
      tx.objectStore(QUEUE_STORE).clear();
      tx.objectStore(META_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }
}

/** In-memory adapter used automatically in Node/Vitest automated test suites */
export class InMemoryStorageAdapter implements OfflineStorageAdapter {
  private snapshot: ERPStateSnapshot | null = null;
  private queue = new Map<string, SyncQueueItem>();
  private lastOrganizedAt?: string;

  async loadSnapshot(): Promise<ERPStateSnapshot | null> {
    return this.snapshot ? structuredClone(normalizeSnapshot(this.snapshot)) : null;
  }

  async saveSnapshot(snapshot: ERPStateSnapshot): Promise<void> {
    this.snapshot = structuredClone(normalizeSnapshot(snapshot));
    this.lastOrganizedAt = new Date().toISOString();
  }

  async enqueueOperation(item: SyncQueueItem): Promise<void> {
    if (!this.queue.has(item.id)) {
      this.queue.set(item.id, structuredClone(item));
    }
  }

  async getQueueItems(): Promise<SyncQueueItem[]> {
    return Array.from(this.queue.values())
      .map((i) => structuredClone(i))
      .sort((a, b) => a.sequenceNumber - b.sequenceNumber);
  }

  async updateQueueItem(item: SyncQueueItem): Promise<void> {
    this.queue.set(item.id, structuredClone(item));
  }

  async pruneConfirmedQueueItems(
    keepRecent: number = FIRESTORE_LIMITS.keepConfirmedQueueItems,
  ): Promise<number> {
    const items = await this.getQueueItems();
    const prunableIds = selectPrunableQueueIds(items, keepRecent);
    for (const id of prunableIds) {
      this.queue.delete(id);
    }
    if (prunableIds.length > 0) {
      this.lastOrganizedAt = new Date().toISOString();
    }
    return prunableIds.length;
  }

  async getStorageStats(): Promise<StorageStats> {
    const items = await this.getQueueItems();
    return summarizeQueue(items, this.lastOrganizedAt);
  }

  async clearAll(): Promise<void> {
    this.snapshot = null;
    this.queue.clear();
    this.lastOrganizedAt = undefined;
  }
}

export function createStorageAdapter(): OfflineStorageAdapter {
  if (typeof indexedDB !== 'undefined') {
    return new IndexedDBAdapter();
  }
  return new InMemoryStorageAdapter();
}

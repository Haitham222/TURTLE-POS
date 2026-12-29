# Security Specification — TURTLE ERP (Row-Level Security & Accounting Integrity)

## 1. Data Invariants
1. **Branch RLS Isolation**: A user with a branch role (`branch_manager`, `cashier`, `accountant`) cannot read or write `inventoryLayers`, `invoices`, `expenses`, `journalEntries`, `parties`, `treasuries`, `branchOfflineQuotas`, or `syncOperations` belonging to another `branchId`. Only verified `central_admin` users may read consolidated cross-branch documents.
2. **Double-Entry Immutability**: Posted `journalEntries` can NEVER be deleted (`allow delete: if false`). Corrections must create a new reversal entry (`sourceType == 'reversal'`), while the original entry may only transition `status` from `'posted'` to `'reversed'`. Unbalanced journals (`totalDebitOMR != totalCreditOMR`) are strictly rejected.
3. **OMR Fixed-Point Decimal Format**: Financial amounts in OMR must match `^[0-9]+\.[0-9]{3}$` (3 decimal places, baisa precision) — never floats or unformatted numbers.
4. **Idempotent Offline Sync**: Every `syncOperations/{opId}` document uses its unique `idempotencyKey` as document ID and forbids overwrites (`allow update, delete: if false`), guaranteeing zero duplicate sales during retries.
5. **Privilege Escalation Prevention**: Users cannot self-assign `central_admin` role in `/users/{userId}` on creation or modify their own `role` or `branchId`.

## 2. Dirty Dozen Attack Payloads (Expected: PERMISSION_DENIED)
1. Unauthenticated read on `/invoices/{id}`.
2. Cross-branch invoice creation: user assigned to `branch-muscat` attempts to create invoice with `branchId: "branch-salalah"`.
3. Cross-branch inventory layer read (`list` / `get`) without matching `branchId`.
4. Deleting a posted `journalEntries/{id}` document (`delete`).
5. Creating an unbalanced journal entry (`totalDebitOMR: "100.000"`, `totalCreditOMR: "99.000"`).
6. Self-escalating `role` to `'central_admin'` in `/users/{uid}` update.
7. Shadow field injection (`isSuperAdmin: true`) on `/invoices/{id}` create.
8. Duplicate `syncOperations/{opId}` update/overwrite attempt to replay a sale.
9. Overlong ID poisoning (`id` > 128 chars or invalid regex characters) on `/products/{id}`.
10. Float/unformatted currency string (`totalOMR: "12.5"` instead of `"12.500"`).
11. Unverified email user (`email_verified: false`) attempting any write.
12. Non-admin attempting to mutate `/taxRules/{id}` or `/branches/{id}`.

## 3. Organized Database Architecture Map
- **Cloud Firestore** (centralized registry: `src/lib/dbSchema.ts`, schema: `firebase-blueprint.json`, rules: `firestore.rules`):
  1. **System & Access Control**: `/admins/{adminId}`, `/test/connection`, `/users/{userId}`, `/userAssignments/{assignId}`
  2. **Central Settings Singletons**: `/settings/loyalty`, `/settings/salesCommission`, `/settings/companyProfile`
  3. **Central Master Data**: `/branches/{branchId}`, `/currencies/{currencyId}`, `/products/{productId}`, `/taxRules/{ruleId}`, `/accounts/{accountId}`
  4. **Branch-Scoped Operational & Financial**: `/inventoryLayers/{layerId}`, `/invoices/{invoiceId}` (+ `/lines`), `/journalEntries/{entryId}` (+ `/lines`), `/expenses/{expenseId}`, `/treasuries/{treasuryId}`, `/parties/{partyId}`, `/branchOfflineQuotas/{quotaId}`, `/branchTransfers/{transferId}`, `/stockReceipts/{receiptId}` (+ `/lines`), `/customerRewards/{rewardId}`, `/registerShifts/{shiftId}`, `/stocktakes/{stocktakeId}`, `/fixedAssets/{assetId}`, `/giftCards/{cardId}` (+ `/transactions`)
  5. **Idempotent Sync Ledger**: `/syncOperations/{opId}`
- **Local IndexedDB v2** (`turtle_erp_offline_db`, `src/offline/indexedDbStore.ts`):
  - `erp_state`: normalized, deduplicated, deterministically sorted ERP snapshot (`version >= 3`)
  - `sync_queue`: indexed by `sequenceNumber`, `status`, `branchId`, `opType`, `createdAt` with automatic pruning of confirmed operations (retaining the latest 100)
  - `db_meta`: schema organization timestamp metadata
- **Query & Batch Discipline**: Collection reads bounded with `limit(...)`, `in` queries chunked at max 30, batch writes chunked at max 400, and all writes stripped of `undefined` fields via `stripUndefined`.


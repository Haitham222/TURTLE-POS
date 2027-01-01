import { collection, doc, getDoc, getDocs, writeBatch } from 'firebase/firestore';
import {
  buildJournalForDepreciation,
  buildJournalForExpense,
  buildJournalForInvoice,
  buildJournalForPartySettlement,
  buildJournalForShiftVariance,
  buildJournalForStockReceipt,
  buildJournalForStocktake,
  buildReversalJournalEntry,
} from '../core/accountingEngine.ts';
import { addOMR, convertForeignToOMR, d, mulOMR, subOMR, sumOMR, toOMR, toQty, toRate } from '../core/decimal.ts';
import { consumeFIFO, createInventoryLayer, getBranchProductStock, restoreReturnLayersFIFO, transferBetweenBranchesFIFO } from '../core/fifoEngine.ts';
import { calculateLineVAT } from '../core/vatEngine.ts';
import { isGiftCardRedeemable } from '../core/giftCardEngine.ts';
import type {
  BranchTransfer,
  CustomerReward,
  DocType,
  Expense,
  GiftCard,
  GiftCardTransaction,
  Invoice,
  InvoiceLine,
  PaymentMethod,
  SalesChannel,
  SplitPaymentBreakdown,
  StockReceiptLine,
  StockReceiptVoucher,
  StocktakeRecord,
  SyncQueueItem,
  TaxMode,
} from '../core/types.ts';
import { COLLECTIONS, FIRESTORE_LIMITS, stripUndefined } from '../lib/dbSchema.ts';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase.ts';
import type { ERPStateSnapshot, OfflineStorageAdapter } from './indexedDbStore.ts';

export interface SaleOrPurchaseInput {
  idempotencyKey: string;
  branchId: string;
  shiftId?: string;
  docType: DocType;
  originalInvoiceId?: string;
  partyId?: string;
  partyName?: string;
  partyPhone?: string;
  currencyCode: string;
  taxMode: TaxMode;
  paymentMethod: PaymentMethod;
  paymentBreakdown?: SplitPaymentBreakdown;
  treasuryId?: string;
  appliedRewardId?: string;
  appliedGiftCardId?: string;
  giftCardRedeemAmountOMR?: string;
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
  items: {
    productId: string;
    color?: string;
    size?: string;
    quantity: string;
    unitPriceForeignOrOMR?: string; // optional override (e.g. purchase unit cost)
    discountOMR?: string;
    taxRuleId?: string;
  }[];
  userId: string;
  performedByName?: string;
  timestamp: string;
}

export interface EditInvoiceInput {
  idempotencyKey: string;
  invoiceId: string;
  branchId: string;
  partyId?: string;
  partyName?: string;
  partyPhone?: string;
  currencyCode: string;
  taxMode: TaxMode;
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
  items: {
    productId: string;
    color?: string;
    size?: string;
    quantity: string;
    unitPriceForeignOrOMR?: string;
    discountOMR?: string;
    taxRuleId?: string;
  }[];
  previousProductIds?: string[];
  userId: string;
  performedByName?: string;
  timestamp: string;
}

export interface DeleteInvoiceInput {
  idempotencyKey: string;
  invoiceId: string;
  branchId: string;
  applyFinancialImpact: boolean;
  applyInventoryImpact: boolean;
  reason?: string;
  docType?: DocType;
  partyId?: string;
  affectedProductIds?: string[];
  removedLayerIds?: string[];
  restoredLayerIds?: string[];
  reversedJournalEntryIds?: string[];
  appliedRewardId?: string;
  earnedRewardId?: string;
  appliedGiftCardId?: string;
  giftCardDiscountOMR?: string;
  userId: string;
  performedByName?: string;
  timestamp: string;
}

export interface StocktakeInput {
  idempotencyKey: string;
  branchId: string;
  productId: string;
  color?: string;
  size?: string;
  countedQty: string;
  notes?: string;
  userId: string;
  timestamp: string;
}

export interface StockReceiptInput {
  idempotencyKey: string;
  voucherId: string;
  voucherNumber: string;
  branchId: string;
  supplierName?: string;
  notes?: string;
  items: {
    id?: string;
    productId: string;
    scannedBarcode?: string;
    color?: string;
    size?: string;
    quantity: string;
    unitCostOMR: string;
  }[];
  userId: string;
  timestamp: string;
}

export interface PartySettlementInput {
  idempotencyKey: string;
  branchId: string;
  partyId: string;
  treasuryId: string;
  amountOMR: string;
  userId: string;
  timestamp: string;
}

export interface DepreciationInput {
  idempotencyKey: string;
  branchId: string;
  assetId: string;
  userId: string;
  timestamp: string;
}

export interface CloseShiftInput {
  idempotencyKey: string;
  branchId: string;
  shiftId: string;
  countedCashOMR: string;
  userId: string;
  timestamp: string;
}

export interface ExpenseInput {
  idempotencyKey: string;
  branchId: string;
  treasuryId: string;
  expenseAccountId: string;
  taxRuleId?: string;
  amountNetOMR: string;
  description: string;
  attachmentName?: string;
  attachmentMimeType?: string;
  attachmentSizeBytes?: number;
  attachmentDataUrl?: string;
  userId: string;
  timestamp: string;
}

export interface TransferInput {
  idempotencyKey: string;
  fromBranchId: string;
  toBranchId: string;
  productId: string;
  color?: string;
  size?: string;
  quantity: string;
  userId: string;
  timestamp: string;
}

export interface ReversalInput {
  idempotencyKey: string;
  entryId: string;
  reason: string;
  userId: string;
  timestamp: string;
}

export interface RemoteCommitProvider {
  commitSyncItem(item: SyncQueueItem, snapshot: ERPStateSnapshot): Promise<{ alreadyConfirmed: boolean; conflictNote?: string }>;
}

const MAX_CONFLICT_NOTE_LEN = 240;

export function truncateConflictNote(note?: string): string | undefined {
  if (!note) return undefined;
  const trimmed = note.trim();
  if (!trimmed) return undefined;
  return trimmed.length <= MAX_CONFLICT_NOTE_LEN
    ? trimmed
    : `${trimmed.slice(0, MAX_CONFLICT_NOTE_LEN - 1)}…`;
}

function appendConflictNote(existing: string | undefined, addition: string): string {
  const combined = existing ? `${existing} | ${addition}` : addition;
  return truncateConflictNote(combined) ?? addition.slice(0, MAX_CONFLICT_NOTE_LEN);
}

/**
 * Default Firestore remote commit provider.
 * Checks syncOperations/{idempotencyKey} first to guarantee zero duplicate sales or double-postings.
 */
export class FirestoreRemoteCommitProvider implements RemoteCommitProvider {
  async commitSyncItem(item: SyncQueueItem, snapshot: ERPStateSnapshot): Promise<{ alreadyConfirmed: boolean; conflictNote?: string }> {
    const opRef = doc(db, COLLECTIONS.syncOperations, item.idempotencyKey);
    try {
      const existingOp = await getDoc(opRef);
      if (existingOp.exists()) {
        return { alreadyConfirmed: true };
      }

      const batch = writeBatch(db);
      const now = new Date().toISOString();
      const activeUid = auth.currentUser?.uid ?? item.userId;
      const cleanDoc = stripUndefined;

      const syncTreasuries = (treasuryIds: Set<string>, branchId?: string) => {
        for (const t of snapshot.treasuries) {
          if (treasuryIds.has(t.id) || (branchId && t.branchId === branchId && treasuryIds.size === 0)) {
            batch.set(doc(db, 'treasuries', t.id), cleanDoc(t));
          }
        }
      };

      const syncQuotas = async (branchId: string, productIds: Set<string>) => {
        const matching = snapshot.branchOfflineQuotas.filter(
          (q) => q.branchId === branchId && productIds.has(q.productId),
        );
        if (matching.length === 0) return;
        const snaps = await Promise.all(
          matching.map((q) => {
            const qRef = doc(db, 'branchOfflineQuotas', q.id);
            return getDoc(qRef).then((snap) => ({ qRef, q, snap }));
          }),
        );
        for (const { qRef, q, snap } of snaps) {
          if (snap.exists()) {
            batch.set(qRef, cleanDoc(q));
          }
        }
      };

      const syncShift = async (shiftId?: string) => {
        if (!shiftId) return;
        const shift = (snapshot.registerShifts ?? []).find((s) => s.id === shiftId);
        if (!shift) return;
        const shiftRef = doc(db, 'registerShifts', shift.id);
        if (shift.status === 'closed') {
          const remoteSnap = await getDoc(shiftRef);
          if (remoteSnap.exists() && remoteSnap.data().status === 'closed') {
            return;
          }
        }
        batch.set(shiftRef, cleanDoc(shift));
      };

      if (item.opType === 'create_sale' || item.opType === 'create_purchase' || item.opType === 'create_return') {
        const inv = snapshot.invoices.find((i) => i.idempotencyKey === item.idempotencyKey);
        if (inv) {
          const { lines, discountOMR: _disc, ...rawHeader } = inv;
          batch.set(doc(db, 'invoices', inv.id), {
            ...cleanDoc(rawHeader),
            createdBy: activeUid,
            status: inv.status === 'conflict_adjusted' ? 'conflict_adjusted' : 'confirmed',
          });
          for (const line of lines) {
            const { fifoAllocations: _alloc, discountOMR: _ldisc, ...rawLineDoc } = line;
            batch.set(doc(db, 'invoices', inv.id, 'lines', line.id), cleanDoc(rawLineDoc));
          }
          const journal = snapshot.journalEntries.find((j) => j.sourceDocId === inv.id);
          if (journal) {
            const { lines: jLines, ...rawJHeader } = journal;
            batch.set(doc(db, 'journalEntries', journal.id), {
              ...cleanDoc(rawJHeader),
              createdBy: activeUid,
              status: journal.status === 'reversed' ? 'reversed' : 'posted',
            });
            for (const jl of jLines) {
              batch.set(doc(db, 'journalEntries', journal.id, 'lines', jl.id), cleanDoc(jl));
            }
          }
          const affectedProductIds = new Set(lines.map((l) => l.productId));
          for (const layer of snapshot.inventoryLayers.filter(
            (l) => l.branchId === inv.branchId && affectedProductIds.has(l.productId),
          )) {
            batch.set(doc(db, 'inventoryLayers', layer.id), cleanDoc(layer));
          }
          if (inv.partyId) {
            const linkedParty = snapshot.parties.find((p) => p.id === inv.partyId);
            if (linkedParty) {
              batch.set(doc(db, 'parties', linkedParty.id), cleanDoc(linkedParty));
            }
          }
          const affectedTreasuryIds = new Set<string>();
          if (inv.treasuryId) affectedTreasuryIds.add(inv.treasuryId);
          if (inv.shippingTreasuryId) affectedTreasuryIds.add(inv.shippingTreasuryId);
          const shipMethod = inv.shippingFeeOMR && d(inv.shippingFeeOMR).gt(0)
            ? (inv.shippingPaymentMethod ?? 'cash')
            : null;
          for (const t of snapshot.treasuries) {
            if (
              t.branchId === inv.branchId &&
              ((inv.paymentMethod === 'split') ||
                t.treasuryType === inv.paymentMethod ||
                (shipMethod && t.treasuryType === shipMethod))
            ) {
              affectedTreasuryIds.add(t.id);
            }
          }
          if (affectedTreasuryIds.size > 0) {
            syncTreasuries(affectedTreasuryIds);
          }
          if (inv.appliedRewardId) {
            const redeemedRwd = (snapshot.customerRewards ?? []).find((r) => r.id === inv.appliedRewardId);
            if (redeemedRwd) {
              batch.set(doc(db, 'customerRewards', redeemedRwd.id), cleanDoc(redeemedRwd));
            }
          }
          if (inv.earnedRewardId) {
            const earnedRwd = (snapshot.customerRewards ?? []).find((r) => r.id === inv.earnedRewardId);
            if (earnedRwd) {
              batch.set(doc(db, 'customerRewards', earnedRwd.id), cleanDoc(earnedRwd));
            }
          }
          if (inv.appliedGiftCardId) {
            const gc = (snapshot.giftCards ?? []).find((c) => c.id === inv.appliedGiftCardId);
            if (gc) {
              const { transactions: gcTxs, ...gcHeader } = gc;
              batch.set(doc(db, COLLECTIONS.giftCards, gc.id), cleanDoc(gcHeader));
              const redeemTx = gcTxs.find((t) => t.id === `gctx-${inv.id}`);
              if (redeemTx) {
                batch.set(
                  doc(db, COLLECTIONS.giftCards, gc.id, 'transactions', redeemTx.id),
                  cleanDoc({ ...redeemTx, performedBy: activeUid }),
                );
              }
            }
          }
          await syncShift(inv.shiftId);
          await syncQuotas(inv.branchId, affectedProductIds);
        }
      } else if (item.opType === 'edit_invoice') {
        const editPayload = item.payload as EditInvoiceInput;
        const inv = snapshot.invoices.find(
          (i) => i.id === editPayload.invoiceId || i.lastEditKey === item.idempotencyKey,
        );
        if (inv) {
          const invRef = doc(db, 'invoices', inv.id);
          const existingInvSnap = await getDoc(invRef);
          const existingRemote = existingInvSnap.exists()
            ? (existingInvSnap.data() as {
                createdBy?: string;
                createdAt?: string;
                idempotencyKey?: string;
                invoiceNumber?: string;
              })
            : null;
          const { lines, discountOMR: _disc, ...rawHeader } = inv;
          batch.set(invRef, {
            ...cleanDoc(rawHeader),
            createdBy: existingRemote?.createdBy ?? activeUid,
            createdAt: existingRemote?.createdAt ?? inv.createdAt,
            idempotencyKey: existingRemote?.idempotencyKey ?? inv.idempotencyKey,
            invoiceNumber: existingRemote?.invoiceNumber ?? inv.invoiceNumber,
            status: inv.status === 'conflict_adjusted' ? 'conflict_adjusted' : 'confirmed',
          });

          const newLineIds = new Set(lines.map((l) => l.id));
          if (existingInvSnap.exists()) {
            const existingLinesSnap = await getDocs(collection(db, 'invoices', inv.id, 'lines'));
            for (const oldLineDoc of existingLinesSnap.docs) {
              if (!newLineIds.has(oldLineDoc.id)) {
                batch.delete(oldLineDoc.ref);
              }
            }
          }
          for (const line of lines) {
            const { fifoAllocations: _alloc, discountOMR: _ldisc, ...rawLineDoc } = line;
            batch.set(doc(db, 'invoices', inv.id, 'lines', line.id), cleanDoc(rawLineDoc));
          }

          const revJournal = snapshot.journalEntries.find((j) => j.id === `je-rev-${item.idempotencyKey}`);
          if (revJournal) {
            if (revJournal.reversedEntryId) {
              const origRef = doc(db, 'journalEntries', revJournal.reversedEntryId);
              const origSnap = await getDoc(origRef);
              if (origSnap.exists() && origSnap.data().status === 'posted') {
                batch.update(origRef, { status: 'reversed' });
              }
            }
            const { lines: rLines, ...rawRev } = revJournal;
            batch.set(doc(db, 'journalEntries', revJournal.id), {
              ...cleanDoc(rawRev),
              createdBy: activeUid,
              status: 'posted',
            });
            for (const rl of rLines) {
              batch.set(doc(db, 'journalEntries', revJournal.id, 'lines', rl.id), cleanDoc(rl));
            }
          }

          const newJournal = snapshot.journalEntries.find((j) => j.id === `je-ed-${item.idempotencyKey}`);
          if (newJournal) {
            const { lines: jLines, ...rawJHeader } = newJournal;
            batch.set(doc(db, 'journalEntries', newJournal.id), {
              ...cleanDoc(rawJHeader),
              createdBy: activeUid,
              status: 'posted',
            });
            for (const jl of jLines) {
              batch.set(doc(db, 'journalEntries', newJournal.id, 'lines', jl.id), cleanDoc(jl));
            }
          }

          const affectedProductIds = new Set([
            ...lines.map((l) => l.productId),
            ...(editPayload.previousProductIds ?? []),
          ]);
          for (const layer of snapshot.inventoryLayers.filter(
            (l) => l.branchId === inv.branchId && affectedProductIds.has(l.productId),
          )) {
            batch.set(doc(db, 'inventoryLayers', layer.id), cleanDoc(layer));
          }
          if (inv.partyId) {
            const linkedParty = snapshot.parties.find((p) => p.id === inv.partyId);
            if (linkedParty) {
              batch.set(doc(db, 'parties', linkedParty.id), cleanDoc(linkedParty));
            }
          }
          // Sync all treasuries in the invoice branch since payment method/treasury may have changed
          const branchTreasuryIds = new Set(
            snapshot.treasuries.filter((t) => t.branchId === inv.branchId).map((t) => t.id),
          );
          if (branchTreasuryIds.size > 0) {
            syncTreasuries(branchTreasuryIds);
          }
          if (inv.appliedGiftCardId) {
            const gc = (snapshot.giftCards ?? []).find((c) => c.id === inv.appliedGiftCardId);
            if (gc) {
              const { transactions: gcTxs, ...gcHeader } = gc;
              const refundTx = gcTxs.find((t) => t.id === `gctx-edref-${item.idempotencyKey}`);
              if (refundTx) {
                batch.set(doc(db, COLLECTIONS.giftCards, gc.id), cleanDoc(gcHeader));
                batch.set(
                  doc(db, COLLECTIONS.giftCards, gc.id, 'transactions', refundTx.id),
                  cleanDoc({ ...refundTx, performedBy: activeUid }),
                );
              }
            }
          }
          await syncShift(inv.shiftId);
          await syncQuotas(inv.branchId, affectedProductIds);
        }
      } else if (item.opType === 'delete_invoice') {
        const delPayload = item.payload as DeleteInvoiceInput;
        const invRef = doc(db, 'invoices', delPayload.invoiceId);
        const existingInvSnap = await getDoc(invRef);
        if (existingInvSnap.exists()) {
          const linesSnap = await getDocs(collection(db, 'invoices', delPayload.invoiceId, 'lines'));
          for (const lineDoc of linesSnap.docs) {
            batch.delete(lineDoc.ref);
          }
          batch.delete(invRef);
        }

        if (delPayload.applyInventoryImpact) {
          const layerIds = delPayload.removedLayerIds ?? [];
          if (layerIds.length > 0) {
            const layerSnaps = await Promise.all(
              layerIds.map((layerId) => {
                const lRef = doc(db, 'inventoryLayers', layerId);
                return getDoc(lRef).then((snap) => ({ lRef, snap }));
              }),
            );
            for (const { lRef, snap } of layerSnaps) {
              if (snap.exists()) {
                batch.delete(lRef);
              }
            }
          }
          const restoredSet = new Set(delPayload.restoredLayerIds ?? []);
          const affectedProdSet = new Set(delPayload.affectedProductIds ?? []);
          for (const layer of snapshot.inventoryLayers) {
            if (
              restoredSet.has(layer.id) ||
              (layer.branchId === delPayload.branchId && affectedProdSet.has(layer.productId))
            ) {
              batch.set(doc(db, 'inventoryLayers', layer.id), cleanDoc(layer));
            }
          }
          if (affectedProdSet.size > 0) {
            await syncQuotas(delPayload.branchId, affectedProdSet);
          }
        }

        if (delPayload.applyFinancialImpact) {
          const origIds = delPayload.reversedJournalEntryIds ?? [];
          if (origIds.length > 0) {
            const origSnaps = await Promise.all(
              origIds.map((origId) => {
                const origRef = doc(db, 'journalEntries', origId);
                return getDoc(origRef).then((snap) => ({ origRef, snap }));
              }),
            );
            for (const { origRef, snap } of origSnaps) {
              if (snap.exists() && snap.data().status === 'posted') {
                batch.update(origRef, { status: 'reversed' });
              }
            }
          }
          const revPrefix = `je-del-${item.idempotencyKey}`;
          for (const revJournal of snapshot.journalEntries.filter(
            (j) => j.id === revPrefix || j.id.startsWith(`${revPrefix}-`),
          )) {
            const { lines: rLines, ...rawRev } = revJournal;
            batch.set(doc(db, 'journalEntries', revJournal.id), {
              ...cleanDoc(rawRev),
              createdBy: activeUid,
              status: 'posted',
            });
            for (const rl of rLines) {
              batch.set(doc(db, 'journalEntries', revJournal.id, 'lines', rl.id), cleanDoc(rl));
            }
          }
          if (delPayload.partyId) {
            const linkedParty = snapshot.parties.find((p) => p.id === delPayload.partyId);
            if (linkedParty) {
              batch.set(doc(db, 'parties', linkedParty.id), cleanDoc(linkedParty));
            }
          }
          const branchTreasuryIds = new Set(
            snapshot.treasuries.filter((t) => t.branchId === delPayload.branchId).map((t) => t.id),
          );
          if (branchTreasuryIds.size > 0) {
            syncTreasuries(branchTreasuryIds);
          }
          if (delPayload.appliedRewardId) {
            const restoredRwd = (snapshot.customerRewards ?? []).find((r) => r.id === delPayload.appliedRewardId);
            if (restoredRwd) {
              batch.set(doc(db, 'customerRewards', restoredRwd.id), cleanDoc(restoredRwd));
            }
          }
          if (delPayload.earnedRewardId) {
            const cancelledRwd = (snapshot.customerRewards ?? []).find((r) => r.id === delPayload.earnedRewardId);
            if (cancelledRwd) {
              batch.set(doc(db, 'customerRewards', cancelledRwd.id), cleanDoc(cancelledRwd));
            }
          }
          if (delPayload.appliedGiftCardId) {
            const gc = (snapshot.giftCards ?? []).find((c) => c.id === delPayload.appliedGiftCardId);
            if (gc) {
              const { transactions: gcTxs, ...gcHeader } = gc;
              batch.set(doc(db, COLLECTIONS.giftCards, gc.id), cleanDoc(gcHeader));
              const refundTx = gcTxs.find((t) => t.id === `gctx-ref-${item.idempotencyKey}`);
              if (refundTx) {
                batch.set(
                  doc(db, COLLECTIONS.giftCards, gc.id, 'transactions', refundTx.id),
                  cleanDoc({ ...refundTx, performedBy: activeUid }),
                );
              }
            }
          }
          for (const openShift of (snapshot.registerShifts ?? []).filter(
            (s) => s.branchId === delPayload.branchId && s.status === 'open',
          )) {
            await syncShift(openShift.id);
          }
        }
      } else if (item.opType === 'create_expense') {
        const exp = snapshot.expenses.find((e) => e.idempotencyKey === item.idempotencyKey);
        if (exp) {
          const { status: _st, ...rawExp } = exp;
          batch.set(doc(db, 'expenses', exp.id), { ...cleanDoc(rawExp), createdBy: activeUid });
          const journal = snapshot.journalEntries.find((j) => j.sourceDocId === exp.id);
          if (journal) {
            const { lines: jLines, ...rawJHeader } = journal;
            batch.set(doc(db, 'journalEntries', journal.id), {
              ...cleanDoc(rawJHeader),
              createdBy: activeUid,
              status: 'posted',
            });
            for (const jl of jLines) {
              batch.set(doc(db, 'journalEntries', journal.id, 'lines', jl.id), cleanDoc(jl));
            }
          }
          if (exp.treasuryId) {
            syncTreasuries(new Set([exp.treasuryId]));
          }
        }
      } else if (item.opType === 'create_transfer') {
        const trPayload = item.payload as TransferInput;
        const tr = snapshot.branchTransfers.find((t) => t.id === `tr-${trPayload.idempotencyKey}`);
        if (tr) {
          const { allocations: _al, ...trDoc } = tr;
          batch.set(doc(db, 'branchTransfers', tr.id), { ...trDoc, createdBy: activeUid });
          for (const layer of snapshot.inventoryLayers) {
            if (
              (layer.branchId === tr.fromBranchId || layer.branchId === tr.toBranchId) &&
              layer.productId === tr.productId
            ) {
              batch.set(doc(db, 'inventoryLayers', layer.id), cleanDoc(layer));
            }
          }
        }
      } else if (item.opType === 'reverse_journal') {
        const revPayload = item.payload as ReversalInput;
        const orig = snapshot.journalEntries.find((j) => j.id === revPayload.entryId);
        const rev = snapshot.journalEntries.find((j) => j.reversedEntryId === revPayload.entryId);
        if (orig) {
          const origRef = doc(db, 'journalEntries', orig.id);
          const origSnap = await getDoc(origRef);
          if (origSnap.exists() && origSnap.data().status === 'posted') {
            batch.update(origRef, { status: 'reversed' });
          }
        }
        if (rev) {
          const { lines: rLines, ...rawRev } = rev;
          batch.set(doc(db, 'journalEntries', rev.id), {
            ...cleanDoc(rawRev),
            createdBy: activeUid,
            status: 'posted',
          });
          for (const rl of rLines) {
            batch.set(doc(db, 'journalEntries', rev.id, 'lines', rl.id), cleanDoc(rl));
          }
        }
      } else if (
        item.opType === 'create_stocktake' ||
        item.opType === 'party_settlement' ||
        item.opType === 'post_depreciation' ||
        item.opType === 'close_shift'
      ) {
        const prefix =
          item.opType === 'create_stocktake'
            ? 'je-st-'
            : item.opType === 'party_settlement'
            ? 'je-set-'
            : item.opType === 'post_depreciation'
            ? 'je-dep-'
            : 'je-sh-';
        const journal = snapshot.journalEntries.find((j) => j.id === `${prefix}${item.idempotencyKey}`);
        if (journal) {
          const { lines: jLines, ...rawJHeader } = journal;
          batch.set(doc(db, 'journalEntries', journal.id), {
            ...cleanDoc(rawJHeader),
            createdBy: activeUid,
            status: 'posted',
          });
          for (const jl of jLines) {
            batch.set(doc(db, 'journalEntries', journal.id, 'lines', jl.id), cleanDoc(jl));
          }
        }
        if (item.opType === 'create_stocktake') {
          const stPayload = item.payload as StocktakeInput;
          const stId = `st-${item.idempotencyKey}`;
          const stRecord = (snapshot.stocktakes ?? []).find(
            (s) => s.id === stId || s.idempotencyKey === item.idempotencyKey,
          );
          if (stRecord) {
            const safeRecord = {
              ...cleanDoc(stRecord),
              createdBy: activeUid,
              ...(stRecord.notes ? { notes: stRecord.notes.slice(0, 300) } : {}),
            };
            batch.set(doc(db, 'stocktakes', stRecord.id), safeRecord);
          }
          for (const layer of snapshot.inventoryLayers.filter(
            (l) => l.branchId === item.branchId && l.productId === stPayload.productId,
          )) {
            batch.set(doc(db, 'inventoryLayers', layer.id), cleanDoc(layer));
          }
        } else if (item.opType === 'party_settlement') {
          const setPayload = item.payload as PartySettlementInput;
          const party = snapshot.parties.find((p) => p.id === setPayload.partyId);
          if (party) {
            batch.set(doc(db, 'parties', party.id), cleanDoc(party));
          }
          if (setPayload.treasuryId) {
            syncTreasuries(new Set([setPayload.treasuryId]));
          }
        } else if (item.opType === 'post_depreciation') {
          const depPayload = item.payload as DepreciationInput;
          const asset = (snapshot.fixedAssets ?? []).find(
            (a) => a.id === depPayload.assetId && a.branchId === item.branchId,
          );
          if (asset) {
            batch.set(doc(db, 'fixedAssets', asset.id), cleanDoc(asset));
          }
        } else if (item.opType === 'close_shift') {
          const closePayload = item.payload as CloseShiftInput;
          await syncShift(closePayload.shiftId);
          const cashTreasuryIds = new Set(
            snapshot.treasuries
              .filter((t) => t.branchId === item.branchId && t.treasuryType === 'cash')
              .map((t) => t.id),
          );
          if (cashTreasuryIds.size > 0) {
            syncTreasuries(cashTreasuryIds);
          }
        }
      } else if (item.opType === 'deliver_stock_receipt') {
        const rcvPayload = item.payload as StockReceiptInput;
        const voucher = (snapshot.stockReceipts ?? []).find(
          (v) => v.id === rcvPayload.voucherId || v.idempotencyKey === item.idempotencyKey,
        );
        if (voucher) {
          const receiptRef = doc(db, 'stockReceipts', voucher.id);
          const existingRemoteSnap = await getDoc(receiptRef);
          const preservedCreatedBy = existingRemoteSnap.exists()
            ? ((existingRemoteSnap.data() as { createdBy?: string }).createdBy ?? activeUid)
            : activeUid;

          const { lines, ...rawHeader } = voucher;
          batch.set(receiptRef, {
            ...cleanDoc(rawHeader),
            createdBy: preservedCreatedBy,
            status: 'delivered',
          });

          const newLineIds = new Set(lines.map((l) => l.id));
          if (existingRemoteSnap.exists()) {
            const existingLinesSnap = await getDocs(collection(db, 'stockReceipts', voucher.id, 'lines'));
            for (const oldLine of existingLinesSnap.docs) {
              if (!newLineIds.has(oldLine.id)) {
                batch.delete(oldLine.ref);
              }
            }
          }
          for (const line of lines) {
            batch.set(doc(db, 'stockReceipts', voucher.id, 'lines', line.id), cleanDoc(line));
          }

          for (const layer of snapshot.inventoryLayers.filter(
            (l) => l.branchId === voucher.branchId && l.sourceDocId === voucher.id,
          )) {
            batch.set(doc(db, 'inventoryLayers', layer.id), cleanDoc(layer));
          }

          if (voucher.journalEntryId) {
            const journal = snapshot.journalEntries.find((j) => j.id === voucher.journalEntryId);
            if (journal) {
              const { lines: jLines, ...rawJHeader } = journal;
              batch.set(doc(db, 'journalEntries', journal.id), {
                ...cleanDoc(rawJHeader),
                createdBy: activeUid,
                status: 'posted',
              });
              for (const jl of jLines) {
                batch.set(doc(db, 'journalEntries', journal.id, 'lines', jl.id), cleanDoc(jl));
              }
            }
          }
        }
      }

      const remoteConflictNote = truncateConflictNote(item.conflictResolutionNote);
      batch.set(opRef, {
        id: item.idempotencyKey,
        branchId: item.branchId,
        userId: activeUid,
        opType: item.opType,
        status: item.status === 'conflict' || Boolean(remoteConflictNote) ? 'conflict' : 'confirmed',
        ...(remoteConflictNote ? { conflictNote: remoteConflictNote } : {}),
        createdAt: now,
      });

      await batch.commit();
      return { alreadyConfirmed: false };
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `syncOperations/${item.idempotencyKey}`);
    }
  }
}

/**
 * Applies an operational transaction locally against IndexedDB state snapshot
 * (FIFO + VAT + Double-Entry Journal + Branch Isolation + Offline Quotas).
 */
export function applyOperationLocally(
  snapshot: ERPStateSnapshot,
  opType: SyncQueueItem['opType'],
  payload: unknown,
  isOfflineMode: boolean,
  options?: { allowOutOfStockSale?: boolean; isCentralAdmin?: boolean },
): { nextSnapshot: ERPStateSnapshot; conflictNote?: string } {
  const allowOutOfStockSale = Boolean(options?.allowOutOfStockSale);
  const isCentralAdmin = Boolean(options?.isCentralAdmin);
  const next = structuredClone(snapshot);
  next.registerShifts = next.registerShifts ?? [];
  next.stocktakes = next.stocktakes ?? [];
  next.stockReceipts = next.stockReceipts ?? [];
  next.fixedAssets = next.fixedAssets ?? [];
  next.customerRewards = next.customerRewards ?? [];
  next.giftCards = next.giftCards ?? [];
  let conflictNote: string | undefined;

  if (opType === 'create_sale' || opType === 'create_purchase' || opType === 'create_return') {
    const input = payload as SaleOrPurchaseInput;

    // Idempotency guard: never apply the same idempotencyKey twice
    if (next.invoices.some((i) => i.idempotencyKey === input.idempotencyKey)) {
      return { nextSnapshot: next };
    }

    const currency = next.currencies.find((c) => c.code === input.currencyCode);
    if (!currency) {
      throw new Error(`العملة غير معرفة: ${input.currencyCode}`);
    }
    const exchangeRateToOMR = toRate(currency.rateToOMR);

    const invId = `inv-${input.idempotencyKey}`;
    const docNumPrefix =
      input.docType === 'sale'
        ? 'INV'
        : input.docType === 'purchase'
        ? 'PUR'
        : input.docType === 'sale_return'
        ? 'SRT'
        : 'PRT';
    const invNumber = `${docNumPrefix}-${String(next.invoices.length + 1001)}`;
    const originalInvoice = input.originalInvoiceId
      ? next.invoices.find((i) => i.id === input.originalInvoiceId)
      : undefined;

    const lines: InvoiceLine[] = [];
    let workingLayers = [...next.inventoryLayers];
    const workingQuotas = [...next.branchOfflineQuotas];

    for (let idx = 0; idx < input.items.length; idx++) {
      const itemInput = input.items[idx];
      const product = next.products.find((p) => p.id === itemInput.productId);
      if (!product) {
        throw new Error(`المنتج غير موجود: ${itemInput.productId}`);
      }
      const taxRuleId = itemInput.taxRuleId ?? product.taxRuleId;
      const taxRule = next.taxRules.find((r) => r.id === taxRuleId);
      if (!taxRule) {
        throw new Error(`القاعدة الضريبية غير موجودة: ${taxRuleId}`);
      }

      const qtyStr = toQty(itemInput.quantity);
      if (d(qtyStr).lte(0)) {
        throw new Error(`الكمية للصنف ${product.name} يجب أن تكون أكبر من صفر`);
      }
      const rawPrice = itemInput.unitPriceForeignOrOMR ?? product.sellPriceOMR;
      const unitPriceOMR = currency.isBase
        ? toOMR(rawPrice)
        : convertForeignToOMR(rawPrice, exchangeRateToOMR);
      if (d(unitPriceOMR).lt(0)) {
        throw new Error(`سعر الوحدة للصنف ${product.name} لا يمكن أن يكون سالباً`);
      }

      const vatCalc = calculateLineVAT(qtyStr, unitPriceOMR, taxRule, input.taxMode);
      let fifoCostOMR = '0.000';
      let allocations: InvoiceLine['fifoAllocations'] = [];

      if (input.docType === 'sale') {
        const branchStock = getBranchProductStock(
          workingLayers,
          input.branchId,
          product.id,
          itemInput.color,
          itemInput.size,
        );
        if (!allowOutOfStockSale && d(branchStock.totalQty).lt(d(qtyStr))) {
          const variantLabel =
            itemInput.color || itemInput.size
              ? ` (${[itemInput.color, itemInput.size].filter(Boolean).join(' / ')})`
              : '';
          throw new Error(
            isOfflineMode
              ? `رصيد الفرع غير كافٍ دون اتصال لبيع ${product.name}${variantLabel} (المتاح: ${branchStock.totalQty}) — يمنع استخدام مخزون الفروع الأخرى`
              : `لا يمكن بيع ${product.name}${variantLabel}: المخزون المتاح في الفرع (${branchStock.totalQty}) غير كافٍ للكمية المطلوبة (${qtyStr}). يتطلب هذا الإجراء صلاحية «البيع بدون توفر مخزون».`,
          );
        }
        // Strict offline quota check when offline
        if (isOfflineMode) {
          const quotaIdx = workingQuotas.findIndex(
            (q) => q.branchId === input.branchId && q.productId === product.id,
          );
          if (quotaIdx >= 0) {
            const qObj = workingQuotas[quotaIdx];
            const remainingQuota = d(qObj.allocatedOfflineQty).minus(d(qObj.consumedOfflineQty));
            if (remainingQuota.lt(d(qtyStr))) {
              throw new Error(
                `تجاوز حصة البيع المخصصة دون اتصال (Offline Quota) للمنتج ${product.name}. المتبقي: ${toQty(remainingQuota)}`,
              );
            }
            workingQuotas[quotaIdx] = {
              ...qObj,
              consumedOfflineQty: toQty(d(qObj.consumedOfflineQty).plus(d(qtyStr))),
              updatedAt: input.timestamp,
            };
          }
        }

        const consumed = consumeFIFO(workingLayers, input.branchId, product.id, qtyStr, {
          allowShortfallOnSyncConflict: allowOutOfStockSale,
          color: itemInput.color,
          size: itemInput.size,
        });
        workingLayers = consumed.updatedLayers;
        allocations = consumed.allocations;
        fifoCostOMR = consumed.totalCostOMR;
        if (d(consumed.shortfallQty).gt(0)) {
          conflictNote = appendConflictNote(
            conflictNote,
            `تعارض مخزون عند المزامنة للصنف ${product.name}: تم تسجيل عجز كمية ${consumed.shortfallQty} دون إسقاط الفاتورة`,
          );
        }
      } else if (input.docType === 'purchase') {
        const unitCostOMR =
          input.taxMode === 'inclusive'
            ? toOMR(d(vatCalc.netOMR).dividedBy(d(qtyStr)))
            : toOMR(unitPriceOMR);
        const newLayer = createInventoryLayer({
          id: `lyr-${invId}-${idx + 1}`,
          branchId: input.branchId,
          productId: product.id,
          color: itemInput.color,
          size: itemInput.size,
          batchNumber: `B-${invNumber}-${idx + 1}`,
          receivedAt: input.timestamp,
          unitCostOMR,
          quantity: qtyStr,
          sourceType: 'purchase',
          sourceDocId: invId,
          createdAt: input.timestamp,
        });
        workingLayers.push(newLayer);
        fifoCostOMR = vatCalc.netOMR;
      } else if (input.docType === 'sale_return') {
        const origLine = originalInvoice?.lines.find((l) => l.productId === product.id);
        const latestBranchLayer = workingLayers.find(
          (l) => l.branchId === input.branchId && l.productId === product.id,
        );
        const restored = restoreReturnLayersFIFO({
          allLayers: workingLayers,
          branchId: input.branchId,
          productId: product.id,
          color: itemInput.color ?? origLine?.color,
          size: itemInput.size ?? origLine?.size,
          quantityToReturn: qtyStr,
          returnId: `${invId}-${idx + 1}`,
          timestamp: input.timestamp,
          originalAllocations: origLine?.fifoAllocations,
          fallbackUnitCostOMR: latestBranchLayer?.unitCostOMR ?? toOMR(d(unitPriceOMR).times('0.65')),
        });
        workingLayers = restored.updatedLayers;
        fifoCostOMR = restored.restoredCostOMR;
      } else if (input.docType === 'purchase_return') {
        const consumed = consumeFIFO(workingLayers, input.branchId, product.id, qtyStr, {
          color: itemInput.color,
          size: itemInput.size,
        });
        workingLayers = consumed.updatedLayers;
        allocations = consumed.allocations;
        fifoCostOMR = consumed.totalCostOMR;
      }

      lines.push({
        id: `ln-${invId}-${idx + 1}`,
        productId: product.id,
        productName: product.name,
        ...(itemInput.color ? { color: itemInput.color } : {}),
        ...(itemInput.size ? { size: itemInput.size } : {}),
        quantity: qtyStr,
        unitPriceOMR,
        taxRuleId: taxRule.id,
        taxRatePercent: vatCalc.taxRatePercent,
        taxType: vatCalc.taxType,
        netOMR: vatCalc.netOMR,
        vatOMR: vatCalc.vatOMR,
        totalOMR: vatCalc.totalOMR,
        fifoCostOMR,
        fifoAllocations: allocations,
      });
    }

    const subtotalOMR = sumOMR(lines.map((l) => l.netOMR));
    const vatAmountOMR = sumOMR(lines.map((l) => l.vatOMR));
    const grossTotalOMR = sumOMR(lines.map((l) => l.totalOMR));
    const cogsOMR = sumOMR(lines.map((l) => l.fifoCostOMR));

    let appliedRewardId: string | undefined;
    let rewardDiscountOMR = '0.000';
    if (input.docType === 'sale' && input.appliedRewardId) {
      const rwd = next.customerRewards.find((r) => r.id === input.appliedRewardId);
      if (!rwd) {
        throw new Error('مكافأة العميل المختارة غير موجودة');
      }
      if (rwd.status !== 'available') {
        throw new Error('تم استخدام هذه المكافأة مسبقاً أو إلغاؤها — المكافأة صالحة للاستخدام لمرة واحدة فقط');
      }
      if (!input.partyId || rwd.partyId !== input.partyId) {
        throw new Error('هذه المكافأة لا تخص العميل المحدد');
      }
      if (d(rwd.amountOMR).lte(0)) {
        throw new Error('قيمة المكافأة المختارة غير صالحة');
      }
      rewardDiscountOMR = d(rwd.amountOMR).gt(d(grossTotalOMR)) ? grossTotalOMR : toOMR(rwd.amountOMR);
      appliedRewardId = rwd.id;
      rwd.status = 'redeemed';
      rwd.redeemedInvoiceId = invId;
      rwd.redeemedInvoiceNumber = invNumber;
      rwd.redeemedAt = input.timestamp;
    }

    const remainingAfterReward = subOMR(grossTotalOMR, rewardDiscountOMR);
    let appliedGiftCardId: string | undefined;
    let appliedGiftCardCode: string | undefined;
    let giftCardDiscountOMR = '0.000';
    if (
      input.docType === 'sale' &&
      input.appliedGiftCardId &&
      input.giftCardRedeemAmountOMR &&
      d(input.giftCardRedeemAmountOMR).gt(0)
    ) {
      const gc = next.giftCards.find((c) => c.id === input.appliedGiftCardId);
      if (!gc) {
        throw new Error('بطاقة الإهداء المختارة غير موجودة');
      }
      if (!isGiftCardRedeemable(gc, input.timestamp)) {
        throw new Error('بطاقة الإهداء غير قابلة للاستخدام (موقوفة أو منتهية الصلاحية أو رصيدها نافذ)');
      }
      const requestedRedeem = toOMR(input.giftCardRedeemAmountOMR);
      if (d(requestedRedeem).gt(d(gc.balanceOMR))) {
        throw new Error('مبلغ خصم بطاقة الإهداء يتجاوز الرصيد المتاح في البطاقة');
      }
      giftCardDiscountOMR = d(requestedRedeem).gt(d(remainingAfterReward))
        ? remainingAfterReward
        : requestedRedeem;
      if (d(giftCardDiscountOMR).gt(0)) {
        appliedGiftCardId = gc.id;
        appliedGiftCardCode = gc.code;
        gc.balanceOMR = subOMR(gc.balanceOMR, giftCardDiscountOMR);
        gc.totalRedeemedOMR = addOMR(gc.totalRedeemedOMR, giftCardDiscountOMR);
        gc.status = d(gc.balanceOMR).lte(0) ? 'depleted' : 'active';
        gc.updatedAt = input.timestamp;
        const redeemActorName =
          input.performedByName?.trim() ||
          next.users.find((u) => u.uid === input.userId)?.displayName ||
          undefined;
        const gcTx: GiftCardTransaction = {
          id: `gctx-${invId}`,
          cardId: gc.id,
          branchId: input.branchId || gc.branchId,
          type: 'redeem',
          amountOMR: giftCardDiscountOMR,
          balanceAfterOMR: gc.balanceOMR,
          invoiceId: invId,
          invoiceNumber: invNumber,
          note: `خصم من فاتورة مبيعات ${invNumber}`,
          performedBy: input.userId,
          ...(redeemActorName ? { performedByName: redeemActorName } : {}),
          createdAt: input.timestamp,
        };
        gc.transactions = [gcTx, ...(gc.transactions ?? [])];
      }
    }

    const totalOMR = subOMR(remainingAfterReward, giftCardDiscountOMR);

    let earnedRewardId: string | undefined;
    let earnedRewardOMR: string | undefined;
    const loyaltyCfg = next.loyaltyConfig;
    if (
      input.docType === 'sale' &&
      input.partyId &&
      loyaltyCfg?.enabled &&
      d(loyaltyCfg.rewardPercent).gt(0) &&
      d(totalOMR).gte(d(loyaltyCfg.minPurchaseOMR))
    ) {
      const computedReward = toOMR(d(totalOMR).times(d(loyaltyCfg.rewardPercent)).dividedBy(100));
      if (d(computedReward).gt(0)) {
        const rewardId = `rwd-${invId}`;
        if (!next.customerRewards.some((r) => r.id === rewardId)) {
          const newReward: CustomerReward = {
            id: rewardId,
            branchId: input.branchId,
            partyId: input.partyId,
            ...(input.partyName?.trim() ? { partyName: input.partyName.trim() } : {}),
            sourceInvoiceId: invId,
            sourceInvoiceNumber: invNumber,
            qualifyingTotalOMR: totalOMR,
            rewardPercent: toOMR(loyaltyCfg.rewardPercent),
            amountOMR: computedReward,
            status: 'available',
            createdAt: input.timestamp,
          };
          next.customerRewards.unshift(newReward);
          earnedRewardId = newReward.id;
          earnedRewardOMR = newReward.amountOMR;
        }
      }
    }

    let shippingFeeOMR: string | undefined;
    let shippingPaymentMethod: 'cash' | 'bank' | undefined;
    let shippingTreasuryId: string | undefined;
    if (input.docType === 'sale' && input.shippingFeeOMR && input.shippingFeeOMR.trim() !== '') {
      const parsedShip = d(input.shippingFeeOMR);
      if (parsedShip.lt(0)) {
        throw new Error('لا يمكن أن تكون رسوم الشحن سالبة');
      }
      if (parsedShip.gt(0)) {
        shippingFeeOMR = toOMR(parsedShip);
        shippingPaymentMethod = input.shippingPaymentMethod === 'bank' ? 'bank' : 'cash';
        const resolvedShipTr =
          next.treasuries.find((t) => t.id === input.shippingTreasuryId && t.branchId === input.branchId) ??
          next.treasuries.find((t) => t.branchId === input.branchId && t.treasuryType === shippingPaymentMethod);
        shippingTreasuryId = resolvedShipTr?.id;
      }
    }

    const invoice: Invoice = {
      id: invId,
      idempotencyKey: input.idempotencyKey,
      branchId: input.branchId,
      shiftId: input.shiftId,
      invoiceNumber: invNumber,
      docType: input.docType,
      originalInvoiceId: input.originalInvoiceId,
      partyId: input.partyId,
      partyName: input.partyName,
      ...(input.partyPhone?.trim() ? { partyPhone: input.partyPhone.trim() } : {}),
      currencyCode: currency.code,
      exchangeRateToOMR,
      taxMode: input.taxMode,
      ...(appliedRewardId ? { appliedRewardId, rewardDiscountOMR } : {}),
      ...(earnedRewardId && earnedRewardOMR ? { earnedRewardId, earnedRewardOMR } : {}),
      ...(appliedGiftCardId && appliedGiftCardCode && d(giftCardDiscountOMR).gt(0)
        ? { appliedGiftCardId, appliedGiftCardCode, giftCardDiscountOMR }
        : {}),
      subtotalOMR,
      vatAmountOMR,
      totalOMR,
      cogsOMR,
      paymentMethod: input.paymentMethod,
      paymentBreakdown: input.paymentBreakdown,
      treasuryId: input.treasuryId,
      ...(shippingFeeOMR ? { shippingFeeOMR, shippingPaymentMethod, ...(shippingTreasuryId ? { shippingTreasuryId } : {}) } : {}),
      ...(input.salesChannel ? { salesChannel: input.salesChannel } : {}),
      ...(input.supplierInvoiceRef?.trim() ? { supplierInvoiceRef: input.supplierInvoiceRef.trim().slice(0, 60) } : {}),
      ...(input.attachmentDataUrl
        ? {
            attachmentDataUrl: input.attachmentDataUrl,
            ...(input.attachmentName ? { attachmentName: input.attachmentName.slice(0, 160) } : {}),
            ...(input.attachmentMimeType ? { attachmentMimeType: input.attachmentMimeType } : {}),
            ...(typeof input.attachmentSizeBytes === 'number' ? { attachmentSizeBytes: input.attachmentSizeBytes } : {}),
          }
        : {}),
      ...(input.notes?.trim() ? { notes: input.notes.trim() } : {}),
      ...(input.customTitle?.trim() ? { customTitle: input.customTitle.trim() } : {}),
      status: conflictNote ? 'conflict_adjusted' : 'pending_sync',
      syncOrigin: isOfflineMode ? 'offline_queue' : 'online',
      lines,
      createdBy: input.userId,
      createdAt: input.timestamp,
    };

    const entryId = `je-${invId}`;
    const entryNumber = `JE-${String(next.journalEntries.length + 1001)}`;
    const journal = buildJournalForInvoice(invoice, next.accounts, entryId, entryNumber);
    journal.status = 'pending_sync';

    // Update branch treasury / split treasuries / party balance
    const deltaSign = input.docType === 'sale' || input.docType === 'purchase_return' ? 1 : -1;
    let cashImpact = '0.000';

    if (input.paymentMethod === 'split' && input.paymentBreakdown) {
      const bd = input.paymentBreakdown;
      if (d(bd.cashOMR).lt(0) || d(bd.bankOMR).lt(0) || d(bd.creditOMR).lt(0)) {
        throw new Error('قيم الدفع المتعدد لا يمكن أن تكون سالبة');
      }
      const sumSplit = addOMR(addOMR(bd.cashOMR, bd.bankOMR), bd.creditOMR);
      if (sumSplit !== totalOMR) {
        throw new Error(`مجموع الدفع المتعدد (${sumSplit} \u20C4) لا يساوي إجمالي الفاتورة (${totalOMR} \u20C4)`);
      }
      if (d(bd.cashOMR).gt(0)) {
        cashImpact = bd.cashOMR;
        const cashTr = next.treasuries.find((t) => t.branchId === input.branchId && t.treasuryType === 'cash');
        if (cashTr) {
          cashTr.balanceOMR = deltaSign > 0 ? addOMR(cashTr.balanceOMR, bd.cashOMR) : subOMR(cashTr.balanceOMR, bd.cashOMR);
          cashTr.updatedAt = input.timestamp;
        }
      }
      if (d(bd.bankOMR).gt(0)) {
        const bankTr = next.treasuries.find((t) => t.branchId === input.branchId && t.treasuryType === 'bank');
        if (bankTr) {
          bankTr.balanceOMR = deltaSign > 0 ? addOMR(bankTr.balanceOMR, bd.bankOMR) : subOMR(bankTr.balanceOMR, bd.bankOMR);
          bankTr.updatedAt = input.timestamp;
        }
      }
      if (d(bd.creditOMR).gt(0) && input.partyId) {
        const party = next.parties.find((p) => p.id === input.partyId);
        if (party) {
          const isIncrease = input.docType === 'sale' || input.docType === 'purchase';
          party.balanceOMR = isIncrease ? addOMR(party.balanceOMR, bd.creditOMR) : subOMR(party.balanceOMR, bd.creditOMR);
        }
      }
    } else if (input.paymentMethod === 'cash' || input.paymentMethod === 'bank') {
      if (input.paymentMethod === 'cash') cashImpact = totalOMR;
      const targetTreasury =
        next.treasuries.find((t) => t.id === input.treasuryId) ??
        next.treasuries.find((t) => t.branchId === input.branchId && t.treasuryType === input.paymentMethod);
      if (targetTreasury) {
        targetTreasury.balanceOMR =
          deltaSign > 0
            ? addOMR(targetTreasury.balanceOMR, totalOMR)
            : subOMR(targetTreasury.balanceOMR, totalOMR);
        targetTreasury.updatedAt = input.timestamp;
      }
    } else if (input.paymentMethod === 'credit' && input.partyId) {
      const party = next.parties.find((p) => p.id === input.partyId);
      if (party) {
        const isIncrease = input.docType === 'sale' || input.docType === 'purchase';
        party.balanceOMR = isIncrease
          ? addOMR(party.balanceOMR, totalOMR)
          : subOMR(party.balanceOMR, totalOMR);
      }
    }

    // Deduct company-paid shipping fee from company treasury (never charged to customer)
    if (shippingFeeOMR && d(shippingFeeOMR).gt(0)) {
      const shipMethod = shippingPaymentMethod ?? 'cash';
      const shipTreasury =
        next.treasuries.find((t) => t.id === shippingTreasuryId) ??
        next.treasuries.find((t) => t.branchId === input.branchId && t.treasuryType === shipMethod);
      if (shipTreasury) {
        shipTreasury.balanceOMR = subOMR(shipTreasury.balanceOMR, shippingFeeOMR);
        shipTreasury.updatedAt = input.timestamp;
      }
    }

    // Update active register shift if linked
    if (input.shiftId) {
      const shift = next.registerShifts.find((s) => s.id === input.shiftId && s.status === 'open');
      if (shift) {
        if (input.docType === 'sale') {
          shift.totalSalesOMR = addOMR(shift.totalSalesOMR, totalOMR);
          shift.salesCount += 1;
          if (d(cashImpact).gt(0)) {
            shift.expectedCashOMR = addOMR(shift.expectedCashOMR, cashImpact);
          }
          if (shippingFeeOMR && d(shippingFeeOMR).gt(0) && (shippingPaymentMethod ?? 'cash') === 'cash') {
            shift.expectedCashOMR = subOMR(shift.expectedCashOMR, shippingFeeOMR);
          }
        } else if (input.docType === 'sale_return') {
          shift.totalReturnsOMR = addOMR(shift.totalReturnsOMR, totalOMR);
          if (d(cashImpact).gt(0)) {
            shift.expectedCashOMR = subOMR(shift.expectedCashOMR, cashImpact);
          }
        }
      }
    }

    next.inventoryLayers = workingLayers;
    next.branchOfflineQuotas = workingQuotas;
    next.invoices.unshift(invoice);
    next.journalEntries.unshift(journal);
  } else if (opType === 'edit_invoice') {
    const input = payload as EditInvoiceInput;
    const invIdx = next.invoices.findIndex((i) => i.id === input.invoiceId && i.branchId === input.branchId);
    if (invIdx < 0) {
      throw new Error('الفاتورة المطلوب تعديلها غير موجودة في هذا الفرع');
    }
    const oldInv = next.invoices[invIdx];
    if (oldInv.lastEditKey === input.idempotencyKey) {
      return { nextSnapshot: next };
    }

    const currency = next.currencies.find((c) => c.code === input.currencyCode);
    if (!currency) {
      throw new Error(`العملة غير معرفة: ${input.currencyCode}`);
    }
    const exchangeRateToOMR = toRate(currency.rateToOMR);

    let workingLayers = [...next.inventoryLayers];
    const workingQuotas = [...next.branchOfflineQuotas];

    // 1) Reverse previous invoice FIFO stock impact
    if (oldInv.docType === 'sale' || oldInv.docType === 'purchase_return') {
      for (const oldLine of oldInv.lines) {
        if (oldLine.fifoAllocations.length > 0) {
          for (const alloc of oldLine.fifoAllocations) {
            const lIdx = workingLayers.findIndex((l) => l.id === alloc.layerId);
            if (lIdx >= 0) {
              workingLayers[lIdx] = {
                ...workingLayers[lIdx],
                remainingQty: toQty(d(workingLayers[lIdx].remainingQty).plus(d(alloc.qtyConsumed))),
              };
            } else {
              workingLayers.push(
                createInventoryLayer({
                  id: `lyr-edrev-${alloc.layerId}-${input.idempotencyKey.slice(-6)}`,
                  branchId: oldInv.branchId,
                  productId: oldLine.productId,
                  color: oldLine.color,
                  size: oldLine.size,
                  batchNumber: alloc.batchNumber,
                  receivedAt: input.timestamp,
                  unitCostOMR: alloc.unitCostOMR,
                  quantity: alloc.qtyConsumed,
                  sourceType: 'return',
                  sourceDocId: oldInv.id,
                  createdAt: input.timestamp,
                }),
              );
            }
          }
        }
        if (oldInv.syncOrigin === 'offline_queue') {
          const qIdx = workingQuotas.findIndex(
            (q) => q.branchId === oldInv.branchId && q.productId === oldLine.productId,
          );
          if (qIdx >= 0) {
            const remConsumed = d(workingQuotas[qIdx].consumedOfflineQty).minus(d(oldLine.quantity));
            workingQuotas[qIdx] = {
              ...workingQuotas[qIdx],
              consumedOfflineQty: toQty(remConsumed.gt(0) ? remConsumed : '0'),
              updatedAt: input.timestamp,
            };
          }
        }
      }
    } else {
      const createdByOld = workingLayers.filter(
        (l) => l.sourceDocId === oldInv.id || l.sourceDocId.startsWith(`${oldInv.id}-`),
      );
      const alreadyConsumed = createdByOld.some((l) => d(l.remainingQty).lt(d(l.initialQty)));
      if (alreadyConsumed) {
        throw new Error('لا يمكن تعديل فاتورة شراء أو مرتجع بعد بيع جزء من مخزونها');
      }
      const removeIds = new Set(createdByOld.map((l) => l.id));
      workingLayers = workingLayers.filter((l) => !removeIds.has(l.id));
    }

    // 2) Reverse previous treasury / party / shift impact
    const oldDeltaSign = oldInv.docType === 'sale' || oldInv.docType === 'purchase_return' ? 1 : -1;
    let oldCashImpact = '0.000';
    if (oldInv.paymentMethod === 'split' && oldInv.paymentBreakdown) {
      const bd = oldInv.paymentBreakdown;
      if (d(bd.cashOMR).gt(0)) {
        oldCashImpact = bd.cashOMR;
        const cashTr = next.treasuries.find((t) => t.branchId === oldInv.branchId && t.treasuryType === 'cash');
        if (cashTr) {
          cashTr.balanceOMR =
            oldDeltaSign > 0 ? subOMR(cashTr.balanceOMR, bd.cashOMR) : addOMR(cashTr.balanceOMR, bd.cashOMR);
          cashTr.updatedAt = input.timestamp;
        }
      }
      if (d(bd.bankOMR).gt(0)) {
        const bankTr = next.treasuries.find((t) => t.branchId === oldInv.branchId && t.treasuryType === 'bank');
        if (bankTr) {
          bankTr.balanceOMR =
            oldDeltaSign > 0 ? subOMR(bankTr.balanceOMR, bd.bankOMR) : addOMR(bankTr.balanceOMR, bd.bankOMR);
          bankTr.updatedAt = input.timestamp;
        }
      }
      if (d(bd.creditOMR).gt(0) && oldInv.partyId) {
        const party = next.parties.find((p) => p.id === oldInv.partyId);
        if (party) {
          const wasIncrease = oldInv.docType === 'sale' || oldInv.docType === 'purchase';
          party.balanceOMR = wasIncrease ? subOMR(party.balanceOMR, bd.creditOMR) : addOMR(party.balanceOMR, bd.creditOMR);
        }
      }
    } else if (oldInv.paymentMethod === 'cash' || oldInv.paymentMethod === 'bank') {
      if (oldInv.paymentMethod === 'cash') oldCashImpact = oldInv.totalOMR;
      const oldTr =
        next.treasuries.find((t) => t.id === oldInv.treasuryId) ??
        next.treasuries.find((t) => t.branchId === oldInv.branchId && t.treasuryType === oldInv.paymentMethod);
      if (oldTr) {
        oldTr.balanceOMR =
          oldDeltaSign > 0 ? subOMR(oldTr.balanceOMR, oldInv.totalOMR) : addOMR(oldTr.balanceOMR, oldInv.totalOMR);
        oldTr.updatedAt = input.timestamp;
      }
    } else if (oldInv.paymentMethod === 'credit' && oldInv.partyId) {
      const party = next.parties.find((p) => p.id === oldInv.partyId);
      if (party) {
        const wasIncrease = oldInv.docType === 'sale' || oldInv.docType === 'purchase';
        party.balanceOMR = wasIncrease
          ? subOMR(party.balanceOMR, oldInv.totalOMR)
          : addOMR(party.balanceOMR, oldInv.totalOMR);
      }
    }

    if (oldInv.docType === 'sale' && oldInv.shippingFeeOMR && d(oldInv.shippingFeeOMR).gt(0)) {
      const oldShipMethod = oldInv.shippingPaymentMethod ?? 'cash';
      const oldShipTr =
        next.treasuries.find((t) => t.id === oldInv.shippingTreasuryId) ??
        next.treasuries.find((t) => t.branchId === oldInv.branchId && t.treasuryType === oldShipMethod);
      if (oldShipTr) {
        oldShipTr.balanceOMR = addOMR(oldShipTr.balanceOMR, oldInv.shippingFeeOMR);
        oldShipTr.updatedAt = input.timestamp;
      }
    }

    if (oldInv.shiftId) {
      const shift = next.registerShifts.find((s) => s.id === oldInv.shiftId && s.status === 'open');
      if (shift) {
        if (oldInv.docType === 'sale') {
          shift.totalSalesOMR = subOMR(shift.totalSalesOMR, oldInv.totalOMR);
          shift.salesCount = Math.max(0, shift.salesCount - 1);
          if (d(oldCashImpact).gt(0)) {
            shift.expectedCashOMR = subOMR(shift.expectedCashOMR, oldCashImpact);
          }
          if (oldInv.shippingFeeOMR && d(oldInv.shippingFeeOMR).gt(0) && (oldInv.shippingPaymentMethod ?? 'cash') === 'cash') {
            shift.expectedCashOMR = addOMR(shift.expectedCashOMR, oldInv.shippingFeeOMR);
          }
        } else if (oldInv.docType === 'sale_return') {
          shift.totalReturnsOMR = subOMR(shift.totalReturnsOMR, oldInv.totalOMR);
          if (d(oldCashImpact).gt(0)) {
            shift.expectedCashOMR = addOMR(shift.expectedCashOMR, oldCashImpact);
          }
        }
      }
    }

    // 3) Build & apply updated invoice lines
    const editSuffix = input.idempotencyKey.slice(-6);
    const newLines: InvoiceLine[] = [];
    const origInvoiceForReturn = oldInv.originalInvoiceId
      ? next.invoices.find((i) => i.id === oldInv.originalInvoiceId)
      : undefined;

    for (let idx = 0; idx < input.items.length; idx++) {
      const itemInput = input.items[idx];
      const product = next.products.find((p) => p.id === itemInput.productId);
      if (!product) {
        throw new Error(`المنتج غير موجود: ${itemInput.productId}`);
      }
      const taxRuleId = itemInput.taxRuleId ?? product.taxRuleId;
      const taxRule = next.taxRules.find((r) => r.id === taxRuleId);
      if (!taxRule) {
        throw new Error(`القاعدة الضريبية غير موجودة: ${taxRuleId}`);
      }

      const qtyStr = toQty(itemInput.quantity);
      if (d(qtyStr).lte(0)) {
        throw new Error(`الكمية للصنف ${product.name} يجب أن تكون أكبر من صفر`);
      }
      const rawPrice = itemInput.unitPriceForeignOrOMR ?? product.sellPriceOMR;
      const unitPriceOMR = currency.isBase
        ? toOMR(rawPrice)
        : convertForeignToOMR(rawPrice, exchangeRateToOMR);
      if (d(unitPriceOMR).lt(0)) {
        throw new Error(`سعر الوحدة للصنف ${product.name} لا يمكن أن يكون سالباً`);
      }

      const vatCalc = calculateLineVAT(qtyStr, unitPriceOMR, taxRule, input.taxMode);
      let fifoCostOMR = '0.000';
      let allocations: InvoiceLine['fifoAllocations'] = [];

      if (oldInv.docType === 'sale') {
        const branchStock = getBranchProductStock(
          workingLayers,
          input.branchId,
          product.id,
          itemInput.color,
          itemInput.size,
        );
        if (!allowOutOfStockSale && d(branchStock.totalQty).lt(d(qtyStr))) {
          const variantLabel =
            itemInput.color || itemInput.size
              ? ` (${[itemInput.color, itemInput.size].filter(Boolean).join(' / ')})`
              : '';
          throw new Error(
            `لا يمكن تعديل الفاتورة للصنف ${product.name}${variantLabel}: المخزون المتاح (${branchStock.totalQty}) غير كافٍ للكمية المطلوبة (${qtyStr}). يتطلب هذا الإجراء صلاحية «البيع بدون توفر مخزون».`,
          );
        }
        if (isOfflineMode) {
          const quotaIdx = workingQuotas.findIndex(
            (q) => q.branchId === input.branchId && q.productId === product.id,
          );
          if (quotaIdx >= 0) {
            const qObj = workingQuotas[quotaIdx];
            const remainingQuota = d(qObj.allocatedOfflineQty).minus(d(qObj.consumedOfflineQty));
            if (remainingQuota.lt(d(qtyStr))) {
              throw new Error(
                `تجاوز حصة البيع المخصصة دون اتصال للمنتج ${product.name}. المتبقي: ${toQty(remainingQuota)}`,
              );
            }
            workingQuotas[quotaIdx] = {
              ...qObj,
              consumedOfflineQty: toQty(d(qObj.consumedOfflineQty).plus(d(qtyStr))),
              updatedAt: input.timestamp,
            };
          }
        }

        const consumed = consumeFIFO(workingLayers, input.branchId, product.id, qtyStr, {
          allowShortfallOnSyncConflict: allowOutOfStockSale,
          color: itemInput.color,
          size: itemInput.size,
        });
        workingLayers = consumed.updatedLayers;
        allocations = consumed.allocations;
        fifoCostOMR = consumed.totalCostOMR;
        if (d(consumed.shortfallQty).gt(0)) {
          conflictNote = appendConflictNote(
            conflictNote,
            `تعارض مخزون عند تعديل الفاتورة للصنف ${product.name}: عجز كمية ${consumed.shortfallQty}`,
          );
        }
      } else if (oldInv.docType === 'purchase') {
        const unitCostOMR =
          input.taxMode === 'inclusive'
            ? toOMR(d(vatCalc.netOMR).dividedBy(d(qtyStr)))
            : toOMR(unitPriceOMR);
        const newLayer = createInventoryLayer({
          id: `lyr-${oldInv.id}-ed-${editSuffix}-${idx + 1}`,
          branchId: input.branchId,
          productId: product.id,
          color: itemInput.color,
          size: itemInput.size,
          batchNumber: `B-${oldInv.invoiceNumber}-E${idx + 1}`,
          receivedAt: input.timestamp,
          unitCostOMR,
          quantity: qtyStr,
          sourceType: 'purchase',
          sourceDocId: `${oldInv.id}-ed-${editSuffix}`,
          createdAt: input.timestamp,
        });
        workingLayers.push(newLayer);
        fifoCostOMR = vatCalc.netOMR;
      } else if (oldInv.docType === 'sale_return') {
        const origLine = origInvoiceForReturn?.lines.find((l) => l.productId === product.id);
        const latestBranchLayer = workingLayers.find(
          (l) => l.branchId === input.branchId && l.productId === product.id,
        );
        const restored = restoreReturnLayersFIFO({
          allLayers: workingLayers,
          branchId: input.branchId,
          productId: product.id,
          color: itemInput.color ?? origLine?.color,
          size: itemInput.size ?? origLine?.size,
          quantityToReturn: qtyStr,
          returnId: `${oldInv.id}-ed-${editSuffix}-${idx + 1}`,
          timestamp: input.timestamp,
          originalAllocations: origLine?.fifoAllocations,
          fallbackUnitCostOMR: latestBranchLayer?.unitCostOMR ?? toOMR(d(unitPriceOMR).times('0.65')),
        });
        workingLayers = restored.updatedLayers;
        fifoCostOMR = restored.restoredCostOMR;
      } else if (oldInv.docType === 'purchase_return') {
        const consumed = consumeFIFO(workingLayers, input.branchId, product.id, qtyStr, {
          color: itemInput.color,
          size: itemInput.size,
        });
        workingLayers = consumed.updatedLayers;
        allocations = consumed.allocations;
        fifoCostOMR = consumed.totalCostOMR;
      }

      newLines.push({
        id: `ln-${oldInv.id}-ed-${editSuffix}-${idx + 1}`,
        productId: product.id,
        productName: product.name,
        ...(itemInput.color ? { color: itemInput.color } : {}),
        ...(itemInput.size ? { size: itemInput.size } : {}),
        quantity: qtyStr,
        unitPriceOMR,
        taxRuleId: taxRule.id,
        taxRatePercent: vatCalc.taxRatePercent,
        taxType: vatCalc.taxType,
        netOMR: vatCalc.netOMR,
        vatOMR: vatCalc.vatOMR,
        totalOMR: vatCalc.totalOMR,
        fifoCostOMR,
        fifoAllocations: allocations,
      });
    }

    const subtotalOMR = sumOMR(newLines.map((l) => l.netOMR));
    const vatAmountOMR = sumOMR(newLines.map((l) => l.vatOMR));
    const grossTotalOMR = sumOMR(newLines.map((l) => l.totalOMR));
    const preservedRewardDiscount =
      oldInv.docType === 'sale' && oldInv.rewardDiscountOMR && d(oldInv.rewardDiscountOMR).gt(0)
        ? d(oldInv.rewardDiscountOMR).gt(d(grossTotalOMR))
          ? grossTotalOMR
          : toOMR(oldInv.rewardDiscountOMR)
        : '0.000';
    const remainingAfterReward = subOMR(grossTotalOMR, preservedRewardDiscount);
    const oldGiftCardDiscount =
      oldInv.docType === 'sale' && oldInv.giftCardDiscountOMR && d(oldInv.giftCardDiscountOMR).gt(0)
        ? toOMR(oldInv.giftCardDiscountOMR)
        : '0.000';
    const preservedGiftCardDiscount = d(oldGiftCardDiscount).gt(d(remainingAfterReward))
      ? remainingAfterReward
      : oldGiftCardDiscount;
    const giftCardRefundDiff = subOMR(oldGiftCardDiscount, preservedGiftCardDiscount);
    if (oldInv.appliedGiftCardId && d(giftCardRefundDiff).gt(0)) {
      const gc = next.giftCards.find((c) => c.id === oldInv.appliedGiftCardId);
      if (gc) {
        gc.balanceOMR = addOMR(gc.balanceOMR, giftCardRefundDiff);
        gc.totalRedeemedOMR = d(gc.totalRedeemedOMR).gte(d(giftCardRefundDiff))
          ? subOMR(gc.totalRedeemedOMR, giftCardRefundDiff)
          : '0.000';
        if (gc.status === 'depleted' && d(gc.balanceOMR).gt(0)) {
          gc.status = 'active';
        }
        gc.updatedAt = input.timestamp;
        const editActorName =
          input.performedByName?.trim() ||
          next.users.find((u) => u.uid === input.userId)?.displayName ||
          undefined;
        const refTx: GiftCardTransaction = {
          id: `gctx-edref-${input.idempotencyKey}`,
          cardId: gc.id,
          branchId: oldInv.branchId || gc.branchId,
          type: 'refund',
          amountOMR: giftCardRefundDiff,
          balanceAfterOMR: gc.balanceOMR,
          invoiceId: oldInv.id,
          invoiceNumber: oldInv.invoiceNumber,
          note: `استرداد فرق تعديل الفاتورة ${oldInv.invoiceNumber}`,
          performedBy: input.userId,
          ...(editActorName ? { performedByName: editActorName } : {}),
          createdAt: input.timestamp,
        };
        gc.transactions = [refTx, ...(gc.transactions ?? [])];
      }
    }
    const totalOMR = subOMR(remainingAfterReward, preservedGiftCardDiscount);
    const cogsOMR = sumOMR(newLines.map((l) => l.fifoCostOMR));

    // 4) Apply new treasury / party / shift impact
    const newDeltaSign = oldInv.docType === 'sale' || oldInv.docType === 'purchase_return' ? 1 : -1;
    let newCashImpact = '0.000';
    if (input.paymentMethod === 'split' && input.paymentBreakdown) {
      const bd = input.paymentBreakdown;
      if (d(bd.cashOMR).lt(0) || d(bd.bankOMR).lt(0) || d(bd.creditOMR).lt(0)) {
        throw new Error('قيم الدفع المتعدد لا يمكن أن تكون سالبة');
      }
      const sumSplit = addOMR(addOMR(bd.cashOMR, bd.bankOMR), bd.creditOMR);
      if (sumSplit !== totalOMR) {
        throw new Error(`مجموع الدفع المتعدد (${sumSplit} \u20C4) لا يساوي إجمالي الفاتورة (${totalOMR} \u20C4)`);
      }
      if (d(bd.cashOMR).gt(0)) {
        newCashImpact = bd.cashOMR;
        const cashTr = next.treasuries.find((t) => t.branchId === input.branchId && t.treasuryType === 'cash');
        if (cashTr) {
          cashTr.balanceOMR =
            newDeltaSign > 0 ? addOMR(cashTr.balanceOMR, bd.cashOMR) : subOMR(cashTr.balanceOMR, bd.cashOMR);
          cashTr.updatedAt = input.timestamp;
        }
      }
      if (d(bd.bankOMR).gt(0)) {
        const bankTr = next.treasuries.find((t) => t.branchId === input.branchId && t.treasuryType === 'bank');
        if (bankTr) {
          bankTr.balanceOMR =
            newDeltaSign > 0 ? addOMR(bankTr.balanceOMR, bd.bankOMR) : subOMR(bankTr.balanceOMR, bd.bankOMR);
          bankTr.updatedAt = input.timestamp;
        }
      }
      if (d(bd.creditOMR).gt(0) && input.partyId) {
        const party = next.parties.find((p) => p.id === input.partyId);
        if (party) {
          const isIncrease = oldInv.docType === 'sale' || oldInv.docType === 'purchase';
          party.balanceOMR = isIncrease
            ? addOMR(party.balanceOMR, bd.creditOMR)
            : subOMR(party.balanceOMR, bd.creditOMR);
        }
      }
    } else if (input.paymentMethod === 'cash' || input.paymentMethod === 'bank') {
      if (input.paymentMethod === 'cash') newCashImpact = totalOMR;
      const targetTreasury =
        next.treasuries.find((t) => t.id === input.treasuryId) ??
        next.treasuries.find((t) => t.branchId === input.branchId && t.treasuryType === input.paymentMethod);
      if (targetTreasury) {
        targetTreasury.balanceOMR =
          newDeltaSign > 0
            ? addOMR(targetTreasury.balanceOMR, totalOMR)
            : subOMR(targetTreasury.balanceOMR, totalOMR);
        targetTreasury.updatedAt = input.timestamp;
      }
    } else if (input.paymentMethod === 'credit' && input.partyId) {
      const party = next.parties.find((p) => p.id === input.partyId);
      if (party) {
        const isIncrease = oldInv.docType === 'sale' || oldInv.docType === 'purchase';
        party.balanceOMR = isIncrease ? addOMR(party.balanceOMR, totalOMR) : subOMR(party.balanceOMR, totalOMR);
      }
    }

    let newShippingFeeOMR: string | undefined;
    let newShippingPaymentMethod: 'cash' | 'bank' | undefined;
    let newShippingTreasuryId: string | undefined;
    if (oldInv.docType === 'sale' && input.shippingFeeOMR && input.shippingFeeOMR.trim() !== '') {
      const parsedShip = d(input.shippingFeeOMR);
      if (parsedShip.lt(0)) {
        throw new Error('لا يمكن أن تكون رسوم الشحن سالبة');
      }
      if (parsedShip.gt(0)) {
        newShippingFeeOMR = toOMR(parsedShip);
        newShippingPaymentMethod = input.shippingPaymentMethod === 'bank' ? 'bank' : 'cash';
        const resolvedShipTr =
          next.treasuries.find((t) => t.id === input.shippingTreasuryId && t.branchId === input.branchId) ??
          next.treasuries.find((t) => t.branchId === input.branchId && t.treasuryType === newShippingPaymentMethod);
        newShippingTreasuryId = resolvedShipTr?.id;
        if (resolvedShipTr) {
          resolvedShipTr.balanceOMR = subOMR(resolvedShipTr.balanceOMR, newShippingFeeOMR);
          resolvedShipTr.updatedAt = input.timestamp;
        }
      }
    }

    if (oldInv.shiftId) {
      const shift = next.registerShifts.find((s) => s.id === oldInv.shiftId && s.status === 'open');
      if (shift) {
        if (oldInv.docType === 'sale') {
          shift.totalSalesOMR = addOMR(shift.totalSalesOMR, totalOMR);
          shift.salesCount += 1;
          if (d(newCashImpact).gt(0)) {
            shift.expectedCashOMR = addOMR(shift.expectedCashOMR, newCashImpact);
          }
          if (newShippingFeeOMR && d(newShippingFeeOMR).gt(0) && (newShippingPaymentMethod ?? 'cash') === 'cash') {
            shift.expectedCashOMR = subOMR(shift.expectedCashOMR, newShippingFeeOMR);
          }
        } else if (oldInv.docType === 'sale_return') {
          shift.totalReturnsOMR = addOMR(shift.totalReturnsOMR, totalOMR);
          if (d(newCashImpact).gt(0)) {
            shift.expectedCashOMR = subOMR(shift.expectedCashOMR, newCashImpact);
          }
        }
      }
    }

    // 5) Reverse active prior journal entry & post updated balanced journal entry
    const origJeIdx = next.journalEntries.findIndex(
      (j) => j.sourceDocId === oldInv.id && j.status !== 'reversed',
    );
    if (origJeIdx >= 0) {
      const revId = `je-rev-${input.idempotencyKey}`;
      const revNumber = `JE-REV-${String(next.journalEntries.length + 1001)}`;
      const { updatedOriginal, reversalEntry } = buildReversalJournalEntry({
        originalEntry: next.journalEntries[origJeIdx],
        reversalId: revId,
        reversalNumber: revNumber,
        reason: `تعديل الفاتورة ${oldInv.invoiceNumber}`,
        userId: input.userId,
        timestamp: input.timestamp,
      });
      reversalEntry.status = 'pending_sync';
      next.journalEntries[origJeIdx] = updatedOriginal;
      next.journalEntries.unshift(reversalEntry);
    }

    const updatedInvoice: Invoice = {
      ...oldInv,
      partyId: input.partyId,
      partyName: input.partyName,
      partyPhone: input.partyPhone?.trim() ? input.partyPhone.trim() : undefined,
      currencyCode: currency.code,
      exchangeRateToOMR,
      taxMode: input.taxMode,
      rewardDiscountOMR: d(preservedRewardDiscount).gt(0) ? preservedRewardDiscount : undefined,
      giftCardDiscountOMR: d(preservedGiftCardDiscount).gt(0) ? preservedGiftCardDiscount : undefined,
      subtotalOMR,
      vatAmountOMR,
      totalOMR,
      cogsOMR,
      paymentMethod: input.paymentMethod,
      paymentBreakdown: input.paymentBreakdown,
      treasuryId: input.treasuryId,
      shippingFeeOMR: newShippingFeeOMR,
      shippingPaymentMethod: newShippingPaymentMethod,
      shippingTreasuryId: newShippingTreasuryId,
      salesChannel: input.salesChannel ?? oldInv.salesChannel,
      supplierInvoiceRef: input.supplierInvoiceRef?.trim()
        ? input.supplierInvoiceRef.trim().slice(0, 60)
        : oldInv.supplierInvoiceRef,
      attachmentName: input.attachmentDataUrl ? input.attachmentName : oldInv.attachmentName,
      attachmentMimeType: input.attachmentDataUrl ? input.attachmentMimeType : oldInv.attachmentMimeType,
      attachmentSizeBytes: input.attachmentDataUrl ? input.attachmentSizeBytes : oldInv.attachmentSizeBytes,
      attachmentDataUrl: input.attachmentDataUrl ?? oldInv.attachmentDataUrl,
      notes: input.notes?.trim() ? input.notes.trim() : undefined,
      customTitle: input.customTitle?.trim() ? input.customTitle.trim() : undefined,
      status: conflictNote ? 'conflict_adjusted' : 'pending_sync',
      lines: newLines,
      updatedAt: input.timestamp,
      editCount: (oldInv.editCount ?? 0) + 1,
      lastEditKey: input.idempotencyKey,
    };

    const newEntryId = `je-ed-${input.idempotencyKey}`;
    const newEntryNumber = `JE-${String(next.journalEntries.length + 1001)}`;
    const newJournal = buildJournalForInvoice(updatedInvoice, next.accounts, newEntryId, newEntryNumber);
    newJournal.description = `${newJournal.description} (معدّلة)`;
    newJournal.status = 'pending_sync';

    next.inventoryLayers = workingLayers;
    next.branchOfflineQuotas = workingQuotas;
    next.invoices[invIdx] = updatedInvoice;
    next.journalEntries.unshift(newJournal);
  } else if (opType === 'delete_invoice') {
    if (!isCentralAdmin) {
      throw new Error('حذف الفواتير متاح لمدير النظام فقط');
    }
    const input = payload as DeleteInvoiceInput;
    const invIdx = next.invoices.findIndex((i) => i.id === input.invoiceId);
    if (invIdx < 0) {
      return { nextSnapshot: next };
    }
    const oldInv = next.invoices[invIdx];
    let workingLayers = [...next.inventoryLayers];
    const workingQuotas = [...next.branchOfflineQuotas];

    if (input.applyInventoryImpact) {
      if (oldInv.docType === 'sale' || oldInv.docType === 'purchase_return') {
        for (const oldLine of oldInv.lines) {
          if (oldLine.fifoAllocations.length > 0) {
            for (const alloc of oldLine.fifoAllocations) {
              const lIdx = workingLayers.findIndex((l) => l.id === alloc.layerId);
              if (lIdx >= 0) {
                workingLayers[lIdx] = {
                  ...workingLayers[lIdx],
                  remainingQty: toQty(d(workingLayers[lIdx].remainingQty).plus(d(alloc.qtyConsumed))),
                };
              } else {
                workingLayers.push(
                  createInventoryLayer({
                    id: `lyr-delrev-${alloc.layerId}-${input.idempotencyKey.slice(-6)}`,
                    branchId: oldInv.branchId,
                    productId: oldLine.productId,
                    color: oldLine.color,
                    size: oldLine.size,
                    batchNumber: alloc.batchNumber,
                    receivedAt: input.timestamp,
                    unitCostOMR: alloc.unitCostOMR,
                    quantity: alloc.qtyConsumed,
                    sourceType: 'return',
                    sourceDocId: oldInv.id,
                    createdAt: input.timestamp,
                  }),
                );
              }
            }
          }
          if (oldInv.syncOrigin === 'offline_queue') {
            const qIdx = workingQuotas.findIndex(
              (q) => q.branchId === oldInv.branchId && q.productId === oldLine.productId,
            );
            if (qIdx >= 0) {
              const remConsumed = d(workingQuotas[qIdx].consumedOfflineQty).minus(d(oldLine.quantity));
              workingQuotas[qIdx] = {
                ...workingQuotas[qIdx],
                consumedOfflineQty: toQty(remConsumed.gt(0) ? remConsumed : '0'),
                updatedAt: input.timestamp,
              };
            }
          }
        }
      } else {
        const createdByOld = workingLayers.filter(
          (l) => l.sourceDocId === oldInv.id || l.sourceDocId.startsWith(`${oldInv.id}-`),
        );
        const alreadyConsumed = createdByOld.some((l) => d(l.remainingQty).lt(d(l.initialQty)));
        if (alreadyConsumed) {
          throw new Error(
            'لا يمكن إزالة مخزون فاتورة شراء أو مرتجع بعد بيع جزء منه — ألغِ خيار تعديل المخزون أو راجع المبيعات المرتبطة أولاً',
          );
        }
        const removeIds = new Set(createdByOld.map((l) => l.id));
        workingLayers = workingLayers.filter((l) => !removeIds.has(l.id));
      }
      next.inventoryLayers = workingLayers;
      next.branchOfflineQuotas = workingQuotas;
    }

    if (input.applyFinancialImpact) {
      const oldDeltaSign = oldInv.docType === 'sale' || oldInv.docType === 'purchase_return' ? 1 : -1;
      let oldCashImpact = '0.000';
      if (oldInv.paymentMethod === 'split' && oldInv.paymentBreakdown) {
        const bd = oldInv.paymentBreakdown;
        if (d(bd.cashOMR).gt(0)) {
          oldCashImpact = bd.cashOMR;
          const cashTr = next.treasuries.find((t) => t.branchId === oldInv.branchId && t.treasuryType === 'cash');
          if (cashTr) {
            cashTr.balanceOMR =
              oldDeltaSign > 0 ? subOMR(cashTr.balanceOMR, bd.cashOMR) : addOMR(cashTr.balanceOMR, bd.cashOMR);
            cashTr.updatedAt = input.timestamp;
          }
        }
        if (d(bd.bankOMR).gt(0)) {
          const bankTr = next.treasuries.find((t) => t.branchId === oldInv.branchId && t.treasuryType === 'bank');
          if (bankTr) {
            bankTr.balanceOMR =
              oldDeltaSign > 0 ? subOMR(bankTr.balanceOMR, bd.bankOMR) : addOMR(bankTr.balanceOMR, bd.bankOMR);
            bankTr.updatedAt = input.timestamp;
          }
        }
        if (d(bd.creditOMR).gt(0) && oldInv.partyId) {
          const party = next.parties.find((p) => p.id === oldInv.partyId);
          if (party) {
            const wasIncrease = oldInv.docType === 'sale' || oldInv.docType === 'purchase';
            party.balanceOMR = wasIncrease
              ? subOMR(party.balanceOMR, bd.creditOMR)
              : addOMR(party.balanceOMR, bd.creditOMR);
          }
        }
      } else if (oldInv.paymentMethod === 'cash' || oldInv.paymentMethod === 'bank') {
        if (oldInv.paymentMethod === 'cash') oldCashImpact = oldInv.totalOMR;
        const oldTr =
          next.treasuries.find((t) => t.id === oldInv.treasuryId) ??
          next.treasuries.find((t) => t.branchId === oldInv.branchId && t.treasuryType === oldInv.paymentMethod);
        if (oldTr) {
          oldTr.balanceOMR =
            oldDeltaSign > 0 ? subOMR(oldTr.balanceOMR, oldInv.totalOMR) : addOMR(oldTr.balanceOMR, oldInv.totalOMR);
          oldTr.updatedAt = input.timestamp;
        }
      } else if (oldInv.paymentMethod === 'credit' && oldInv.partyId) {
        const party = next.parties.find((p) => p.id === oldInv.partyId);
        if (party) {
          const wasIncrease = oldInv.docType === 'sale' || oldInv.docType === 'purchase';
          party.balanceOMR = wasIncrease
            ? subOMR(party.balanceOMR, oldInv.totalOMR)
            : addOMR(party.balanceOMR, oldInv.totalOMR);
        }
      }

      if (oldInv.docType === 'sale' && oldInv.shippingFeeOMR && d(oldInv.shippingFeeOMR).gt(0)) {
        const oldShipMethod = oldInv.shippingPaymentMethod ?? 'cash';
        const oldShipTr =
          next.treasuries.find((t) => t.id === oldInv.shippingTreasuryId) ??
          next.treasuries.find((t) => t.branchId === oldInv.branchId && t.treasuryType === oldShipMethod);
        if (oldShipTr) {
          oldShipTr.balanceOMR = addOMR(oldShipTr.balanceOMR, oldInv.shippingFeeOMR);
          oldShipTr.updatedAt = input.timestamp;
        }
      }

      if (oldInv.shiftId) {
        const shift = next.registerShifts.find((s) => s.id === oldInv.shiftId && s.status === 'open');
        if (shift) {
          if (oldInv.docType === 'sale') {
            shift.totalSalesOMR = subOMR(shift.totalSalesOMR, oldInv.totalOMR);
            shift.salesCount = Math.max(0, shift.salesCount - 1);
            if (d(oldCashImpact).gt(0)) {
              shift.expectedCashOMR = subOMR(shift.expectedCashOMR, oldCashImpact);
            }
            if (oldInv.shippingFeeOMR && d(oldInv.shippingFeeOMR).gt(0) && (oldInv.shippingPaymentMethod ?? 'cash') === 'cash') {
              shift.expectedCashOMR = addOMR(shift.expectedCashOMR, oldInv.shippingFeeOMR);
            }
          } else if (oldInv.docType === 'sale_return') {
            shift.totalReturnsOMR = subOMR(shift.totalReturnsOMR, oldInv.totalOMR);
            if (d(oldCashImpact).gt(0)) {
              shift.expectedCashOMR = addOMR(shift.expectedCashOMR, oldCashImpact);
            }
          }
        }
      }

      const activeJournalIndices = next.journalEntries
        .map((j, idx) => (j.sourceDocId === oldInv.id && j.status !== 'reversed' ? idx : -1))
        .filter((idx) => idx >= 0);

      for (let k = 0; k < activeJournalIndices.length; k++) {
        const origIdx = activeJournalIndices[k];
        const revId =
          activeJournalIndices.length === 1
            ? `je-del-${input.idempotencyKey}`
            : `je-del-${input.idempotencyKey}-${k + 1}`;
        const revNumber = `JE-DEL-${String(next.journalEntries.length + 1001)}`;
        const reasonSuffix = input.reason?.trim() ? ` — ${input.reason.trim()}` : '';
        const { updatedOriginal, reversalEntry } = buildReversalJournalEntry({
          originalEntry: next.journalEntries[origIdx],
          reversalId: revId,
          reversalNumber: revNumber,
          reason: `حذف الفاتورة ${oldInv.invoiceNumber}${reasonSuffix}`.slice(0, 240),
          userId: input.userId,
          timestamp: input.timestamp,
        });
        reversalEntry.status = 'pending_sync';
        next.journalEntries[origIdx] = updatedOriginal;
        next.journalEntries.unshift(reversalEntry);
      }

      if (oldInv.appliedRewardId) {
        const usedRwd = next.customerRewards.find((r) => r.id === oldInv.appliedRewardId);
        if (usedRwd && usedRwd.status === 'redeemed' && usedRwd.redeemedInvoiceId === oldInv.id) {
          usedRwd.status = 'available';
          delete usedRwd.redeemedInvoiceId;
          delete usedRwd.redeemedInvoiceNumber;
          delete usedRwd.redeemedAt;
        }
      }
      if (oldInv.earnedRewardId) {
        const earnedRwd = next.customerRewards.find((r) => r.id === oldInv.earnedRewardId);
        if (earnedRwd && earnedRwd.status === 'available') {
          earnedRwd.status = 'cancelled';
        }
      }
      if (oldInv.appliedGiftCardId && oldInv.giftCardDiscountOMR && d(oldInv.giftCardDiscountOMR).gt(0)) {
        const gc = next.giftCards.find((c) => c.id === oldInv.appliedGiftCardId);
        if (gc) {
          const refundAmt = toOMR(oldInv.giftCardDiscountOMR);
          gc.balanceOMR = addOMR(gc.balanceOMR, refundAmt);
          gc.totalRedeemedOMR = d(gc.totalRedeemedOMR).gte(d(refundAmt))
            ? subOMR(gc.totalRedeemedOMR, refundAmt)
            : '0.000';
          if (gc.status === 'depleted' && d(gc.balanceOMR).gt(0)) {
            gc.status = 'active';
          }
          gc.updatedAt = input.timestamp;
          const delActorName =
            input.performedByName?.trim() ||
            next.users.find((u) => u.uid === input.userId)?.displayName ||
            undefined;
          const refTx: GiftCardTransaction = {
            id: `gctx-ref-${input.idempotencyKey}`,
            cardId: gc.id,
            branchId: oldInv.branchId || gc.branchId,
            type: 'refund',
            amountOMR: refundAmt,
            balanceAfterOMR: gc.balanceOMR,
            invoiceId: oldInv.id,
            invoiceNumber: oldInv.invoiceNumber,
            note: `استرداد رصيد بسبب حذف الفاتورة ${oldInv.invoiceNumber}`,
            performedBy: input.userId,
            ...(delActorName ? { performedByName: delActorName } : {}),
            createdAt: input.timestamp,
          };
          gc.transactions = [refTx, ...(gc.transactions ?? [])];
        }
      }
    }

    next.invoices.splice(invIdx, 1);
  } else if (opType === 'create_expense') {
    const input = payload as ExpenseInput;
    if (next.expenses.some((e) => e.idempotencyKey === input.idempotencyKey)) {
      return { nextSnapshot: next };
    }
    const treasury = next.treasuries.find((t) => t.id === input.treasuryId && t.branchId === input.branchId);
    if (!treasury) {
      throw new Error('الخزينة المختارة لا تنتمي لهذا الفرع');
    }
    let vatAmountOMR = '0.000';
    if (input.taxRuleId) {
      const rule = next.taxRules.find((r) => r.id === input.taxRuleId);
      if (rule) {
        const calc = calculateLineVAT('1.000', input.amountNetOMR, rule, 'exclusive');
        vatAmountOMR = calc.vatOMR;
      }
    }
    const amountNetOMR = toOMR(input.amountNetOMR);
    if (d(amountNetOMR).lte(0)) {
      throw new Error('مبلغ المصروف يجب أن يكون أكبر من صفر');
    }
    const totalOMR = addOMR(amountNetOMR, vatAmountOMR);
    const expId = `exp-${input.idempotencyKey}`;
    const entryId = `je-${expId}`;
    const entryNumber = `JE-${String(next.journalEntries.length + 1001)}`;

    const expense: Expense = {
      id: expId,
      idempotencyKey: input.idempotencyKey,
      branchId: input.branchId,
      treasuryId: input.treasuryId,
      expenseAccountId: input.expenseAccountId,
      taxRuleId: input.taxRuleId,
      amountNetOMR,
      vatAmountOMR,
      totalOMR,
      description: input.description,
      ...(input.attachmentName ? { attachmentName: input.attachmentName } : {}),
      ...(input.attachmentMimeType ? { attachmentMimeType: input.attachmentMimeType } : {}),
      ...(typeof input.attachmentSizeBytes === 'number'
        ? { attachmentSizeBytes: input.attachmentSizeBytes }
        : {}),
      ...(input.attachmentDataUrl ? { attachmentDataUrl: input.attachmentDataUrl } : {}),
      journalEntryId: entryId,
      status: 'pending_sync',
      createdBy: input.userId,
      createdAt: input.timestamp,
    };

    const journal = buildJournalForExpense({
      expense,
      treasuryAccountId: treasury.accountId,
      accounts: next.accounts,
      entryId,
      entryNumber,
    });
    journal.status = 'pending_sync';

    treasury.balanceOMR = subOMR(treasury.balanceOMR, totalOMR);
    treasury.updatedAt = input.timestamp;

    next.expenses.unshift(expense);
    next.journalEntries.unshift(journal);
  } else if (opType === 'create_transfer') {
    const input = payload as TransferInput;
    const transferId = `tr-${input.idempotencyKey}`;
    if (next.branchTransfers.some((t) => t.id === transferId)) {
      return { nextSnapshot: next };
    }
    const result = transferBetweenBranchesFIFO({
      allLayers: next.inventoryLayers,
      fromBranchId: input.fromBranchId,
      toBranchId: input.toBranchId,
      productId: input.productId,
      color: input.color,
      size: input.size,
      quantity: input.quantity,
      transferId,
      timestamp: input.timestamp,
    });
    const transfer: BranchTransfer = {
      id: transferId,
      transferNumber: `TR-${String(next.branchTransfers.length + 1001)}`,
      fromBranchId: input.fromBranchId,
      toBranchId: input.toBranchId,
      productId: input.productId,
      ...(input.color ? { color: input.color } : {}),
      ...(input.size ? { size: input.size } : {}),
      quantity: toQty(input.quantity),
      totalCostOMR: result.totalCostOMR,
      allocations: result.allocations,
      status: 'completed',
      createdBy: input.userId,
      createdAt: input.timestamp,
    };
    next.inventoryLayers = result.updatedLayers;
    next.branchTransfers.unshift(transfer);
  } else if (opType === 'reverse_journal') {
    const input = payload as ReversalInput;
    const origIdx = next.journalEntries.findIndex((j) => j.id === input.entryId);
    if (origIdx < 0) throw new Error('القيد المحاسبي غير موجود');
    if (next.journalEntries.some((j) => j.reversedEntryId === input.entryId)) {
      return { nextSnapshot: next };
    }
    const revId = `je-rev-${input.idempotencyKey}`;
    const revNumber = `JE-REV-${String(next.journalEntries.length + 1001)}`;
    const { updatedOriginal, reversalEntry } = buildReversalJournalEntry({
      originalEntry: next.journalEntries[origIdx],
      reversalId: revId,
      reversalNumber: revNumber,
      reason: input.reason,
      userId: input.userId,
      timestamp: input.timestamp,
    });
    reversalEntry.status = 'pending_sync';
    next.journalEntries[origIdx] = updatedOriginal;
    next.journalEntries.unshift(reversalEntry);
  } else if (opType === 'create_stocktake') {
    const input = payload as StocktakeInput;
    const stId = `st-${input.idempotencyKey}`;
    if (next.stocktakes.some((s) => s.id === stId)) {
      return { nextSnapshot: next };
    }
    const product = next.products.find((p) => p.id === input.productId);
    if (!product) throw new Error('الصنف غير موجود');
    const stock = getBranchProductStock(next.inventoryLayers, input.branchId, input.productId, input.color, input.size);
    const bookQty = stock.totalQty;
    const countedQty = toQty(input.countedQty);
    if (d(countedQty).lt(0)) throw new Error('الكمية الفعلية لا يمكن أن تكون سالبة');
    const diffQty = d(countedQty).minus(d(bookQty));
    const varianceQty = toQty(diffQty);
    let varianceCostOMR = '0.000';
    let journalEntryId: string | undefined;

    if (!diffQty.isZero()) {
      const isGain = diffQty.gt(0);
      const absQty = toQty(diffQty.abs());
      if (isGain) {
        const latestBranchLayer = next.inventoryLayers
          .filter(
            (l) =>
              l.branchId === input.branchId &&
              l.productId === input.productId &&
              (!input.color || l.color === input.color) &&
              (!input.size || l.size === input.size),
          )
          .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt))[0];
        const refUnitCost = latestBranchLayer?.unitCostOMR ?? toOMR(d(product.sellPriceOMR).times('0.60'));
        varianceCostOMR = mulOMR(absQty, refUnitCost);
        next.inventoryLayers.push(
          createInventoryLayer({
            id: `lyr-${stId}`,
            branchId: input.branchId,
            productId: input.productId,
            color: input.color,
            size: input.size,
            batchNumber: `ST-GAIN-${stId.slice(-4)}`,
            receivedAt: input.timestamp,
            unitCostOMR: refUnitCost,
            quantity: absQty,
            sourceType: 'stocktake_gain',
            sourceDocId: stId,
            createdAt: input.timestamp,
          }),
        );
      } else {
        const consumed = consumeFIFO(next.inventoryLayers, input.branchId, input.productId, absQty, {
          color: input.color,
          size: input.size,
        });
        next.inventoryLayers = consumed.updatedLayers;
        varianceCostOMR = consumed.totalCostOMR;
      }

      if (d(varianceCostOMR).gt(0)) {
        const entryId = `je-${stId}`;
        journalEntryId = entryId;
        const je = buildJournalForStocktake({
          branchId: input.branchId,
          docId: stId,
          productName: product.name,
          isGain,
          varianceCostOMR,
          accounts: next.accounts,
          entryId,
          entryNumber: `JE-${String(next.journalEntries.length + 1001)}`,
          userId: input.userId,
          timestamp: input.timestamp,
        });
        je.status = 'pending_sync';
        next.journalEntries.unshift(je);
      }
    }

    const record: StocktakeRecord = {
      id: stId,
      idempotencyKey: input.idempotencyKey,
      branchId: input.branchId,
      productId: input.productId,
      productName: product.name,
      ...(input.color ? { color: input.color } : {}),
      ...(input.size ? { size: input.size } : {}),
      bookQty,
      countedQty,
      varianceQty,
      varianceCostOMR,
      journalEntryId,
      notes: input.notes,
      createdBy: input.userId,
      createdAt: input.timestamp,
    };
    next.stocktakes.unshift(record);
  } else if (opType === 'deliver_stock_receipt') {
    const input = payload as StockReceiptInput;
    const existingList = next.stockReceipts ?? [];
    if (
      existingList.some(
        (v) =>
          (v.id === input.voucherId || v.idempotencyKey === input.idempotencyKey) &&
          v.status === 'delivered',
      )
    ) {
      return { nextSnapshot: next };
    }
    if (!input.items || input.items.length === 0) {
      throw new Error('لا يمكن تسليم سند إضافة مخزون فارغ — أضف صنفاً واحداً على الأقل');
    }

    const voucherLines: StockReceiptLine[] = [];
    for (let idx = 0; idx < input.items.length; idx++) {
      const item = input.items[idx];
      const product = next.products.find((p) => p.id === item.productId);
      if (!product) {
        throw new Error(`المنتج غير موجود: ${item.productId}`);
      }
      const qtyStr = toQty(item.quantity);
      if (d(qtyStr).lte(0)) {
        throw new Error(`الكمية المعدودة للمنتج "${product.name}" يجب أن تكون أكبر من صفر`);
      }
      const unitCostOMR = toOMR(item.unitCostOMR || '0');
      if (d(unitCostOMR).lt(0)) {
        throw new Error(`تكلفة الوحدة للمنتج "${product.name}" لا يمكن أن تكون سالبة`);
      }
      const lineCostOMR = mulOMR(qtyStr, unitCostOMR);
      const lineId = item.id || `rln-${input.voucherId}-${idx + 1}`;

      voucherLines.push({
        id: lineId,
        productId: product.id,
        productName: product.name,
        sku: product.sku,
        ...(item.scannedBarcode ? { scannedBarcode: item.scannedBarcode } : {}),
        ...(item.color ? { color: item.color } : {}),
        ...(item.size ? { size: item.size } : {}),
        quantity: qtyStr,
        unitCostOMR,
        lineCostOMR,
      });

      next.inventoryLayers.push(
        createInventoryLayer({
          id: `lyr-${input.voucherId}-${idx + 1}`,
          branchId: input.branchId,
          productId: product.id,
          color: item.color,
          size: item.size,
          batchNumber: `${input.voucherNumber}-${idx + 1}`,
          receivedAt: input.timestamp,
          unitCostOMR,
          quantity: qtyStr,
          sourceType: 'stock_receipt',
          sourceDocId: input.voucherId,
          createdAt: input.timestamp,
        }),
      );
    }

    const totalQty = toQty(voucherLines.reduce((acc, l) => acc.plus(d(l.quantity)), d(0)));
    const totalCostOMR = sumOMR(voucherLines.map((l) => l.lineCostOMR));

    let journalEntryId: string | undefined;
    if (d(totalCostOMR).gt(0)) {
      const entryId = `je-rcv-${input.idempotencyKey}`;
      journalEntryId = entryId;
      const je = buildJournalForStockReceipt({
        branchId: input.branchId,
        voucherId: input.voucherId,
        voucherNumber: input.voucherNumber,
        totalQty,
        totalCostOMR,
        accounts: next.accounts,
        entryId,
        entryNumber: `JE-${String(next.journalEntries.length + 1001)}`,
        userId: input.userId,
        timestamp: input.timestamp,
      });
      je.status = 'pending_sync';
      next.journalEntries.unshift(je);
    }

    const existingDraft = existingList.find((v) => v.id === input.voucherId);
    const deliveredVoucher: StockReceiptVoucher = {
      id: input.voucherId,
      idempotencyKey: input.idempotencyKey,
      voucherNumber: existingDraft?.voucherNumber ?? input.voucherNumber,
      branchId: input.branchId,
      status: 'delivered',
      ...(input.supplierName?.trim() ? { supplierName: input.supplierName.trim() } : {}),
      ...(input.notes?.trim() ? { notes: input.notes.trim() } : {}),
      lines: voucherLines,
      totalQty,
      totalCostOMR,
      ...(journalEntryId ? { journalEntryId } : {}),
      createdBy: existingDraft?.createdBy ?? input.userId,
      createdAt: existingDraft?.createdAt ?? input.timestamp,
      updatedAt: input.timestamp,
      deliveredAt: input.timestamp,
    };

    const withoutOld = existingList.filter((v) => v.id !== input.voucherId);
    next.stockReceipts = [deliveredVoucher, ...withoutOld];
  } else if (opType === 'party_settlement') {
    const input = payload as PartySettlementInput;
    const setId = `set-${input.idempotencyKey}`;
    const entryId = `je-${setId}`;
    if (next.journalEntries.some((j) => j.id === entryId)) {
      return { nextSnapshot: next };
    }
    const party = next.parties.find((p) => p.id === input.partyId && p.branchId === input.branchId);
    if (!party) throw new Error('العميل أو المورد لا ينتمي لهذا الفرع');
    const treasury = next.treasuries.find((t) => t.id === input.treasuryId && t.branchId === input.branchId);
    if (!treasury) throw new Error('الخزينة لا تنتمي لهذا الفرع');
    const amountOMR = toOMR(input.amountOMR);
    if (d(amountOMR).lte(0)) throw new Error('مبلغ السداد يجب أن يكون أكبر من صفر');

    party.balanceOMR = subOMR(party.balanceOMR, amountOMR);
    treasury.balanceOMR =
      party.partyType === 'customer'
        ? addOMR(treasury.balanceOMR, amountOMR)
        : subOMR(treasury.balanceOMR, amountOMR);
    treasury.updatedAt = input.timestamp;

    const je = buildJournalForPartySettlement({
      branchId: input.branchId,
      docId: setId,
      partyType: party.partyType,
      partyName: party.name,
      treasuryAccountId: treasury.accountId,
      amountOMR,
      accounts: next.accounts,
      entryId,
      entryNumber: `JE-${String(next.journalEntries.length + 1001)}`,
      userId: input.userId,
      timestamp: input.timestamp,
    });
    je.status = 'pending_sync';
    next.journalEntries.unshift(je);
  } else if (opType === 'post_depreciation') {
    const input = payload as DepreciationInput;
    const depId = `dep-${input.idempotencyKey}`;
    const entryId = `je-${depId}`;
    if (next.journalEntries.some((j) => j.id === entryId)) {
      return { nextSnapshot: next };
    }
    const asset = next.fixedAssets.find((a) => a.id === input.assetId && a.branchId === input.branchId);
    if (!asset) throw new Error('الأصل الثابت غير موجود في هذا الفرع');
    const depreciableBase = d(asset.costOMR).minus(d(asset.salvageValueOMR));
    const remainingDep = depreciableBase.minus(d(asset.accumulatedDepOMR));
    if (remainingDep.lte(0)) {
      throw new Error('تم إهلاك هذا الأصل بالكامل مسبقاً');
    }
    const monthly = depreciableBase.dividedBy(asset.usefulLifeMonths);
    const amountOMR = toOMR(monthly.gt(remainingDep) ? remainingDep : monthly);
    asset.accumulatedDepOMR = addOMR(asset.accumulatedDepOMR, amountOMR);
    if (d(asset.accumulatedDepOMR).gte(depreciableBase)) {
      asset.status = 'fully_depreciated';
    }

    const je = buildJournalForDepreciation({
      branchId: input.branchId,
      assetId: asset.id,
      assetName: asset.name,
      amountOMR,
      accounts: next.accounts,
      entryId,
      entryNumber: `JE-${String(next.journalEntries.length + 1001)}`,
      userId: input.userId,
      timestamp: input.timestamp,
    });
    je.status = 'pending_sync';
    next.journalEntries.unshift(je);
  } else if (opType === 'close_shift') {
    const input = payload as CloseShiftInput;
    const shift = next.registerShifts.find((s) => s.id === input.shiftId && s.branchId === input.branchId);
    if (!shift) throw new Error('الوردية غير موجودة');
    if (shift.status === 'closed') return { nextSnapshot: next };

    const countedCashOMR = toOMR(input.countedCashOMR);
    const varianceDec = d(countedCashOMR).minus(d(shift.expectedCashOMR));
    const varianceOMR = toOMR(varianceDec);

    shift.countedCashOMR = countedCashOMR;
    shift.varianceOMR = varianceOMR;
    shift.closedAt = input.timestamp;
    shift.status = 'closed';

    if (!varianceDec.isZero()) {
      const cashTr = next.treasuries.find((t) => t.branchId === input.branchId && t.treasuryType === 'cash');
      if (cashTr) {
        cashTr.balanceOMR = toOMR(d(cashTr.balanceOMR).plus(varianceDec));
        cashTr.updatedAt = input.timestamp;
      }
      const entryId = `je-sh-${input.idempotencyKey}`;
      const je = buildJournalForShiftVariance({
        branchId: input.branchId,
        shiftId: shift.id,
        registerName: shift.registerName,
        isSurplus: varianceDec.gt(0),
        varianceAbsOMR: toOMR(varianceDec.abs()),
        accounts: next.accounts,
        entryId,
        entryNumber: `JE-${String(next.journalEntries.length + 1001)}`,
        userId: input.userId,
        timestamp: input.timestamp,
      });
      je.status = 'pending_sync';
      next.journalEntries.unshift(je);
    }
  }

  return { nextSnapshot: next, conflictNote };
}

export interface FlushSyncQueueOptions {
  /** Automatically mark confirmed conflict items as resolved without pausing the queue (keeps full audit note). */
  autoResolveConflicts?: boolean;
  /** Return true for single-item non-recoverable validation errors so valid items behind it continue syncing. */
  continueOnBlockedError?: (errorMessage?: string) => boolean;
}

export interface FlushSyncQueueResult {
  snapshot: ERPStateSnapshot;
  queue: SyncQueueItem[];
  syncedCount: number;
  conflictCount: number;
  resolvedConflictCount: number;
  resolvedConflictInvoiceIds: string[];
  failedCount: number;
  lastErrorMessage?: string;
}

export const AUTO_CONFLICT_RESOLUTION_NOTE =
  'معالجة تلقائية: تم اعتماد العملية وتثبيت حركة المخزون دون إيقاف الطابور';

export class SyncEngine {
  private storage: OfflineStorageAdapter;
  private remoteProvider: RemoteCommitProvider | null;
  private isSyncing = false;
  private needsReflush = false;
  private pendingReflushSnapshot: ERPStateSnapshot | null = null;
  private pendingReflushOptions: FlushSyncQueueOptions | null = null;
  private activeFlushPromise: Promise<FlushSyncQueueResult> | null = null;

  constructor(storage: OfflineStorageAdapter, remoteProvider: RemoteCommitProvider | null = null) {
    this.storage = storage;
    this.remoteProvider = remoteProvider;
  }

  setRemoteProvider(provider: RemoteCommitProvider | null) {
    this.remoteProvider = provider;
  }

  hasRemoteProvider(): boolean {
    return this.remoteProvider !== null;
  }

  async enqueueAndApplyLocal(
    snapshot: ERPStateSnapshot,
    params: {
      idempotencyKey: string;
      branchId: string;
      userId: string;
      opType: SyncQueueItem['opType'];
      payload: unknown;
      isOfflineMode: boolean;
      allowOutOfStockSale?: boolean;
      isCentralAdmin?: boolean;
    },
  ): Promise<{ snapshot: ERPStateSnapshot; queueItem: SyncQueueItem }> {
    let enrichedPayload = params.payload;
    if (params.opType === 'delete_invoice') {
      const delInput = params.payload as DeleteInvoiceInput;
      const targetInv = snapshot.invoices.find((i) => i.id === delInput.invoiceId);
      if (targetInv) {
        const affectedProductIds = Array.from(new Set(targetInv.lines.map((l) => l.productId)));
        const isLayerCreator = targetInv.docType === 'purchase' || targetInv.docType === 'sale_return';
        const removedLayerIds =
          delInput.applyInventoryImpact && isLayerCreator
            ? snapshot.inventoryLayers
                .filter((l) => l.sourceDocId === targetInv.id || l.sourceDocId.startsWith(`${targetInv.id}-`))
                .map((l) => l.id)
            : [];
        const restoredLayerIds =
          delInput.applyInventoryImpact && !isLayerCreator
            ? targetInv.lines.flatMap((l) => l.fifoAllocations.map((a) => a.layerId))
            : [];
        const reversedJournalEntryIds = delInput.applyFinancialImpact
          ? snapshot.journalEntries
              .filter((j) => j.sourceDocId === targetInv.id && j.status !== 'reversed')
              .map((j) => j.id)
          : [];
        enrichedPayload = {
          ...delInput,
          docType: targetInv.docType,
          partyId: targetInv.partyId,
          appliedRewardId: targetInv.appliedRewardId,
          earnedRewardId: targetInv.earnedRewardId,
          appliedGiftCardId: targetInv.appliedGiftCardId,
          giftCardDiscountOMR: targetInv.giftCardDiscountOMR,
          affectedProductIds,
          removedLayerIds,
          restoredLayerIds,
          reversedJournalEntryIds,
        } satisfies DeleteInvoiceInput;
      }
    } else if (params.opType === 'edit_invoice') {
      const editInput = params.payload as EditInvoiceInput;
      const targetInv = snapshot.invoices.find((i) => i.id === editInput.invoiceId);
      if (targetInv) {
        const previousProductIds = Array.from(
          new Set([
            ...targetInv.lines.map((l) => l.productId),
            ...(editInput.previousProductIds ?? []),
          ]),
        );
        enrichedPayload = {
          ...editInput,
          previousProductIds,
        } satisfies EditInvoiceInput;
      }
    }

    const { nextSnapshot, conflictNote } = applyOperationLocally(
      snapshot,
      params.opType,
      enrichedPayload,
      params.isOfflineMode,
      {
        allowOutOfStockSale: params.allowOutOfStockSale,
        isCentralAdmin: params.isCentralAdmin,
      },
    );

    const nextSeq = (nextSnapshot.sequenceCounter || 0) + 1;
    nextSnapshot.sequenceCounter = nextSeq;

    const queueItem: SyncQueueItem = {
      id: params.idempotencyKey,
      idempotencyKey: params.idempotencyKey,
      sequenceNumber: nextSeq,
      branchId: params.branchId,
      userId: params.userId,
      opType: params.opType,
      payload: enrichedPayload,
      // Always start as 'pending' so conflict-adjusted operations still flush to Firestore
      status: 'pending',
      retryCount: 0,
      conflictResolutionNote: truncateConflictNote(conflictNote),
      createdAt: new Date().toISOString(),
    };

    await this.storage.enqueueOperation(queueItem);
    await this.storage.saveSnapshot(nextSnapshot);

    return { snapshot: nextSnapshot, queueItem };
  }

  async flushSyncQueue(
    currentSnapshot: ERPStateSnapshot,
    isOnline: boolean,
    options?: FlushSyncQueueOptions,
  ): Promise<FlushSyncQueueResult> {
    if (!isOnline || !this.remoteProvider) {
      const queue = await this.storage.getQueueItems();
      return {
        snapshot: currentSnapshot,
        queue,
        syncedCount: 0,
        conflictCount: 0,
        resolvedConflictCount: 0,
        resolvedConflictInvoiceIds: [],
        failedCount: 0,
      };
    }

    // Coalesce back-to-back flushes instead of dropping newly enqueued items
    if (this.isSyncing && this.activeFlushPromise) {
      this.needsReflush = true;
      this.pendingReflushSnapshot = currentSnapshot;
      if (options) {
        this.pendingReflushOptions = {
          autoResolveConflicts:
            this.pendingReflushOptions?.autoResolveConflicts || options.autoResolveConflicts,
          continueOnBlockedError:
            options.continueOnBlockedError ?? this.pendingReflushOptions?.continueOnBlockedError,
        };
      }
      return this.activeFlushPromise;
    }

    this.isSyncing = true;
    const runPromise = (async (): Promise<FlushSyncQueueResult> => {
      let syncedCount = 0;
      let conflictCount = 0;
      let resolvedConflictCount = 0;
      const resolvedConflictInvoiceIds: string[] = [];
      let failedCount = 0;
      let lastErrorMessage: string | undefined;
      let workingSnapshot = structuredClone(currentSnapshot);
      const confirmedInRun: { key: string; conflictNote?: string; forceConfirmed?: boolean }[] = [];
      let activeOptions: FlushSyncQueueOptions = options ?? {};

      try {
        do {
          this.needsReflush = false;
          if (this.pendingReflushOptions) {
            activeOptions = {
              autoResolveConflicts:
                activeOptions.autoResolveConflicts || this.pendingReflushOptions.autoResolveConflicts,
              continueOnBlockedError:
                this.pendingReflushOptions.continueOnBlockedError ?? activeOptions.continueOnBlockedError,
            };
            this.pendingReflushOptions = null;
          }
          if (this.pendingReflushSnapshot) {
            workingSnapshot = structuredClone(this.pendingReflushSnapshot);
            this.pendingReflushSnapshot = null;
            for (const c of confirmedInRun) {
              workingSnapshot = markLocalDocsConfirmed(
                workingSnapshot,
                c.key,
                c.conflictNote,
                true,
                c.forceConfirmed,
              );
            }
          }

          const queue = await this.storage.getQueueItems();
          // Include legacy stranded conflict items that were never confirmed remotely
          const pendingItems = queue
            .filter(
              (q) =>
                q.status === 'pending' ||
                q.status === 'syncing' ||
                (q.status === 'conflict' && !q.confirmedAt),
            )
            .sort((a, b) => a.sequenceNumber - b.sequenceNumber);

          if (pendingItems.length === 0) {
            break;
          }

          let passFailed = false;
          let skippedBlockedItem = false;
          for (const item of pendingItems) {
            if (!this.remoteProvider) {
              passFailed = true;
              break;
            }
            const syncingItem: SyncQueueItem = { ...item, status: 'syncing' };
            await this.storage.updateQueueItem(syncingItem);

            try {
              const res = await this.remoteProvider.commitSyncItem(syncingItem, workingSnapshot);
              const now = new Date().toISOString();
              const effectiveConflictNote = truncateConflictNote(
                res.conflictNote ?? syncingItem.conflictResolutionNote,
              );
              const shouldAutoResolve =
                Boolean(effectiveConflictNote) && Boolean(activeOptions.autoResolveConflicts);

              // Mark associated local docs as confirmed/posted only AFTER remote confirmation
              workingSnapshot = markLocalDocsConfirmed(
                workingSnapshot,
                item.idempotencyKey,
                effectiveConflictNote,
                true,
                shouldAutoResolve,
              );
              confirmedInRun.push({
                key: item.idempotencyKey,
                conflictNote: effectiveConflictNote,
                forceConfirmed: shouldAutoResolve,
              });

              if (shouldAutoResolve) {
                const autoNote = appendConflictNote(
                  effectiveConflictNote,
                  `معالج: ${AUTO_CONFLICT_RESOLUTION_NOTE}`,
                );
                syncedCount++;
                resolvedConflictCount++;
                const inv = workingSnapshot.invoices.find(
                  (i) =>
                    i.idempotencyKey === item.idempotencyKey ||
                    i.lastEditKey === item.idempotencyKey,
                );
                if (inv && !resolvedConflictInvoiceIds.includes(inv.id)) {
                  resolvedConflictInvoiceIds.push(inv.id);
                }
                await this.storage.updateQueueItem({
                  ...syncingItem,
                  status: 'confirmed',
                  errorMessage: undefined,
                  conflictResolutionNote: autoNote,
                  confirmedAt: now,
                  resolvedAt: now,
                });
              } else {
                const finalStatus: SyncQueueItem['status'] = effectiveConflictNote ? 'conflict' : 'confirmed';
                if (finalStatus === 'conflict') conflictCount++;
                else syncedCount++;

                await this.storage.updateQueueItem({
                  ...syncingItem,
                  status: finalStatus,
                  errorMessage: undefined,
                  conflictResolutionNote: effectiveConflictNote,
                  confirmedAt: now,
                });
              }
            } catch (err) {
              const msg = err instanceof Error ? err.message : 'Sync failed';
              failedCount++;
              lastErrorMessage = msg;
              await this.storage.updateQueueItem({
                ...syncingItem,
                status: 'pending',
                retryCount: syncingItem.retryCount + 1,
                errorMessage: msg,
              });

              // Allow skipping only single-item non-recoverable validation errors so valid items keep syncing
              if (activeOptions.continueOnBlockedError?.(msg)) {
                skippedBlockedItem = true;
                continue;
              }
              // Preserve strict FIFO ordering on network/order/quota/auth failures
              passFailed = true;
              break;
            }
          }

          if (passFailed || (skippedBlockedItem && !this.needsReflush)) {
            // Do not spin in a tight loop on failed items; caller backoff will retry continuously
            this.needsReflush = false;
            this.pendingReflushSnapshot = null;
            this.pendingReflushOptions = null;
            break;
          }
        } while (this.needsReflush);

        if (syncedCount > 0 || conflictCount > 0) {
          workingSnapshot.lastSyncedAt = new Date().toISOString();
          await this.storage.saveSnapshot(workingSnapshot);
          await this.storage.pruneConfirmedQueueItems(FIRESTORE_LIMITS.keepConfirmedQueueItems);
        }
        const updatedQueue = await this.storage.getQueueItems();
        return {
          snapshot: syncedCount > 0 || conflictCount > 0 ? workingSnapshot : currentSnapshot,
          queue: updatedQueue,
          syncedCount,
          conflictCount,
          resolvedConflictCount,
          resolvedConflictInvoiceIds,
          failedCount,
          lastErrorMessage,
        };
      } finally {
        this.isSyncing = false;
        this.activeFlushPromise = null;
        this.needsReflush = false;
        this.pendingReflushSnapshot = null;
        this.pendingReflushOptions = null;
      }
    })();

    this.activeFlushPromise = runPromise;
    return runPromise;
  }

  async resolveConflictItem(
    currentSnapshot: ERPStateSnapshot,
    queueItemId: string,
    resolutionNote: string,
    isOnline: boolean,
  ): Promise<{
    snapshot: ERPStateSnapshot;
    queue: SyncQueueItem[];
    resolvedInvoiceId?: string;
    resolved: boolean;
    errorMessage?: string;
  }> {
    let workingSnapshot = structuredClone(currentSnapshot);
    let queue = await this.storage.getQueueItems();
    const target = queue.find((q) => q.id === queueItemId);
    if (!target || target.status !== 'conflict') {
      return { snapshot: workingSnapshot, queue, resolved: false };
    }

    // Ensure unconfirmed conflict items are flushed to Firestore first when online
    if (!target.confirmedAt && isOnline && this.remoteProvider) {
      const flushRes = await this.flushSyncQueue(workingSnapshot, true);
      workingSnapshot = flushRes.snapshot;
      queue = flushRes.queue;
      const refreshed = queue.find((q) => q.id === queueItemId);
      if (!refreshed || (!refreshed.confirmedAt && flushRes.failedCount > 0)) {
        return {
          snapshot: workingSnapshot,
          queue,
          resolved: false,
          errorMessage: flushRes.lastErrorMessage ?? 'تعذر تأكيد العملية على الخادم قبل معالجة التعارض',
        };
      }
    }

    const now = new Date().toISOString();
    const latestQueue = await this.storage.getQueueItems();
    const currentItem = latestQueue.find((q) => q.id === queueItemId);
    if (!currentItem) {
      return { snapshot: workingSnapshot, queue: latestQueue, resolved: false };
    }

    const cleanResolution = resolutionNote.trim() || 'تمت مراجعة التعارض واعتماد الفاتورة';
    const noteText = appendConflictNote(
      currentItem.conflictResolutionNote,
      `معالج: ${cleanResolution}`,
    );

    await this.storage.updateQueueItem({
      ...currentItem,
      status: 'confirmed',
      errorMessage: undefined,
      conflictResolutionNote: noteText,
      confirmedAt: currentItem.confirmedAt,
      resolvedAt: now,
    });

    let resolvedInvoiceId: string | undefined;
    const inv = workingSnapshot.invoices.find(
      (i) => i.idempotencyKey === currentItem.idempotencyKey || i.lastEditKey === currentItem.idempotencyKey,
    );
    if (inv) {
      resolvedInvoiceId = inv.id;
      inv.status = 'confirmed';
      for (const je of workingSnapshot.journalEntries) {
        if (
          (je.sourceDocId === inv.id ||
            je.id === `je-rev-${currentItem.idempotencyKey}` ||
            je.id === `je-ed-${currentItem.idempotencyKey}`) &&
          je.status === 'pending_sync'
        ) {
          je.status = 'posted';
        }
      }
    }

    await this.storage.saveSnapshot(workingSnapshot);
    const updatedQueue = await this.storage.getQueueItems();
    return {
      snapshot: workingSnapshot,
      queue: updatedQueue,
      resolvedInvoiceId,
      resolved: true,
    };
  }

  async retryQueueItem(
    currentSnapshot: ERPStateSnapshot,
    queueItemId: string,
    isOnline: boolean,
    options?: FlushSyncQueueOptions,
  ): Promise<FlushSyncQueueResult> {
    const queue = await this.storage.getQueueItems();
    const target = queue.find((q) => q.id === queueItemId);
    if (target && (target.status === 'pending' || (target.status === 'conflict' && !target.confirmedAt))) {
      await this.storage.updateQueueItem({
        ...target,
        status: 'pending',
        retryCount: 0,
        errorMessage: undefined,
      });
    }
    return this.flushSyncQueue(currentSnapshot, isOnline, options);
  }
}

function markLocalDocsConfirmed(
  snapshot: ERPStateSnapshot,
  idempotencyKey: string,
  conflictNote?: string,
  mutateInPlace = false,
  forceConfirmed = false,
): ERPStateSnapshot {
  const next = mutateInPlace ? snapshot : structuredClone(snapshot);
  const inv = next.invoices.find((i) => i.idempotencyKey === idempotencyKey || i.lastEditKey === idempotencyKey);
  if (inv) {
    inv.status = !forceConfirmed && conflictNote ? 'conflict_adjusted' : 'confirmed';
    for (const je of next.journalEntries) {
      if (
        (je.sourceDocId === inv.id ||
          je.id === `je-rev-${idempotencyKey}` ||
          je.id === `je-ed-${idempotencyKey}`) &&
        je.status === 'pending_sync'
      ) {
        je.status = 'posted';
      }
    }
  }
  const exp = next.expenses.find((e) => e.idempotencyKey === idempotencyKey);
  if (exp) {
    exp.status = 'confirmed';
    const je = next.journalEntries.find((j) => j.sourceDocId === exp.id);
    if (je && je.status === 'pending_sync') {
      je.status = 'posted';
    }
  }
  for (const je of next.journalEntries) {
    if (
      (je.id === `je-rev-${idempotencyKey}` ||
        je.id === `je-del-${idempotencyKey}` ||
        je.id.startsWith(`je-del-${idempotencyKey}-`) ||
        je.id === `je-st-${idempotencyKey}` ||
        je.id === `je-rcv-${idempotencyKey}` ||
        je.id === `je-set-${idempotencyKey}` ||
        je.id === `je-dep-${idempotencyKey}` ||
        je.id === `je-sh-${idempotencyKey}`) &&
      je.status === 'pending_sync'
    ) {
      je.status = 'posted';
    }
  }
  return next;
}

/**
 * Safely reconciles remote-confirmed queue item statuses into the latest live snapshot
 * without overwriting newer local operations added while a background flush was in flight.
 */
export function reconcileConfirmedQueueStatuses(
  latestSnapshot: ERPStateSnapshot,
  queue: SyncQueueItem[],
  lastSyncedAt?: string,
): { snapshot: ERPStateSnapshot; changed: boolean } {
  const confirmedByKey = new Map<string, SyncQueueItem>();
  for (const q of queue) {
    if ((q.status === 'confirmed' || (q.status === 'conflict' && q.confirmedAt)) && q.idempotencyKey) {
      confirmedByKey.set(q.idempotencyKey, q);
    }
  }
  if (confirmedByKey.size === 0) {
    return { snapshot: latestSnapshot, changed: false };
  }

  let changed = false;
  for (const inv of latestSnapshot.invoices) {
    const matched = confirmedByKey.get(inv.idempotencyKey) ?? (inv.lastEditKey ? confirmedByKey.get(inv.lastEditKey) : undefined);
    if (
      matched &&
      (inv.status === 'pending_sync' || (inv.status === 'conflict_adjusted' && Boolean(matched.resolvedAt)))
    ) {
      changed = true;
      break;
    }
  }
  if (!changed) {
    for (const exp of latestSnapshot.expenses) {
      if (exp.status === 'pending_sync' && confirmedByKey.has(exp.idempotencyKey)) {
        changed = true;
        break;
      }
    }
  }
  if (!changed) {
    for (const je of latestSnapshot.journalEntries) {
      if (je.status !== 'pending_sync') continue;
      for (const key of confirmedByKey.keys()) {
        if (
          je.id === `je-inv-${key}` ||
          je.id === `je-rev-${key}` ||
          je.id === `je-ed-${key}` ||
          je.id === `je-del-${key}` ||
          je.id.startsWith(`je-del-${key}-`) ||
          je.id === `je-st-${key}` ||
          je.id === `je-rcv-${key}` ||
          je.id === `je-set-${key}` ||
          je.id === `je-dep-${key}` ||
          je.id === `je-sh-${key}` ||
          je.sourceDocId === `inv-${key}` ||
          je.sourceDocId === `exp-${key}`
        ) {
          changed = true;
          break;
        }
      }
      if (changed) break;
    }
  }
  if (!changed) {
    return { snapshot: latestSnapshot, changed: false };
  }

  let working = structuredClone(latestSnapshot);
  for (const item of confirmedByKey.values()) {
    const isResolved = item.status === 'confirmed' && Boolean(item.resolvedAt);
    working = markLocalDocsConfirmed(
      working,
      item.idempotencyKey,
      item.status === 'conflict' ? item.conflictResolutionNote : undefined,
      true,
      isResolved,
    );
  }
  if (lastSyncedAt) {
    working.lastSyncedAt = lastSyncedAt;
  }
  return { snapshot: working, changed: true };
}

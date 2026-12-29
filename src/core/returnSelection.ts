import { d, toQty } from './decimal.ts';
import type { Invoice, InvoiceLine } from './types.ts';

export interface ReturnDraftLine {
  productId: string;
  color?: string;
  size?: string;
  quantity: string;
  unitPriceForeignOrOMR: string;
  taxRuleId: string;
}

/**
 * Filters candidate invoices for a sale_return or purchase_return by typed invoice number,
 * customer/supplier name, or date, prioritizing exact invoice number matches first.
 */
export function filterInvoicesForReturn(
  invoices: readonly Invoice[],
  targetDocType: 'sale' | 'purchase',
  query: string,
): Invoice[] {
  const candidates = invoices.filter((i) => i.docType === targetDocType);
  const q = query.trim().toLowerCase();
  if (!q) return candidates;

  const matched = candidates.filter((inv) => {
    const num = (inv.invoiceNumber || '').toLowerCase();
    const party = (inv.partyName || '').toLowerCase();
    const date = (inv.createdAt || '').slice(0, 10).toLowerCase();
    return num.includes(q) || party.includes(q) || date.includes(q);
  });

  matched.sort((a, b) => {
    const aNum = (a.invoiceNumber || '').toLowerCase();
    const bNum = (b.invoiceNumber || '').toLowerCase();
    const aExact = aNum === q ? 0 : aNum.startsWith(q) ? 1 : 2;
    const bExact = bNum === q ? 0 : bNum.startsWith(q) ? 1 : 2;
    if (aExact !== bExact) return aExact - bExact;
    return b.createdAt.localeCompare(a.createdAt);
  });

  return matched;
}

/**
 * Finds the best direct invoice match when the user types an invoice number and presses Enter.
 */
export function findExactReturnInvoiceMatch(
  invoices: readonly Invoice[],
  targetDocType: 'sale' | 'purchase',
  query: string,
): Invoice | null {
  const q = query.trim().toLowerCase();
  if (!q) return null;
  const filtered = filterInvoicesForReturn(invoices, targetDocType, q);
  if (filtered.length === 0) return null;
  const exact = filtered.find((inv) => (inv.invoiceNumber || '').toLowerCase() === q);
  if (exact) return exact;
  if (filtered.length === 1) return filtered[0];
  return null;
}

/**
 * Clamps a return line quantity safely to (0, maxQty].
 * Returns `maxQty` when input is invalid or non-positive so draft totals stay sane.
 */
export function clampReturnQuantity(rawQty: string | undefined, maxQty: string): string {
  try {
    const maxDec = d(maxQty || '0');
    if (!maxDec.isFinite() || maxDec.lte(0)) return '0';
    if (rawQty === undefined || rawQty.trim() === '') return toQty(maxDec);
    const parsed = d(rawQty);
    if (!parsed.isFinite() || parsed.lte(0)) return toQty(maxDec);
    return toQty(parsed.gt(maxDec) ? maxDec : parsed);
  } catch {
    return maxQty;
  }
}

/**
 * Builds draft return lines for only the selected line indices from an original invoice,
 * preserving the original price/tax rule (with optional currency conversion mapper).
 */
export function buildSelectedReturnLines(params: {
  originalLines: readonly InvoiceLine[];
  selectedIndices: readonly number[];
  quantitiesByIndex?: Record<number, string>;
  mapUnitPrice?: (unitPriceOMR: string) => string;
}): ReturnDraftLine[] {
  const { originalLines, selectedIndices, quantitiesByIndex = {}, mapUnitPrice } = params;
  const uniqueSorted = Array.from(new Set(selectedIndices))
    .filter((idx) => Number.isInteger(idx) && idx >= 0 && idx < originalLines.length)
    .sort((a, b) => a - b);

  return uniqueSorted.map((idx) => {
    const l = originalLines[idx];
    const safeQty = clampReturnQuantity(quantitiesByIndex[idx], l.quantity);
    return {
      productId: l.productId,
      color: l.color,
      size: l.size,
      quantity: safeQty,
      unitPriceForeignOrOMR: mapUnitPrice ? mapUnitPrice(l.unitPriceOMR) : l.unitPriceOMR,
      taxRuleId: l.taxRuleId,
    };
  });
}

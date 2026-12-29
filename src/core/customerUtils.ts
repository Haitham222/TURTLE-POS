import { parseInvoiceQrScan } from '../lib/invoiceQr.ts';
import { subOMR, sumOMR } from './decimal.ts';
import type { Invoice, Party } from './types.ts';

const ARABIC_INDIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const EASTERN_ARABIC_DIGITS = '۰۱۲۳۴۵۶۷۸۹';

export function toAsciiDigits(input: string): string {
  let out = '';
  for (const ch of input) {
    const idxAr = ARABIC_INDIC_DIGITS.indexOf(ch);
    if (idxAr >= 0) {
      out += String(idxAr);
      continue;
    }
    const idxFa = EASTERN_ARABIC_DIGITS.indexOf(ch);
    if (idxFa >= 0) {
      out += String(idxFa);
      continue;
    }
    out += ch;
  }
  return out;
}

export function normalizePhoneForSearch(phone: string): string {
  return toAsciiDigits(phone).replace(/[\s\-()+.]/g, '').trim();
}

export function formatPhoneClean(phone: string): string {
  return toAsciiDigits(phone).replace(/\s+/g, ' ').trim();
}

export function resolveInvoiceCustomerPhone(invoice: Invoice, parties: Party[]): string {
  if (invoice.partyPhone?.trim()) return invoice.partyPhone.trim();
  if (invoice.partyId) {
    const matched = parties.find((p) => p.id === invoice.partyId);
    if (matched?.phone?.trim()) return matched.phone.trim();
  }
  return '';
}

export function matchesInvoiceSearch(invoice: Invoice, query: string, parties: Party[]): boolean {
  const raw = query.trim();
  if (!raw) return true;
  const lower = raw.toLowerCase();
  const normPhoneQuery = normalizePhoneForSearch(raw);

  if (invoice.invoiceNumber.toLowerCase().includes(lower)) return true;
  if (invoice.id.toLowerCase() === lower) return true;
  if (invoice.partyName?.toLowerCase().includes(lower)) return true;

  // Support scanning/pasting a QR lookup URL, prefix, JSON, or Oman VAT TLV Base64 string
  const parsedQr = parseInvoiceQrScan(raw);
  if (parsedQr.invoiceId && invoice.id === parsedQr.invoiceId) return true;
  if (
    parsedQr.invoiceNumber &&
    parsedQr.mode !== 'direct' &&
    invoice.invoiceNumber.toLowerCase().includes(parsedQr.invoiceNumber.toLowerCase())
  ) {
    return true;
  }

  const phone = resolveInvoiceCustomerPhone(invoice, parties);
  if (phone) {
    if (phone.toLowerCase().includes(lower)) return true;
    const normPhone = normalizePhoneForSearch(phone);
    if (normPhoneQuery && normPhone.includes(normPhoneQuery)) return true;
  }

  return false;
}

export interface SimilarPhoneCustomerMatch {
  customer: Party;
  exact: boolean;
}

export function findSimilarCustomersByPhone(
  customers: Party[],
  phoneQuery: string,
): SimilarPhoneCustomerMatch[] {
  const normQuery = normalizePhoneForSearch(phoneQuery);
  if (normQuery.length < 2) return [];

  const matches: Array<{ customer: Party; exact: boolean; startsWith: boolean }> = [];

  for (const customer of customers) {
    if (customer.partyType !== 'customer' || !customer.phone) continue;
    const normPhone = normalizePhoneForSearch(customer.phone);
    if (!normPhone) continue;

    const exact =
      normPhone === normQuery ||
      (normQuery.length >= 8 && normPhone === `968${normQuery}`) ||
      (normPhone.length >= 8 && normQuery === `968${normPhone}`);

    const similar =
      exact ||
      normPhone.includes(normQuery) ||
      (normQuery.length >= 4 && normQuery.includes(normPhone));

    if (!similar) continue;

    matches.push({
      customer,
      exact,
      startsWith: normPhone.startsWith(normQuery),
    });
  }

  matches.sort((a, b) => {
    if (a.exact !== b.exact) return a.exact ? -1 : 1;
    if (a.startsWith !== b.startsWith) return a.startsWith ? -1 : 1;
    return a.customer.name.localeCompare(b.customer.name, 'ar');
  });

  return matches.map(({ customer, exact }) => ({ customer, exact }));
}

export function matchesCustomerQuery(customer: Party, query: string): boolean {
  const raw = query.trim();
  if (!raw) return true;
  const lower = raw.toLowerCase();
  const normQuery = normalizePhoneForSearch(raw);

  if (customer.name.toLowerCase().includes(lower)) return true;
  if (customer.taxNumber?.toLowerCase().includes(lower)) return true;
  if (customer.phone) {
    if (customer.phone.toLowerCase().includes(lower)) return true;
    const normPhone = normalizePhoneForSearch(customer.phone);
    if (normQuery && normPhone.includes(normQuery)) return true;
  }
  return false;
}

export function getCustomerInvoices(customer: Party, invoices: Invoice[], parties: Party[]): Invoice[] {
  const custNormPhone = customer.phone ? normalizePhoneForSearch(customer.phone) : '';
  return invoices
    .filter((inv) => {
      if (inv.partyId === customer.id) return true;
      if (inv.docType !== 'sale' && inv.docType !== 'sale_return') return false;
      if (!custNormPhone) return false;
      const invNormPhone = normalizePhoneForSearch(resolveInvoiceCustomerPhone(inv, parties));
      return Boolean(invNormPhone && invNormPhone === custNormPhone);
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export interface CustomerSalesSummary {
  totalInvoices: number;
  salesCount: number;
  returnsCount: number;
  totalSalesOMR: string;
  totalReturnsOMR: string;
  netSalesOMR: string;
  lastPurchaseDate: string | null;
  lastInvoiceNumber: string | null;
}

export function getCustomerSalesSummary(customerInvoices: Invoice[]): CustomerSalesSummary {
  const sales = customerInvoices.filter((i) => i.docType === 'sale');
  const returns = customerInvoices.filter((i) => i.docType === 'sale_return');
  const totalSalesOMR = sumOMR(sales.map((i) => i.totalOMR));
  const totalReturnsOMR = sumOMR(returns.map((i) => i.totalOMR));
  return {
    totalInvoices: customerInvoices.length,
    salesCount: sales.length,
    returnsCount: returns.length,
    totalSalesOMR,
    totalReturnsOMR,
    netSalesOMR: subOMR(totalSalesOMR, totalReturnsOMR),
    lastPurchaseDate: customerInvoices[0]?.createdAt ?? null,
    lastInvoiceNumber: customerInvoices[0]?.invoiceNumber ?? null,
  };
}


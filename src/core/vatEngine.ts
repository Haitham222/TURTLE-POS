import { d, toOMR, sumOMR } from './decimal.ts';
import type { Invoice, TaxMode, TaxRule, TaxType } from './types.ts';

export interface LineTaxCalculation {
  netOMR: string;
  vatOMR: string;
  totalOMR: string;
  taxRatePercent: string;
  taxType: TaxType;
}

/**
 * Dynamic VAT calculation using configurable TaxRule (never hardcoded rates).
 * Guarantees exact baisa reconciliation: netOMR + vatOMR === totalOMR.
 */
export function calculateLineVAT(
  quantity: string,
  unitPriceOMR: string,
  taxRule: TaxRule,
  taxMode: TaxMode,
): LineTaxCalculation {
  const qty = d(quantity);
  const price = d(unitPriceOMR);
  if (qty.lte(0)) {
    throw new Error('Quantity must be greater than zero');
  }
  if (price.lt(0)) {
    throw new Error('Unit price cannot be negative');
  }
  if (!taxRule.isActive) {
    throw new Error(`Tax rule ${taxRule.code} is inactive`);
  }

  const grossInput = qty.times(price);
  const rateDecimal = taxRule.taxType === 'standard' ? d(taxRule.ratePercent).dividedBy(100) : d(0);
  const rateDisplay = taxRule.taxType === 'standard' ? toOMR(taxRule.ratePercent) : '0.000';

  if (rateDecimal.isZero()) {
    const net = toOMR(grossInput);
    return {
      netOMR: net,
      vatOMR: '0.000',
      totalOMR: net,
      taxRatePercent: rateDisplay,
      taxType: taxRule.taxType,
    };
  }

  if (taxMode === 'inclusive') {
    const total = toOMR(grossInput);
    const net = toOMR(d(total).dividedBy(d(1).plus(rateDecimal)));
    const vat = toOMR(d(total).minus(d(net)));
    return {
      netOMR: net,
      vatOMR: vat,
      totalOMR: total,
      taxRatePercent: rateDisplay,
      taxType: taxRule.taxType,
    };
  }

  // Exclusive mode
  const net = toOMR(grossInput);
  const vat = toOMR(d(net).times(rateDecimal));
  const total = toOMR(d(net).plus(d(vat)));
  return {
    netOMR: net,
    vatOMR: vat,
    totalOMR: total,
    taxRatePercent: rateDisplay,
    taxType: taxRule.taxType,
  };
}

/**
 * Converts a product's stored selling price into the active invoice's taxMode
 * so the customer always pays the intended final gross total.
 */
export function resolveProductPriceForTaxMode(
  sellPriceOMR: string,
  sellPriceIncludesTax: boolean | undefined,
  taxRule: TaxRule | undefined,
  targetTaxMode: TaxMode,
): string {
  const basePrice = toOMR(sellPriceOMR || '0');
  const productIsInclusive = Boolean(sellPriceIncludesTax);
  const targetIsInclusive = targetTaxMode === 'inclusive';
  if (productIsInclusive === targetIsInclusive) return basePrice;
  if (!taxRule || !taxRule.isActive || taxRule.taxType !== 'standard') return basePrice;
  const rateDecimal = d(taxRule.ratePercent).dividedBy(100);
  if (rateDecimal.lte(0)) return basePrice;
  if (productIsInclusive && !targetIsInclusive) {
    return toOMR(d(basePrice).dividedBy(d(1).plus(rateDecimal)));
  }
  return toOMR(d(basePrice).times(d(1).plus(rateDecimal)));
}

export interface OmanVATReturnSummary {
  standardSalesNetOMR: string;
  standardSalesVatOMR: string;
  zeroRatedSalesOMR: string;
  exemptSalesOMR: string;
  salesReturnsNetOMR: string;
  salesReturnsVatOMR: string;
  totalOutputVatOMR: string;
  standardPurchasesNetOMR: string;
  standardPurchasesVatOMR: string;
  purchaseReturnsNetOMR: string;
  purchaseReturnsVatOMR: string;
  recoverableInputVatOMR: string;
  netVatPayableOMR: string; // positive = payable to Oman Tax Authority, negative = refundable credit
  invoiceCount: number;
}

/**
 * Generates Oman Tax Authority (OTA) compliant VAT Return breakdown
 * using historical tax snapshots stored on each invoice line.
 */
export function generateOmanVATReturn(invoices: Invoice[]): OmanVATReturnSummary {
  const stdSalesNet: string[] = [];
  const stdSalesVat: string[] = [];
  const zeroSales: string[] = [];
  const exemptSales: string[] = [];
  const saleRetNet: string[] = [];
  const saleRetVat: string[] = [];
  const stdPurchNet: string[] = [];
  const stdPurchVat: string[] = [];
  const purchRetNet: string[] = [];
  const purchRetVat: string[] = [];

  for (const inv of invoices) {
    for (const line of inv.lines) {
      if (inv.docType === 'sale') {
        if (line.taxType === 'standard') {
          stdSalesNet.push(line.netOMR);
          stdSalesVat.push(line.vatOMR);
        } else if (line.taxType === 'zero_rated') {
          zeroSales.push(line.netOMR);
        } else {
          exemptSales.push(line.netOMR);
        }
      } else if (inv.docType === 'sale_return') {
        saleRetNet.push(line.netOMR);
        saleRetVat.push(line.vatOMR);
      } else if (inv.docType === 'purchase') {
        if (line.taxType === 'standard') {
          stdPurchNet.push(line.netOMR);
          stdPurchVat.push(line.vatOMR);
        }
      } else if (inv.docType === 'purchase_return') {
        purchRetNet.push(line.netOMR);
        purchRetVat.push(line.vatOMR);
      }
    }
  }

  const standardSalesNetOMR = sumOMR(stdSalesNet);
  const standardSalesVatOMR = sumOMR(stdSalesVat);
  const zeroRatedSalesOMR = sumOMR(zeroSales);
  const exemptSalesOMR = sumOMR(exemptSales);
  const salesReturnsNetOMR = sumOMR(saleRetNet);
  const salesReturnsVatOMR = sumOMR(saleRetVat);
  const totalOutputVatOMR = toOMR(d(standardSalesVatOMR).minus(d(salesReturnsVatOMR)));

  const standardPurchasesNetOMR = sumOMR(stdPurchNet);
  const standardPurchasesVatOMR = sumOMR(stdPurchVat);
  const purchaseReturnsNetOMR = sumOMR(purchRetNet);
  const purchaseReturnsVatOMR = sumOMR(purchRetVat);
  const recoverableInputVatOMR = toOMR(d(standardPurchasesVatOMR).minus(d(purchaseReturnsVatOMR)));

  const netVatPayableOMR = toOMR(d(totalOutputVatOMR).minus(d(recoverableInputVatOMR)));

  return {
    standardSalesNetOMR,
    standardSalesVatOMR,
    zeroRatedSalesOMR,
    exemptSalesOMR,
    salesReturnsNetOMR,
    salesReturnsVatOMR,
    totalOutputVatOMR,
    standardPurchasesNetOMR,
    standardPurchasesVatOMR,
    purchaseReturnsNetOMR,
    purchaseReturnsVatOMR,
    recoverableInputVatOMR,
    netVatPayableOMR,
    invoiceCount: invoices.length,
  };
}

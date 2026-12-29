import type { Product, VariantBarcodeEntry } from './types.ts';

const CATEGORY_SKU_PREFIX: Record<string, string> = {
  'أحذية رسمية': 'CLS',
  'أحذية رياضية': 'SPT',
  'صنادل ونعال': 'SND',
  'أحذية نسائية': 'WMN',
  'أحذية أطفال': 'KID',
  'أحذية طبية': 'MED',
};

/**
 * Computes the standard GS1 / EAN-13 modulo-10 check digit for a 12-digit payload.
 */
export function computeEan13CheckDigit(twelveDigits: string): string {
  const digits = twelveDigits.replace(/\D/g, '').padStart(12, '0').slice(0, 12);
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const n = Number(digits[i]);
    sum += i % 2 === 0 ? n : n * 3;
  }
  return String((10 - (sum % 10)) % 10);
}

export function buildEan13FromSequence(seqNumber: number): string {
  // Prefix 6291 (GCC/Oman retail prefix) + 8-digit sequence = 12 digits + check digit = 13 digits
  const safeSeq = Math.max(1, Math.floor(seqNumber)) % 100_000_000;
  const body12 = `6291${String(safeSeq).padStart(8, '0')}`;
  return `${body12}${computeEan13CheckDigit(body12)}`;
}

/**
 * Collects every model barcode and variant barcode already assigned across products.
 */
export function collectOccupiedBarcodes(products: Product[], excludeProductId?: string): Set<string> {
  const occupied = new Set<string>();
  for (const p of products) {
    if (excludeProductId && p.id === excludeProductId) continue;
    if (p.barcode?.trim()) {
      occupied.add(p.barcode.trim().toLowerCase());
    }
    for (const vb of p.variantBarcodes ?? []) {
      if (vb.barcode?.trim()) {
        occupied.add(vb.barcode.trim().toLowerCase());
      }
    }
  }
  return occupied;
}

/**
 * Generates the next sequential SKU based on category and existing catalog items (e.g. SH-CLS-102).
 */
export function generateNextProductSku(category: string, existingProducts: Product[]): string {
  const prefix = CATEGORY_SKU_PREFIX[category.trim()] ?? 'SHU';
  const existingSkus = new Set(existingProducts.map((p) => p.sku.trim().toUpperCase()));

  let maxNum = 100;
  for (const p of existingProducts) {
    const match = p.sku.match(/-(\d+)$/);
    if (match) {
      const parsed = Number(match[1]);
      if (Number.isFinite(parsed) && parsed > maxNum) {
        maxNum = parsed;
      }
    }
  }

  let candidateNum = maxNum + 1;
  let candidate = `SH-${prefix}-${candidateNum}`;
  while (existingSkus.has(candidate.toUpperCase())) {
    candidateNum += 1;
    candidate = `SH-${prefix}-${candidateNum}`;
  }
  return candidate;
}

/**
 * Generates a unique 13-digit EAN-13 barcode that does not collide with occupiedBarcodes,
 * and registers it in occupiedBarcodes.
 */
export function generateUniqueBarcode(occupiedBarcodes: Set<string>, startSeq = 500100): string {
  let seq = Math.max(1, startSeq + occupiedBarcodes.size);
  for (let guard = 0; guard < 100_000; guard++) {
    const candidate = buildEan13FromSequence(seq + guard);
    if (!occupiedBarcodes.has(candidate.toLowerCase())) {
      occupiedBarcodes.add(candidate.toLowerCase());
      return candidate;
    }
  }
  const fallbackBody = `6299${String(Date.now()).slice(-8)}`;
  const fallback = `${fallbackBody}${computeEan13CheckDigit(fallbackBody)}`;
  occupiedBarcodes.add(fallback.toLowerCase());
  return fallback;
}

/**
 * Synchronizes variantBarcodes for every (color, size) combination of a product.
 * Preserves existing valid unique barcodes and automatically assigns unique EAN-13 barcodes
 * to any new or duplicate (color, size) combination.
 */
export function syncVariantBarcodes(params: {
  baseSku: string;
  colors: string[];
  sizes: string[];
  existingVariants?: VariantBarcodeEntry[];
  occupiedBarcodes: Set<string>;
  seedOffset?: number;
}): VariantBarcodeEntry[] {
  const { baseSku, colors, sizes, existingVariants = [], occupiedBarcodes, seedOffset = 501000 } = params;
  const cleanSku = baseSku.trim().toUpperCase() || 'SH-SHU';

  const existingByPair = new Map<string, VariantBarcodeEntry>();
  for (const entry of existingVariants) {
    const key = `${entry.color.trim()}::${entry.size.trim()}`;
    if (!existingByPair.has(key)) {
      existingByPair.set(key, entry);
    }
  }

  const result: VariantBarcodeEntry[] = [];
  for (let cIdx = 0; cIdx < colors.length; cIdx++) {
    const color = colors[cIdx].trim();
    if (!color) continue;
    for (let sIdx = 0; sIdx < sizes.length; sIdx++) {
      const size = sizes[sIdx].trim();
      if (!size) continue;

      const pairKey = `${color}::${size}`;
      const existing = existingByPair.get(pairKey);
      const existingCode = existing?.barcode?.trim();

      let barcode: string;
      if (existingCode && !occupiedBarcodes.has(existingCode.toLowerCase())) {
        barcode = existingCode;
        occupiedBarcodes.add(existingCode.toLowerCase());
      } else {
        barcode = generateUniqueBarcode(occupiedBarcodes, seedOffset + cIdx * 31 + sIdx);
      }

      const variantSku =
        existing?.sku?.trim() || `${cleanSku}-C${String(cIdx + 1).padStart(2, '0')}-${size.replace(/\s+/g, '')}`;

      result.push({
        color,
        size,
        barcode,
        sku: variantSku,
      });
    }
  }

  return result;
}

export function getVariantBarcode(
  product: Product | undefined,
  color?: string,
  size?: string,
): string | undefined {
  if (!product || !color || !size) return undefined;
  return product.variantBarcodes?.find(
    (vb) => vb.color === color && vb.size === size,
  )?.barcode;
}

export interface BarcodeLookupMatch {
  product: Product;
  color?: string;
  size?: string;
  matchedBarcode?: string;
  matchType: 'variant' | 'product' | 'name';
}

const ARABIC_INDIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const EASTERN_ARABIC_DIGITS = '۰۱۲۳۴۵۶۷۸۹';

export function normalizeScannedBarcode(raw: string): string {
  // Strip control characters and optional AIM symbology prefix (e.g. ]E0, ]C1, ]A0)
  const stripped = raw
    .replace(/[\x00-\x1F\x7F]/g, '')
    .trim()
    .replace(/^\][A-Za-z][0-9]/, '')
    .trim();
  let out = '';
  for (const ch of stripped) {
    const i1 = ARABIC_INDIC_DIGITS.indexOf(ch);
    if (i1 >= 0) {
      out += String(i1);
      continue;
    }
    const i2 = EASTERN_ARABIC_DIGITS.indexOf(ch);
    if (i2 >= 0) {
      out += String(i2);
      continue;
    }
    out += ch;
  }
  return out;
}

/**
 * Resolves a barcode scanner / search query against variant barcodes first (returning exact color & size),
 * then model barcode / SKU, and finally product name.
 */
export function findProductOrVariantByCode(products: Product[], rawQuery: string): BarcodeLookupMatch | null {
  const q = normalizeScannedBarcode(rawQuery).toLowerCase();
  if (!q) return null;

  // 1. Exact match on variant barcode or variant SKU -> resolves exact color & size
  for (const prod of products) {
    for (const vb of prod.variantBarcodes ?? []) {
      if (vb.barcode.trim().toLowerCase() === q || vb.sku?.trim().toLowerCase() === q) {
        return {
          product: prod,
          color: vb.color,
          size: vb.size,
          matchedBarcode: vb.barcode,
          matchType: 'variant',
        };
      }
    }
  }

  // 2. Exact match on base product barcode or SKU
  const prodExact = products.find(
    (p) => p.barcode?.trim().toLowerCase() === q || p.sku.trim().toLowerCase() === q,
  );
  if (prodExact) {
    return {
      product: prodExact,
      color: prodExact.colors?.[0],
      size: prodExact.sizes?.[0],
      matchedBarcode: prodExact.barcode,
      matchType: 'product',
    };
  }

  // 3. Fallback substring match on product name
  const byName = products.find((p) => p.name.toLowerCase().includes(q));
  if (byName) {
    return {
      product: byName,
      color: byName.colors?.[0],
      size: byName.sizes?.[0],
      matchedBarcode: byName.barcode,
      matchType: 'name',
    };
  }

  return null;
}

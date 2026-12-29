import QRCode from 'qrcode';
import type { Branch, Invoice } from '../core/types.ts';

export type InvoiceQrMode = 'lookup' | 'vat_tlv';

export interface TlvField {
  tag: number;
  value: string;
}

export interface RealQrSvgData {
  /** Module grid size (excluding quiet zone margin). */
  size: number;
  /** Quiet zone border in modules on every side. */
  margin: number;
  /** Total SVG viewBox width & height (size + margin * 2). */
  viewBoxSize: number;
  /** ISO/IEC 18004 QR version (1..40). */
  version: number;
  /** Merged crisp SVG path string for all dark modules (offset by margin). */
  pathD: string;
  /** Raw dark-module matrix (true = dark). */
  modules: boolean[][];
}

export interface ParsedInvoiceQr {
  invoiceNumber?: string;
  invoiceId?: string;
  mode: 'url' | 'prefix' | 'json' | 'tlv' | 'direct';
  raw: string;
  tlvFields?: TlvField[];
}

const ARABIC_INDIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const EASTERN_ARABIC_DIGITS = '۰۱۲۳۴۵۶۷۸۹';

function normalizeDigits(input: string): string {
  let out = '';
  for (const ch of input) {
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

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array | null {
  try {
    const cleaned = base64.replace(/\s+/g, '');
    if (!cleaned || cleaned.length % 4 === 1) return null;
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(cleaned)) return null;
    const binary = atob(cleaned);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

/**
 * Encodes UTF-8 fields into standard Tag-Length-Value (TLV) Base64 format
 * compatible with Oman / GCC e-invoicing VAT QR readers.
 */
export function encodeTlvBase64(fields: TlvField[]): string {
  const encoder = new TextEncoder();
  const chunks: number[] = [];
  for (const { tag, value } of fields) {
    const valBytes = encoder.encode(value);
    const len = Math.min(255, valBytes.length);
    chunks.push(tag & 0xff, len);
    for (let i = 0; i < len; i += 1) {
      chunks.push(valBytes[i]);
    }
  }
  return bytesToBase64(new Uint8Array(chunks));
}

/**
 * Decodes a standard TLV Base64 string back into UTF-8 fields.
 * Returns null if the input is not a structurally valid TLV payload.
 */
export function decodeTlvBase64(base64: string): TlvField[] | null {
  const bytes = base64ToBytes(base64);
  if (!bytes || bytes.length < 3) return null;

  const decoder = new TextDecoder('utf-8', { fatal: false });
  const fields: TlvField[] = [];
  let offset = 0;

  while (offset < bytes.length) {
    if (offset + 2 > bytes.length) return null;
    const tag = bytes[offset];
    const len = bytes[offset + 1];
    offset += 2;
    if (tag < 1 || tag > 20 || offset + len > bytes.length) return null;
    const value = decoder.decode(bytes.subarray(offset, offset + len));
    fields.push({ tag, value });
    offset += len;
  }

  return fields.length >= 2 ? fields : null;
}

/**
 * Builds the direct retrieval URL encoded in the invoice QR code.
 * Opening this URL from any phone camera launches the app and opens that exact invoice.
 */
export function buildInvoiceLookupUrl(invoiceNumber: string, origin?: string): string {
  const cleanNum = invoiceNumber.trim();
  const resolvedOrigin =
    origin?.trim() ||
    (typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '');
  const query = `?invoice=${encodeURIComponent(cleanNum)}`;
  return resolvedOrigin ? `${resolvedOrigin.replace(/\/+$/, '')}/${query}` : `TURTLE-INV:${cleanNum}`;
}

/**
 * Builds an Oman VAT TLV Base64 QR payload including Tag 6 (invoiceNumber) and Tag 7 (invoiceId)
 * so both external VAT readers and in-app invoice lookup work seamlessly.
 */
export function buildInvoiceVatTlvPayload(params: {
  invoice: Invoice;
  branch: Branch;
  companyName: string;
  vatNumber: string;
}): string {
  const { invoice, branch, companyName, vatNumber } = params;
  return encodeTlvBase64([
    { tag: 1, value: `${companyName} - ${branch.name}` },
    { tag: 2, value: vatNumber },
    { tag: 3, value: invoice.createdAt },
    { tag: 4, value: invoice.totalOMR },
    { tag: 5, value: invoice.vatAmountOMR },
    { tag: 6, value: invoice.invoiceNumber },
    { tag: 7, value: invoice.id },
  ]);
}

/**
 * Generates a real, ISO/IEC 18004-compliant scannable QR code (Reed-Solomon ECC level M)
 * with proper finder/timing/alignment/format patterns and quiet zone margin.
 */
export function generateRealQrSvgData(text: string, marginModules = 3): RealQrSvgData {
  const payload = text.trim() || 'TURTLE-ERP';
  const qr = QRCode.create(payload, { errorCorrectionLevel: 'M' });
  const size = qr.modules.size;
  const margin = Math.max(2, Math.floor(marginModules));
  const viewBoxSize = size + margin * 2;

  const modules: boolean[][] = [];
  const pathParts: string[] = [];

  for (let r = 0; r < size; r += 1) {
    const row: boolean[] = [];
    let c = 0;
    while (c < size) {
      const dark = Boolean(qr.modules.get(r, c));
      row.push(dark);
      if (dark) {
        // Merge contiguous horizontal dark modules into a single SVG sub-path
        let runEnd = c + 1;
        while (runEnd < size && Boolean(qr.modules.get(r, runEnd))) {
          row.push(true);
          runEnd += 1;
        }
        const runLen = runEnd - c;
        pathParts.push(`M${c + margin},${r + margin}h${runLen}v1h-${runLen}z`);
        c = runEnd;
      } else {
        c += 1;
      }
    }
    modules.push(row);
  }

  return {
    size,
    margin,
    viewBoxSize,
    version: qr.version,
    pathD: pathParts.join(''),
    modules,
  };
}

/**
 * Parses any invoice QR scan or search string:
 * - App lookup URL (`https://.../?invoice=INV-2026-0001` or `#invoice=...`)
 * - Compact prefix (`TURTLE-INV:INV-2026-0001` or `INV:INV-2026-0001`)
 * - JSON object (`{"invoiceNumber":"...","invoiceId":"..."}`)
 * - Oman/ZATCA TLV Base64 string (extracts Tag 6 invoiceNumber & Tag 7 invoiceId)
 * - Plain invoice number (normalizing Arabic-Indic digits)
 */
export function parseInvoiceQrScan(rawInput: string): ParsedInvoiceQr {
  const raw = rawInput.trim();
  if (!raw) return { mode: 'direct', raw: '' };

  // 1. URL with ?invoice= or #invoice=
  if (raw.includes('invoice=') && (raw.includes('?') || raw.includes('#') || /^https?:\/\//i.test(raw))) {
    try {
      const normalizedUrl = /^https?:\/\//i.test(raw) ? raw : `https://local.invalid/${raw.replace(/^\/+/, '')}`;
      const url = new URL(normalizedUrl);
      const fromQuery = url.searchParams.get('invoice') || url.searchParams.get('inv');
      if (fromQuery?.trim()) {
        return {
          mode: 'url',
          raw,
          invoiceNumber: normalizeDigits(fromQuery.trim()),
        };
      }
      if (url.hash) {
        const hashParams = new URLSearchParams(url.hash.replace(/^#\/?/, '').replace(/^.*\?/, ''));
        const fromHash = hashParams.get('invoice') || hashParams.get('inv');
        if (fromHash?.trim()) {
          return {
            mode: 'url',
            raw,
            invoiceNumber: normalizeDigits(fromHash.trim()),
          };
        }
      }
    } catch {
      const match = raw.match(/[?&#]invoice=([^&#\s]+)/i);
      if (match?.[1]) {
        return {
          mode: 'url',
          raw,
          invoiceNumber: normalizeDigits(decodeURIComponent(match[1]).trim()),
        };
      }
    }
  }

  // 2. Compact prefix formats
  const prefixMatch = raw.match(/^(?:TURTLE[-_]?INV|INV)[:#]\s*(.+)$/i);
  if (prefixMatch?.[1]) {
    return {
      mode: 'prefix',
      raw,
      invoiceNumber: normalizeDigits(prefixMatch[1].trim()),
    };
  }

  // 3. JSON payload
  if (raw.startsWith('{') && raw.endsWith('}')) {
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const invoiceNumber =
        typeof parsed.invoiceNumber === 'string'
          ? normalizeDigits(parsed.invoiceNumber.trim())
          : typeof parsed.inv === 'string'
          ? normalizeDigits(parsed.inv.trim())
          : undefined;
      const invoiceId = typeof parsed.invoiceId === 'string' ? parsed.invoiceId.trim() : undefined;
      if (invoiceNumber || invoiceId) {
        return { mode: 'json', raw, invoiceNumber, invoiceId };
      }
    } catch {
      // Fall through
    }
  }

  // 4. Oman/ZATCA TLV Base64 string
  if (raw.length >= 12 && !/\s/.test(raw.slice(0, 12))) {
    const tlvFields = decodeTlvBase64(raw);
    if (tlvFields && tlvFields.some((f) => f.tag === 1)) {
      const invNum = tlvFields.find((f) => f.tag === 6)?.value?.trim();
      const invId = tlvFields.find((f) => f.tag === 7)?.value?.trim();
      return {
        mode: 'tlv',
        raw,
        invoiceNumber: invNum ? normalizeDigits(invNum) : undefined,
        invoiceId: invId || undefined,
        tlvFields,
      };
    }
  }

  // 5. Direct invoice number / text
  return {
    mode: 'direct',
    raw,
    invoiceNumber: normalizeDigits(raw),
  };
}

function compactCode(s: string): string {
  return normalizeDigits(s).toLowerCase().replace(/[\s\-_/]/g, '');
}

/**
 * Finds the best matching invoice from a scanned QR code or pasted invoice identifier.
 */
export function findInvoiceByQrPayload(rawInput: string, invoices: Invoice[]): Invoice | null {
  const parsed = parseInvoiceQrScan(rawInput);
  if (!parsed.invoiceNumber && !parsed.invoiceId) return null;

  if (parsed.invoiceId) {
    const byId = invoices.find((inv) => inv.id === parsed.invoiceId);
    if (byId) return byId;
  }

  if (parsed.invoiceNumber) {
    const lowerTarget = parsed.invoiceNumber.trim().toLowerCase();
    const exactNum = invoices.find((inv) => inv.invoiceNumber.trim().toLowerCase() === lowerTarget);
    if (exactNum) return exactNum;

    const exactId = invoices.find((inv) => inv.id.toLowerCase() === lowerTarget);
    if (exactId) return exactId;

    const compacted = compactCode(parsed.invoiceNumber);
    if (compacted.length >= 3) {
      const byCompact = invoices.find((inv) => compactCode(inv.invoiceNumber) === compacted);
      if (byCompact) return byCompact;
    }
  }

  return null;
}

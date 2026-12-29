/**
 * Helpers for safely decoding PDF data URLs and formatting multi-page viewer labels.
 */

export function parsePdfDataUrlToBytes(dataUrl: string): Uint8Array | null {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  const trimmed = dataUrl.trim();
  const commaIdx = trimmed.indexOf(',');
  if (commaIdx === -1) return null;

  const header = trimmed.slice(0, commaIdx).toLowerCase();
  if (!header.startsWith('data:application/pdf')) return null;

  const payload = trimmed.slice(commaIdx + 1);
  if (header.includes(';base64')) {
    const cleanBase64 = payload.replace(/\s+/g, '');
    if (!cleanBase64) return null;
    try {
      const binary = atob(cleanBase64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      return bytes;
    } catch {
      return null;
    }
  }

  try {
    const decoded = decodeURIComponent(payload);
    const bytes = new Uint8Array(decoded.length);
    for (let i = 0; i < decoded.length; i += 1) {
      bytes[i] = decoded.charCodeAt(i) & 0xff;
    }
    return bytes;
  } catch {
    return null;
  }
}

export function clampPdfPageNumber(page: number, totalPages: number): number {
  if (!Number.isFinite(totalPages) || totalPages <= 0) return 1;
  if (!Number.isFinite(page)) return 1;
  return Math.min(Math.max(1, Math.round(page)), Math.floor(totalPages));
}

export function formatArabicPagesCount(totalPages: number): string {
  const n = Math.max(0, Math.floor(totalPages));
  if (n === 1) return 'صفحة واحدة';
  if (n === 2) return 'صفحتان';
  if (n >= 3 && n <= 10) return `${n} صفحات`;
  return `${n} صفحة`;
}

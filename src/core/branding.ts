const APP_BASE_URL =
  typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL
    ? import.meta.env.BASE_URL
    : '/';

export const DEFAULT_COMPANY_LOGO_URL = `${APP_BASE_URL}assets/aistudio/IMG_0045_1a7fe726.png`;

/**
 * Resolves the effective company logo URL, falling back to the bundled brand asset
 * when no custom logo has been uploaded.
 */
export function resolveCompanyLogoUrl(logoDataUrl?: string): string {
  const trimmed = logoDataUrl?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : DEFAULT_COMPANY_LOGO_URL;
}

/**
 * Converts a relative asset path into an absolute URL so isolated print iframes
 * (about:blank) can reliably resolve and load the logo image before printing.
 */
export function resolveAbsoluteAssetUrl(src: string): string {
  const trimmed = src.trim();
  if (!trimmed) return '';
  if (
    trimmed.startsWith('data:') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://')
  ) {
    return trimmed;
  }
  if (typeof window !== 'undefined' && window.location?.href) {
    try {
      return new URL(trimmed, window.location.href).href;
    } catch {
      return trimmed;
    }
  }
  return trimmed;
}

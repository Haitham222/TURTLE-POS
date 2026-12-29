/**
 * Official Omani Rial Sign (Central Bank of Oman, Nov 2025)
 * Unicode 18.0: U+20C4 (OMANI RIAL SIGN)
 * Vector path source: Wikimedia Commons CC0 Omani_rial_black_medium.svg
 */
export const OMR_SIGN_UNICODE = '\u20C4';

export const OMR_SVG_VIEWBOX = '0 0 741.36 415.06';

export const OMR_SVG_PATH =
  'M259.9,219.89c-.63-49.2,11.44-95.41,35.76-137.75C331.7,19.4,371.24-.36,439.78,34.99c10.67,5.5,53.6,35.43,57.81,44.54,5.03,10.87-27.48,103.87-29.11,122.3-34.69-37.51-99.37-98.66-154.85-69.62-45.05,23.58-12.02,62.54,11.46,87.68h406.25l-39.14,70.23-289.2-2c-1.11,4.66.87,3.3,2.53,4.6,12.44,9.72,80.97,31.54,94.75,31.54l172.05,1.99-39.49,71.25H10.03l39.24-71.24h272.14l-37.11-36.13H69.33l39.23-70.23h151.33Z';

export const OMR_SYMBOL_CSS = `
.omr-symbol {
  display: inline-block;
  height: 0.78em;
  width: auto;
  vertical-align: -0.05em;
  margin-inline-start: 0.18em;
  margin-inline-end: 0.08em;
  flex-shrink: 0;
}
`;

export function omrSymbolSvgHtml(className = 'omr-symbol'): string {
  return `<svg class="${className}" viewBox="${OMR_SVG_VIEWBOX}" fill="currentColor" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="ريال عماني"><path d="${OMR_SVG_PATH}"/></svg>`;
}

/**
 * Replaces escaped text occurrences of the Omani Rial unicode sign or "OMR"
 * with the crisp inline SVG vector symbol for PDF/HTML outputs.
 */
export function replaceOmrInEscapedHtml(escapedHtml: string): string {
  const svg = omrSymbolSvgHtml();
  return escapedHtml
    .replaceAll(OMR_SIGN_UNICODE, svg)
    .replace(/\bOMR\b/g, svg);
}

const HTML_CURRENCY_LABELS: Record<string, string> = {
  SAR: 'ر.س',
  AED: 'د.إ',
  KWD: 'د.ك',
  BHD: 'د.ب',
  QAR: 'ر.ق',
  USD: '$',
  EUR: '€',
  GBP: '£',
};

/**
 * Renders the OMR official vector SVG or a clean inline GCC currency symbol for PDF/HTML outputs.
 */
export function currencySymbolHtml(currencyCode?: string): string {
  const code = (currencyCode || 'OMR').toUpperCase();
  if (code === 'OMR') return omrSymbolSvgHtml();
  const label = HTML_CURRENCY_LABELS[code] ?? code;
  return `<span class="currency-symbol-text" style="display:inline-block;font-weight:700;font-size:0.9em;margin-inline-start:0.18em;margin-inline-end:0.08em;">${label}</span>`;
}


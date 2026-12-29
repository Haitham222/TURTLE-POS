import { computeEan13CheckDigit } from '../core/productCodes.ts';

const EAN13_L_CODES = [
  '0001101',
  '0011001',
  '0010011',
  '0111101',
  '0100011',
  '0110001',
  '0101111',
  '0111011',
  '0110111',
  '0001011',
];

const EAN13_PARITY = [
  'LLLLLL',
  'LLGLGG',
  'LLGGLG',
  'LLGGGL',
  'LGLLGG',
  'LGGLLG',
  'LGGGLL',
  'LGLGLG',
  'LGLGGL',
  'LGGLGL',
];

function invertBits(bits: string): string {
  let out = '';
  for (let i = 0; i < bits.length; i++) {
    out += bits[i] === '1' ? '0' : '1';
  }
  return out;
}

function reverseBits(bits: string): string {
  return bits.split('').reverse().join('');
}

const EAN13_R_CODES = EAN13_L_CODES.map(invertBits);
const EAN13_G_CODES = EAN13_R_CODES.map(reverseBits);

/** ISO/IEC 15417 Code 128 bar/space width patterns (index 0..106) */
const CODE128_WIDTHS = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
];

function widthsToBits(pattern: string): string {
  let out = '';
  for (let i = 0; i < pattern.length; i++) {
    const bit = i % 2 === 0 ? '1' : '0';
    out += bit.repeat(Number(pattern[i]));
  }
  return out;
}

export interface EncodedBarcode {
  symbology: 'EAN-13' | 'CODE128';
  bits: string;
  humanText: string;
}

export function isValidEan13(code: string): boolean {
  const clean = code.trim();
  if (!/^\d{13}$/.test(clean)) return false;
  return computeEan13CheckDigit(clean.slice(0, 12)) === clean[12];
}

/**
 * If rawCode is a 13-digit numeric string with a mistyped EAN-13 check digit,
 * returns the corrected GS1 EAN-13 barcode string; otherwise returns null.
 */
export function getSuggestedEan13Fix(rawCode: string): string | null {
  const clean = rawCode.trim();
  if (!/^\d{13}$/.test(clean)) return null;
  const expected = computeEan13CheckDigit(clean.slice(0, 12));
  if (clean[12] === expected) return null;
  return `${clean.slice(0, 12)}${expected}`;
}

export function encodeEan13Bits(code: string): string {
  const clean = code.trim();
  const firstDigit = Number(clean[0]);
  const parity = EAN13_PARITY[firstDigit];
  let bits = '101'; // Left guard

  for (let i = 1; i <= 6; i++) {
    const digit = Number(clean[i]);
    bits += parity[i - 1] === 'L' ? EAN13_L_CODES[digit] : EAN13_G_CODES[digit];
  }

  bits += '01010'; // Center guard

  for (let i = 7; i <= 12; i++) {
    const digit = Number(clean[i]);
    bits += EAN13_R_CODES[digit];
  }

  bits += '101'; // Right guard
  return bits;
}

function normalizeAsciiForCode128(text: string): string {
  const trimmed = text.trim() || '0';
  let out = '';
  for (let i = 0; i < trimmed.length; i++) {
    const code = trimmed.charCodeAt(i);
    // Replace non-printable / non-ASCII characters safely with '?'
    out += code >= 32 && code <= 126 ? trimmed[i] : '?';
  }
  return out;
}

function countLeadingDigits(str: string, start: number): number {
  let count = 0;
  while (start + count < str.length) {
    const c = str.charCodeAt(start + count);
    if (c >= 48 && c <= 57) count++;
    else break;
  }
  return count;
}

export function encodeCode128BBits(text: string): string {
  const clean = normalizeAsciiForCode128(text);
  const values: number[] = [104]; // Start Code B
  for (let i = 0; i < clean.length; i++) {
    values.push(clean.charCodeAt(i) - 32);
  }

  let checksum = values[0];
  for (let i = 1; i < values.length; i++) {
    checksum += values[i] * i;
  }
  values.push(checksum % 103);
  values.push(106); // Stop

  return values.map((v) => widthsToBits(CODE128_WIDTHS[v])).join('');
}

/**
 * ISO/IEC 15417 Code 128 auto encoder switching dynamically between Code Set B (ASCII)
 * and Code Set C (double-density numeric pairs) to keep bars wide and easily scannable.
 */
export function encodeCode128Bits(text: string): string {
  const clean = normalizeAsciiForCode128(text);
  const values: number[] = [];

  let i = 0;
  const initialDigits = countLeadingDigits(clean, 0);
  let mode: 'B' | 'C' =
    initialDigits >= 4 || (initialDigits === clean.length && initialDigits >= 2 && initialDigits % 2 === 0)
      ? 'C'
      : 'B';

  values.push(mode === 'C' ? 105 : 104); // Start C or Start B

  while (i < clean.length) {
    const digitsAhead = countLeadingDigits(clean, i);
    if (mode === 'C') {
      if (digitsAhead >= 2) {
        const pair = Number(clean.slice(i, i + 2));
        values.push(pair);
        i += 2;
      } else {
        values.push(100); // Switch to Code B
        mode = 'B';
      }
    } else {
      const shouldSwitchToC =
        digitsAhead >= 6 || (digitsAhead >= 4 && i + digitsAhead === clean.length);
      if (shouldSwitchToC) {
        // If odd number of trailing digits at the very end, emit 1 digit in B first so C ends cleanly
        if (i + digitsAhead === clean.length && digitsAhead % 2 === 1) {
          values.push(clean.charCodeAt(i) - 32);
          i += 1;
        }
        values.push(99); // Switch to Code C
        mode = 'C';
      } else {
        values.push(clean.charCodeAt(i) - 32);
        i += 1;
      }
    }
  }

  let checksum = values[0];
  for (let idx = 1; idx < values.length; idx++) {
    checksum += values[idx] * idx;
  }
  values.push(checksum % 103);
  values.push(106); // Stop

  return values.map((v) => widthsToBits(CODE128_WIDTHS[v])).join('');
}

/**
 * Encodes a barcode value as valid EAN-13 whenever it is a valid 13-digit GS1 code,
 * otherwise encodes using ISO/IEC 15417 Code 128B/C auto-compression so barcodes stay wide and scannable.
 */
export function encodeBarcode(rawCode: string): EncodedBarcode {
  const clean = rawCode.trim();
  if (isValidEan13(clean)) {
    return {
      symbology: 'EAN-13',
      bits: encodeEan13Bits(clean),
      humanText: clean,
    };
  }
  return {
    symbology: 'CODE128',
    bits: encodeCode128Bits(clean),
    humanText: clean,
  };
}

export interface BarcodeSvgRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface BarcodeSvgText {
  text: string;
  x: number;
  y: number;
  fontSize: number;
  letterSpacing?: number;
}

export interface BarcodeSvgSpec {
  symbology: 'EAN-13' | 'CODE128';
  bits: string;
  humanText: string;
  quietZoneLeft: number;
  quietZoneRight: number;
  viewBoxWidth: number;
  viewBoxHeight: number;
  barHeight: number;
  rects: BarcodeSvgRect[];
  texts: BarcodeSvgText[];
}

function isEan13GuardModule(bitIndex: number): boolean {
  return (
    (bitIndex >= 0 && bitIndex <= 2) ||
    (bitIndex >= 45 && bitIndex <= 49) ||
    (bitIndex >= 92 && bitIndex <= 94)
  );
}

/**
 * Builds ISO/GS1-compliant barcode vector geometry with sleek retail proportions and mandatory quiet zones:
 * - EAN-13: >= 12X left (cleanly frames leading digit) and >= 12X right (ISO requires >= 11X left / >= 7X right),
 *   gracefully extended guard bars (+4X), and balanced GS1-aligned digits.
 * - Code 128: >= 12X left & right (ISO requires >= 10X) with clean whitespace before label text.
 */
export function buildBarcodeSvgSpec(
  rawCode: string,
  options?: {
    barHeight?: number;
    quietZone?: number;
    showText?: boolean;
  },
): BarcodeSvgSpec {
  const encoded = encodeBarcode(rawCode);
  const showText = options?.showText !== false;
  const barHeight = Math.max(22, Math.round(options?.barHeight ?? 34));

  const isEan = encoded.symbology === 'EAN-13';
  const minQuiet = 12;
  const quietZoneLeft = Math.max(minQuiet, Math.floor(options?.quietZone ?? minQuiet));
  const quietZoneRight = Math.max(minQuiet, Math.floor(options?.quietZone ?? minQuiet));

  const topPadding = 2;
  const guardExtra = isEan && showText ? 4.2 : 0;
  const textAreaHeight = showText ? 12.5 : 2;
  const viewBoxWidth = encoded.bits.length + quietZoneLeft + quietZoneRight;
  const viewBoxHeight = topPadding + barHeight + textAreaHeight;

  const rects: BarcodeSvgRect[] = [];
  let i = 0;
  while (i < encoded.bits.length) {
    if (encoded.bits[i] === '1') {
      const start = i;
      const runGuard = isEan && isEan13GuardModule(i);
      while (
        i < encoded.bits.length &&
        encoded.bits[i] === '1' &&
        (!isEan || isEan13GuardModule(i) === runGuard)
      ) {
        i++;
      }
      rects.push({
        x: start + quietZoneLeft,
        y: topPadding,
        width: i - start,
        height: runGuard ? barHeight + guardExtra : barHeight,
      });
    } else {
      i++;
    }
  }

  const texts: BarcodeSvgText[] = [];
  if (showText) {
    if (isEan && encoded.humanText.length === 13) {
      const textY = topPadding + barHeight + 9.2;
      texts.push(
        {
          text: encoded.humanText[0],
          x: quietZoneLeft - 5.4,
          y: textY,
          fontSize: 8.4,
        },
        {
          text: encoded.humanText.slice(1, 7),
          x: quietZoneLeft + 24,
          y: textY,
          fontSize: 8.4,
          letterSpacing: 0.75,
        },
        {
          text: encoded.humanText.slice(7, 13),
          x: quietZoneLeft + 71,
          y: textY,
          fontSize: 8.4,
          letterSpacing: 0.75,
        },
      );
    } else {
      texts.push({
        text: encoded.humanText,
        x: viewBoxWidth / 2,
        y: topPadding + barHeight + 9.5,
        fontSize: 8.6,
        letterSpacing: 0.75,
      });
    }
  }

  return {
    symbology: encoded.symbology,
    bits: encoded.bits,
    humanText: encoded.humanText,
    quietZoneLeft,
    quietZoneRight,
    viewBoxWidth,
    viewBoxHeight,
    barHeight,
    rects,
    texts,
  };
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Builds crisp standalone inline SVG markup for a scanner-ready barcode with ISO quiet zones,
 * merged bar runs, and geometricPrecision rendering (preserving exact bar/space ratios).
 */
export function renderBarcodeSvgMarkup(
  rawCode: string,
  options?: {
    barHeight?: number;
    quietZone?: number;
    showText?: boolean;
    className?: string;
  },
): string {
  const spec = buildBarcodeSvgSpec(rawCode, options);

  const rectsMarkup = spec.rects
    .map(
      (r) =>
        `<rect x="${r.x}" y="${r.y}" width="${r.width}" height="${r.height}" fill="#000000"/>`,
    )
    .join('');

  const textsMarkup = spec.texts
    .map((t) => {
      const ls = t.letterSpacing ? ` letter-spacing="${t.letterSpacing}"` : '';
      return `<text x="${t.x}" y="${t.y}" text-anchor="middle" fill="#000000" font-family="ui-monospace, SFMono-Regular, Menlo, Consolas, monospace" font-size="${t.fontSize}" font-weight="600"${ls}>${escapeXml(t.text)}</text>`;
    })
    .join('');

  const clsAttr = options?.className ? ` class="${escapeXml(options.className)}"` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${spec.viewBoxWidth} ${spec.viewBoxHeight}" width="100%" height="100%" preserveAspectRatio="xMidYMid meet" shape-rendering="geometricPrecision" role="img" aria-label="${escapeXml(spec.humanText)}"${clsAttr}><rect x="0" y="0" width="${spec.viewBoxWidth}" height="${spec.viewBoxHeight}" fill="#ffffff"/>${rectsMarkup}${textsMarkup}</svg>`;
}

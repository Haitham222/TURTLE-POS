import React from 'react';
import {
  convertOmrForBranch,
  getCurrencyShortSymbol,
  type ResolvedBranchCurrency,
} from '../core/gccCountries.ts';
import { OMR_SIGN_UNICODE, OMR_SVG_PATH, OMR_SVG_VIEWBOX } from '../lib/omrSymbol.ts';

interface OmrSymbolProps {
  className?: string;
}

/**
 * Inline vector rendering of the official Central Bank of Oman new Rial symbol (U+20C4).
 * Uses fill="currentColor" so it automatically adapts to surrounding text color and size.
 */
export const OmrSymbol: React.FC<OmrSymbolProps> = ({ className = '' }) => (
  <svg
    className={`omr-symbol ${className}`.trim()}
    viewBox={OMR_SVG_VIEWBOX}
    fill="currentColor"
    xmlns="http://www.w3.org/2000/svg"
    role="img"
    aria-label="ريال عماني"
  >
    <path d={OMR_SVG_PATH} />
  </svg>
);

/**
 * Renders the appropriate inline currency symbol: official CBO vector SVG for OMR,
 * or a crisp typographic symbol for GCC/international currencies (ر.س, د.إ, د.ك, د.ب, ر.ق).
 */
export const CurrencySymbol: React.FC<{ code?: string; className?: string }> = ({
  code = 'OMR',
  className = '',
}) => {
  const upper = (code || 'OMR').toUpperCase();
  if (upper === 'OMR') {
    return <OmrSymbol className={className} />;
  }
  const short = getCurrencyShortSymbol(upper);
  return (
    <span
      className={`inline-block font-bold text-[0.9em] ms-0.5 align-baseline ${className}`.trim()}
      aria-label={upper}
    >
      {short}
    </span>
  );
};

/**
 * Atomically converts a base OMR ledger value into the target branch currency
 * AND renders the exact matching symbol so numbers and symbols can never mismatch.
 */
export const MoneyValue: React.FC<{
  amountOMR: string | number;
  branchCurrency: Pick<ResolvedBranchCurrency, 'isBaseOMR' | 'rateToOMR' | 'decimals' | 'currencyCode'>;
  showOmrEquivalent?: boolean;
  className?: string;
}> = ({ amountOMR, branchCurrency, showOmrEquivalent = false, className = '' }) => {
  const displayAmount = convertOmrForBranch(amountOMR, branchCurrency);
  return (
    <span className={`inline-flex flex-col ${className}`.trim()}>
      <span className="font-mono-num">
        {displayAmount} <CurrencySymbol code={branchCurrency.currencyCode} />
      </span>
      {showOmrEquivalent && !branchCurrency.isBaseOMR && (
        <span className="text-[10px] font-normal font-mono-num text-slate-400">
          ≈ {String(amountOMR)} <OmrSymbol />
        </span>
      )}
    </span>
  );
};

/**
 * Renders plain strings that may contain the Omani Rial unicode sign (U+20C4) or "OMR"
 * with the crisp inline SVG vector symbol so no browser ever renders a missing-glyph box.
 */
export const OmrText: React.FC<{ text: string; className?: string }> = ({ text, className = '' }) => {
  if (!text.includes(OMR_SIGN_UNICODE) && !/\bOMR\b/.test(text)) {
    return <>{text}</>;
  }
  const parts = text.split(new RegExp(`(${OMR_SIGN_UNICODE}|\\bOMR\\b)`, 'g'));
  return (
    <>
      {parts.map((part, idx) =>
        part === OMR_SIGN_UNICODE || part === 'OMR' ? (
          <OmrSymbol key={idx} className={className} />
        ) : (
          <React.Fragment key={idx}>{part}</React.Fragment>
        ),
      )}
    </>
  );
};


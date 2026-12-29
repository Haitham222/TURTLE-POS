import type { Branch, CurrencyRate } from './types.ts';
import { convertOMRToForeign, d, toOMR } from './decimal.ts';

export type GccCountryCode = 'OM' | 'SA' | 'AE' | 'KW' | 'BH' | 'QA';

export interface GccCountryMeta {
  code: GccCountryCode;
  nameAr: string;
  nameEn: string;
  currencyId: string;
  currencyCode: string;
  currencyNameAr: string;
  shortSymbol: string;
  decimals: number;
  defaultRateToOMR: string; // Value of 1 unit of this currency in OMR (6 decimals)
  defaultVatRate: string; // 3-decimal percent string e.g. "15.000"
  taxAuthorityAr: string;
  vatLabelAr: string;
  defaultLocationAr: string;
  vatPrefix: string;
}

export const GCC_COUNTRIES: Record<GccCountryCode, GccCountryMeta> = {
  OM: {
    code: 'OM',
    nameAr: 'سلطنة عُمان',
    nameEn: 'Oman',
    currencyId: 'cur-omr',
    currencyCode: 'OMR',
    currencyNameAr: 'الريال العُماني (عملة الأساس)',
    shortSymbol: 'ر.ع.',
    decimals: 3,
    defaultRateToOMR: '1.000000',
    defaultVatRate: '5.000',
    taxAuthorityAr: 'جهاز الضرائب العُماني',
    vatLabelAr: 'ضريبة القيمة المضافة العُمانية',
    defaultLocationAr: 'مسقط، سلطنة عُمان',
    vatPrefix: 'OM',
  },
  SA: {
    code: 'SA',
    nameAr: 'المملكة العربية السعودية',
    nameEn: 'Saudi Arabia',
    currencyId: 'cur-sar',
    currencyCode: 'SAR',
    currencyNameAr: 'الريال السعودي',
    shortSymbol: 'ر.س',
    decimals: 2,
    defaultRateToOMR: '0.102600',
    defaultVatRate: '15.000',
    taxAuthorityAr: 'هيئة الزكاة والضريبة والجمارك',
    vatLabelAr: 'ضريبة القيمة المضافة السعودية',
    defaultLocationAr: 'الرياض، المملكة العربية السعودية',
    vatPrefix: 'SA',
  },
  AE: {
    code: 'AE',
    nameAr: 'الإمارات العربية المتحدة',
    nameEn: 'United Arab Emirates',
    currencyId: 'cur-aed',
    currencyCode: 'AED',
    currencyNameAr: 'الدرهم الإماراتي',
    shortSymbol: 'د.إ',
    decimals: 2,
    defaultRateToOMR: '0.104800',
    defaultVatRate: '5.000',
    taxAuthorityAr: 'الهيئة الاتحادية للضرائب',
    vatLabelAr: 'ضريبة القيمة المضافة الإماراتية',
    defaultLocationAr: 'دبي، الإمارات العربية المتحدة',
    vatPrefix: 'AE',
  },
  KW: {
    code: 'KW',
    nameAr: 'دولة الكويت',
    nameEn: 'Kuwait',
    currencyId: 'cur-kwd',
    currencyCode: 'KWD',
    currencyNameAr: 'الدينار الكويتي',
    shortSymbol: 'د.ك',
    decimals: 3,
    defaultRateToOMR: '1.255000',
    defaultVatRate: '0.000',
    taxAuthorityAr: 'وزارة المالية — دولة الكويت',
    vatLabelAr: 'لا توجد ضريبة قيمة مضافة حالياً',
    defaultLocationAr: 'مدينة الكويت، دولة الكويت',
    vatPrefix: 'KW',
  },
  BH: {
    code: 'BH',
    nameAr: 'مملكة البحرين',
    nameEn: 'Bahrain',
    currencyId: 'cur-bhd',
    currencyCode: 'BHD',
    currencyNameAr: 'الدينار البحريني',
    shortSymbol: 'د.ب',
    decimals: 3,
    defaultRateToOMR: '1.021000',
    defaultVatRate: '10.000',
    taxAuthorityAr: 'الجهاز الوطني للإيرادات',
    vatLabelAr: 'ضريبة القيمة المضافة البحرينية',
    defaultLocationAr: 'المنامة، مملكة البحرين',
    vatPrefix: 'BH',
  },
  QA: {
    code: 'QA',
    nameAr: 'دولة قطر',
    nameEn: 'Qatar',
    currencyId: 'cur-qar',
    currencyCode: 'QAR',
    currencyNameAr: 'الريال القطري',
    shortSymbol: 'ر.ق',
    decimals: 2,
    defaultRateToOMR: '0.105700',
    defaultVatRate: '0.000',
    taxAuthorityAr: 'الهيئة العامة للضرائب',
    vatLabelAr: 'لا توجد ضريبة قيمة مضافة حالياً',
    defaultLocationAr: 'الدوحة، دولة قطر',
    vatPrefix: 'QA',
  },
};

export const GCC_COUNTRY_LIST: GccCountryMeta[] = [
  GCC_COUNTRIES.OM,
  GCC_COUNTRIES.SA,
  GCC_COUNTRIES.AE,
  GCC_COUNTRIES.KW,
  GCC_COUNTRIES.BH,
  GCC_COUNTRIES.QA,
];

export const CURRENCY_SHORT_SYMBOLS: Record<string, string> = {
  OMR: 'ر.ع.',
  SAR: 'ر.س',
  AED: 'د.إ',
  KWD: 'د.ك',
  BHD: 'د.ب',
  QAR: 'ر.ق',
  USD: '$',
  EUR: '€',
  GBP: '£',
};

export function getCurrencyShortSymbol(currencyCode?: string): string {
  const code = (currencyCode || 'OMR').toUpperCase();
  return CURRENCY_SHORT_SYMBOLS[code] ?? code;
}

export function getGccCountryMeta(countryCode?: string | null): GccCountryMeta {
  if (countryCode && countryCode in GCC_COUNTRIES) {
    return GCC_COUNTRIES[countryCode as GccCountryCode];
  }
  return GCC_COUNTRIES.OM;
}

export function getGccCountryByCurrency(currencyCode?: string | null): GccCountryMeta | undefined {
  if (!currencyCode) return undefined;
  const upper = currencyCode.toUpperCase();
  return GCC_COUNTRY_LIST.find((c) => c.currencyCode === upper);
}

export interface ResolvedBranchCurrency {
  countryCode: GccCountryCode;
  countryNameAr: string;
  currencyCode: string;
  currencyNameAr: string;
  shortSymbol: string;
  decimals: number;
  rateToOMR: string;
  defaultVatRate: string;
  taxAuthorityAr: string;
  vatLabelAr: string;
  isBaseOMR: boolean;
}

/**
 * Resolves country, currency, symbol, decimals, and live exchange rate to OMR for a branch.
 * Legacy branches without countryCode/currencyCode safely default to Oman / OMR.
 */
export function resolveBranchCurrency(
  branch?: Partial<Branch> | null,
  currencies?: CurrencyRate[],
): ResolvedBranchCurrency {
  const byCountry = branch?.countryCode ? GCC_COUNTRIES[branch.countryCode as GccCountryCode] : undefined;
  const byCurrency = branch?.currencyCode ? getGccCountryByCurrency(branch.currencyCode) : undefined;
  const country = byCountry ?? byCurrency ?? GCC_COUNTRIES.OM;
  const currencyCode = (branch?.currencyCode || country.currencyCode || 'OMR').toUpperCase();
  const matchedRate = currencies?.find((c) => c.code.toUpperCase() === currencyCode);
  const isBaseOMR = currencyCode === 'OMR';
  const rateToOMR = isBaseOMR ? '1.000000' : matchedRate?.rateToOMR ?? country.defaultRateToOMR;
  const decimals = isBaseOMR ? 3 : matchedRate?.decimals ?? country.decimals;

  return {
    countryCode: country.code,
    countryNameAr: country.nameAr,
    currencyCode,
    currencyNameAr: matchedRate?.name ?? country.currencyNameAr,
    shortSymbol: getCurrencyShortSymbol(currencyCode),
    decimals,
    rateToOMR,
    defaultVatRate: branch?.defaultVatRate ?? country.defaultVatRate,
    taxAuthorityAr: country.taxAuthorityAr,
    vatLabelAr: country.vatLabelAr,
    isBaseOMR,
  };
}

/**
 * Converts a base OMR ledger value into the specified branch's local currency with exact decimal.js precision.
 */
export function convertOmrForBranch(
  omrAmount: string | number,
  branchCurrency: Pick<ResolvedBranchCurrency, 'isBaseOMR' | 'rateToOMR' | 'decimals'>,
): string {
  if (branchCurrency.isBaseOMR) {
    return toOMR(omrAmount);
  }
  const rate = d(branchCurrency.rateToOMR);
  if (rate.lte(0)) {
    return toOMR(omrAmount);
  }
  return convertOMRToForeign(omrAmount, branchCurrency.rateToOMR, branchCurrency.decimals);
}

/**
 * Formats a base OMR amount in the branch currency including short symbol text (for reports/Excel/plain text).
 */
export function formatOmrInBranchCurrency(
  omrAmount: string | number,
  branchCurrency: Pick<ResolvedBranchCurrency, 'isBaseOMR' | 'rateToOMR' | 'decimals' | 'shortSymbol' | 'currencyCode'>,
): string {
  const converted = convertOmrForBranch(omrAmount, branchCurrency);
  return `${converted} ${branchCurrency.shortSymbol}`;
}

/**
 * Ensures all 6 GCC currencies exist in the currencies table while preserving any admin-customized rates.
 */
export function ensureGccCurrencies(existing: CurrencyRate[], timestamp?: string): CurrencyRate[] {
  const now = timestamp ?? new Date().toISOString();
  const byCode = new Map<string, CurrencyRate>();
  for (const c of existing) {
    byCode.set(c.code.toUpperCase(), c);
  }
  const result = [...existing];
  for (const country of GCC_COUNTRY_LIST) {
    if (!byCode.has(country.currencyCode)) {
      const added: CurrencyRate = {
        id: country.currencyId,
        code: country.currencyCode,
        name: country.currencyNameAr,
        rateToOMR: country.defaultRateToOMR,
        decimals: country.decimals,
        isBase: country.currencyCode === 'OMR',
        updatedAt: now,
      };
      result.push(added);
      byCode.set(country.currencyCode, added);
    }
  }
  return result;
}

import Decimal from 'decimal.js';

// Configure high-precision arbitrary decimal arithmetic (zero Float/Double usage in financial logic)
export const MoneyDecimal = Decimal.clone({
  precision: 28,
  rounding: Decimal.ROUND_HALF_UP,
});

export type DecimalInput = string | number | InstanceType<typeof MoneyDecimal>;

export function d(value: DecimalInput): InstanceType<typeof MoneyDecimal> {
  if (value === '' || value === null || value === undefined) {
    return new MoneyDecimal('0');
  }
  return new MoneyDecimal(value);
}

/** Format to OMR fixed 3 decimal places (baisa precision) */
export function toOMR(value: DecimalInput): string {
  return d(value).toDecimalPlaces(3, MoneyDecimal.ROUND_HALF_UP).toFixed(3);
}

/** Format quantities to 3 decimal places */
export function toQty(value: DecimalInput): string {
  return d(value).toDecimalPlaces(3, MoneyDecimal.ROUND_HALF_UP).toFixed(3);
}

/** Format exchange rates to 6 decimal places */
export function toRate(value: DecimalInput): string {
  return d(value).toDecimalPlaces(6, MoneyDecimal.ROUND_HALF_UP).toFixed(6);
}

export function addOMR(a: DecimalInput, b: DecimalInput): string {
  return toOMR(d(a).plus(d(b)));
}

export function subOMR(a: DecimalInput, b: DecimalInput): string {
  return toOMR(d(a).minus(d(b)));
}

export function mulOMR(a: DecimalInput, b: DecimalInput): string {
  return toOMR(d(a).times(d(b)));
}

export function divOMR(a: DecimalInput, b: DecimalInput): string {
  const divisor = d(b);
  if (divisor.isZero()) {
    throw new Error('Division by zero in OMR calculation');
  }
  return toOMR(d(a).dividedBy(divisor));
}

export function cmpOMR(a: DecimalInput, b: DecimalInput): -1 | 0 | 1 {
  const res = d(a).comparedTo(d(b));
  if (res < 0) return -1;
  if (res > 0) return 1;
  return 0;
}

export function sumOMR(values: DecimalInput[]): string {
  let acc = new MoneyDecimal('0');
  for (const v of values) {
    acc = acc.plus(d(v));
  }
  return toOMR(acc);
}

export function convertForeignToOMR(foreignAmount: DecimalInput, exchangeRateToOMR: DecimalInput): string {
  return toOMR(d(foreignAmount).times(d(exchangeRateToOMR)));
}

export function convertOMRToForeign(omrAmount: DecimalInput, exchangeRateToOMR: DecimalInput, decimals = 2): string {
  const rate = d(exchangeRateToOMR);
  if (rate.isZero()) {
    throw new Error('Exchange rate cannot be zero');
  }
  return d(omrAmount).dividedBy(rate).toDecimalPlaces(decimals, MoneyDecimal.ROUND_HALF_UP).toFixed(decimals);
}

export function minDecimal(a: DecimalInput, b: DecimalInput): string {
  return toQty(MoneyDecimal.min(d(a), d(b)));
}

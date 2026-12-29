import { normalizePhoneForSearch, toAsciiDigits } from './customerUtils.ts';
import { addOMR, d, sumOMR, toOMR } from './decimal.ts';
import type { ReportDataset } from './reportsEngine.ts';
import type {
  GiftCard,
  GiftCardEffectiveStatus,
  Party,
} from './types.ts';

export const GIFT_CARD_DEFAULT_VALIDITY_MONTHS = 3;
export const GLOBAL_GIFT_CARD_BRANCH_ID = 'global';

/** Returns a human-friendly branch scope label for a gift card (global cards apply across all branches). */
export function formatGiftCardBranchLabel(
  branchId: string,
  branchNameById?: Map<string, string>,
): string {
  if (!branchId || branchId === GLOBAL_GIFT_CARD_BRANCH_ID) {
    return 'جميع الفروع';
  }
  return branchNameById?.get(branchId) ?? branchId;
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function randomChars(length: number): string {
  const bytes = new Uint8Array(length);
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return out;
}

/** Generates a unique, human-friendly Gift Card code formatted as TRG-XXXX-XXXX. */
export function generateGiftCardCode(existingCodes?: Iterable<string>): string {
  const taken = new Set<string>();
  if (existingCodes) {
    for (const c of existingCodes) {
      taken.add(c.trim().toUpperCase());
    }
  }
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const code = `TRG-${randomChars(4)}-${randomChars(4)}`;
    if (!taken.has(code)) return code;
  }
  const stamp = Date.now().toString(36).toUpperCase().slice(-4);
  return `TRG-${stamp}-${randomChars(4)}`;
}

/** Formats a sequential gift card serial number (e.g. 1 -> "GC-00001"). */
export function formatGiftCardSerial(seq: number): string {
  const safe = Math.max(1, Math.floor(seq));
  return `GC-${String(safe).padStart(5, '0')}`;
}

function parseGiftCardSerialNumber(raw?: string): number {
  if (!raw) return 0;
  const m = raw.trim().toUpperCase().match(/(\d+)$/);
  if (!m) return 0;
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Generates the next sequential gift card serial number based on existing cards. */
export function generateNextGiftCardSerial(
  existingCards: ReadonlyArray<Pick<GiftCard, 'serialNumber'>>,
): string {
  let maxSeq = existingCards.length;
  for (const c of existingCards) {
    const parsed = parseGiftCardSerialNumber(c.serialNumber);
    if (parsed > maxSeq) maxSeq = parsed;
  }
  return formatGiftCardSerial(maxSeq + 1);
}

/**
 * Resolves a stable serial number for every card: preserves stored serialNumber and
 * assigns deterministic chronological fallbacks for legacy cards created before serial numbers.
 */
export function resolveGiftCardSerialMap(
  cards: ReadonlyArray<Pick<GiftCard, 'id' | 'serialNumber' | 'issuedAt' | 'createdAt'>>,
): Map<string, string> {
  const map = new Map<string, string>();
  const used = new Set<number>();
  for (const c of cards) {
    if (c.serialNumber?.trim()) {
      map.set(c.id, c.serialNumber.trim().toUpperCase());
      const num = parseGiftCardSerialNumber(c.serialNumber);
      if (num > 0) used.add(num);
    }
  }
  const missing = cards
    .filter((c) => !c.serialNumber?.trim())
    .slice()
    .sort((a, b) => (a.issuedAt || a.createdAt).localeCompare(b.issuedAt || b.createdAt));
  let nextNum = 1;
  for (const c of missing) {
    while (used.has(nextNum)) nextNum += 1;
    map.set(c.id, formatGiftCardSerial(nextNum));
    used.add(nextNum);
    nextNum += 1;
  }
  return map;
}

/**
 * Adds exact calendar months to an ISO date string while safely clamping month-end days
 * (e.g. Jan 31 + 3 months -> Apr 30).
 */
export function addMonthsToIso(baseIso: string, months = GIFT_CARD_DEFAULT_VALIDITY_MONTHS): string {
  const dt = new Date(baseIso);
  if (Number.isNaN(dt.getTime())) {
    const fallback = new Date();
    return addMonthsToIso(fallback.toISOString(), months);
  }
  const year = dt.getUTCFullYear();
  const month = dt.getUTCMonth();
  const day = dt.getUTCDate();
  const hours = dt.getUTCHours();
  const minutes = dt.getUTCMinutes();
  const seconds = dt.getUTCSeconds();
  const ms = dt.getUTCMilliseconds();

  const targetMonthIndex = month + months;
  const targetYear = year + Math.floor(targetMonthIndex / 12);
  const targetMonth = ((targetMonthIndex % 12) + 12) % 12;
  const lastDayOfTargetMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const clampedDay = Math.min(day, lastDayOfTargetMonth);

  return new Date(Date.UTC(targetYear, targetMonth, clampedDay, hours, minutes, seconds, ms)).toISOString();
}

/** Computes the effective status of a gift card considering expiry date and remaining balance. */
export function getEffectiveGiftCardStatus(
  card: Pick<GiftCard, 'status' | 'balanceOMR' | 'expiresAt'>,
  nowIso?: string,
): GiftCardEffectiveStatus {
  if (card.status === 'disabled') return 'disabled';
  if (d(card.balanceOMR || '0').lte(0)) return 'depleted';
  const nowMs = nowIso ? Date.parse(nowIso) : Date.now();
  const expMs = Date.parse(card.expiresAt);
  if (Number.isFinite(expMs) && Number.isFinite(nowMs) && nowMs > expMs) {
    return 'expired';
  }
  return 'active';
}

export function isGiftCardRedeemable(
  card: Pick<GiftCard, 'status' | 'balanceOMR' | 'expiresAt'>,
  nowIso?: string,
): boolean {
  return getEffectiveGiftCardStatus(card, nowIso) === 'active' && d(card.balanceOMR || '0').gt(0);
}

/** Returns remaining whole days until expiration (negative if already expired). */
export function getGiftCardDaysRemaining(expiresAt: string, nowIso?: string): number {
  const nowMs = nowIso ? Date.parse(nowIso) : Date.now();
  const expMs = Date.parse(expiresAt);
  if (!Number.isFinite(expMs) || !Number.isFinite(nowMs)) return 0;
  return Math.ceil((expMs - nowMs) / 86_400_000);
}

export function getGiftCardStatusLabelAr(status: GiftCardEffectiveStatus): string {
  switch (status) {
    case 'active':
      return 'نشطة';
    case 'depleted':
      return 'نافذة (مستخدمة بالكامل)';
    case 'expired':
      return 'منتهية الصلاحية';
    case 'disabled':
      return 'موقوفة';
  }
}

export function getGiftCardTxTypeLabelAr(
  type: GiftCard['transactions'][number]['type'],
): string {
  switch (type) {
    case 'issue':
      return 'إصدار البطاقة';
    case 'topup':
      return 'إضافة رصيد';
    case 'redeem':
      return 'خصم رصيد';
    case 'refund':
      return 'استرداد رصيد (تعديل/حذف فاتورة)';
    case 'extend':
      return 'تمديد الصلاحية';
    case 'disable':
      return 'إيقاف البطاقة';
    case 'enable':
      return 'إعادة تفعيل البطاقة';
  }
}

/** Builds a scannable QR code payload encoding the gift card code directly (not a URL). */
export function buildGiftCardQrPayload(code: string, _origin?: string): string {
  return toAsciiDigits(code.trim()).toUpperCase();
}

export interface ParsedGiftCardQr {
  code?: string;
  mode: 'url' | 'prefix' | 'json' | 'direct';
  raw: string;
}

/** Parses any gift card QR scan, URL, prefix, JSON payload, or manual code input. */
export function parseGiftCardQrScan(rawInput: string): ParsedGiftCardQr {
  const raw = rawInput.trim();
  if (!raw) return { mode: 'direct', raw: '' };

  if (raw.includes('giftcard=') && (raw.includes('?') || raw.includes('#') || /^https?:\/\//i.test(raw))) {
    try {
      const normalizedUrl = /^https?:\/\//i.test(raw) ? raw : `https://local.invalid/${raw.replace(/^\/+/, '')}`;
      const url = new URL(normalizedUrl);
      const fromQuery = url.searchParams.get('giftcard') || url.searchParams.get('gc');
      if (fromQuery?.trim()) {
        return { mode: 'url', raw, code: toAsciiDigits(fromQuery.trim()).toUpperCase() };
      }
      if (url.hash) {
        const hashParams = new URLSearchParams(url.hash.replace(/^#\/?/, '').replace(/^.*\?/, ''));
        const fromHash = hashParams.get('giftcard') || hashParams.get('gc');
        if (fromHash?.trim()) {
          return { mode: 'url', raw, code: toAsciiDigits(fromHash.trim()).toUpperCase() };
        }
      }
    } catch {
      const m = raw.match(/[?&#]giftcard=([^&#\s]+)/i);
      if (m?.[1]) {
        return { mode: 'url', raw, code: toAsciiDigits(decodeURIComponent(m[1]).trim()).toUpperCase() };
      }
    }
  }

  const prefixMatch = raw.match(/^(?:TURTLE[-_]?GC|GC)[:#]\s*(.+)$/i);
  if (prefixMatch?.[1]) {
    return { mode: 'prefix', raw, code: toAsciiDigits(prefixMatch[1].trim()).toUpperCase() };
  }

  if (raw.startsWith('{') && raw.endsWith('}')) {
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const codeVal =
        typeof parsed.giftCardCode === 'string'
          ? parsed.giftCardCode
          : typeof parsed.code === 'string'
            ? parsed.code
            : '';
      if (codeVal.trim()) {
        return { mode: 'json', raw, code: toAsciiDigits(codeVal.trim()).toUpperCase() };
      }
    } catch {
      // Fall through to direct match
    }
  }

  return { mode: 'direct', raw, code: toAsciiDigits(raw).toUpperCase() };
}

function compactGiftCode(s: string): string {
  return toAsciiDigits(s).toUpperCase().replace(/[\s\-_]/g, '');
}

function phonesMatchEquivalent(a: string, b: string): boolean {
  const na = normalizePhoneForSearch(a);
  const nb = normalizePhoneForSearch(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (na.length >= 8 && nb === `968${na}`) return true;
  if (nb.length >= 8 && na === `968${nb}`) return true;
  return false;
}

/** Matches a gift card against a search query (QR payload, card code, phone number, or customer name). */
export function matchesGiftCardQuery(card: GiftCard, rawQuery: string): boolean {
  const q = rawQuery.trim();
  if (!q) return true;

  const parsed = parseGiftCardQrScan(q);
  const compactQ = compactGiftCode(parsed.code || q);
  const compactCardCode = compactGiftCode(card.code);
  const compactSerial = card.serialNumber ? compactGiftCode(card.serialNumber) : '';
  if (parsed.mode !== 'direct' && compactQ && (compactCardCode === compactQ || (compactSerial && compactSerial === compactQ))) {
    return true;
  }
  if (compactQ.length >= 2 && (compactCardCode.includes(compactQ) || (compactSerial && compactSerial.includes(compactQ)))) {
    return true;
  }

  const lower = q.toLowerCase();
  if (card.customerName.toLowerCase().includes(lower)) return true;
  if (card.code.toLowerCase().includes(lower)) return true;
  if (card.serialNumber?.toLowerCase().includes(lower)) return true;

  const normPhoneQ = normalizePhoneForSearch(q);
  if (normPhoneQ.length >= 2) {
    if (card.normalizedPhone.includes(normPhoneQ)) return true;
    if (phonesMatchEquivalent(card.customerPhone, q)) return true;
  }

  return false;
}

/** Returns all gift cards linked to a specific customer (by customerId OR normalized phone). */
export function findCustomerGiftCards(cards: GiftCard[], customer: Pick<Party, 'id' | 'phone'>): GiftCard[] {
  return cards
    .filter((card) => {
      if (card.customerId && card.customerId === customer.id) return true;
      if (customer.phone && phonesMatchEquivalent(card.customerPhone, customer.phone)) return true;
      return false;
    })
    .sort((a, b) => b.issuedAt.localeCompare(a.issuedAt));
}

export function findExactGiftCardByCodeOrQr(cards: GiftCard[], rawInput: string): GiftCard | null {
  const raw = rawInput.trim();
  if (!raw) return null;
  const parsed = parseGiftCardQrScan(raw);
  const target = compactGiftCode(parsed.code || raw);
  if (!target) return null;
  return (
    cards.find(
      (c) =>
        compactGiftCode(c.code) === target ||
        (c.serialNumber ? compactGiftCode(c.serialNumber) === target : false),
    ) ?? null
  );
}

export interface GiftCardSummaryStats {
  totalCount: number;
  activeCount: number;
  depletedCount: number;
  expiredCount: number;
  disabledCount: number;
  totalIssuedOMR: string;
  totalToppedUpOMR: string;
  totalLoadedOMR: string;
  totalRedeemedOMR: string;
  totalRemainingOMR: string;
  activeRemainingOMR: string;
}

export function computeGiftCardSummary(cards: GiftCard[], nowIso?: string): GiftCardSummaryStats {
  let activeCount = 0;
  let depletedCount = 0;
  let expiredCount = 0;
  let disabledCount = 0;
  const activeBalances: string[] = [];

  for (const c of cards) {
    const eff = getEffectiveGiftCardStatus(c, nowIso);
    if (eff === 'active') {
      activeCount += 1;
      activeBalances.push(c.balanceOMR);
    } else if (eff === 'depleted') {
      depletedCount += 1;
    } else if (eff === 'expired') {
      expiredCount += 1;
    } else {
      disabledCount += 1;
    }
  }

  const totalIssuedOMR = sumOMR(cards.map((c) => c.initialBalanceOMR));
  const totalToppedUpOMR = sumOMR(cards.map((c) => c.totalToppedUpOMR));
  const totalLoadedOMR = addOMR(totalIssuedOMR, totalToppedUpOMR);
  const totalRedeemedOMR = sumOMR(cards.map((c) => c.totalRedeemedOMR));
  const totalRemainingOMR = sumOMR(cards.map((c) => c.balanceOMR));
  const activeRemainingOMR = sumOMR(activeBalances);

  return {
    totalCount: cards.length,
    activeCount,
    depletedCount,
    expiredCount,
    disabledCount,
    totalIssuedOMR,
    totalToppedUpOMR,
    totalLoadedOMR,
    totalRedeemedOMR,
    totalRemainingOMR,
    activeRemainingOMR,
  };
}

export function resolveGiftCardCreatorName(
  card: Pick<GiftCard, 'createdBy' | 'createdByName' | 'transactions'>,
  userNameById?: Map<string, string>,
): string {
  if (card.createdByName?.trim()) return card.createdByName.trim();
  const issueTx = card.transactions?.find((t) => t.type === 'issue');
  if (issueTx?.performedByName?.trim()) return issueTx.performedByName.trim();
  if (card.createdBy && userNameById?.has(card.createdBy)) {
    return userNameById.get(card.createdBy)!;
  }
  return card.createdBy?.trim() || '—';
}

export interface GiftCardRedemptionAudit {
  branchId: string;
  branchLabel: string;
  performedBy: string;
  performedByName: string;
  amountOMR: string;
  createdAt: string;
}

export function getLatestGiftCardRedemption(
  card: Pick<GiftCard, 'transactions'>,
  branchNameById?: Map<string, string>,
  userNameById?: Map<string, string>,
): GiftCardRedemptionAudit | null {
  const redemptions = (card.transactions ?? []).filter((t) => t.type === 'redeem');
  if (redemptions.length === 0) return null;
  redemptions.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const latest = redemptions[0];
  const branchLabel =
    !latest.branchId || latest.branchId === GLOBAL_GIFT_CARD_BRANCH_ID
      ? '—'
      : branchNameById?.get(latest.branchId) ?? latest.branchId;
  const performedByName =
    latest.performedByName?.trim() ||
    (latest.performedBy ? userNameById?.get(latest.performedBy) : undefined) ||
    latest.performedBy?.trim() ||
    '—';
  return {
    branchId: latest.branchId,
    branchLabel,
    performedBy: latest.performedBy,
    performedByName,
    amountOMR: latest.amountOMR,
    createdAt: latest.createdAt,
  };
}

export function buildGiftCardReportDataset(
  cards: GiftCard[],
  options: {
    reportTitle?: string;
    branchNameById?: Map<string, string>;
    userNameById?: Map<string, string>;
    nowIso?: string;
  } = {},
): ReportDataset {
  const { reportTitle = 'تقرير بطاقات الإهداء', branchNameById, userNameById, nowIso } = options;
  const summary = computeGiftCardSummary(cards, nowIso);

  const serialMap = resolveGiftCardSerialMap(cards);

  const rows = cards.map((card) => {
    const eff = getEffectiveGiftCardStatus(card, nowIso);
    const totalLoaded = addOMR(card.initialBalanceOMR, card.totalToppedUpOMR);
    const creator = resolveGiftCardCreatorName(card, userNameById);
    const lastRedeem = getLatestGiftCardRedemption(card, branchNameById, userNameById);
    return {
      serialNumber: serialMap.get(card.id) || card.serialNumber || '—',
      code: card.code,
      customerName: card.customerName,
      customerPhone: card.customerPhone,
      createdBy: creator,
      lastRedeem: lastRedeem ? `${lastRedeem.branchLabel} — ${lastRedeem.performedByName}` : '—',
      issuedAt: card.issuedAt.slice(0, 10),
      expiresAt: card.expiresAt.slice(0, 10),
      loadedOMR: toOMR(totalLoaded),
      redeemedOMR: toOMR(card.totalRedeemedOMR),
      balanceOMR: toOMR(card.balanceOMR),
      status: getGiftCardStatusLabelAr(eff),
    };
  });

  return {
    type: 'gift_cards',
    title: reportTitle,
    subtitle: `${summary.totalCount} بطاقة · ${summary.activeCount} نشطة · الرصيد المتبقي ${summary.totalRemainingOMR} OMR`,
    sheetName: 'بطاقات الإهداء',
    columns: [
      { key: 'serialNumber', label: 'الرقم التسلسلي', type: 'text' },
      { key: 'code', label: 'كود البطاقة', type: 'text' },
      { key: 'customerName', label: 'اسم العميل', type: 'text' },
      { key: 'customerPhone', label: 'رقم الهاتف', type: 'text' },
      { key: 'createdBy', label: 'منشئ البطاقة', type: 'text' },
      { key: 'lastRedeem', label: 'آخر خصم (الفرع / المستخدم)', type: 'text' },
      { key: 'issuedAt', label: 'تاريخ التسجيل', type: 'text' },
      { key: 'expiresAt', label: 'تاريخ الانتهاء', type: 'text' },
      { key: 'loadedOMR', label: 'إجمالي الشحن', type: 'omr' },
      { key: 'redeemedOMR', label: 'الرصيد المستخدم', type: 'omr' },
      { key: 'balanceOMR', label: 'الرصيد المتبقي', type: 'omr' },
      { key: 'status', label: 'الحالة', type: 'text' },
    ],
    rows,
    summaryMetrics: [
      { label: 'عدد البطاقات', value: String(summary.totalCount) },
      { label: 'بطاقات نشطة', value: String(summary.activeCount), tone: 'emerald' },
      { label: 'إجمالي الرصيد المشحون', value: `${summary.totalLoadedOMR} OMR` },
      { label: 'إجمالي المستخدم', value: `${summary.totalRedeemedOMR} OMR` },
      { label: 'إجمالي الرصيد المتبقي', value: `${summary.totalRemainingOMR} OMR`, tone: 'emerald' },
      {
        label: 'النافذ / المنتهي / الموقوف',
        value: `${summary.depletedCount} / ${summary.expiredCount} / ${summary.disabledCount}`,
        tone: summary.expiredCount + summary.disabledCount > 0 ? 'red' : 'default',
      },
    ],
    totalsRow: {
      serialNumber: 'الإجمالي',
      code: `${summary.totalCount} بطاقة`,
      customerName: '',
      customerPhone: '',
      createdBy: '',
      lastRedeem: '',
      issuedAt: '',
      expiresAt: '',
      loadedOMR: summary.totalLoadedOMR,
      redeemedOMR: summary.totalRedeemedOMR,
      balanceOMR: summary.totalRemainingOMR,
      status: `${summary.activeCount} نشطة`,
    },
  };
}

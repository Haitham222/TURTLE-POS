export type DashboardPeriodPreset = 'today' | 'this_week' | 'this_month' | 'custom' | 'all';

export interface DashboardPeriodOption {
  id: DashboardPeriodPreset;
  label: string;
}

export const DASHBOARD_PERIOD_OPTIONS: DashboardPeriodOption[] = [
  { id: 'today', label: 'اليوم' },
  { id: 'this_week', label: 'هذا الأسبوع' },
  { id: 'this_month', label: 'هذا الشهر' },
  { id: 'custom', label: 'فترة محددة' },
  { id: 'all', label: 'كامل الفترة' },
];

export interface ResolvedDateRange {
  dateFrom?: string;
  dateTo?: string;
  isReversed: boolean;
}

export function toLocalDateStr(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function resolvePeriodDateRange(
  preset: DashboardPeriodPreset,
  now: Date = new Date(),
  customFrom?: string,
  customTo?: string,
): ResolvedDateRange {
  const today = toLocalDateStr(now);

  if (preset === 'today') {
    return { dateFrom: today, dateTo: today, isReversed: false };
  }

  if (preset === 'this_week') {
    // Gulf / Oman calendar week starts on Sunday (day === 0)
    const startOfWeek = new Date(now.getFullYear(), now.getMonth(), now.getDate() - now.getDay());
    return { dateFrom: toLocalDateStr(startOfWeek), dateTo: today, isReversed: false };
  }

  if (preset === 'this_month') {
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    return { dateFrom: toLocalDateStr(startOfMonth), dateTo: today, isReversed: false };
  }

  if (preset === 'custom') {
    const from = customFrom?.trim() || undefined;
    const to = customTo?.trim() || undefined;
    if (from && to && from > to) {
      return { dateFrom: to, dateTo: from, isReversed: true };
    }
    return { dateFrom: from, dateTo: to, isReversed: false };
  }

  return { dateFrom: undefined, dateTo: undefined, isReversed: false };
}

export function matchesIsoDateRange(
  isoDate: string | undefined,
  dateFrom?: string,
  dateTo?: string,
): boolean {
  if (!dateFrom && !dateTo) return true;
  if (!isoDate) return false;
  const day = isoDate.slice(0, 10);
  if (dateFrom && day < dateFrom) return false;
  if (dateTo && day > dateTo) return false;
  return true;
}

export function formatDashboardPeriodLabel(
  preset: DashboardPeriodPreset,
  range: Pick<ResolvedDateRange, 'dateFrom' | 'dateTo'>,
): string {
  if (preset === 'all') return 'كامل الفترة';
  if (preset === 'today') return range.dateFrom ? `اليوم (${range.dateFrom})` : 'اليوم';
  if (preset === 'this_week') {
    return range.dateFrom && range.dateTo
      ? `هذا الأسبوع (${range.dateFrom} إلى ${range.dateTo})`
      : 'هذا الأسبوع';
  }
  if (preset === 'this_month') {
    return range.dateFrom && range.dateTo
      ? `هذا الشهر (${range.dateFrom} إلى ${range.dateTo})`
      : 'هذا الشهر';
  }
  if (range.dateFrom && range.dateTo) return `${range.dateFrom} إلى ${range.dateTo}`;
  if (range.dateFrom) return `من ${range.dateFrom}`;
  if (range.dateTo) return `حتى ${range.dateTo}`;
  return 'فترة محددة (كل السجلات)';
}

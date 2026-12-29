export type SortOrder = 'newest' | 'oldest';

export const DEFAULT_PRODUCTS_PAGE_SIZE = 30;
export const PRODUCTS_PAGE_SIZE_OPTIONS = [30, 50, 100] as const;

function getTimestampMs(iso?: string): number {
  if (!iso) return 0;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Returns a new array sorted by `createdAt` (newest first by default, or oldest first),
 * falling back deterministically to `id` when timestamps are equal or missing.
 */
export function sortByCreatedAt<T extends { id: string; createdAt?: string }>(
  items: readonly T[],
  order: SortOrder = 'newest',
): T[] {
  const dir = order === 'newest' ? -1 : 1;
  return [...items].sort((a, b) => {
    const diffMs = getTimestampMs(a.createdAt) - getTimestampMs(b.createdAt);
    if (diffMs !== 0) return diffMs * dir;
    const rawCmp = (a.createdAt ?? '').localeCompare(b.createdAt ?? '');
    if (rawCmp !== 0) return rawCmp * dir;
    return a.id.localeCompare(b.id) * dir;
  });
}

export interface PaginationResult<T> {
  pageItems: T[];
  safePage: number;
  totalPages: number;
  startIndex: number;
  endIndex: number;
  totalItems: number;
}

/**
 * Slices a list into the requested 1-indexed page, safely clamping the page number
 * so shrinking result sets never leave the user on an empty out-of-range page.
 */
export function paginateItems<T>(
  items: readonly T[],
  page: number,
  pageSize: number,
): PaginationResult<T> {
  const totalItems = items.length;
  const safeSize = Math.max(1, Math.floor(pageSize));
  const totalPages = Math.max(1, Math.ceil(totalItems / safeSize));
  const safePage = Math.min(Math.max(1, Math.floor(page)), totalPages);
  const startOffset = (safePage - 1) * safeSize;
  const pageItems = items.slice(startOffset, startOffset + safeSize);
  const startIndex = totalItems === 0 ? 0 : startOffset + 1;
  const endIndex = startOffset + pageItems.length;

  return {
    pageItems,
    safePage,
    totalPages,
    startIndex,
    endIndex,
    totalItems,
  };
}

/**
 * Builds a compact numbered page list with `'ellipsis'` gaps when `totalPages` is large.
 */
export function buildPaginationRange(
  currentPage: number,
  totalPages: number,
): Array<number | 'ellipsis'> {
  if (totalPages <= 1) return [1];
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }

  const pages = new Set<number>([1, totalPages, currentPage]);
  if (currentPage - 1 > 1) pages.add(currentPage - 1);
  if (currentPage + 1 < totalPages) pages.add(currentPage + 1);
  if (currentPage <= 3) {
    pages.add(2);
    pages.add(3);
    pages.add(4);
  }
  if (currentPage >= totalPages - 2) {
    pages.add(totalPages - 1);
    pages.add(totalPages - 2);
    pages.add(totalPages - 3);
  }

  const sorted = Array.from(pages)
    .filter((p) => p >= 1 && p <= totalPages)
    .sort((a, b) => a - b);

  const result: Array<number | 'ellipsis'> = [];
  for (let i = 0; i < sorted.length; i++) {
    const p = sorted[i];
    if (i > 0 && p - sorted[i - 1] > 1) {
      result.push('ellipsis');
    }
    result.push(p);
  }
  return result;
}

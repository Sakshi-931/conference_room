import { Signal, computed, signal } from '@angular/core';

export const DEFAULT_PAGE_SIZE_OPTIONS = [5, 10, 20, 50] as const;

/**
 * Signal-backed client-side pagination controller with automatic page clamping.
 */
export function createPagination<T>(
  items: Signal<readonly T[]>,
  initialPageSize = 10
) {
  const pageSize = signal<number>(initialPageSize);
  const currentPage = signal<number>(1);

  const totalPages = computed<number>(() =>
    Math.max(1, Math.ceil(items().length / pageSize()))
  );

  const safeCurrentPage = computed<number>(() =>
    Math.min(currentPage(), totalPages())
  );

  const paginatedItems = computed<T[]>(() => {
    const start = (safeCurrentPage() - 1) * pageSize();
    return items().slice(start, start + pageSize());
  });

  const range = computed(() => {
    const total = items().length;
    if (total === 0) {
      return { start: 0, end: 0, total: 0 };
    }
    const start = (safeCurrentPage() - 1) * pageSize() + 1;
    const end = Math.min(start + pageSize() - 1, total);
    return { start, end, total };
  });

  const visiblePages = computed<(number | 'ellipsis')[]>(() => {
    const total = totalPages();
    const current = safeCurrentPage();

    if (total <= 7) {
      return Array.from({ length: total }, (_, idx) => idx + 1);
    }

    const pages: (number | 'ellipsis')[] = [1];
    const windowStart = Math.max(2, current - 1);
    const windowEnd = Math.min(total - 1, current + 1);

    if (windowStart > 2) {
      pages.push('ellipsis');
    }
    for (let p = windowStart; p <= windowEnd; p++) {
      pages.push(p);
    }
    if (windowEnd < total - 1) {
      pages.push('ellipsis');
    }
    pages.push(total);
    return pages;
  });

  const setPageSize = (size: number | string): void => {
    const parsed = Number(size);
    if (Number.isFinite(parsed) && parsed > 0) {
      pageSize.set(parsed);
      currentPage.set(1);
    }
  };

  const goToPage = (page: number): void => {
    const clamped = Math.min(Math.max(1, page), totalPages());
    currentPage.set(clamped);
  };

  const resetPage = (): void => {
    currentPage.set(1);
  };

  return {
    pageSizeOptions: DEFAULT_PAGE_SIZE_OPTIONS,
    pageSize: pageSize.asReadonly(),
    currentPage: currentPage.asReadonly(),
    totalPages,
    safeCurrentPage,
    paginatedItems,
    range,
    visiblePages,
    setPageSize,
    goToPage,
    resetPage,
  };
}

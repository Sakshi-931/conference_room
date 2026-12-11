import { signal } from '@angular/core';
import { createPagination } from './pagination.util';

describe('pagination.util', () => {
  it('should slice items, calculate range, and navigate pages cleanly', () => {
    const items = signal([1, 2, 3, 4, 5, 6, 7]);
    const pager = createPagination(items, 3);

    expect(pager.totalPages()).toBe(3);
    expect(pager.paginatedItems()).toEqual([1, 2, 3]);
    expect(pager.range()).toEqual({ start: 1, end: 3, total: 7 });

    pager.goToPage(3);
    expect(pager.safeCurrentPage()).toBe(3);
    expect(pager.paginatedItems()).toEqual([7]);
    expect(pager.range()).toEqual({ start: 7, end: 7, total: 7 });
  });

  it('should clamp safeCurrentPage when source list shrinks and generate ellipses when > 7 pages', () => {
    const items = signal(Array.from({ length: 100 }, (_, i) => i + 1));
    const pager = createPagination(items, 10);

    pager.goToPage(6);
    expect(pager.visiblePages()).toEqual([
      1,
      'ellipsis',
      5,
      6,
      7,
      'ellipsis',
      10,
    ]);

    items.set([1, 2]);
    expect(pager.totalPages()).toBe(1);
    expect(pager.safeCurrentPage()).toBe(1);
    expect(pager.paginatedItems()).toEqual([1, 2]);
  });
});

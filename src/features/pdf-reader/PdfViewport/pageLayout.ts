export interface PageSize {
  width: number;
  height: number;
}
export interface PageLayout extends PageSize {
  pageNumber: number;
  top: number;
  bottom: number;
}
export const PAGE_GAP = 44;

export function layoutPages(
  count: number,
  sizes: Record<number, PageSize>,
  fallback: PageSize,
  width: number,
  zoom: number,
): PageLayout[] {
  let top = 0;
  return Array.from({ length: count }, (_, index) => {
    const base = sizes[index + 1] ?? fallback;
    const scale = Math.min(width / base.width, 1.3) * zoom;
    const page = {
      pageNumber: index + 1,
      top,
      width: base.width * scale,
      height: base.height * scale,
      bottom: top + base.height * scale,
    };
    top = page.bottom + PAGE_GAP;
    return page;
  });
}

export function pageAtOffset(pages: PageLayout[], offset: number): number {
  let low = 0;
  let high = pages.length - 1;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (pages[middle].bottom + PAGE_GAP <= offset) low = middle + 1;
    else high = middle;
  }
  return low;
}

export function mostVisiblePage(
  pages: PageLayout[],
  top: number,
  height: number,
  current: number,
): number {
  let best = current;
  let largest = 0;
  for (
    let index = pageAtOffset(pages, top);
    index < pages.length && pages[index].top < top + height;
    index++
  ) {
    const page = pages[index];
    const visible = Math.max(
      0,
      Math.min(page.bottom, top + height) - Math.max(page.top, top),
    );
    if (
      visible > largest + 1 ||
      (Math.abs(visible - largest) <= 1 && page.pageNumber === current)
    ) {
      largest = visible;
      best = page.pageNumber;
    }
  }
  return best;
}

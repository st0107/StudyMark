import { describe, expect, it } from "vitest";
import { layoutPages, mostVisiblePage, pageAtOffset, PAGE_GAP } from "./pageLayout";

describe("continuous PDF layout", () => {
  const base = { width: 600, height: 800 };
  it("preserves different page sizes and rotation when fitting and zooming", () => {
    const pages = layoutPages(3, { 2: { width: 800, height: 600 } }, base, 300, 1.5);
    expect(pages[0]).toMatchObject({ top: 0, width: 450, height: 600, bottom: 600 });
    expect(pages[1]).toMatchObject({ top: 600 + PAGE_GAP, width: 450, height: 337.5 });
    expect(pages[2].top).toBe(pages[1].bottom + PAGE_GAP);
  });
  it("finds page boundaries, gaps, and document limits in a long PDF", () => {
    const pages = layoutPages(1000, {}, base, 600, 1);
    expect(pageAtOffset(pages, -100)).toBe(0);
    expect(pageAtOffset(pages, pages[98].bottom + 10)).toBe(98);
    expect(pageAtOffset(pages, pages[99].top)).toBe(99);
    expect(pageAtOffset(pages, Number.MAX_SAFE_INTEGER)).toBe(999);
  });
  it("changes the indicator when the next or previous page has more visible content", () => {
    const pages = layoutPages(3, {}, base, 600, 1);
    expect(mostVisiblePage(pages, 0, 900, 1)).toBe(1);
    expect(mostVisiblePage(pages, 700, 900, 1)).toBe(2);
    expect(mostVisiblePage(pages, 100, 900, 2)).toBe(1);
  });
  it("keeps the current page on a tie when multiple small pages fit onscreen", () => {
    const pages = layoutPages(3, {}, base, 300, 1);
    expect(mostVisiblePage(pages, 0, 844, 1)).toBe(1);
    expect(mostVisiblePage(pages, 0, 844, 2)).toBe(2);
  });
});

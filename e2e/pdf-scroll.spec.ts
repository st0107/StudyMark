import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { PDFDocument, StandardFonts } from 'pdf-lib';

const slot = (page: Page, number: number) => page.locator(`.pdf-page-slot[data-page-number="${number}"]`);

async function login(page: Page) {
  await page.goto('/login');
  await page.getByRole('button', { name: /^Sam/ }).click();
  await expect(page.getByRole('heading', { name: 'Shared library', exact: true })).toBeVisible();
}

async function expectPage(page: Page, number: number) {
  await expect(page.getByRole('spinbutton', { name: 'Page number' })).toHaveValue(String(number));
  await expect(slot(page, number)).toHaveAttribute('data-current', 'true');
  await expect(slot(page, number).locator('.pdf-page')).not.toHaveClass(/is-loading/);
  await expect(slot(page, number).locator('.textLayer span').first()).toBeVisible();
  await expect(slot(page, number)).toBeInViewport();
}

async function openReader(page: Page) {
  await login(page);
  await page.goto('/reader/java-collections?page=1');
  await expectPage(page, 1);
}

async function wheelToPage(page: Page, number: number) {
  const viewport = (await page.locator('.pdf-viewport').boundingBox())!;
  const target = (await slot(page, number).boundingBox())!;
  await page.mouse.move(viewport.x + viewport.width / 2, viewport.y + viewport.height / 2);
  await page.mouse.wheel(0, target.y - viewport.y - 24);
  await expectPage(page, number);
}

async function savedPage(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/shared/api/index.ts';
    const { api } = await import(/* @vite-ignore */ path);
    return (await api.getDocument('java-collections')).lastPage;
  });
}

test('wheel scrolling updates pages, progress, manual navigation and resume', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await openReader(page);
  await wheelToPage(page, 2);
  await expect(page).toHaveURL(/page=2(?:&|$)/);
  await expect.poll(() => savedPage(page)).toBe(2);
  await wheelToPage(page, 1);
  await expect(page).toHaveURL(/page=1(?:&|$)/);

  await page.getByRole('spinbutton', { name: 'Page number' }).fill('7');
  await page.getByRole('spinbutton', { name: 'Page number' }).press('Enter');
  await expectPage(page, 7);
  await page.getByRole('button', { name: 'Next page', exact: true }).click();
  await expectPage(page, 8);
  await page.getByRole('button', { name: 'Previous page', exact: true }).click();
  await expectPage(page, 7);
  await expect.poll(() => savedPage(page)).toBe(7);
  await page.getByRole('link', { name: 'Back to library', exact: true }).click();
  await page.getByRole('link', { name: 'Java Collections', exact: true }).click();
  await expectPage(page, 7);
  await page.reload();
  await expectPage(page, 7);
  expect(errors).toEqual([]);
});

test('a selection on a scrolled page saves to that page and survives leaving it', async ({ page }) => {
  await openReader(page);
  await wheelToPage(page, 2);
  const quote = await slot(page, 2).locator('.textLayer').evaluate(layer => {
    const span = [...layer.querySelectorAll('span')].find(item => (item.textContent?.length ?? 0) > 40)!;
    const range = document.createRange();
    range.selectNodeContents(span);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    layer.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    return selection.toString().trim();
  });
  const toolbar = page.getByRole('toolbar', { name: 'Selected text actions' });
  await expect(toolbar).toBeVisible();
  await toolbar.getByRole('button', { name: 'Highlight blue', exact: true }).click();
  await expect(slot(page, 2).locator('.pdf-highlight').first()).toBeVisible();
  await expect.poll(() => page.evaluate(async () => {
    const path = '/src/shared/api/index.ts';
    const { api } = await import(/* @vite-ignore */ path);
    return (await api.listAnnotations('java-collections')).map((item: { pageNumber: number; selectedText: string }) => ({ pageNumber: item.pageNumber, selectedText: item.selectedText }));
  })).toEqual([{ pageNumber: 2, selectedText: quote }]);
  await wheelToPage(page, 1);
  await expect(slot(page, 1).locator('.pdf-highlight')).toHaveCount(0);
  await wheelToPage(page, 4);
  await wheelToPage(page, 2);
  await expect(slot(page, 2).locator('.pdf-highlight').first()).toBeVisible();
});

test('long PDFs keep canvas rendering bounded when jumping far ahead and back', async ({ page }) => {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  for (let number = 1; number <= 120; number++) {
    const pdfPage = document.addPage([600, number % 2 ? 800 : 1000]);
    pdfPage.drawText(`Continuous reading page ${number}`, { x: 50, y: pdfPage.getHeight() - 70, size: 18, font });
  }
  await login(page);
  await page.goto('/my-pdfs');
  await page.getByRole('button', { name: 'Upload PDF', exact: true }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Choose PDF file').setInputFiles({ name: 'continuous-reading.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await document.save()) });
  await dialog.getByLabel('Document title').fill('Continuous reading fixture');
  await dialog.getByRole('button', { name: 'Upload PDF', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await page.getByRole('link', { name: 'Continuous reading fixture', exact: true }).click();
  await expectPage(page, 1);
  await expect(page.locator('.pdf-page-slot')).toHaveCount(120);
  expect(await page.locator('.pdf-page canvas').count()).toBeLessThanOrEqual(8);
  await page.getByRole('spinbutton', { name: 'Page number' }).fill('100');
  await page.getByRole('spinbutton', { name: 'Page number' }).press('Enter');
  await expectPage(page, 100);
  await expect(slot(page, 100).locator('.textLayer')).toContainText('Continuous reading page 100');
  await expect.poll(() => page.locator('.pdf-page canvas').count()).toBeLessThanOrEqual(8);
  await expect(slot(page, 1).locator('canvas')).toHaveCount(0);
  await page.getByRole('spinbutton', { name: 'Page number' }).fill('1');
  await page.getByRole('spinbutton', { name: 'Page number' }).press('Enter');
  await expectPage(page, 1);
  await expect.poll(() => page.locator('.pdf-page canvas').count()).toBeLessThanOrEqual(8);
});

test('zooming out and narrowing the viewport keep the final page in view', async ({ page }) => {
  await openReader(page);
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  const pageNumber = page.getByRole('spinbutton', { name: 'Page number' });
  await pageNumber.fill('20');
  await pageNumber.press('Enter');
  await expectPage(page, 20);
  // Commit the page field before resizing; its blur navigation must not mask a
  // scroll-position regression by jumping to the page again during zoom.
  await page.locator('.pdf-viewport').focus();
  await expectPage(page, 20);
  await page.getByRole('button', { name: 'Zoom out', exact: true }).click();
  await expect(page.getByRole('button', { name: '125%', exact: true })).toBeVisible();
  await expectPage(page, 20);
  await page.getByRole('button', { name: 'Zoom out', exact: true }).click();
  await expect(page.getByRole('button', { name: '100%', exact: true })).toBeVisible();
  await expectPage(page, 20);
  await page.setViewportSize({ width: 390, height: 844 });
  await expectPage(page, 20);
});

test('a deep-linked highlight is revealed when annotations arrive after the PDF', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 650 });
  await login(page);
  await page.evaluate(async () => {
    const path = '/src/shared/api/index.ts';
    const { api } = await import(/* @vite-ignore */ path);
    const document = await api.getDocument('java-collections');
    await api.createAnnotation('java-collections', {
      type: 'HIGHLIGHT',
      pageNumber: 7,
      selectedText: 'A highlight near the bottom of the page',
      noteText: 'Delayed annotation regression',
      color: '#A8D8FF',
      anchor: {
        schemaVersion: 1,
        documentContentVersion: document.contentVersion,
        pageNumber: 7,
        rects: [{ x: 0.1, y: 0.95, width: 0.5, height: 0.015 }],
      },
    });
    const original = api.listAnnotations;
    const release = new Promise<void>(resolve => {
      (window as unknown as { releaseAnnotations: () => void }).releaseAnnotations = resolve;
    });
    api.listAnnotations = async (id: string) => {
      await release;
      return original(id);
    };
  });
  await page.getByRole('link', { name: 'My highlights', exact: true }).click();
  await page.locator('.annotation-card').filter({ hasText: 'Delayed annotation regression' })
    .getByRole('button', { name: 'Page 7', exact: true }).click();
  await expectPage(page, 7);
  await expect(slot(page, 7).locator('.pdf-highlight')).toHaveCount(0);
  // Release after page rendering has completed, rather than using a timed delay.
  await page.evaluate(() => {
    (window as unknown as { releaseAnnotations: () => void }).releaseAnnotations();
  });
  const highlight = slot(page, 7).locator('.pdf-highlight.is-active');
  await expect(highlight).toBeInViewport({ ratio: 0.9 });
  await expect(page.getByRole('spinbutton', { name: 'Page number' })).toHaveValue('7');
});

test.describe('touch scrolling', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('an ordinary swipe crosses a PDF page boundary and updates the page indicator', async ({ page, context }) => {
    await openReader(page);
    const session = await context.newCDPSession(page);
    const viewport = (await page.locator('.pdf-viewport').boundingBox())!;
    const x = viewport.x + viewport.width / 2;
    const startY = viewport.y + viewport.height * 0.8;
    const endY = viewport.y + viewport.height * 0.2;
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: startY, id: 1 }] });
    for (let step = 1; step <= 12; step++) {
      await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: startY + (endY - startY) * step / 12, id: 1 }] });
      await page.waitForTimeout(35);
    }
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expectPage(page, 2);
    await expect(page).toHaveURL(/page=2(?:&|$)/);
    await expect(page.getByRole('toolbar', { name: 'Selected text actions' })).toHaveCount(0);
    await expect.poll(() => savedPage(page)).toBe(2);
  });
});
